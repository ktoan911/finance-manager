import type { Metadata } from "next";
import { KakeiboView } from "@/components/kakeibo/kakeibo-view";
import { TimeFilterBar } from "@/components/time-filter/time-filter-bar";
import { timeFilterToSearchParams } from "@/contracts";
import { getPageContext, resolvePageFilter, type PageSearchParams } from "@/lib/ui/page-context";
import { saveReflection } from "@/server/actions/kakeibo";
import { requireOwner } from "@/server/auth/require-owner";
import { getKakeiboReflection } from "@/server/queries/kakeibo";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Kakeibo" };

export default async function KakeiboPage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const [params, ctx] = await Promise.all([searchParams, getPageContext()]);
  const { filter } = resolvePageFilter(params, ctx, [ctx.defaultKind]);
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
