import "server-only";
import {
  savePeriodPlanInputSchema,
  undoAdvisorActionInputSchema,
  updateAdvisorSettingsInputSchema,
} from "@/contracts/advisor";
import {
  transferBetweenJarsInputSchema,
  undoJarTransferInputSchema,
  UNASSIGNED_JAR_LABEL,
  type JarRef,
} from "@/contracts/jars";
import { getAdvisorSettings, getPeriodPlan, listAdvisorActions } from "@/server/queries/advisor";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getJarList } from "@/server/queries/jars";
import { findCategory, findGoal } from "./refs";
import { ToolArgumentError, type AssistantContext, type ProposeFn } from "./tool-types";
import { category, check, money, optStr, str } from "./write-helpers";

/**
 * D25b/D29 cho trợ lý (parity): kế hoạch tháng (khoản đặc biệt), hoàn tác việc "AI đã làm", cài
 * đặt "AI tự phân bổ và tự bù", chuyển giữa các hũ. Mỗi hàm chỉ dựng đề xuất (kiểm bằng schema Zod
 * của action đích); người dùng bấm Xác nhận mới ghi.
 */

const int = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) ? v : undefined;

const norm = (v: string) => v.normalize("NFKC").trim().toLowerCase();

async function periodStartOf(anchor: unknown): Promise<string | undefined> {
  const a = optStr(anchor);
  return a ? (await getBudgetPeriod({ anchor: a })).period.start : undefined;
}

/* ------------------------------------------------------------ kế hoạch tháng */

/**
 * Kỳ của kế hoạch tháng theo lời người dùng (kiểm thật 2026-12-15): `anchor: "this"` ("tháng này",
 * "kỳ này") = kỳ chứa hôm nay, kể cả khi đã qua quá nửa; `"next"` ("tháng sau", "kỳ tới") = kỳ kế;
 * không nói = kỳ đích mặc định của phương án (kỳ kế khi kỳ hiện tại đã qua quá nửa). `anchor` (một
 * ngày trong kỳ) chọn đúng kỳ chứa ngày đó. `when` nhận như `anchor` (tên cũ).
 */
async function monthPlanPeriod(
  args: Record<string, unknown>,
  ctx: AssistantContext,
): Promise<{ periodStart?: string; current: string }> {
  const current = (await getBudgetPeriod({ anchor: ctx.today })).period;
  const rel = (optStr(args.anchor) ?? optStr(args.when) ?? "").toLowerCase();
  if (/^(this|current|tháng này|kỳ này)$/.test(rel))
    return { periodStart: current.start, current: current.start };
  if (/^(next|tháng sau|tháng tới|kỳ sau|kỳ tới)$/.test(rel)) {
    const next = (await getBudgetPeriod({ anchor: current.endExclusive })).period;
    return { periodStart: next.start, current: current.start };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(rel))
    return { periodStart: await periodStartOf(rel), current: current.start };
  return { current: current.start };
}

/**
 * "Tháng này có khoản nào cần dùng tiền không?": gộp theo tên vào danh sách đã lưu (cùng tên thì
 * sửa, amount 0 thì bỏ), vì `savePeriodPlan` ghi đè cả danh sách. Không còn khoản nào = "Không có
 * gì đặc biệt".
 */
