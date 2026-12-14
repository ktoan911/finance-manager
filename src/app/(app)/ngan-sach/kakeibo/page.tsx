import type { Metadata } from "next";
import { KakeiboView } from "@/components/kakeibo/kakeibo-view";
import { TimeFilterBar } from "@/components/time-filter/time-filter-bar";
import { timeFilterToSearchParams, type TimeFilter } from "@/contracts";
import { isLocalDate } from "@/domain/dates";
import { getPageContext, resolvePageFilter, type PageSearchParams } from "@/lib/ui/page-context";
import { saveReflection } from "@/server/actions/kakeibo";
import { requireOwner } from "@/server/auth/require-owner";
import { getKakeiboReflection } from "@/server/queries/kakeibo";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Kakeibo" };

export default async function KakeiboPage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const [params, ctx] = await Promise.all([searchParams, getPageContext()]);
  // D31: "Ghi chú cuối kỳ" từ thẻ đánh giá tháng mở thẳng kỳ được đánh giá (`?ky=<ngày đầu kỳ>`).
  const ky = Array.isArray(params.ky) ? params.ky[0] : params.ky;
  const filter: TimeFilter = isLocalDate(ky)
    ? { kind: ctx.defaultKind, anchor: ky }
    : resolvePageFilter(params, ctx, [ctx.defaultKind]).filter;
  const anchor = filter.kind === "custom" ? filter.start : filter.anchor;
  const vm = await getKakeiboReflection({ periodStart: anchor });
  const qs = timeFilterToSearchParams(filter, new URLSearchParams()).toString();
  return (
    <KakeiboView
      key={`${vm.period.start}-${vm.updatedAt ?? 0}`}
      vm={vm}
      budgetHref={`/ngan-sach?${qs}`}
      transactionsHref={`/giao-dich?${qs}`}
      saveReflection={saveReflection}
      filter={
        <TimeFilterBar
          filter={filter}
          range={{ start: vm.period.start, endExclusive: vm.period.endExclusive }}
          today={ctx.today}
          payDay={ctx.payDay}
          kinds={[ctx.defaultKind]}
          key={vm.period.start}
        />
      }
    />
  );
}
