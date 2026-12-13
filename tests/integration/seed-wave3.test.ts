import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as w3 from "@/db/import-schema";
import { buildFixture } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { deleteWave3Data, insertWave3Fixture } from "@/fixtures/seed-wave3";
import { withWriteTransaction } from "@/server/repo/executor";
import { computeReconciliation } from "@/server/repo/reconciliation";
import { createTestDb, type TestDb } from "../support/test-db";

const TODAY = "2026-12-13";
let t: TestDb;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t?.cleanup());

describe("seed Đợt 3", () => {
  it("nạp hồ sơ nhập, 3 quy tắc, 2 ngưỡng, 1 đối soát nhất quán với sổ", async () => {
    const fx = buildFixture(TODAY);
    await insertFixture(t.db, fx);
    await insertWave3Fixture(t.db, fx);
    expect(await t.db.select().from(w3.importProfiles)).toHaveLength(1);
    const rules = await t.db.select().from(w3.categoryRules);
    expect(rules.map((r) => r.priority).sort()).toEqual([0, 1, 2]);
    expect(await t.db.select().from(w3.alertThresholds)).toHaveLength(2);
    const rec = await t.db.select().from(w3.reconciliations);
    expect(rec).toHaveLength(1);
    expect(rec[0]).toMatchObject({ status: "reconciled", difference: 0, source: "manual" });
    const core = await computeReconciliation(
      t.db as never,
      { accountId: rec[0]!.accountId, start: rec[0]!.start, endExclusive: rec[0]!.endExclusive },
      TODAY,
    );
    expect(core.bookFingerprint).toBe(rec[0]!.bookFingerprint);
  });

  it("--reset: xóa Đợt 3 rồi nạp lại không vi phạm khóa ngoại", async () => {
    const fx = buildFixture(TODAY);
    await insertFixture(t.db, fx);
    await insertWave3Fixture(t.db, fx);
    await withWriteTransaction(t.db, deleteWave3Data);
    await insertFixture(t.db, fx, { reset: true });
    await insertWave3Fixture(t.db, fx);
    expect(await t.db.select().from(w3.categoryRules)).toHaveLength(3);
    // D16.3: reset dùng wipeBusinessData chung nên xóa được cả Đợt 3 mà không cần deleteWave3Data trước.
    await insertFixture(t.db, fx, { reset: true });
    expect(await t.db.select().from(w3.categoryRules)).toHaveLength(0);
  });
});
