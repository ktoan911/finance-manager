import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { getParam } from "@/contracts";
import type { ReconciliationVM } from "@/contracts/wave3";
import {
  addDays,
  isBusinessDate,
  minDate,
  payPeriodContaining,
  type LocalDate,
} from "@/domain/dates";
import { TextLink } from "@/components/common/text-link";
import { ReconciliationView } from "@/components/reconciliation/reconciliation-view";
import { PageHeader } from "@/components/shell/page-header";
import { getPageContext, type PageSearchParams } from "@/lib/ui/page-context";
import { saveReconciliation } from "@/server/actions/reconciliation";
import { requireOwner } from "@/server/auth/require-owner";
import { getReconciliation } from "@/server/queries/reconciliation";
import { getFormOptions } from "@/server/queries/reference";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Đối soát" };

const intParam = (v: string | undefined) => (v && /^-?\d{1,13}$/.test(v) ? Number(v) : undefined);

/** Đối soát theo tài khoản và ngày (wave3-spec §3). Phạm vi và số sao kê nằm trên URL. */
export default async function ReconciliationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: PageSearchParams;
}) {
  await requireOwner();
  const [{ id }, sp, ctx, options] = await Promise.all([
    params,
    searchParams,
    getPageContext(),
    getFormOptions(),
  ]);
  const account = options.accounts.find((a) => a.id === decodeURIComponent(id));
  if (!account) notFound();

  const period = payPeriodContaining(ctx.today, ctx.payDay);
  const fromRaw = getParam(sp, "from");
  const toRaw = getParam(sp, "to");
  const from: LocalDate = isBusinessDate(fromRaw) ? fromRaw : period.start;
  const to: LocalDate = isBusinessDate(toRaw)
    ? toRaw
    : minDate(addDays(period.endExclusive, -1), ctx.today);
  const statement = intParam(getParam(sp, "statement"));
  const opening = intParam(getParam(sp, "opening"));
  const debt = getParam(sp, "debt") === "1";
  const batch = getParam(sp, "batch") || undefined;
  const rangeError = to < from ? "Ngày kết thúc phải từ ngày bắt đầu trở đi." : null;

  let vm: ReconciliationVM | null = null;
  if (!rangeError) {
    vm = await getReconciliation({
      accountId: account.id,
      start: from,
      endExclusive: addDays(to, 1),
      ...(statement !== undefined
        ? { statementBalance: debt ? Math.abs(statement) : statement }
        : {}),
      statementBalanceIsDebt: debt,
      ...(opening !== undefined ? { statementOpening: opening } : {}),
      ...(batch ? { batchId: batch } : {}),
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <TextLink href="/tai-khoan" className="self-start">
        <ChevronLeft aria-hidden="true" className="size-4" />
        Về Tài khoản
      </TextLink>
      <PageHeader
        title="Đối soát"
        description={account.name}
        showAdd={false}
        actions={
          batch ? (
            <TextLink href={`/giao-dich?account=${account.id}&range=custom&from=${from}&to=${to}`}>
              Xem lần nhập
            </TextLink>
          ) : undefined
        }
      />
      <ReconciliationView
        key={`${account.id}-${from}-${to}-${statement ?? ""}-${opening ?? ""}`}
        account={account}
        accounts={options.accounts}
        initial={{
          from,
          to,
          statement: statement === undefined ? "" : String(debt ? Math.abs(statement) : statement),
          opening: opening === undefined ? "" : String(opening),
          batch,
        }}
        vm={vm}
        rangeError={rangeError}
        today={ctx.today}
        actions={{ saveReconciliation }}
      />
    </div>
  );
}
