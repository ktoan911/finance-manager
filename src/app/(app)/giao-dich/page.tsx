import { restoreDeletedTransaction } from "@/server/actions/transaction-undo";
import type { Metadata } from "next";
import { ChevronLeft } from "lucide-react";
import { transactionQueryFromSearchParams } from "@/contracts";
import { DataCoverageNotice } from "@/components/states/data-coverage-notice";
import { TextLink } from "@/components/common/text-link";
import { ExportCsvButton } from "@/components/backup/export-csv-button";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { TimeFilterBar } from "@/components/time-filter/time-filter-bar";
import { TransactionList } from "@/components/transactions/transaction-list";
import { BACK_PARAM, pageNameOf, safeBackHref } from "@/lib/ui/drilldown";
import { getPageContext, resolvePageFilter, type PageSearchParams } from "@/lib/ui/page-context";
import {
  createTransaction,
  createTransfer,
  deleteTransaction,
  updateTransaction,
  updateTransfer,
} from "@/server/actions/transactions";
import { requireOwner } from "@/server/auth/require-owner";
import { listTransactions } from "@/server/queries/transactions";

import { matchPlannedItem } from "@/server/actions/planned";
import { adjustBudget, transferBudget } from "@/server/actions/budget";
import { findMatchCandidates } from "../dong-tien/actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Giao dịch" };

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: PageSearchParams;
}) {
  await requireOwner();
  const [params, ctx] = await Promise.all([searchParams, getPageContext()]);
  const { filter } = resolvePageFilter(params, ctx);
  const query = transactionQueryFromSearchParams(params, filter);
  const vm = await listTransactions(query);
  const backRaw = params[BACK_PARAM];
  const back = safeBackHref(Array.isArray(backRaw) ? backRaw[0] : backRaw);
  const time = vm.query.time ?? filter;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Giao dịch"
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/giao-dich/nhap">Nhập CSV</Link>
            </Button>
            <ExportCsvButton
              query={vm.query}
              count={vm.pagination.totalItems}
              rangeLabel={vm.range.label}
              scopeLabel={vm.options.accounts.find((a) => a.id === vm.query.accountId)?.name}
            />
          </>
        }
      />
      <TimeFilterBar
        filter={time}
        range={vm.range}
        today={ctx.today}
        payDay={ctx.payDay}
        nav={vm.nav}
      >
        {back ? (
          <TextLink href={back} data-testid="back-link">
            <ChevronLeft aria-hidden="true" className="size-4" />
            Về {pageNameOf(back)}
          </TextLink>
        ) : null}
      </TimeFilterBar>
      <DataCoverageNotice nav={vm.nav} today={ctx.today} />
      <TransactionList
        vm={vm}
        today={ctx.today}
        payDay={ctx.payDay}
        defaultKind={ctx.defaultKind}
        actions={{
          createTransaction,
          createTransfer,
          updateTransaction,
          updateTransfer,
          transferBudget,
          adjustBudget,
          deleteTransaction,
          restoreDeletedTransaction,
          findMatchCandidates,
          matchPlannedItem,
        }}
      />
    </div>
  );
}
