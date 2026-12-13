/**
 * Kiểm định độc lập vòng 1b (docs/reviews/w1-foundation.md): tái hiện lỗi nền móng.
 * `it.fails` = đang lỗi; thân test viết theo hành vi MONG ĐỢI. Sửa xong → đổi thành `it`.
 */
import { afterEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import {
  createAccountInputSchema,
  createCategoryInputSchema,
  localDateSchema,
  resolveTimeFilter,
  timeFilterFromSearchParams,
  updatePlannedItemInputSchema,
} from "@/contracts";
import { addDays, isLocalDate, payPeriodContaining } from "@/domain/dates";
import { allocateByWeights, parseYenInput, yen } from "@/domain/money";
import { buildFixture, FX } from "@/fixtures";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

describe("FND-1: URL ?anchor/?to ở mép năm 9999 làm sập trang (ném lỗi chưa bắt)", () => {
  const fallback = { kind: "payPeriod" as const, anchor: "2026-12-13" as const };
  it("FND-1: range=year&anchor=9999-12-31 đọc rồi resolve không ném lỗi", () => {
    expect(() =>
      resolveTimeFilter(
        timeFilterFromSearchParams(new URLSearchParams("range=year&anchor=9999-12-31"), fallback),
        { payDay: 25 },
      ),
    ).not.toThrow();
  });
  it("FND-1: range=custom&from=9999-12-01&to=9999-12-31 không ném lỗi", () => {
    expect(() =>
      timeFilterFromSearchParams(
        new URLSearchParams("range=custom&from=9999-12-01&to=9999-12-31"),
        fallback,
      ),
    ).not.toThrow();
  });
  it("FND-1: payPeriodContaining('9999-12-28', 25) từ chối đầu vào bằng lỗi có kiểu, không tràn ngày", () => {
    // 9999 nằm ngoài khoảng năm hợp lệ: hàm thuần từ chối rõ ràng; URL/Zod chặn trước nên trang không 500.
    expect(() => payPeriodContaining("9999-12-28", 25)).toThrow(/Ngày không hợp lệ/);
  });
  it("FND-1: mép khoảng nghiệp vụ (2100-12-31) vẫn tính được kỳ/năm, không tràn", () => {
    const fb = { kind: "payPeriod" as const, anchor: "2026-12-13" as const };
    const f = timeFilterFromSearchParams(new URLSearchParams("range=year&anchor=2100-12-31"), fb);
    expect(() => resolveTimeFilter(f, { payDay: 25 })).not.toThrow();
    const c = timeFilterFromSearchParams(
      new URLSearchParams("range=custom&from=2100-12-01&to=2100-12-31"),
      fb,
    );
    expect(c.kind).toBe("custom");
  });
  it("FND-1: ngày ngoài 2000–2100 trong URL rơi về mặc định", () => {
    const fb = { kind: "payPeriod" as const, anchor: "2026-12-13" as const };
    expect(
      timeFilterFromSearchParams(new URLSearchParams("range=year&anchor=9999-12-31"), fb),
    ).toEqual({ kind: "year", anchor: "2026-12-13" });
    expect(
      timeFilterFromSearchParams(
        new URLSearchParams("range=custom&from=1999-12-01&to=2000-01-05"),
        fb,
      ),
    ).toEqual(fb);
  });
});

describe("FND-2: năm 0001–0099 bị Date.UTC hiểu thành 1901–1999", () => {
  it("năm 0050 bị từ chối ở cả Zod lẫn isLocalDate", () => {
    expect(localDateSchema.safeParse("0050-01-01").success).toBe(false);
    expect(isLocalDate("0050-01-01")).toBe(false);
  });
  it("FND-2: addDays('0050-01-01', 1) bị từ chối, không còn trả '1950-01-02'", () => {
    expect(() => addDays("0050-01-01", 1)).toThrow(/Ngày không hợp lệ/);
  });
  it("FND-2: payPeriodContaining('0050-03-10', 25) bị từ chối, không tính sang năm 1950", () => {
    expect(() => payPeriodContaining("0050-03-10", 25)).toThrow(/Ngày không hợp lệ/);
  });
  it("FND-2: localDateSchema từ chối năm ngoài phạm vi nghiệp vụ (ví dụ < 1900)", () => {
    expect(localDateSchema.safeParse("0050-01-01").success).toBe(false);
    expect(localDateSchema.safeParse("1999-12-31").success).toBe(false);
    expect(localDateSchema.safeParse("2101-01-01").success).toBe(false);
    expect(localDateSchema.safeParse("2000-01-01").success).toBe(true);
    expect(localDateSchema.safeParse("2100-12-31").success).toBe(true);
  });
});

describe("FND-3: mutation tạo bản ghi không có idempotencyKey (D5)", () => {
  it.fails("FND-3: createAccountInputSchema bắt buộc idempotencyKey", () => {
    const r = createAccountInputSchema.safeParse({
      name: "Tiền mặt",
      type: "cash",
      openingDate: "2026-12-01",
    });
    expect(r.success).toBe(false);
  });
  it.fails("FND-3: createCategoryInputSchema bắt buộc idempotencyKey", () => {
    const r = createCategoryInputSchema.safeParse({
      name: "Ăn ngoài",
      kind: "expense",
      spendingGroup: "flexible",
    });
    expect(r.success).toBe(false);
  });
});

describe("FND-4: updatePlannedItem cho phép khoản chi 'confirmed' (create thì chặn)", () => {
  it.fails(
    "FND-4: direction=out + confirmed=true bị từ chối ở Zod (không để DB CHECK ném lỗi)",
    () => {
      const r = updatePlannedItemInputSchema.safeParse({
        id: "pl_1",
        direction: "out",
        confirmed: true,
      });
      expect(r.success).toBe(false);
    },
  );
});

describe("FND-5: allocateByWeights dồn phần dư vào phần tử cuối kể cả khi trọng số = 0", () => {
  it("FND-5: phần có trọng số 0 nhận 0", () => {
    // 50/50/0 của ¥5: phần thứ ba (0%) không được nhận ¥1.
    expect(allocateByWeights(yen(5), [1, 1, 0])).toEqual([2, 3, 0]);
  });
});

describe("FND-6: parseYenInput nhận chuỗi hai dấu '+-5'", () => {
  it("FND-6: '+-5' và '+¥-5' không hợp lệ", () => {
    expect(parseYenInput("+-5", { allowNegative: true }).ok).toBe(false);
    expect(parseYenInput("+¥-5", { allowNegative: true }).ok).toBe(false);
  });
});

describe("FND-7: seed --reset hỏng khi DB có movement reversal (FK RESTRICT tự tham chiếu)", () => {
  let t: TestDb | undefined;
  afterEach(() => t?.cleanup());

  it.fails(
    "FND-7: insertFixture({ reset: true }) chạy được sau khi đã đảo một movement",
    async () => {
      t = await createTestDb();
      const fx = buildFixture("2026-12-13");
      await insertFixture(t.db, fx);
      const original = fx.budgetMovements.find((m) => m.id === FX.movements.transferA)!;
      // Dùng app một thời gian: đảo một movement (D6).
      await t.db.insert(s.budgetMovements).values({
        ...original,
        id: "mv_reversal_1",
        kind: "reversal",
        idempotencyKey: "00000000-0000-4000-8000-0000000000f1",
        reversesMovementId: original.id,
      });
      await insertFixture(t.db, fx, { reset: true });
      expect(await t.db.select().from(s.budgetMovements)).toHaveLength(fx.budgetMovements.length);
    },
  );
});
