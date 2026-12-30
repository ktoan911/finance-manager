import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ASSISTANT_MAX_DURATION_SECONDS,
  askAssistantInputSchema,
  PROPOSAL_KINDS,
} from "@/contracts/assistant";
import type { TransactionRowVM } from "@/contracts";
import { RECEIPT_MAX_PIXELS, RECEIPT_MAX_SIDE, scaledSize } from "@/lib/image-resize";
import {
  ALL_TOOLS,
  MAX_TOOL_RESULT_CHARS,
  serializeToolResult,
  toolDefinitions,
} from "@/server/ai/assistant";
import { APP_GUIDE_MARKDOWN } from "@/server/ai/app-guide";
import type { ChatMessage } from "@/server/ai/chat";
import { GUIDE_MAX_CHARS, GUIDE_TOPIC_NAMES, readGuide } from "@/server/ai/guide";
import { parsePeriod, summarizeTransactions } from "@/server/ai/read-tools";
import {
  allocateLargestRemainder,
  buildReceiptPrompt,
  parseReceipt,
  planReceipt,
  receiptToText,
  type ReceiptData,
} from "@/server/ai/receipt";
import { normalizeMoneyText } from "@/server/ai/money-text";
import { proposalsSummary } from "@/server/ai/assistant";
import { findCategory, refAlias } from "@/server/ai/refs";
import { buildSystemPrompt } from "@/server/ai/system-prompt";
import {
  estimateRequestTokens,
  fitToBudget,
  imageDimensions,
  imageTokens,
  TokenBudgetError,
} from "@/server/ai/token-budget";
import type { AssistantContext, WriteTool } from "@/server/ai/tool-types";
import { resolveWriteAction } from "@/server/ai/write-tools";

/** Ngữ cảnh cỡ thật ở production: id UUID, 15 danh mục, 5 tài khoản, 3 quỹ. */
function bigContext(): AssistantContext {
  const uuid = (i: number) => `3f2b8c1e-9a4d-4b7e-8c21-${String(i).padStart(12, "0")}`;
  return {
    today: "2026-12-14",
    currency: "JPY",
    moneyEpoch: 0,
    accounts: ["Tiền mặt", "Ngân hàng chính", "PASMO", "PayPay", "Thẻ tín dụng"].map((name, i) => ({
      id: uuid(100 + i),
      name,
      type: i === 4 ? "credit_card" : i === 0 ? "cash" : "bank",
      archived: false,
    })),
    categories: Array.from({ length: 15 }, (_, i) => ({
      id: uuid(i),
      name: `Danh mục số ${i + 1}`,
      kind: i === 14 ? ("income" as const) : ("expense" as const),
      spendingGroup: i === 14 ? null : ("flexible" as const),
      archived: false,
    })),
    goals: ["Quỹ du lịch", "Quỹ khẩn cấp", "Mua máy tính"].map((name, i) => ({
      id: uuid(200 + i),
      name,
    })),
  };
}

