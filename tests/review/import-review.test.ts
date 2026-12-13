/**
 * Kiểm định vòng 4: backend Đợt 3A (docs/reviews/w3-import.md). `it.fails` = đang lỗi.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { parseDateCell, reconcile, ruleMatches, validateRegexPattern } from "@/domain/import";
import { MAX_IMPORT_FILE_BYTES } from "@/contracts/wave3/import";
import { createTestDb, type TestDb } from "../support/test-db";
import { b64, insertBlankAccount } from "../support/w3-backend";

const state = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  return {
    requireOwner: vi.fn(async () => session),
    requireOwnerForAction: vi.fn(async () => ({ ok: true, session })),
    requireOwnerForRoute: vi.fn(),
  };
});
import * as importActions from "@/server/actions/import";

const ACC = "acc_t";
let t: TestDb;
beforeEach(async () => {
  process.env.APP_FIXED_NOW = "2026-12-13T03:00:00Z";
  t = await createTestDb();
  state.db = t.db;
  await insertFixture(t.db, buildFixture("2026-12-13"));
  await insertBlankAccount(t.db);
});
afterEach(() => t?.cleanup());

describe("IMP-1: regex quy tắc chống ReDoS", () => {
  const SLOW = ["(a|a)*c", "((a+))+c", "(.|.)*c", "(?:a|a)*c"];
  it("IMP-1: các mẫu thảm họa bị validateRegexPattern từ chối", () => {
    for (const p of SLOW) expect(validateRegexPattern(p), p).not.toBeNull();
  });
  it("IMP-1: mẫu thảm họa không bao giờ chạy: ruleMatches trả false ngay (< 50 ms)", () => {
    for (const p of SLOW) {
      const t0 = performance.now();
      const hit = ruleMatches(
        { id: "r", enabled: true, matchType: "regex", pattern: p, categoryId: "c" },
        `${"a".repeat(40)}!`,
      );
      expect(hit).toBe(false);
      expect(performance.now() - t0).toBeLessThan(50);
    }
  });
});

describe("IMP-2: giới hạn kích thước tệp khớp với body của Vercel (4,5 MB)", () => {
  it("IMP-2: base64 của tệp tối đa + phần JSON còn dưới 4,5 MB; next.config đặt bodySizeLimit", () => {
    const cfg = readFileSync(join(process.cwd(), "next.config.ts"), "utf8");
    expect(cfg).toMatch(/bodySizeLimit/);
    expect(Math.ceil((MAX_IMPORT_FILE_BYTES * 4) / 3) + 64 * 1024).toBeLessThan(4.5 * 1024 * 1024);
  });
});

describe("IMP-3: đối soát với sao kê sắp mới-nhất-trước", () => {
  it("IMP-3: số dư sao kê của ngày là số dư SAU giao dịch cuối cùng trong ngày", () => {
    // Mở 1.000; trong ngày 01/12 chi 100 rồi chi 100 → cuối ngày 800. Tệp xếp mới nhất trước.
    const r = reconcile({
      from: "2026-12-01",
      to: "2026-12-01",
      ledgerOpening: 1000,
      ledger: [
        { id: "a", date: "2026-12-01", signedAmount: -100, externalId: null, description: "x" },
        { id: "b", date: "2026-12-01", signedAmount: -100, externalId: null, description: "y" },
      ],
      statement: [
        { line: 1, date: "2026-12-01", signedAmount: -100, balance: 800, description: "y" },
        { line: 2, date: "2026-12-01", signedAmount: -100, balance: 900, description: "x" },
      ],
    });
    expect(r.days[0]?.statementClosing).toBe(800);
    expect(r.days[0]?.status).toBe("match");
  });
});

describe("IMP-6: ngày ngoài D4b và niên hiệu", () => {
  it("IMP-6: ngày ngoài 2000–2100 và niên hiệu quá hạn bị từ chối", () => {
    for (const d of ["2150-01-01", "1950-06-01", "平成40年1月1日", "平成31年5月1日"]) {
      expect(parseDateCell(d).ok, d).toBe(false);
    }
  });
  it("đạt: 令和8年12月13日, R8.12.13, 令和元年5月1日", () => {
    expect(parseDateCell("令和8年12月13日")).toEqual({ ok: true, value: "2026-12-13" });
    expect(parseDateCell("R8.12.13")).toEqual({ ok: true, value: "2026-12-13" });
    expect(parseDateCell("令和元年5月1日")).toEqual({ ok: true, value: "2019-05-01" });
  });
});

describe("IMP-5: CSV bom và hiệu năng", () => {
  it("5.000 dòng: xem trước + xác nhận, đo thời gian và bộ nhớ", async () => {
    const lines = ["date,memo,out,in,balance,id"];
    for (let i = 0; i < 5000; i++) {
      const d = `2026-${String(1 + (i % 11)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`;
      lines.push(`${d},Cửa hàng ${i},${100 + i},,,X${i}`);
    }
    const bytes = new TextEncoder().encode(lines.join("\n"));
    const heap0 = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    const pv = await importActions.previewImport({
      accountId: ACC,
      fileName: "5000.csv",
      fileBase64: b64(bytes),
    });
    const tPreview = performance.now() - t0;
    if (!pv.ok) throw new Error(JSON.stringify(pv.error));
    const t1 = performance.now();
    const cm = await importActions.commitImport({
      moneyEpoch: 0,
      batchId: pv.data.batchId,
      idempotencyKey: pv.data.idempotencyKey,
      decisions: pv.data.rows.map((r) => ({
        line: r.line,
        decision: "import" as const,
        categoryId: FX.categories.dining,
      })),
    });
    const tCommit = performance.now() - t1;
    const heapMb = (process.memoryUsage().heapUsed - heap0) / 1024 / 1024;
    console.log(
      `[IMP perf] ${bytes.byteLength} byte, xem trước ${tPreview.toFixed(0)} ms, xác nhận ${tCommit.toFixed(0)} ms, heap +${heapMb.toFixed(0)} MB`,
    );
    expect(cm.ok).toBe(true);
    const n = (await t.db.select().from(s.transactions).where(eq(s.transactions.accountId, ACC)))
      .length;
    expect(n).toBe(5000);
  }, 120_000);

  it("CSV bom: 2,5 triệu dòng '1' (5 MB) bị từ chối nhưng phải phân tích hết trước", async () => {
    const bytes = new TextEncoder().encode("1\n".repeat(2_500_000));
    const t0 = performance.now();
    const r = await importActions.previewImport({
      accountId: ACC,
      fileName: "bom.csv",
      fileBase64: b64(bytes),
    });
    console.log(`[IMP bom] ${(performance.now() - t0).toFixed(0)} ms, ok=${r.ok}`);
    expect(r.ok).toBe(false);
  }, 120_000);
});
