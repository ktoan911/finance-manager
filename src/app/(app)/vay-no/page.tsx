import type { Metadata } from "next";
import { getParam } from "@/contracts";
import { LoansView } from "@/components/loans/loans-view";
import type { PageSearchParams } from "@/lib/ui/page-context";
import {
  archiveLoan,
  createLoan,
  deleteLoan,
  restoreLoan,
  recordLoanPayment,
  settleLoan,
  updateLoan,
  writeOffLoan,
} from "@/server/actions/loans";
import { requireOwner } from "@/server/auth/require-owner";
import { getLoan, getLoans } from "@/server/queries/loans";
import { getSavingsPool } from "@/server/queries/savings-pool";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Vay & nợ" };

/** `/vay-no`: tổng hai chiều, sắp đến hạn, theo người, từng khoản; `?khoan=<id>` mở chi tiết. */
export default async function LoansPage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const params = await searchParams;
  const id = getParam(params, "khoan");
  const [vm, detail, savings] = await Promise.all([
    getLoans(),
    id ? getLoan({ id }) : null,
    getSavingsPool(),
  ]);
  return (
    <LoansView
      vm={vm}
      detail={detail}
      savingsAvailable={savings.available}
      actions={{
        createLoan,
        updateLoan,
        recordLoanPayment,
        settleLoan,
        archiveLoan,
        writeOffLoan,
        deleteLoan,
        restoreLoan,
      }}
    />
  );
}