describe("D24: hướng dẫn cho trợ lý", () => {
  it("khớp nguyên văn docs/user-guide.md", () => {
    const doc = readFileSync(join(process.cwd(), "docs/user-guide.md"), "utf8");
    expect(APP_GUIDE_MARKDOWN).toBe(doc);
  });

  it("D24a: mỗi mục trả về ≤ 1.500 ký tự, không bao giờ cả tài liệu", () => {
    for (const topic of GUIDE_TOPIC_NAMES) {
      const res = readGuide(topic, undefined);
      expect(res.topic).toBe(topic);
      expect(String(res.text).length).toBeLessThanOrEqual(GUIDE_MAX_CHARS);
      expect(String(res.text)).toMatch(/^## /);
    }
    // Không có topic: chọn mục khớp từ khóa nhất; không khớp gì thì trả danh sách tên mục.
    expect(readGuide(undefined, "sao lưu khôi phục").topic).toBe("sao-luu");
    expect(readGuide("khong-co", undefined)).toMatchObject({ topics: GUIDE_TOPIC_NAMES });
    // D61: danh sách dài (mục Công cụ) trả đúng gạch đầu dòng được hỏi, kể cả khi dài hơn giới hạn.
    for (const [q, expected] of [
      ["phiếu lương", "**Phiếu lương**"],
      ["tiền ở quê", "**Tiền ở quê**"],
      ["扶養控除", "**扶養控除"],
      ["về nước", "**Về nước**"],
      ["thử thách", "**Thử thách**"],
    ] as const) {
      const text = String(readGuide("cong-cu", q).text);
      expect(text, q).toContain(expected);
      expect(text.length, q).toBeLessThanOrEqual(GUIDE_MAX_CHARS);
    }
    // Từ khóa kéo đoạn liên quan lên trong mục dài.
    const csv = readGuide("csv-chia-tien", "chia tiền");
    expect(String(csv.text).toLowerCase()).toContain("chia tiền");
  });
});

describe("D24a: bộ công cụ gọn", () => {
  it("tên duy nhất, hợp lệ với API, ≤ 22 công cụ; ghi có tiền tố propose_", () => {
    const names = ALL_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBeLessThanOrEqual(22);
    for (const n of names) expect(n).toMatch(/^[a-z_]{3,64}$/);
    for (const t of ALL_TOOLS) {
      expect(t.parameters).toMatchObject({ type: "object" });
      expect(t.description.length).toBeGreaterThan(10);
      expect(t.description.length).toBeLessThanOrEqual(260);
      expect(t.kind === "write").toBe(t.name.startsWith("propose_"));
    }
  });

  it("mỗi ProposalKind có đúng một action; mọi action có trong enum của công cụ", () => {
    const writeTools = ALL_TOOLS.filter((t): t is WriteTool => t.kind === "write");
    const kinds = writeTools.flatMap((t) => Object.values(t.actions).map((a) => a.proposalKind));
    expect([...kinds].sort()).toEqual([...PROPOSAL_KINDS].sort());
    for (const tool of writeTools) {
      const names = Object.keys(tool.actions);
      const props = (tool.parameters as { properties: Record<string, { enum?: string[] }> })
        .properties;
      if (names.length > 1) expect(props.action?.enum).toEqual(names);
      for (const name of names) {
        expect(resolveWriteAction(tool, { action: name })).toBe(tool.actions[name]);
      }
      expect(() => resolveWriteAction(tool, { action: "khong_co" })).toThrow(/action phải là/);
    }
    // Công cụ một action: bỏ trống action được.
    const transfer = writeTools.find((t) => t.name === "propose_transfer")!;
    expect(resolveWriteAction(transfer, {}).proposalKind).toBe("createTransfer");
    const tx = writeTools.find((t) => t.name === "propose_transaction")!;
    expect(() => resolveWriteAction(tx, {})).toThrow(/action phải là/);
  });

  it("chặn hồi quy kích thước: định nghĩa công cụ + lời dặn hệ thống (dữ liệu cỡ production)", () => {
    const ctx = bigContext();
    const tools = JSON.stringify(toolDefinitions(ALL_TOOLS));
    const system = buildSystemPrompt(ctx);
    // Đo bằng tokenizer Qwen (đợt 3, thêm get_advice + apply_plan): tools 7.396 ký tự ≈ 1.816
    // token; system (fixture) ≈ 534 token; tổng ≈ 2.350 (mục tiêu 2.100–2.400).
    // Parity UX #14 + D25b/D29 (kế hoạch tháng, nhật ký AI, tự động, chuyển hũ): tools ≈ 2.680
    // token; system ≈ 523 token; tổng ≈ 3.200 (trần thống nhất ~3.300).
    // Vay & nợ (D27: propose_loan, lookup loans), rút gọn mô tả khác: tools ≈ 2.776 token, tổng ≈ 3.299.
    // Kiểm thật: phân biệt month_plan (dự chi tối đa trong tháng) với plan_item (có ngày): lời dặn
    // ≈ 549, tools ≈ 2.761, tổng ≈ 3.310.
    // Kỳ của month_plan (anchor this/next): tools ≈ 2.754, tổng ≈ 3.303.
    // D35 (get_advice mode=saving: rate, monthly, start), bỏ 5 form máy tính lãi (D33): +~120 ký tự.
    // D61 (propose_remit, lịch định kỳ paid/auto_record/change_amount, 7 loại lookup, 7 form): +~1.000 ký tự.
    expect(tools.length).toBeLessThanOrEqual(12_500);
    // Thêm dòng "nêu nguồn tiết kiệm theo savingsSources": system (fixture) ≈ 576 token, tổng ≈ 2.392.
    // D64: hai dòng về tiền vào/ra và Tiết kiệm tự do: +~340 ký tự.
    expect(system.length).toBeLessThanOrEqual(2_700);
    // Không còn UUID trong lời dặn: dùng mã ngắn.
    expect(system).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(system).toContain("c15 Danh mục số 15");
    // Phần cố định mỗi request (ước tính bảo thủ, gồm khuôn chat) dưới ~3.500 token.
    const fixed = estimateRequestTokens(
      [{ role: "system", content: system }],
      toolDefinitions(ALL_TOOLS),
    );
    // D35: get_advice mode=saving thêm ~20 token.
    expect(fixed).toBeLessThanOrEqual(5_250);
  });

  it("mã ngắn a1/c1/g1 ↔ id thật; nhận cả id và tên", () => {
    const ctx = bigContext();
    const cat = ctx.categories[2]!;
    expect(refAlias(ctx, "category", cat.id)).toBe("c3");
    expect(findCategory(ctx, "c3")).toBe(cat);
    expect(findCategory(ctx, "C3")).toBe(cat);
    expect(findCategory(ctx, cat.id)).toBe(cat);
    expect(findCategory(ctx, "danh mục số 3")).toBe(cat);
    expect(findCategory(ctx, "c99")).toBeUndefined();
    expect(findCategory(ctx, "")).toBeUndefined();
  });

  it("kết quả dài bị cắt (≤ 3.000 ký tự) kèm gợi ý lọc hẹp", () => {
    expect(MAX_TOOL_RESULT_CHARS).toBeLessThanOrEqual(3_000);
    const long = serializeToolResult({ s: "x".repeat(MAX_TOOL_RESULT_CHARS * 2) });
    expect(long.length).toBeLessThan(MAX_TOOL_RESULT_CHARS + 150);
    expect(long).toContain("đã cắt bớt");
    expect(serializeToolResult(undefined)).toBe("null");
  });

  it("bộ lọc thời gian dạng chuỗi gọn; sai thì bỏ (dùng kỳ mặc định)", () => {
    const today = "2026-12-14";
    expect(parsePeriod("month", today)).toEqual({ kind: "month", anchor: today });
    expect(parsePeriod("payPeriod", today)).toEqual({ kind: "payPeriod", anchor: today });
    expect(parsePeriod("month@2026-11-01", today)).toEqual({ kind: "month", anchor: "2026-11-01" });
    expect(parsePeriod("2026-11", today)).toEqual({ kind: "month", anchor: "2026-11-01" });
    expect(parsePeriod("2026-11-01..2026-11-30", today)).toEqual({
      kind: "custom",
      start: "2026-11-01",
      endExclusive: "2026-12-01",
    });
    expect(parsePeriod({ kind: "month", anchor: "2026-12-01" }, today)).toEqual({
      kind: "month",
      anchor: "2026-12-01",
    });
    expect(parsePeriod({ kind: "month", anchor: "12/2026" }, today)).toBeUndefined();
    expect(parsePeriod("tháng này", today)).toBeUndefined();
    // Bí danh tương đối model hay tự đặt (Workers AI gửi "this_month").
    expect(parsePeriod("this_month", today)).toEqual({ kind: "month", anchor: today });
    expect(parsePeriod("last_month", today)).toEqual({ kind: "month", anchor: "2026-11-14" });
    expect(parsePeriod("last month", "2026-03-31")).toEqual({
      kind: "month",
      anchor: "2026-02-28",
    });
    expect(parsePeriod("previous_week", today)).toEqual({ kind: "week", anchor: "2026-12-07" });
    expect(parsePeriod("last_year", today)).toEqual({ kind: "year", anchor: "2025-12-14" });
    expect(parsePeriod("this_pay_period", today)).toEqual({ kind: "payPeriod", anchor: today });
    expect(parsePeriod("last_quarter", "2026-01-15")).toEqual({
      kind: "quarter",
      anchor: "2025-10-15",
    });
    expect(parsePeriod("2026-11-30..2026-11-01", today)).toBeUndefined();
  });

  it("tổng hợp giao dịch: chi = chi − hoàn, theo danh mục/tài khoản, khoản lớn nhất", () => {
    const acc = { id: "a", name: "Tiền mặt", type: "cash" as const, archived: false };
    const cat = (name: string) => ({
      id: name,
      name,
      kind: "expense" as const,
      spendingGroup: null,
      archived: false,
    });
    const row = (
      id: string,
      type: TransactionRowVM["type"],
      amount: number,
      splits: [string, number][],
    ) =>
      ({
        id,
        type,
        date: "2026-12-01",
        amount,
        account: acc,
        toAccount: null,
        merchant: null,
        note: null,
        splits: splits.map(([c, a], i) => ({
          id: `${id}-${i}`,
          category: cat(c),
          amount: a,
          note: null,
        })),
        fee: null,
        inClosedPeriod: false,
      }) as unknown as TransactionRowVM;
    const s = summarizeTransactions([
      row("t1", "expense", 1_000, [
        ["Ăn ngoài", 600],
        ["Siêu thị", 400],
      ]),
      row("t2", "expense", 300, [["Ăn ngoài", 300]]),
      row("t3", "refund", 100, [["Siêu thị", 100]]),
      row("t4", "income", 5_000, [["Lương", 5_000]]),
      row("t5", "transfer", 200, []),
    ]);
    expect(s).toMatchObject({ count: 5, income: 5_000, spending: 1_200, transfers: 1 });
    expect(s.byCategory).toEqual([
      { category: "Ăn ngoài", total: 900, count: 2 },
      { category: "Siêu thị", total: 300, count: 2 },
    ]);
    expect(s.byAccount).toEqual([{ account: "Tiền mặt", total: 1_200, count: 3 }]);
    expect(s.top.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(s.top[0]).not.toHaveProperty("closedPeriod");
  });
});

describe("D24a: ngân sách token", () => {
  const sys: ChatMessage = { role: "system", content: "s".repeat(1_000) };
  const user = (n: number): ChatMessage => ({
    role: "user",
    content: `câu ${n} ` + "u".repeat(2_000),
  });
  const assistant = (n: number): ChatMessage => ({
    role: "assistant",
    content: `đáp ${n} ` + "a".repeat(2_000),
  });

  it("vừa ngân sách thì giữ nguyên", () => {
    const messages = [sys, user(1)];
    const fitted = fitToBudget(messages, undefined, 6_000);
    expect(fitted.messages).toEqual(messages);
    expect(fitted.droppedHistory).toBe(0);
  });

  it("bỏ lịch sử cũ nhất trước, giữ lời dặn và tin người dùng cuối; không sửa mảng gốc", () => {
    const messages = [sys, user(1), assistant(1), user(2), assistant(2), user(3)];
    const copy = structuredClone(messages);
    const budget = estimateRequestTokens([sys, assistant(2), user(3)]) + 5;
    const fitted = fitToBudget(messages, undefined, budget);
    expect(fitted.messages[0]).toBe(sys);
    expect(fitted.messages.at(-1)).toEqual(user(3));
    expect(fitted.droppedHistory).toBe(3);
    expect(fitted.estimate).toBeLessThanOrEqual(budget);
    expect(messages).toEqual(copy);
  });

  it("rồi rút gọn kết quả công cụ của vòng trước, sau đó vòng mới nhất; vẫn vượt thì báo lỗi", () => {
    const call = (id: string): ChatMessage => ({
      role: "assistant",
      content: null,
      tool_calls: [{ id, type: "function", function: { name: "x", arguments: "{}" } }],
    });
    const result = (id: string): ChatMessage => ({
      role: "tool",
      tool_call_id: id,
      content: "r".repeat(3_500),
    });
    const messages = [sys, user(1), call("c1"), result("c1"), call("c2"), result("c2")];
    const onlyOld = fitToBudget(messages, undefined, estimateRequestTokens(messages) - 500);
    const contents = onlyOld.messages.map((m) => (m.role === "tool" ? m.content.length : 0));
    expect(contents[3]).toBeLessThan(500);
    expect(contents[5]).toBe(3_500);

    const both = fitToBudget(messages, undefined, estimateRequestTokens(messages) - 1_500);
    const lastTool = both.messages[5];
    expect(lastTool?.role === "tool" && lastTool.content).toContain("đã rút gọn");

    expect(() => fitToBudget(messages, undefined, 500)).toThrow(TokenBudgetError);
  });

  it("ảnh tính theo số điểm ảnh (đọc kích thước JPEG/PNG từ data URL)", () => {
    // PNG 1280×960: chữ ký + IHDR.
    const png = Buffer.alloc(33);
    png.writeUInt32BE(0x89504e47, 0);
    png.writeUInt32BE(1280, 16);
    png.writeUInt32BE(960, 20);
    const pngUrl = `data:image/png;base64,${png.toString("base64")}`;
    expect(imageDimensions(pngUrl)).toEqual({ width: 1280, height: 960 });
    // JPEG: SOI, APP0 (độ dài 16), SOF0 (cao 1600, rộng 1200).
    const jpeg = Buffer.from([
      0xff,
      0xd8,
      0xff,
      0xe0,
      0x00,
      0x10,
      ...Array(14).fill(0),
      0xff,
      0xc0,
      0x00,
      0x11,
      0x08,
      0x06,
      0x40,
      0x04,
      0xb0,
      0x03,
      0,
      0,
      0,
      0,
      0,
      0,
    ]);
    const jpegUrl = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
    expect(imageDimensions(jpegUrl)).toEqual({ width: 1200, height: 1600 });
    // 1200×1600 đo được ~2.050 token ở Groq: ước tính phải ≥ số đo.
    expect(imageTokens(jpegUrl)).toBeGreaterThanOrEqual(2_050);
    expect(imageTokens(pngUrl)).toBeLessThan(imageTokens(jpegUrl));
    expect(imageDimensions("data:image/webp;base64,AAAA")).toBeNull();
  });
});

describe("D24a: đọc hóa đơn (parse khoan dung)", () => {
  it("JSON trong rào ```json hoặc kèm chữ thừa; số dạng chuỗi có ký hiệu tiền", () => {
    const raw =
      'Đây là kết quả:\n```json\n{"merchant":"Lawson","date":"2026-12-12","total":"¥1,280",' +
      '"tax":95,"items":[{"name":"Bento","amount":880},{"name":"Trà","price":"400"}]}\n```';
    const data = parseReceipt(raw);
    expect(data).toMatchObject({
      merchant: "Lawson",
      date: "2026-12-12",
      total: 1_280,
      tax: 95,
      items: [
        { name: "Bento", amount: 880 },
        { name: "Trà", amount: 400 },
      ],
    });
    const text = receiptToText(data!);
    expect(text).toContain("cửa hàng Lawson");
    expect(text).toContain("tổng đã trả 1280");
    expect(text).toContain("- Bento: 880");
  });

  it("không có JSON dùng được → null (dùng văn bản thô)", () => {
    expect(parseReceipt("Mình không đọc được ảnh")).toBeNull();
    expect(parseReceipt("{không phải json}")).toBeNull();
    expect(parseReceipt('{"foo":1}')).toBeNull();
  });
});

describe("D24: input của askAssistant", () => {
  const user = { role: "user" as const, content: "hi" };
  it("ảnh chỉ nhận data URL JPEG/PNG/WebP", () => {
    expect(askAssistantInputSchema.safeParse({ messages: [user] }).success).toBe(true);
    expect(
      askAssistantInputSchema.safeParse({
        messages: [user],
        image: "data:image/png;base64,iVBORw0KGgo=",
      }).success,
    ).toBe(true);
    for (const image of [
      "https://example.com/a.jpg",
      "data:image/svg+xml;base64,PHN2Zz4=",
      "data:text/html;base64,PGI+",
    ]) {
      expect(askAssistantInputSchema.safeParse({ messages: [user], image }).success).toBe(false);
    }
  });
  it("tin cuối phải của người dùng; giới hạn lịch sử", () => {
    expect(
      askAssistantInputSchema.safeParse({ messages: [user, { role: "assistant", content: "x" }] })
        .success,
    ).toBe(false);
    expect(
      askAssistantInputSchema.safeParse({ messages: Array.from({ length: 31 }, () => user) })
        .success,
    ).toBe(false);
  });
});

describe("thu nhỏ ảnh hóa đơn", () => {
  it("giữ tỷ lệ, không phóng to", () => {
    expect(scaledSize(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(scaledSize(1000, 3000, 1600)).toEqual({ width: 533, height: 1600 });
    expect(scaledSize(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });
  it("D24a: giới hạn theo tổng điểm ảnh, hóa đơn dài vẫn giữ bề ngang", () => {
    expect(scaledSize(4000, 3000, RECEIPT_MAX_SIDE, RECEIPT_MAX_PIXELS)).toEqual({
      width: 1280,
      height: 960,
    });
    const tall = scaledSize(1000, 3000, RECEIPT_MAX_SIDE, RECEIPT_MAX_PIXELS);
    expect(tall.width * tall.height).toBeLessThanOrEqual(RECEIPT_MAX_PIXELS * 1.01);
    expect(tall.width).toBeGreaterThan(600);
    expect(tall.height).toBeLessThanOrEqual(RECEIPT_MAX_SIDE);
  });
});

describe("D24a: maxDuration của trang trợ lý", () => {
  it("khớp ASSISTANT_MAX_DURATION_SECONDS (route segment config phải là số literal)", () => {
    const page = readFileSync(join(process.cwd(), "src/app/(app)/tro-ly/page.tsx"), "utf8");
    expect(page).toContain(`export const maxDuration = ${ASSISTANT_MAX_DURATION_SECONDS};`);
  });
});

describe("D24a đợt 2: hóa đơn một lượt gọi (phần tất định)", () => {
  function ctx(): AssistantContext {
    return {
      today: "2026-12-14",
      currency: "JPY",
      moneyEpoch: 0,
      accounts: [
        { id: "acc_bank", name: "Ngân hàng", type: "bank", archived: false },
        { id: "acc_cash", name: "Tiền mặt", type: "cash", archived: false },
        { id: "acc_card", name: "Thẻ", type: "credit_card", archived: false },
      ],
      categories: [
        {
          id: "cat_g",
          name: "Siêu thị",
          kind: "expense",
          spendingGroup: "essential",
          archived: false,
        },
        {
          id: "cat_s",
          name: "Mua sắm",
          kind: "expense",
          spendingGroup: "flexible",
          archived: false,
        },
        { id: "cat_i", name: "Thu nhập", kind: "income", spendingGroup: null, archived: false },
      ],
      goals: [],
    };
  }
  const base = (over: Partial<ReceiptData> = {}): ReceiptData => ({
    merchant: "Siêu thị gần nhà",
    date: "2026-12-12",
    total: 5_117,
    tax: 379,
    discount: null,
    fee: null,
    payment: null,
    cashGiven: 10_000,
    change: 4_883,
    accountRef: null,
    items: [
      { name: "Rau cải", amount: 198, categoryRef: "c1" },
      { name: "Trứng 10 quả", amount: 268, categoryRef: "c1" },
      { name: "Sữa tươi 1L", amount: 238, categoryRef: "c1" },
      { name: "Thịt gà 400g", amount: 598, categoryRef: "c1" },
      { name: "Gạo 5kg", amount: 2_480, categoryRef: "c1" },
      { name: "Nước rửa chén", amount: 328, categoryRef: "c2" },
      { name: "Bánh mì", amount: 178, categoryRef: "c1" },
      { name: "Táo x3", amount: 450, categoryRef: "c1" },
    ],
    ...over,
  });

  it("largest-remainder: tổng đúng bằng total, phần dư cho phần lẻ lớn nhất", () => {
    expect(allocateLargestRemainder(5_117, [4_410, 328])).toEqual([4_763, 354]);
    expect(allocateLargestRemainder(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateLargestRemainder(10, [5, 5])).toEqual([5, 5]);
    const big = allocateLargestRemainder(9_999_999_999, [123_456_789, 987_654_321, 5]);
    expect(big.reduce((a, b) => a + b, 0)).toBe(9_999_999_999);
    expect(() => allocateLargestRemainder(10, [1, 0])).toThrow();
  });

  it("ca mẫu: thuế 8% chia theo tỷ lệ, có tiền thối → tài khoản tiền mặt", async () => {
    const plan = await planReceipt(base(), ctx());
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.proposal.kind).toBe("createTransaction");
    expect(plan.proposal.input).toMatchObject({
      type: "expense",
      accountId: "acc_cash",
      amount: 5_117,
      date: "2026-12-12",
      splits: [
        { categoryId: "cat_g", amount: 4_763 },
        { categoryId: "cat_s", amount: 354, note: "Nước rửa chén" },
      ],
    });
    expect(plan.message).toContain("tổng đã trả ¥5.117 (thuế ¥379)");
    expect(plan.message).toContain(
      "Ghi chi từ Tiền mặt, chia 2 dòng danh mục (đã chia thuế/giảm giá/phí theo tỷ lệ).",
    );
    // UX #32: các dòng danh mục chỉ ở trên thẻ, lời trợ lý không lặp lại.
    expect(plan.message).not.toContain("• Mua sắm");
    expect(plan.message).not.toContain("Giả định");
  });

  it("thuế đã gồm trong giá món, giảm giá, phí: đều giải thích được", async () => {
    const inclusive = await planReceipt(base({ total: 4_738, change: 5_262 }), ctx());
    expect(inclusive.ok).toBe(true);
    const discounted = await planReceipt(
      base({ total: 4_917, discount: 200, cashGiven: null, change: null }),
      ctx(),
    );
    expect(discounted.ok).toBe(true);
    // Lệch 1 do làm tròn thuế vẫn chấp nhận.
    expect(
      (await planReceipt(base({ total: 5_118, cashGiven: null, change: null }), ctx())).ok,
    ).toBe(true);
  });

  it("tổng lệch không giải thích được, tiền thối lệch, JSON thiếu → không đề xuất, nêu lý do", async () => {
    const off = await planReceipt(base({ total: 6_000, cashGiven: null, change: null }), ctx());
    expect(off).toMatchObject({ ok: false });
    expect(!off.ok && off.reasons[0]).toContain("tổng các món ¥4.738 khác tổng đã trả ¥6.000");
    const change = await planReceipt(base({ change: 4_000 }), ctx());
    expect(!change.ok && change.reasons.join()).toContain("tiền thối");
    expect(await planReceipt(base({ total: null }), ctx())).toMatchObject({ ok: false });
    expect(await planReceipt(base({ items: [] }), ctx())).toMatchObject({ ok: false });
    const noCategory = base({
      total: 4_738,
      cashGiven: null,
      change: null,
      items: base().items.map((it) => ({ ...it, categoryRef: "c3" })), // c3 là danh mục thu
    });
    expect(await planReceipt(noCategory, ctx())).toMatchObject({ ok: false });
  });

  it("món chưa rõ danh mục, thiếu ngày, không rõ cách trả → giả định nói rõ", async () => {
    const data = base({
      date: null,
      cashGiven: null,
      change: null,
      items: base().items.map((it, i) => (i === 0 ? { ...it, categoryRef: null } : it)),
    });
    const plan = await planReceipt(data, ctx());
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.proposal.input).toMatchObject({ date: "2026-12-14", accountId: "acc_cash" });
    expect(plan.message).toContain("Chưa rõ danh mục của Rau cải nên mình xếp vào Siêu thị.");
    expect(plan.message).toContain("Không đọc được ngày");
    expect(plan.message).toContain("không ghi rõ cách trả nên mình chọn tài khoản Tiền mặt");
  });

  it("thẻ → tài khoản thẻ; accountRef người dùng nói được ưu tiên khi không có tiền mặt", async () => {
    const card = await planReceipt(base({ cashGiven: null, change: null, payment: "card" }), ctx());
    expect(card.ok && card.proposal.input.accountId).toBe("acc_card");
    const named = await planReceipt(
      base({ cashGiven: null, change: null, accountRef: "a1" }),
      ctx(),
    );
    expect(named.ok && named.proposal.input.accountId).toBe("acc_bank");
  });

  it("lời dặn đọc ảnh có danh mục chi và tài khoản bằng mã ngắn, không có danh mục thu", () => {
    const prompt = buildReceiptPrompt(ctx());
    expect(prompt).toContain("c1 Siêu thị; c2 Mua sắm");
    expect(prompt).not.toContain("Thu nhập");
    expect(prompt).toContain("a2 Tiền mặt (cash)");
    expect(prompt).toContain("năm 2026");
  });

  it("parse trường mới: cách trả, tiền đưa/thối, mã danh mục; giảm giá lấy trị tuyệt đối", () => {
    const data = parseReceipt(
      '{"total":"5,117","payment":"CASH","cashGiven":"¥10,000","change":4883,"discount":-200,' +
        '"items":[{"name":"Gạo","amount":2480,"categoryRef":"c1"}]}',
    );
    expect(data).toMatchObject({
      total: 5_117,
      payment: "cash",
      cashGiven: 10_000,
      change: 4_883,
      discount: 200,
      items: [{ name: "Gạo", amount: 2_480, categoryRef: "c1" }],
    });
    expect(receiptToText(data!)).toContain("- Gạo: 2480 [c1]");
  });
});

describe("D24a đợt 2: chuẩn hóa tiền trong câu trả lời", () => {
  it("dấu phẩy ngăn nghìn → dấu chấm (JPY, VND, số trần)", () => {
    expect(normalizeMoneyText("Bạn đã chi ¥36,000 cho ăn uống.")).toBe(
      "Bạn đã chi ¥36.000 cho ăn uống.",
    );
    expect(normalizeMoneyText("Còn 1,234,567 ₫ và 36,000đ")).toBe("Còn 1.234.567 ₫ và 36.000đ");
    expect(normalizeMoneyText("−¥4,000, rồi ¥500")).toBe("−¥4.000, rồi ¥500");
  });
  it("không đụng code block, ngày tháng, số thập phân", () => {
    const code = "Xem `amount: 36,000` và\n```\n1,000,000\n```";
    expect(normalizeMoneyText(code)).toBe(code);
    expect(normalizeMoneyText("Ngày 2026-12-12, 12/12/2026")).toBe("Ngày 2026-12-12, 12/12/2026");
    expect(normalizeMoneyText("Tăng 2,5% và 1,5 triệu; tỷ lệ 1,234.5")).toBe(
      "Tăng 2,5% và 1,5 triệu; tỷ lệ 1,234.5",
    );
    expect(normalizeMoneyText("¥36.000 giữ nguyên")).toBe("¥36.000 giữ nguyên");
  });
  it("câu trả lời mẫu khi chỉ tạo đề xuất", () => {
    // UX #32: một câu ngắn, không nhắc lại tiêu đề thẻ.
    expect(proposalsSummary(1)).toContain("đề xuất bên dưới");
    expect(proposalsSummary(2)).toContain("2 đề xuất bên dưới");
  });
});
