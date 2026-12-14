import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { getParam, isAppError } from "@/contracts";
import type { CostShareVM } from "@/contracts/wave3";
import { TextLink } from "@/components/common/text-link";
import { CounterpartyList } from "@/components/loans/loans-view";
import { PeopleView } from "@/components/sharing/people-view";
import { TransactionSharing } from "@/components/sharing/transaction-sharing";
import { PageHeader } from "@/components/shell/page-header";
import type { PageSearchParams } from "@/lib/ui/page-context";
import {
  archivePerson,
  createPerson,
  linkRefund,
  linkReimbursement,
  unlinkReimbursement,
  upsertCostShare,
} from "@/server/actions/sharing";
import { createTransaction } from "@/server/actions/transactions";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { getFormOptions } from "@/server/queries/reference";
import { getLoansByCounterparty } from "@/server/queries/loans";
import { getCostShare, getPeopleBalances, getRefundStatus } from "@/server/queries/sharing";
import { getTransaction, listTransactions } from "@/server/queries/transactions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Chi hộ và chia tiền" };

/**
 * `/nguoi`: số còn cần nhận theo người; `?giao-dich=<id>`: chi tiết một khoản chi với hoàn tiền,
 * chi hộ, chia tiền và khoản nhận lại (wave3-spec §4).
 */
export default async function PeoplePage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const params = await searchParams;
  const txId = getParam(params, "giao-dich");
  const people = await getPeopleBalances();

  if (!txId) {
    // D27: trang Người hiện cả số còn cần nhận từ chia tiền lẫn vay/nợ đang mở theo người.
    const loanGroups = await getLoansByCounterparty();
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Chi hộ và chia tiền" />
        <PeopleView vm={people} actions={{ createPerson, archivePerson }} />
        <div className="flex flex-col gap-2" data-testid="people-loans">
          <CounterpartyList groups={loanGroups} title="Vay & nợ theo người" />
          <TextLink href="/vay-no" className="self-start">
            Mở trang Vay & nợ
          </TextLink>
        </div>
      </div>
    );
  }

  const tx = await getTransaction(txId);
  if (!tx) notFound();
  const today = getToday();
  let share: CostShareVM | null = null;
  try {
    share = tx.type === "expense" ? await getCostShare({ transactionId: tx.id }) : null;
  } catch (error) {
    if (!(isAppError(error) && error.code === "NOT_FOUND")) throw error;
  }
  const [refund, options, incomes] = await Promise.all([
    getRefundStatus({ transactionId: tx.id }),
    getFormOptions(),
    listTransactions({ type: "income", time: { kind: "year", anchor: today }, pageSize: 200 }),
  ]);

  return (
    <div className="flex flex-col gap-5">
      <TextLink href="/giao-dich" className="self-start">
        <ChevronLeft aria-hidden="true" className="size-4" />
        Về Giao dịch
      </TextLink>
      <PageHeader title={tx.merchant ?? tx.note ?? "Giao dịch"} showAdd={false} />
      <TransactionSharing
        tx={tx}
        share={share}
        refund={refund}
        people={people.people}
        incomes={incomes.items}
        accounts={options.accounts}
        today={today}
        actions={{
          upsertCostShare,
          linkReimbursement,
          unlinkReimbursement,
          linkRefund,
          createTransaction,
        }}
      />
    </div>
  );
}
