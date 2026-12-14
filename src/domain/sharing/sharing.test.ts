import { describe, expect, it } from "vitest";
import {
  computeSharedExpense,
  myShareByTransaction,
  planSplit,
  sharingInvariantHolds,
  summarizeSharing,
  validateReceiptLinks,
  type SharedExpenseInput,
  type SharedExpenseResult,
} from "./index";

const ok = (input: SharedExpenseInput): SharedExpenseResult => {
  const r = computeSharedExpense(input);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.result;
};
const issues = (input: SharedExpenseInput) => {
  const r = computeSharedExpense(input);
  return r.ok ? [] : r.issues.map((i) => i.code);
};

const base: SharedExpenseInput = {
  transactionId: "t1",
  total: 6000,
  myShare: 3000,
  people: [
    { id: "a", name: "Bạn A", owed: 2000 },
    { id: "b", name: "Bạn B", owed: 1000 },
  ],
};

describe("computeSharedExpense", () => {
  it("matches the spec example: ¥6.000 cash, my share ¥3.000, received ¥2.000", () => {
    const r = ok({
      ...base,
      receipts: [
        { id: "l1", personId: "a", amount: 1000 },
        { id: "l2", personId: "b", amount: 1000 },
      ],
    });
    expect(r.walletMovement).toBe(-4000);
    expect(r.myShareNet).toBe(3000);
    expect(r.outstandingTotal).toBe(1000);
    expect(r.people.map((p) => [p.id, p.outstanding, p.status])).toEqual([
      ["a", 1000, "partial"],
      ["b", 0, "settled"],
    ]);
    expect(r.people[0]).toMatchObject({ stillToReceive: 1000, toReturn: 0, received: 1000 });
    expect(sharingInvariantHolds(r)).toBe(true);
  });

  it("without receipts everyone is unpaid and wallet = −total", () => {
    const r = ok(base);
    expect(r.walletMovement).toBe(-6000);
    expect(r.people.every((p) => p.status === "unpaid")).toBe(true);
    expect(sharingInvariantHolds(r)).toBe(true);
  });

  it("pay-on-behalf: my share 0", () => {
    const r = ok({
      transactionId: "t",
      total: 5000,
      myShare: 0,
      people: [{ id: "a", name: "A", owed: 5000 }],
      receipts: [{ id: "l", personId: "a", amount: 5000 }],
    });
    expect(r).toMatchObject({ walletMovement: 0, myShareNet: 0, outstandingTotal: 0 });
    expect(r.people[0]?.status).toBe("settled");
  });

  it("partial refunds reduce each side pro-rata on remaining shares and stay within shares", () => {
    const r = ok({ ...base, refunds: [{ id: "r1", amount: 600 }] });
    expect(r.refundAllocations[0]).toMatchObject({ me: 300, byPerson: { a: 200, b: 100 } });
    expect(r.myShareNet).toBe(2700);
    expect(r.people.map((p) => p.owedNet)).toEqual([1800, 900]);
    expect(r.walletMovement).toBe(-5400);
    expect(r.refundable).toBe(5400);
    expect(sharingInvariantHolds(r)).toBe(true);
  });

  it("several partial refunds never exceed a party's share and can refund everything", () => {
    const r = ok({
      transactionId: "t",
      total: 11,
      myShare: 5,
      people: [
        { id: "a", name: "A", owed: 5 },
        { id: "b", name: "B", owed: 1 },
      ],
      refunds: [
        { id: "r1", amount: 10 },
        { id: "r2", amount: 1 },
      ],
    });
    expect(r.refundedTotal).toBe(11);
    expect(r.myShareNet).toBe(0);
    expect(r.people.map((p) => p.owedNet)).toEqual([0, 0]);
    expect(
      r.refundAllocations.every((a) => a.me >= 0 && Object.values(a.byPerson).every((x) => x >= 0)),
    ).toBe(true);
    expect(sharingInvariantHolds(r)).toBe(true);
  });

  it("explicit refund allocation (refund belongs to a participant's part)", () => {
    const r = ok({
      ...base,
      refunds: [{ id: "r1", amount: 500, allocation: { me: 0, byPerson: { a: 500 } } }],
    });
    expect(r.myShareNet).toBe(3000);
    expect(r.people[0]).toMatchObject({ owedNet: 1500, refundReduction: 500 });
    expect(sharingInvariantHolds(r)).toBe(true);
  });

  it("participant who already paid and then gets a refund must be paid back (toReturn)", () => {
    const r = ok({
      ...base,
      receipts: [{ id: "l", personId: "a", amount: 2000 }],
      refunds: [{ id: "r1", amount: 1000, allocation: { me: 0, byPerson: { a: 1000 } } }],
    });
    expect(r.people[0]).toMatchObject({
      owedNet: 1000,
      received: 2000,
      outstanding: -1000,
      toReturn: 1000,
      stillToReceive: 0,
      status: "overpaid",
    });
    expect(sharingInvariantHolds(r)).toBe(true);
  });

  it("rejects: sum mismatch, refund over refundable, bad allocation, unknown person, duplicates, bad amounts", () => {
    expect(issues({ ...base, myShare: 2000 })).toEqual(["share_sum_mismatch"]);
    const mismatch = computeSharedExpense({ ...base, myShare: 2000 });
    expect(!mismatch.ok && mismatch.issues[0]).toMatchObject({
      amount: 1000,
      message: "Tổng các phần phải bằng ¥6.000. Đang lệch ¥1.000.",
    });
    expect(issues({ ...base, refunds: [{ id: "r", amount: 6001 }] })).toEqual([
      "refund_exceeds_refundable",
    ]);
    expect(
      issues({
        ...base,
        refunds: [
          { id: "r1", amount: 5000 },
          { id: "r2", amount: 1500 },
        ],
      }),
    ).toEqual(["refund_exceeds_refundable"]);
    expect(
      issues({
        ...base,
        refunds: [{ id: "r", amount: 100, allocation: { me: 50, byPerson: {} } }],
      }),
    ).toEqual(["refund_allocation_mismatch"]);
    expect(
      issues({
        ...base,
        refunds: [{ id: "r", amount: 3500, allocation: { me: 3500, byPerson: {} } }],
      }),
    ).toEqual(["refund_allocation_exceeds_share"]);
    expect(
      issues({
        ...base,
        refunds: [{ id: "r", amount: 100, allocation: { me: 0, byPerson: { zz: 100 } } }],
      }),
    ).toEqual(["unknown_person"]);
    expect(issues({ ...base, receipts: [{ id: "l", personId: "zz", amount: 1 }] })).toEqual([
      "unknown_person",
    ]);
    expect(
      issues({ ...base, people: [...base.people, { id: "a", name: "Bạn A", owed: 0 }] }),
    ).toEqual(["duplicate_person"]);
    expect(issues({ ...base, total: 0 })).toEqual(["invalid_amount"]);
    expect(issues({ ...base, total: 6000.5 })).toEqual(["invalid_amount"]);
    expect(issues({ ...base, refunds: [{ id: "r", amount: 0 }] })).toEqual(["invalid_amount"]);
    expect(issues({ ...base, receipts: [{ id: "l", personId: "a", amount: -1 }] })).toEqual([
      "invalid_amount",
    ]);
  });

  it("invariant holds on many generated cases (deterministic PRNG)", () => {
    let seed = 12345;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    for (let i = 0; i < 400; i++) {
      const nPeople = 1 + rnd(4);
      const owed = Array.from({ length: nPeople }, () => rnd(5000));
      const my = rnd(5000);
      const total = my + owed.reduce((a, b) => a + b, 0);
      if (total === 0) continue;
      const people = owed.map((o, k) => ({ id: `p${k}`, name: `P${k}`, owed: o }));
      let left = total;
      const refunds = Array.from({ length: rnd(4) }, (_, k) => {
        const amount = 1 + rnd(Math.max(1, Math.floor(left / 2)));
        left -= amount;
        return { id: `r${k}`, amount: Math.min(amount, left + amount) };
      }).filter((r) => r.amount >= 1 && r.amount <= total);
      const receipts = Array.from({ length: rnd(4) }, (_, k) => ({
        id: `l${k}`,
        personId: `p${rnd(nPeople)}`,
        amount: 1 + rnd(3000),
      }));
      const out = computeSharedExpense({
        transactionId: "x",
        total,
        myShare: my,
        people,
        refunds,
        receipts,
      });
      if (!out.ok) {
        // chỉ được phép lỗi vì hoàn quá mức
        expect(out.issues.every((x) => x.code === "refund_exceeds_refundable")).toBe(true);
        continue;
      }
      const r = out.result;
      expect(sharingInvariantHolds(r)).toBe(true);
      expect(r.myShareNet + r.people.reduce((a, p) => a + p.owedNet, 0)).toBe(
        total - r.refundedTotal,
      );
      expect(r.myShareNet).toBeGreaterThanOrEqual(0);
      expect(r.people.every((p) => p.owedNet >= 0)).toBe(true);
    }
  });
});

