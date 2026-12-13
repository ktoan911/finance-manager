/**
 * Dữ liệu mẫu HƯ CẤU của Đợt 3 cho `pnpm db:seed --reset`: một hồ sơ nhập CSV, 3 quy tắc gợi ý danh mục,
 * 2 ngưỡng cảnh báo (danh mục + số dư thấp nhất dự kiến) và 1 bản đối soát. Chạy SAU `insertFixture`.
 * `deleteWave3Data` phải chạy TRƯỚC `insertFixture(reset)` vì tài khoản/danh mục bị các bảng này tham chiếu.
 */
import type { Db } from "@/db/create-client";
import * as w3 from "@/db/import-schema";
import { importMappingSchema } from "@/contracts/wave3/import";
import { computeReconciliation, saveReconciliationWrite } from "@/server/repo/reconciliation";
import { withWriteTransaction, type Executor } from "@/server/repo/executor";
import { FX, type Fixture } from "./build-fixture";

export const WAVE3_SEED = {
  profileName: "Sao kê ngân hàng (mẫu)",
  rules: ["Cửa hàng tiện lợi", "Đi tàu PASMO", "Siêu thị"],
  thresholds: 2,
} as const;

/** Xóa dữ liệu Đợt 3 theo thứ tự khóa ngoại (không đụng bảng auth hay dữ liệu Đợt 1). */
export async function deleteWave3Data(ex: Executor): Promise<void> {
  await ex.delete(w3.reconciliations);
  await ex.delete(w3.importRows);
  await ex.delete(w3.importBatches);
  await ex.delete(w3.importProfiles);
  await ex.delete(w3.alertEvents);
  await ex.delete(w3.alertThresholds);
  await ex.delete(w3.categoryRules);
}

export async function insertWave3Fixture(db: Db, fx: Fixture): Promise<void> {
  await withWriteTransaction(db, async (tx) => {
    const mapping = importMappingSchema.parse({
      version: 1,
      encoding: "shift_jis",
      delimiter: ",",
      hasHeader: true,
      headers: ["取引日", "摘要", "出金", "入金", "残高", "取引番号"],
      dateOrder: "ymd",
      dateColumn: 0,
      amount: { kind: "split", outColumn: 2, inColumn: 3 },
      descriptionColumn: 1,
      balanceColumn: 4,
      externalIdColumn: 5,
    });
    await tx.insert(w3.importProfiles).values({
      accountId: FX.accounts.bank,
      name: WAVE3_SEED.profileName,
      mapping: JSON.stringify(mapping),
    });

    await tx.insert(w3.categoryRules).values([
      {
        name: WAVE3_SEED.rules[0],
        matchType: "contains",
        pattern: "ローソン",
        categoryId: FX.categories.dining,
        priority: 0,
      },
      {
        name: WAVE3_SEED.rules[1],
        matchType: "startsWith",
        pattern: "PASMO",
        categoryId: FX.categories.train,
        priority: 1,
      },
      {
        name: WAVE3_SEED.rules[2],
        matchType: "regex",
        pattern: "^(スーパー|supermarket)",
        categoryId: FX.categories.groceries,
        priority: 2,
      },
    ]);

    await tx.insert(w3.alertThresholds).values([
      { scope: "category", categoryId: FX.categories.dining, thresholdType: "percent", value: 80 },
      { scope: "cashflow", categoryId: null, thresholdType: "amount", value: 100_000 },
    ]);

    // Đối soát kỳ trước trên tài khoản ngân hàng: số sao kê = số dư sổ nên "Đã đối soát".
    const prev = fx.periods.previous;
    const q = { accountId: FX.accounts.bank, start: prev.start, endExclusive: prev.endExclusive };
    const core = await computeReconciliation(tx, q, fx.today);
    await saveReconciliationWrite(
      tx,
      {
        moneyEpoch: 0,
        ...q,
        idempotencyKey: "00000000-0000-4000-8000-0000000000c1",
        statementBalance: core.bookBalance,
        bookFingerprint: core.bookFingerprint,
        note: "Đối soát mẫu",
      },
      fx.today,
    );
  });
}
