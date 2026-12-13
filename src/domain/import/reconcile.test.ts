import { describe, expect, it } from "vitest";
import {
  detectStatementOrder,
  reconcile,
  type LedgerEntry,
  type StatementEntry,
} from "./reconcile";

const L = (date: string, signedAmount: number, extra: Partial<LedgerEntry> = {}): LedgerEntry =>
  ({ date, signedAmount, ...extra }) as LedgerEntry;
const S = (
  line: number,
  date: string,
  signedAmount: number,
  balance: number | null,
  extra: Partial<StatementEntry> = {},
): StatementEntry => ({ line, date, signedAmount, balance, ...extra }) as StatementEntry;

describe("reconcile", () => {
  it("matches when ledger and statement agree day by day", () => {
    const r = reconcile({
      from: "2026-12-01",
      to: "2026-12-05",
      ledgerOpening: 100_000,
      ledger: [L("2026-12-01", 280_000), L("2026-12-03", -1_280)],
      statement: [S(2, "2026-12-01", 280_000, 380_000), S(3, "2026-12-03", -1_280, 378_720)],
    });
    expect(r.days.map((d) => d.date)).toEqual(["2026-12-01", "2026-12-03"]);
    expect(r.days[0]).toMatchObject({
      ledgerOpening: 100_000,
      inflow: 280_000,
      outflow: 0,
      ledgerClosing: 380_000,
      statementClosing: 380_000,
      difference: 0,
      status: "match",
    });
    expect(r.days[1]).toMatchObject({
      ledgerOpening: 380_000,
      outflow: 1_280,
      ledgerClosing: 378_720,
      difference: 0,
    });
    expect(r.reconciled).toBe(true);
    expect(r.differenceDays).toBe(0);
    expect(r.closingDifference).toBe(0);
  });

  it("shows the difference as ledger − statement and which line is missing from the ledger", () => {
    const r = reconcile({
      from: "2026-12-01",
      to: "2026-12-31",
      ledgerOpening: 90_000,
      ledger: [],
      statement: [S(2, "2026-12-13", -1_200, 88_800)],
      statementOpening: 90_000,
    });
    const d = r.days[0]!;
    expect(d.ledgerClosing).toBe(90_000);
    expect(d.statementClosing).toBe(88_800);
    expect(d.difference).toBe(1_200);
    expect(d.status).toBe("difference");
    expect(d.lines.missingInLedger.map((s) => s.line)).toEqual([2]);
    expect(r.differenceDays).toBe(1);
    expect(r.reconciled).toBe(false);
  });

  it("reports ledger-only lines and carries the statement balance forward on ledger-only days", () => {
    const r = reconcile({
      from: "2026-12-01",
      to: "2026-12-10",
      ledgerOpening: 1_000,
      ledger: [L("2026-12-01", -100), L("2026-12-04", -50)],
      statement: [S(2, "2026-12-01", -100, 900)],
    });
    expect(r.days[1]).toMatchObject({
      date: "2026-12-04",
      ledgerClosing: 850,
      statementClosing: 900,
      statementCarriedForward: true,
      difference: -50,
      status: "difference",
    });
    expect(r.days[1]?.lines.onlyInLedger).toHaveLength(1);
  });

  it("uses the last balance of the day in file order", () => {
    const r = reconcile({
      from: "2026-12-01",
      to: "2026-12-01",
      ledgerOpening: 1_000,
      ledger: [L("2026-12-01", -100), L("2026-12-01", -200)],
      statement: [S(5, "2026-12-01", -200, 700), S(4, "2026-12-01", -100, 900)],
    });
    expect(r.days[0]?.statementClosing).toBe(700);
    expect(r.days[0]?.difference).toBe(0);
  });

  it("marks days without any statement balance and never claims reconciled", () => {
    const r = reconcile({
      from: "2026-12-01",
      to: "2026-12-02",
      ledgerOpening: 0,
      ledger: [L("2026-12-01", 500)],
      statement: [S(2, "2026-12-01", 500, null)],
    });
    expect(r.days[0]).toMatchObject({
      status: "no_statement_balance",
      difference: null,
      statementClosing: null,
    });
    expect(r.reconciled).toBe(false);
    expect(r.closingDifference).toBeNull();
  });

  it("reports an opening balance difference", () => {
    const r = reconcile({
      from: "2026-12-01",
      to: "2026-12-01",
      ledgerOpening: 1_000,
      statementOpening: 1_500,
      ledger: [L("2026-12-01", -100)],
      statement: [S(2, "2026-12-01", -100, 1_400)],
    });
    expect(r.openingDifference).toBe(-500);
    expect(r.days[0]?.difference).toBe(-500);
    expect(r.reconciled).toBe(false);
  });

  it("matches lines by external id and flags differing amounts", () => {
    const r = reconcile({
      from: "2026-12-01",
      to: "2026-12-01",
      ledgerOpening: 0,
      ledger: [L("2026-12-01", -150, { externalId: "T1", id: "t1" })],
      statement: [S(2, "2026-12-01", -105, -105, { externalId: "T1" })],
    });
    const lines = r.days[0]!.lines;
    expect(lines.amountDiffers).toHaveLength(1);
    expect(lines.missingInLedger).toEqual([]);
    expect(lines.onlyInLedger).toEqual([]);
  });

  it("matches repeated identical amounts one-to-one", () => {
    const r = reconcile({
      from: "2026-12-05",
      to: "2026-12-05",
      ledgerOpening: 10_000,
      ledger: [L("2026-12-05", -1_500)],
      statement: [S(2, "2026-12-05", -1_500, 8_500), S(3, "2026-12-05", -1_500, 7_000)],
    });
    expect(r.days[0]?.lines.missingInLedger.map((s) => s.line)).toEqual([3]);
    expect(r.days[0]?.difference).toBe(1_500);
  });

  it("ignores entries outside the range and rejects an inverted range", () => {
    const r = reconcile({
      from: "2026-12-02",
      to: "2026-12-03",
      ledgerOpening: 0,
      ledger: [L("2026-12-01", 5), L("2026-12-04", 5)],
      statement: [],
    });
    expect(r.days).toEqual([]);
    expect(() =>
      reconcile({
        from: "2026-12-03",
        to: "2026-12-02",
        ledgerOpening: 0,
        ledger: [],
        statement: [],
      }),
    ).toThrow(RangeError);
  });

  it("splits in/out per day and handles negative (card) balances", () => {
    const r = reconcile({
      from: "2026-12-13",
      to: "2026-12-13",
      ledgerOpening: -5_000,
      ledger: [L("2026-12-13", -1_200), L("2026-12-13", 800)],
      statement: [S(2, "2026-12-13", -400, -5_400)],
    });
    expect(r.days[0]).toMatchObject({
      inflow: 800,
      outflow: 1_200,
      ledgerClosing: -5_400,
      difference: 0,
    });
  });
});

