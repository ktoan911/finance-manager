import "server-only";
import { z } from "zod";
import { AppError, type LocalDate } from "@/contracts";
import {
  executeProposalInputSchema,
  PROPOSAL_KINDS,
  type AssistantProposal,
  type ProposalKind,
} from "@/contracts/assistant";
import { addDays } from "@/domain/dates/local-date";
import { formatMoney } from "@/domain/money";
import { askAssistant, executeAssistantProposal } from "@/server/actions/assistant";
import { deleteTransaction } from "@/server/actions/transactions";
import { restoreDeletedTransaction } from "@/server/actions/transaction-undo";
import { OPEN_FORM_TOOL } from "@/server/ai/open-form";
import { READ_TOOLS, scanTransactions } from "@/server/ai/read-tools";
import { buildSystemPrompt } from "@/server/ai/system-prompt";
import {
  ToolArgumentError,
  type AssistantContext,
  type AssistantTool,
} from "@/server/ai/tool-types";
import { resolveWriteAction, WRITE_TOOLS } from "@/server/ai/write-tools";
import { getOverview } from "@/server/queries/overview";
import { getFormOptions } from "@/server/queries/reference";
import { getAppStatus } from "@/server/queries/settings";

/**
 * D60: giao thức `agent/v1` mà app quản lý dùng chung cho mọi app con (docs/agent-api.md). Dùng lại
 * đúng công cụ và action của trợ lý trong app: đọc chạy ngay, ghi chỉ trả đề xuất, `execute` mới ghi.
 * Mọi hàm ở đây chỉ được gọi trong `runAsAgent` (route /api/agent).
 */
export const AGENT_PROTOCOL = "agent/v1";

/** Cài đặt của app và của AI tự động chỉ đổi trong app. */
const BLOCKED_TOOLS = new Set(["propose_settings"]);
const BLOCKED_KINDS = new Set<ProposalKind>(["updateSettings", "updateAdvisorSettings"]);
const AGENT_TOOLS: AssistantTool[] = [...READ_TOOLS, ...WRITE_TOOLS, OPEN_FORM_TOOL].filter(
  (t) => !BLOCKED_TOOLS.has(t.name),
);

const dateSchema = z.iso.date();
export const agentRequestSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("manifest") }),
  z.object({
    op: z.literal("call"),
    tool: z.string().max(64),
    args: z.record(z.string(), z.unknown()).default({}),
  }),
  z.object({
    op: z.literal("execute"),
    kind: z.enum(PROPOSAL_KINDS),
    input: z.record(z.string(), z.unknown()),
    idempotencyKey: executeProposalInputSchema.shape.idempotencyKey,
  }),
  z.object({
    op: z.literal("undo"),
    kind: z.enum(["deleteTransaction", "restoreTransaction"]),
    input: z.record(z.string(), z.unknown()),
  }),
  z.object({
    op: z.literal("image"),
    image: z.string(),
    text: z.string().max(2_000).default(""),
  }),
  z
    .object({ op: z.literal("summary"), from: dateSchema, to: dateSchema })
    .refine((v) => v.from <= v.to, { path: ["to"], message: "`to` phải từ `from` trở đi" }),
]);
export type AgentRequest = z.output<typeof agentRequestSchema>;

async function context(): Promise<AssistantContext> {
  const [status, options] = await Promise.all([getAppStatus(), getFormOptions()]);
  return {
    today: status.today,
    currency: status.currency,
    moneyEpoch: status.moneyEpoch,
    accounts: options.accounts,
    categories: options.categories,
    goals: options.goals,
  };
}

/** Lỗi nghiệp vụ trả cho agent; `code` theo bộ mã lỗi của app. */
export class AgentError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const unwrap = <T>(
  r: { ok: true; data: T } | { ok: false; error: { code: string; message: string } },
): T => {
  if (!r.ok) throw new AgentError(r.error.code, r.error.message);
  return r.data;
};

const proposalOf = (p: Omit<AssistantProposal, "id">) => ({
  kind: p.kind,
  title: p.title,
  details: p.details,
  input: p.input,
});

async function manifest() {
  const ctx = await context();
  return {
    protocol: AGENT_PROTOCOL,
    app: { id: "so-tien", name: "Sổ Tiền", description: "Thu chi, ngân sách, dòng tiền, vay nợ" },
    today: ctx.today,
    instructions: buildSystemPrompt(ctx),
    image: { label: "Hóa đơn" },
    tools: AGENT_TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
      write: t.kind === "write",
    })),
  };
}