describe("planSplit", () => {
  it("splits equally with remainder to the last party and reports it", () => {
    const p = planSplit(10000, [{ id: "me" }, { id: "a" }, { id: "b" }], "equal");
    expect(p).toMatchObject({ ok: true, remainder: 1, remainderTo: "b" });
    expect(p.ok && p.shares.map((s) => s.amount)).toEqual([3333, 3333, 3334]);
  });
  it("no remainder when divisible", () => {
    const p = planSplit(6000, [{ id: "me" }, { id: "a" }, { id: "b" }], "equal");
    expect(p).toMatchObject({ ok: true, remainder: 0, remainderTo: null });
  });
  it("by amount requires exact sum", () => {
    expect(
      planSplit(
        6000,
        [
          { id: "me", amount: 3000 },
          { id: "a", amount: 2000 },
          { id: "b", amount: 1000 },
        ],
        "amount",
      ),
    ).toMatchObject({ ok: true });
    const bad = planSplit(
      6000,
      [
        { id: "me", amount: 3000 },
        { id: "a", amount: 2000 },
      ],
      "amount",
    );
    expect(bad).toMatchObject({
      ok: false,
      issues: [{ code: "share_sum_mismatch", amount: 1000 }],
    });
    // #3: thông điệp theo đơn vị sổ, có dấu nhóm nghìn.
    expect(!bad.ok && bad.issues[0]!.message).toBe(
      "Tổng các phần phải bằng ¥6.000. Đang lệch ¥1.000.",
    );
    const badVnd = planSplit(
      6000,
      [
        { id: "me", amount: 3000 },
        { id: "a", amount: 2000 },
      ],
      "amount",
      "VND",
    );
    expect(!badVnd.ok && badVnd.issues[0]!.message).toBe(
      "Tổng các phần phải bằng 6.000\u00a0₫. Đang lệch 1.000\u00a0₫.",
    );
    const mismatchVnd = computeSharedExpense({ ...base, myShare: 2000, currency: "VND" });
    expect(!mismatchVnd.ok && mismatchVnd.issues[0]!.message).not.toContain("¥");
    expect(
      planSplit(
        6000,
        [
          { id: "me", amount: -1 },
          { id: "a", amount: 6001 },
        ],
        "amount",
      ),
    ).toMatchObject({ ok: false });
    expect(planSplit(0, [{ id: "me" }], "equal")).toMatchObject({ ok: false });
    expect(planSplit(5, [], "equal")).toMatchObject({ ok: false });
  });
});