export const proposeMonthPlan: ProposeFn = async (args, ctx) => {
  const { periodStart, current: currentStart } = await monthPlanPeriod(args, ctx);
  const current = await getPeriodPlan(periodStart ? { periodStart } : {});
  const raw = Array.isArray(args.items) ? (args.items as Record<string, unknown>[]) : [];
  const items = current.items.map((x) => ({
    id: x.id,
    name: x.name,
    maxAmount: x.maxAmount as number,
    categoryId: x.category?.id ?? null,
  }));
  for (const r of raw) {
    const name = str(r.name, "items.name").slice(0, 60);
    const amount = int(r.amount ?? r.maxAmount);
    const at = items.findIndex((x) => norm(x.name) === norm(name));
    if (amount === 0) {
      if (at >= 0) items.splice(at, 1);
      continue;
    }
    if (amount === undefined) throw new ToolArgumentError(`Thiếu số tối đa cho "${name}"`);
    const cat = optStr(r.categoryId) ? category(ctx, r.categoryId, "items.categoryId") : null;
    if (cat && cat.kind !== "expense")
      throw new ToolArgumentError(`"${cat.name}" không phải danh mục chi`);
    const next = { name, maxAmount: amount, categoryId: cat?.id ?? null };
    if (at >= 0)
      items[at] = { ...items[at]!, ...next, categoryId: cat?.id ?? items[at]!.categoryId };
    else items.push({ id: "", ...next });
  }
  const input = check(
    savePeriodPlanInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      ...(periodStart ? { periodStart } : {}),
      noSpecial: items.length === 0,
      items: items.map((x) => ({
        ...(x.id ? { id: x.id } : {}),
        name: x.name,
        maxAmount: x.maxAmount,
        categoryId: x.categoryId,
      })),
    },
    false,
  );
  const auto = (await getAdvisorSettings()).autoEnabled;
  const nameOf = (id: string | null) =>
    id ? (ctx.categories.find((c) => c.id === id)?.name ?? "") : "";
  const total = items.reduce((n, x) => n + x.maxAmount, 0);
  // Thẻ luôn ghi rõ kỳ nào: kỳ hiện tại hay kỳ tới, kèm khoảng ngày.
  const which =
    current.period.start === currentStart
      ? "kỳ này"
      : current.period.start > currentStart
        ? "kỳ tới"
        : "kỳ";
  const head = `Kế hoạch ${which} ${current.period.label}`;
  return {
    kind: "savePeriodPlan",
    title:
      items.length === 0
        ? `${head}: không có khoản đặc biệt`
        : `${head}: ${items.length} khoản đặc biệt · tối đa ${money(ctx, total)}`,
    details: [
      ...items.map(
        (x) =>
          `• ${x.name}: tối đa ${money(ctx, x.maxAmount)}${x.categoryId ? ` (${nameOf(x.categoryId)})` : ""}`,
      ),
      auto
        ? "AI tự phân bổ lại kỳ này theo 50/30/20 sau khi lưu (đang bật tự động)."
        : "Chỉ lưu kế hoạch; phương án phân bổ mới chờ bạn xác nhận.",
    ],
    input: { ...input, periodStart: current.period.start },
  };
};

/* --------------------------------------------------------- nhật ký AI đã làm */

export const undoAdvisorAction: ProposeFn = async (args) => {
  const id = str(args.id, "id");
  const action = (await listAdvisorActions({ limit: 50 })).find((a) => a.id === id);
  if (!action) throw new ToolArgumentError("Không tìm thấy việc này (lấy id bằng lookup ai_log)");
  if (!action.undoable)
    throw new ToolArgumentError("Việc này đã hoàn tác hoặc không hoàn tác được");
  const input = check(undoAdvisorActionInputSchema, { id: action.id }, false);
  return {
    kind: "undoAdvisorAction",
    title: `Hoàn tác: ${action.title}`,
    details: [action.reason],
    input,
  };
};

/* ------------------------------------------------------- cài đặt tự động */

export const proposeAdvisorSettings: ProposeFn = async (args, ctx) => {
  const ids = Array.isArray(args.keepCarryCategoryIds)
    ? args.keepCarryCategoryIds.map((v) => category(ctx, v, "keepCarryCategoryIds").id)
    : undefined;
  const changes = {
    ...(typeof args.autoEnabled === "boolean" ? { autoEnabled: args.autoEnabled } : {}),
    ...(ids ? { keepCarryCategoryIds: [...new Set(ids)] } : {}),
  };
  if (Object.keys(changes).length === 0)
    throw new ToolArgumentError("Cần autoEnabled hoặc keepCarryCategoryIds");
  const input = check(updateAdvisorSettingsInputSchema, changes, false);
  return {
    kind: "updateAdvisorSettings",
    title:
      changes.autoEnabled === undefined
        ? "Đổi danh mục giữ chuyển dư"
        : changes.autoEnabled
          ? "Bật AI tự phân bổ và tự bù"
          : "Tắt AI tự phân bổ và tự bù (quay về đề xuất kèm Xác nhận)",
    details: ids
      ? [
          `Giữ chuyển dư sang cùng danh mục: ${ids.map((id) => ctx.categories.find((c) => c.id === id)?.name ?? id).join(", ") || "(không)"}`,
        ]
      : [],
    input,
  };
};