async function call(name: string, args: Record<string, unknown>) {
  const tool = AGENT_TOOLS.find((t) => t.name === name);
  if (!tool) throw new AgentError("NOT_FOUND", `Không có công cụ ${name}`);
  const ctx = await context();
  try {
    if (tool.kind === "read") return { type: "data", data: await tool.run(args, ctx) };
    if (tool.kind === "form") {
      const link = await tool.build(args, ctx);
      return { type: "link", title: link.title, details: link.details, href: link.href };
    }
    const proposal = await resolveWriteAction(tool, args).propose(args, ctx);
    if (BLOCKED_KINDS.has(proposal.kind)) {
      throw new AgentError("FORBIDDEN", "Việc này chỉ làm được trong app Sổ Tiền.");
    }
    return { type: "proposal", proposal: proposalOf(proposal) };
  } catch (error) {
    if (error instanceof ToolArgumentError) throw new AgentError("VALIDATION", error.message);
    if (error instanceof AppError) throw new AgentError(error.code, error.message);
    throw error;
  }
}

/** Số liệu đã tổng hợp cho báo cáo chung: từ `from` đến hết `to`. */
async function summary(from: LocalDate, to: LocalDate) {
  const time = { kind: "custom" as const, start: from, endExclusive: addDays(to, 1) };
  const [o, scan, status] = await Promise.all([
    getOverview({ time }),
    scanTransactions({ time }),
    getAppStatus(),
  ]);
  const money = (n: number) => formatMoney(n, status.currency);
  const perDay = new Map<string, number>();
  for (const t of scan.items) {
    if (t.type !== "expense" && t.type !== "refund") continue;
    const sign = t.type === "expense" ? 1 : -1;
    perDay.set(t.date, (perDay.get(t.date) ?? 0) + sign * t.amount);
  }
  const points: { date: string; value: number }[] = [];
  for (let d = from; d <= to && points.length < 366; d = addDays(d, 1)) {
    points.push({ date: d, value: perDay.get(d) ?? 0 });
  }
  const { current, previous } = o.spending.thisPeriod;
  const notices = [
    ...(o.shortfall
      ? [{ text: "Dự báo thiếu tiền trước kỳ lương.", href: "/dong-tien", tone: "bad" }]
      : []),
    ...(o.budget.overspentCount > 0
      ? [
          {
            text: `${o.budget.overspentCount} danh mục vượt ngân sách.`,
            href: "/ngan-sach",
            tone: "bad",
          },
        ]
      : []),
    ...o.upcoming.slice(0, 5).map((p) => ({
      text: `${p.date} · ${p.label} ${p.direction === "in" ? "+" : "−"}${money(p.amount)}`,
      href: "/dong-tien",
      tone: p.overdue ? "bad" : "info",
    })),
  ];
  return {
    today: o.today,
    headline: [
      { label: "Đã chi", value: money(current), hint: `Kỳ trước ${money(previous)}` },
      { label: "Thu", value: money(o.incomeInRange) },
      {
        label: "Còn tiêu được",
        value: money(o.headline.availableUntilPayday),
        hint: `Đến kỳ lương ${o.nextPayday}`,
        ...(o.headline.availableUntilPayday < 0 ? { tone: "bad" } : {}),
      },
      {
        label: "Ngân sách còn",
        value: money(o.budget.totals.remaining),
        ...(o.budget.totals.remaining < 0 ? { tone: "bad" } : {}),
      },
    ],
    breakdown: {
      title: "Chi theo danh mục",
      items: o.spending.byCategory
        .filter((c) => c.current > 0)
        .slice(0, 6)
        .map((c) => ({ label: c.category.name, value: c.current, text: money(c.current) })),
    },
    daily: { title: "Chi mỗi ngày", unit: status.currency, points },
    notices,
    ...(scan.incomplete ? { incomplete: true } : {}),
  };
}

export async function handleAgent(req: AgentRequest): Promise<unknown> {
  switch (req.op) {
    case "manifest":
      return manifest();
    case "call":
      return call(req.tool, req.args);
    case "execute": {
      if (BLOCKED_KINDS.has(req.kind)) {
        throw new AgentError("FORBIDDEN", "Việc này chỉ làm được trong app Sổ Tiền.");
      }
      const { message, href, undo } = unwrap(await executeAssistantProposal(req));
      return { message, href, ...(undo ? { undo } : {}) };
    }
    case "undo": {
      if (req.kind === "deleteTransaction") {
        unwrap(await deleteTransaction(req.input as { id: string }));
        return { message: "Đã hoàn tác: xóa giao dịch vừa thêm." };
      }
      unwrap(await restoreDeletedTransaction(req.input as { id: string; deletedAt: number }));
      return { message: "Đã hoàn tác: khôi phục giao dịch." };
    }
    case "image": {
      const reply = unwrap(
        await askAssistant({ messages: [{ role: "user", content: req.text }], image: req.image }),
      );
      return {
        message: reply.message,
        proposals: reply.proposals.filter((p) => !BLOCKED_KINDS.has(p.kind)).map(proposalOf),
      };
    }
    case "summary":
      return summary(req.from as LocalDate, req.to as LocalDate);
  }
}