describe("validateReceiptLinks", () => {
  it("flags a receipt linked for more than it received", () => {
    const links = [
      { id: "l1", receiptTransactionId: "in1", personId: "a", amount: 1500 },
      { id: "l2", receiptTransactionId: "in1", personId: "b", amount: 600 },
      { id: "l3", receiptTransactionId: "in2", personId: "b", amount: 100 },
      { id: "l4", personId: "b", amount: 99999 },
    ];
    const r = validateReceiptLinks(
      [
        { id: "in1", amount: 2000 },
        { id: "in2", amount: 100 },
      ],
      links,
    );
    expect(r).toEqual([
      {
        code: "receipt_exceeds_receivable",
        message: "Số liên kết vượt số tiền nhận được.",
        amount: 100,
        refId: "in1",
      },
    ]);
  });
});

describe("summarizeSharing / myShareByTransaction", () => {
  it("aggregates per person across expenses and keeps the invariant at total level", () => {
    const r1 = ok({ ...base, receipts: [{ id: "l", personId: "a", amount: 500 }] });
    const r2 = ok({
      transactionId: "t2",
      total: 3000,
      myShare: 1000,
      people: [{ id: "a", name: "Bạn A", owed: 2000 }],
      refunds: [{ id: "r", amount: 300 }],
    });
    const s = summarizeSharing([r1, r2]);
    const a = s.people.find((p) => p.id === "a")!;
    expect(a).toMatchObject({
      owedNet: 2000 + 1800,
      received: 500,
      outstanding: 3300,
      stillToReceive: 3300,
    });
    expect(s.walletMovement + s.myShareNet + s.outstandingTotal).toBe(0);
    expect(myShareByTransaction([r1, r2])).toEqual(
      new Map([
        ["t1", 3000],
        ["t2", 900],
      ]),
    );
  });
});
