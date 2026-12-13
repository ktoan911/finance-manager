/**
 * Dữ liệu mẫu HƯ CẤU cho chia tiền / hoàn tiền (Đợt 3B), nạp sau `insertFixture`: 2 người, 1 khoản chia tiền
 * trên một dòng chi Ăn ngoài của kỳ hiện tại, 1 khoản nhận lại và 1 hoàn tiền liên kết về dòng gốc.
 * Tên người và cửa hàng đều chung chung (D11).
 */
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import { withWriteTransaction } from "@/server/repo/executor";
import { FX, fixtureTimestamp, type Fixture } from "./build-fixture";

export const W3B = {
  people: { an: "person_an", binh: "person_binh" },
  tx: { dinner: "tx_w3b_dinner", income: "tx_w3b_income", refund: "tx_w3b_refund" },
} as const;

export async function insertWave3bSample(db: Db, fx: Fixture): Promise<void> {
  const date = fx.today;
  const ts = fixtureTimestamp(date, 900);
  const total = 6000;
  const an = 2000;
  const binh = 1000;
  const mine = total - an - binh;
  const dinnerSplit = "split_w3b_dinner";

  await withWriteTransaction(db, async (tx) => {
    const base = { createdAt: ts, updatedAt: ts, idempotencyKey: null } as const;
    await tx.insert(s.transactions).values([
      {
        ...base,
        id: W3B.tx.dinner,
        type: "expense",
        date,
        amount: total,
        accountId: FX.accounts.bank,
        merchant: "Nhà hàng nhóm bạn",
        note: "Ăn tối chia tiền",
      },
      {
        ...base,
        id: W3B.tx.income,
        type: "income",
        date,
        amount: an,
        accountId: FX.accounts.bank,
        merchant: "An",
        note: "An trả lại phần ăn tối",
      },
      {
        ...base,
        id: W3B.tx.refund,
        type: "refund",
        date,
        amount: 500,
        accountId: FX.accounts.bank,
        merchant: "Nhà hàng nhóm bạn",
        note: "Hoàn một phần món",
      },
    ]);
    await tx.insert(s.transactionSplits).values([
      {
        id: dinnerSplit,
        transactionId: W3B.tx.dinner,
        categoryId: FX.categories.dining,
        amount: total,
        sortOrder: 0,
      },
      {
        id: "split_w3b_income",
        transactionId: W3B.tx.income,
        categoryId: FX.categories.income,
        amount: an,
        sortOrder: 0,
      },
      {
        id: "split_w3b_refund",
        transactionId: W3B.tx.refund,
        categoryId: FX.categories.dining,
        amount: 500,
        sortOrder: 0,
      },
    ]);
    await tx.insert(w3.people).values([
      { id: W3B.people.an, name: "An", createdAt: ts, updatedAt: ts },
      { id: W3B.people.binh, name: "Bình", createdAt: ts, updatedAt: ts },
    ]);
    await tx.insert(w3.costShares).values({
      id: "share_w3b",
      kind: "split",
      transactionId: W3B.tx.dinner,
      splitId: dinnerSplit,
      totalAmount: total,
      myShare: mine,
      note: null,
      createdAt: ts,
      updatedAt: ts,
    });
    await tx.insert(w3.costShareParticipants).values([
      {
        id: "part_w3b_an",
        costShareId: "share_w3b",
        personId: W3B.people.an,
        amount: an,
        sortOrder: 0,
      },
      {
        id: "part_w3b_binh",
        costShareId: "share_w3b",
        personId: W3B.people.binh,
        amount: binh,
        sortOrder: 1,
      },
    ]);
    await tx.insert(w3.reimbursementLinks).values({
      id: "reimb_w3b_an",
      incomeTransactionId: W3B.tx.income,
      participantId: "part_w3b_an",
      amount: an,
      createdAt: ts,
    });
    await tx.insert(w3.refundLinks).values({
      id: "refund_w3b",
      refundTransactionId: W3B.tx.refund,
      originalTransactionId: W3B.tx.dinner,
      originalSplitId: dinnerSplit,
      amount: 500,
      createdAt: ts,
    });
  });
}