/* ----------------------------------------------------------------- chuyển hũ */

/** Hũ từ chữ model đưa: "unassigned"/"tiết kiệm"/"chưa phân bổ", mã c…/g…, id hoặc tên. */
export function jarRefOf(ctx: AssistantContext, value: unknown, field: string): JarRef {
  const v = typeof value === "string" ? value.trim() : "";
  if (/^(unassigned|savings|chưa phân bổ|tiết kiệm)$/i.test(v)) return { kind: "unassigned" };
  const goal = /^g\d+$/i.test(v) ? findGoal(ctx, v) : undefined;
  if (goal) return { kind: "goal", goalId: goal.id };
  const cat = findCategory(ctx, v);
  if (cat && !cat.archived) return { kind: "category", categoryId: cat.id };
  const byGoal = findGoal(ctx, v);
  if (byGoal) return { kind: "goal", goalId: byGoal.id };
  throw new ToolArgumentError(`${field}: dùng "unassigned", mã danh mục c… hoặc mã quỹ g…`);
}

const keyOf = (r: JarRef) =>
  r.kind === "unassigned"
    ? "unassigned"
    : r.kind === "category"
      ? `category:${r.categoryId}`
      : `goal:${r.goalId}`;

export const transferBetweenJars: ProposeFn = async (args, ctx) => {
  const from = jarRefOf(ctx, args.from, "from");
  const to = jarRefOf(ctx, args.to, "to");
  const periodStart = await periodStartOf(args.anchor);
  const list = await getJarList(periodStart ? { periodStart } : {});
  const src = list.jars.find((j) => j.key === keyOf(from));
  const dst = list.jars.find((j) => j.key === keyOf(to));
  if (!src || !dst) throw new ToolArgumentError("Hũ không có trong kỳ này (xem lookup jars)");
  const amount = int(args.amount);
  if (amount !== undefined && amount > src.available)
    throw new ToolArgumentError(`${src.label} chỉ còn ${money(ctx, src.available)}`);
  const input = check(
    transferBetweenJarsInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      ...(periodStart ? { periodStart } : {}),
      from,
      to,
      amount,
      reason: optStr(args.reason) ?? "",
      dryRun: false,
    },
    true,
  );
  const label = (j: typeof src) => (j.kind === "unassigned" ? UNASSIGNED_JAR_LABEL : j.label);
  return {
    kind: "transferBetweenJars",
    title: `Chuyển hũ ${money(ctx, amount)} · ${label(src)} → ${label(dst)}`,
    details: [
      `${label(src)}: còn ${money(ctx, src.available)} → ${money(ctx, src.available - amount!)}`,
      `${label(dst)}: ${money(ctx, dst.available)} → ${money(ctx, dst.available + amount!)}`,
    ],
    input,
  };
};

export const undoJarTransfer: ProposeFn = async (args) => {
  const input = check(
    undoJarTransferInputSchema,
    { transferId: str(args.id, "id (mã chuyển)"), reason: optStr(args.reason) ?? "" },
    false,
  );
  return {
    kind: "undoJarTransfer",
    title: "Hoàn tác lần chuyển hũ",
    details: [`Mã chuyển ${String(input.transferId)}`, "Trả tiền về hũ cũ nếu hũ đích còn đủ."],
    input,
  };
};
