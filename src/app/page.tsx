import { formatYen } from "@/domain/money";
import { requireOwner } from "@/server/auth/require-owner";
import { getOverview } from "@/server/queries/overview";

export const dynamic = "force-dynamic";

// Placeholder chứng minh đường nối dữ liệu contract → query → page.
// Frontend thay bằng dashboard thật; mọi page tài chính phải gọi requireOwner().
export default async function Home() {
  const owner = await requireOwner();
  const vm = await getOverview();
  const advance = vm.advanceSummary;

  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1 className="text-xl font-semibold">Sổ Tiền</h1>
      <p className="text-muted-foreground text-sm">
        {owner.email} · Kỳ {vm.period.label} · còn {vm.daysUntilPayday} ngày đến kỳ lương
      </p>
      <dl className="grid grid-cols-1 gap-3 tabular-nums sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground text-xs">Còn tiêu được đến kỳ lương</dt>
          <dd className="text-2xl font-semibold">{formatYen(vm.headline.availableUntilPayday)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">Số dư hiện tại</dt>
          <dd className="text-lg">{formatYen(vm.headline.currentBalance)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">Đã chi trong kỳ</dt>
          <dd className="text-lg">{formatYen(vm.spending.thisPeriod.current)}</dd>
        </div>
      </dl>
      {advance ? (
        <p className="text-sm tabular-nums">
          Bù kỳ sau {formatYen(advance.owedToNextPeriod)} · Kỳ sau còn{" "}
          {formatYen(advance.nextPeriodRemaining)}
        </p>
      ) : null}
    </main>
  );
}