describe("sao kê xếp mới nhất trước (IMP-3)", () => {
  const ledger = [L("2026-12-01", -100, { id: "a" }), L("2026-12-01", -100, { id: "b" })];
  it("nhận ra thứ tự giảm dần qua chuỗi số dư và lấy dòng sau cùng theo thời gian", () => {
    const stmt = [S(1, "2026-12-01", -100, 800), S(2, "2026-12-01", -100, 900)];
    expect(detectStatementOrder(stmt)).toBe("desc");
    const r = reconcile({
      from: "2026-12-01",
      to: "2026-12-01",
      ledgerOpening: 1000,
      ledger,
      statement: stmt,
    });
    expect(r.days[0]).toMatchObject({ statementClosing: 800, difference: 0, status: "match" });
  });
  it("tệp cũ trước vẫn đúng", () => {
    const stmt = [S(1, "2026-12-01", -100, 900), S(2, "2026-12-01", -100, 800)];
    expect(detectStatementOrder(stmt)).toBe("asc");
    const r = reconcile({
      from: "2026-12-01",
      to: "2026-12-01",
      ledgerOpening: 1000,
      ledger,
      statement: stmt,
    });
    expect(r.days[0]?.statementClosing).toBe(800);
  });
  it("nhiều ngày, mới nhất trước: số dư mỗi ngày là số dư cuối ngày thật", () => {
    const stmt = [
      S(1, "2026-12-03", -50, 700),
      S(2, "2026-12-02", -100, 750),
      S(3, "2026-12-02", -100, 850),
      S(4, "2026-12-01", -50, 950),
    ];
    expect(detectStatementOrder(stmt)).toBe("desc");
    const r = reconcile({
      from: "2026-12-01",
      to: "2026-12-03",
      ledgerOpening: 1000,
      ledger: [
        L("2026-12-01", -50),
        L("2026-12-02", -100),
        L("2026-12-02", -100),
        L("2026-12-03", -50),
      ],
      statement: stmt,
    });
    expect(r.days.map((d) => d.statementClosing)).toEqual([950, 750, 700]);
    expect(r.days.every((d) => d.status === "match")).toBe(true);
  });
  it("không có số dư: dựa vào ngày đầu/cuối; một ngày không rõ thì asc", () => {
    expect(detectStatementOrder([S(1, "2026-12-05", 1, null), S(2, "2026-12-01", 1, null)])).toBe(
      "desc",
    );
    expect(detectStatementOrder([S(1, "2026-12-01", 1, null), S(2, "2026-12-05", 1, null)])).toBe(
      "asc",
    );
    expect(detectStatementOrder([S(1, "2026-12-01", 1, null)])).toBe("asc");
    expect(detectStatementOrder([])).toBe("asc");
  });
});
