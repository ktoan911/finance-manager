/**
 * UX #13: nhập CSV gán danh mục hàng loạt. Lịch sử cửa hàng (tất định) chạy ở bước xem trước; chỉ
 * dòng còn trống mới gửi AI một lượt theo lô gọn (chat giả, không gọi API thật).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";
import { b64, csv } from "../support/w3-backend";
import type * as CloudflareModule from "@/server/ai/cloudflare";
import type * as ChatModule from "@/server/ai/chat";

const state = vi.hoisted(() => ({
  db: null as unknown as Db,
  requests: [] as ChatModule.ChatCompletionRequest[],
  reply: "" as string,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/env", () => ({
  getServerEnv: () => ({ CLOUDFLARE_ACCOUNT_ID: "acc", CLOUDFLARE_AI_API_TOKEN: "tok" }),
}));
vi.mock("@/server/ai/cloudflare", async (importOriginal) => {
  const actual = await importOriginal<typeof CloudflareModule>();
  return {
    ...actual,
    createCloudflareChat: vi.fn(() => async (request: ChatModule.ChatCompletionRequest) => {
      state.requests.push(structuredClone(request));
      return { content: state.reply, toolCalls: [], finishReason: "stop" };
    }),
  };
});
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  return {
    requireOwner: vi.fn(async () => session),
    requireOwnerForAction: vi.fn(async () => ({ ok: true, session })),
    requireOwnerForRoute: vi.fn(),
  };
});
import { suggestImportCategories } from "@/server/actions/assistant";
import * as importActions from "@/server/actions/import";
import { ruleCandidates } from "@/components/import/import-ai";

const TODAY = "2026-12-13";
let t: TestDb;
const prev = process.env.APP_FIXED_NOW;
beforeAll(() => {
  process.env.APP_FIXED_NOW = `${TODAY}T03:00:00Z`;
});
afterAll(() => {
  if (prev === undefined) delete process.env.APP_FIXED_NOW;
  else process.env.APP_FIXED_NOW = prev;
});
beforeEach(async () => {
  t = await createTestDb();
  state.db = t.db;
  state.requests = [];
  state.reply = "";
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

describe("UX #13: gán danh mục hàng loạt khi nhập CSV", () => {
  it("xem trước: cửa hàng đã quen được gợi ý theo lịch sử (khớp tên hoặc nội dung chứa tên)", async () => {
    const r = await importActions.previewImport({
      accountId: FX.accounts.bank,
      fileName: "a.csv",
      fileBase64: b64(
        csv(
          "2026-12-12,Siêu thị gần nhà,2500,,,H1",
          "2026-12-12,VISA CHỢ SÁNG SHIBUYA,800,,,H2",
          "2026-12-12,Tiệm lạ chưa từng mua,700,,,H3",
        ),
      ),
    });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const [exact, contains, unknown] = r.data.rows;
    expect(exact).toMatchObject({
      suggestedCategory: { id: FX.categories.groceries },
      suggestedBy: "history",
      suggestedByRule: null,
    });
    expect(contains?.suggestedCategory?.id).toBe(FX.categories.groceries);
    expect(contains?.suggestedBy).toBe("history");
    expect(unknown?.suggestedCategory).toBeNull();
    expect(unknown?.suggestedBy ?? null).toBeNull();
  });

  it("AI theo lô: chỉ gửi số dòng, tên và số tiền; nhận gợi ý hợp lệ, bỏ gợi ý sai loại", async () => {
    state.reply = JSON.stringify({
      items: [
        { line: 4, categoryRef: "Mua sắm" },
        { line: 5, categoryRef: "Thu nhập" }, // tiền ra nhưng danh mục thu → bỏ
        { line: 6, categoryRef: "c99" }, // mã không có → bỏ
        { line: 7, categoryRef: "Thu nhập" }, // tiền vào: nhận
        { line: 99, categoryRef: "Mua sắm" }, // dòng không gửi → bỏ
      ],
    });
    const res = await suggestImportCategories({
      rows: [
        { line: 4, description: "AMAZON MKTPLACE PMTS", amount: -3_200 },
        { line: 5, description: "Tiệm lạ", amount: -700 },
        { line: 6, description: "Không rõ", amount: -100 },
        { line: 7, description: "Hoàn tiền thưởng", amount: 5_000 },
      ],
    });
    expect(res).toEqual({
      ok: true,
      data: {
        suggestions: [
          { line: 4, categoryId: FX.categories.shopping },
          { line: 7, categoryId: FX.categories.income },
        ],
      },
    });
    expect(state.requests).toHaveLength(1);
    const req = state.requests[0]!;
    expect(req.tools).toBeUndefined();
    expect(req).toMatchObject({ reasoningEffort: "none", responseFormat: "json_object" });
    expect(req.messages[1]?.content).toBe(
      "dòng | tên | số tiền\n4 | AMAZON MKTPLACE PMTS | -3200\n5 | Tiệm lạ | -700\n6 | Không rõ | -100\n7 | Hoàn tiền thưởng | 5000",
    );
  });

  it("gợi ý tạo quy tắc chỉ từ gán mới (AI hoặc người dùng, gồm lịch sử), gộp theo tên", () => {
    expect(
      ruleCandidates([
        { description: "AMAZON MKTPLACE", categoryId: "c1", fromRule: false },
        { description: "amazon  mktplace", categoryId: "c1", fromRule: false },
        { description: "LAWSON", categoryId: "c2", fromRule: true },
        { description: "ab", categoryId: "c3", fromRule: false },
        { description: null, categoryId: "c3", fromRule: false },
        { description: "PayPay", categoryId: null, fromRule: false },
      ]),
    ).toEqual([{ description: "AMAZON MKTPLACE", categoryId: "c1" }]);
  });
});
