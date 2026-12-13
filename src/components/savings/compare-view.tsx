"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import type {
  SavingsCalcVM,
  SavingsOverviewVM,
  SavingsScenarioDetailVM,
  SavingsStrategyVM,
  ValuationValue,
} from "@/contracts/savings";
import { formatRatePercent, VALUATION_LABEL } from "@/contracts/savings/labels";
import { KpiCard } from "@/components/common/kpi-card";
import { EmptyState } from "@/components/states/empty-state";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { formatDateFullVi } from "@/domain/dates";
import { cn } from "@/lib/utils";
import { moneyFor, SuggestionCard, SuggestionList } from "./bits";
import { draftFromInput, inputKey, parseDraft } from "./draft-model";
import { SaveScenarioDialog, type SaveScenarioAction } from "./save-scenario-dialog";
import { useSavings, type SavingsCalcActions } from "./savings-context";
import { StrategyChart } from "./strategy-chart";

const STATUS_BADGE: Record<SavingsStrategyVM["status"], string> = {
  ranked: "",
  reference: "Mốc tham chiếu",
  excluded: "Không xếp hạng",
};

function yieldText(ppm: number | null | undefined) {
  return ppm === null || ppm === undefined ? "—" : `${formatRatePercent(ppm)}/năm`;
}

function StrategyDetails({
  s,
  vm,
  scenarioId,
}: {
  s: SavingsStrategyVM;
  vm: SavingsCalcVM;
  scenarioId: string | null;
}) {
  const fmt = moneyFor(vm.currency);
  const lockedBooks = s.books.filter((b) => b.status === "locked");
  const earlyMissing = lockedBooks.some((b) => b.earlyBreakPayout === null);
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-muted-foreground">{s.description}</p>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 sm:max-w-xl">
        <dt className="text-muted-foreground">Lãi áp dụng</dt>
        <dd className="text-right">{s.appliedRates}</dd>
        <dt className="text-muted-foreground">Lợi suất hiệu dụng năm</dt>
        <dd className="num text-right">{yieldText(s.valuation?.yieldPpm)}</dd>
        {s.lockedPrincipal > 0 ? (
          <>
            <dt className="text-muted-foreground">
              Tiền còn trong sổ (còn khóa sau {formatDateFullVi(vm.endDate)})
            </dt>
            <dd className="num text-right">{fmt(s.lockedPrincipal)}</dd>
            <dt className="text-muted-foreground">Tiền đã khả dụng</dt>
            <dd className="num text-right">{fmt(s.availableAtEnd)}</dd>
            <dt className="text-muted-foreground">
              Giữ đến đáo hạn ({formatDateFullVi(s.lastMaturityDate)})
            </dt>
            <dd className="num text-right">{fmt(s.holdToMaturity.finalTotal)}</dd>
            <dt className="text-muted-foreground">Giả sử rút hết vào ngày xem</dt>
            <dd className="num text-right">
              {s.atEnd ? fmt(s.atEnd.finalTotal) : "Chưa tính được"}
            </dd>
          </>
        ) : null}
        {s.taxByComponent.map((c) => (
          <div key={c.key} className="contents">
            <dt className="text-muted-foreground">{c.label}</dt>
            <dd className="num text-right">{fmt(c.amount)}</dd>
          </div>
        ))}
      </dl>
      {earlyMissing ? (
        <p className="font-medium">
          Chưa tính được số rút sớm vì thiếu điều kiện rút và lãi không kỳ hạn.
        </p>
      ) : null}
      {[...s.issues, ...s.assumptions].length > 0 ? (
        <ul className="list-disc pl-5 text-muted-foreground">
          {[...s.issues, ...s.assumptions].map((a, i) => (
            <li key={i}>{a}</li>
          ))}
        </ul>
      ) : null}
      {s.books.length > 0 ? (
        <Link
          className="font-medium text-primary underline-offset-4 hover:underline"
          href={`/tiet-kiem/dao-han?chien-luoc=${s.key}${scenarioId ? `&kich-ban=${scenarioId}` : ""}`}
        >
          Mở lịch đáo hạn ({s.books.length} khoản)
        </Link>
      ) : null}
    </div>
  );
}

function liquidityAmount(s: SavingsStrategyVM, vm: SavingsCalcVM) {
  return vm.needDate ? s.withdrawableAtNeed : s.withdrawableAtEnd;
}

function StrategyRows({ vm, scenarioId }: { vm: SavingsCalcVM; scenarioId: string | null }) {
  const [open, setOpen] = useState<string | null>(null);
  const fmt = moneyFor(vm.currency);
  const needLabel = `Rút được không mất lãi · ${formatDateFullVi(vm.needDate ?? vm.endDate)}`;
  return (
    <>
      <div
        className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block"
        tabIndex={0}
        role="region"
        aria-label="Bảng so sánh chiến lược (cuộn ngang)"
      >
        <table className="w-full text-sm" data-testid="strategy-table">
          <caption className="sr-only">So sánh chiến lược</caption>
          <thead>
            <tr className="border-b border-border text-left">
              <th scope="col" className="p-3">
                Chiến lược
              </th>
              <th scope="col" className="p-3 text-right">
                Tiền gốc đã góp
              </th>
              <th scope="col" className="p-3 text-right">
                Lãi trước thuế
              </th>
              <th scope="col" className="p-3 text-right">
                Thuế
              </th>
              <th scope="col" className="p-3 text-right">
                Lãi ròng
              </th>
              <th scope="col" className="p-3 text-right">
                Tổng cuối
              </th>
              <th scope="col" className="p-3 text-right">
                {needLabel}
              </th>
              <th scope="col" className="p-3 text-right">
                Lợi suất năm
              </th>
              <th scope="col" className="p-3">
                <span className="sr-only">Chi tiết</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {vm.strategies.map((s) => {
              const v = s.valuation;
              const expanded = open === s.key;
              const withdrawable = liquidityAmount(s, vm);
              return (
                <FragmentRow key={s.key}>
                  <tr
                    className={cn(
                      "border-b border-border/60",
                      s.status !== "ranked" && "text-muted-foreground",
                    )}
                    data-testid={`row-${s.key}`}
                    id={`so-sanh-${s.key}`}
                    tabIndex={-1}
                  >
                    <th scope="row" className="p-3 text-left font-semibold">
                      {s.label}
                      {s.status !== "ranked" ? (
                        <span className="ml-2 rounded border border-border px-1.5 text-caption font-medium">
                          {STATUS_BADGE[s.status]}
                        </span>
                      ) : null}
                      {s.rank === 1 ? (
                        <span className="ml-2 rounded bg-accent px-1.5 text-caption font-semibold text-accent-foreground">
                          Cao nhất
                        </span>
                      ) : null}
                    </th>
                    <td className="num p-3 text-right">{fmt(s.principal)}</td>
                    <td className="num p-3 text-right">{v ? fmt(v.grossInterest) : "—"}</td>
                    <td className="num p-3 text-right">{v ? fmt(v.tax) : "—"}</td>
                    <td className="num p-3 text-right">{v ? fmt(v.netInterest) : "—"}</td>
                    <td className="num p-3 text-right font-semibold">
                      {v ? fmt(v.finalTotal) : "Chưa tính được"}
                    </td>
                    <td className="num p-3 text-right">
                      {withdrawable == null ? "Chưa tính được" : fmt(withdrawable)}
                    </td>
                    <td className="num p-3 text-right">{yieldText(v?.yieldPpm)}</td>
                    <td className="p-3">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-expanded={expanded}
                        onClick={() => setOpen(expanded ? null : s.key)}
                      >
                        Xem giả định và lịch
                        <ChevronDown aria-hidden="true" className={cn(expanded && "rotate-180")} />
                      </Button>
                    </td>
                  </tr>
                  {expanded ? (
                    <tr className="border-b border-border/60 bg-muted/30">
                      <td colSpan={9} className="p-4">
                        {s.statusNote ? <p className="mb-2 font-medium">{s.statusNote}</p> : null}
                        <StrategyDetails s={s} vm={vm} scenarioId={scenarioId} />
                      </td>
                    </tr>
                  ) : null}
                </FragmentRow>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="flex flex-col gap-2 md:hidden" data-testid="strategy-cards">
        {vm.strategies.map((s) => {
          const v = s.valuation;
          const expanded = open === s.key;
          const withdrawable = liquidityAmount(s, vm);
          return (
            <li
              key={s.key}
              id={`the-${s.key}`}
              tabIndex={-1}
              className="rounded-xl border border-border bg-card"
            >
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setOpen(expanded ? null : s.key)}
                className="flex min-h-12 w-full items-center justify-between gap-2 p-4 text-left"
              >
                <span className="font-semibold">
                  {s.label}
                  {s.status !== "ranked" ? (
                    <span className="ml-2 text-caption font-medium text-muted-foreground">
                      · {STATUS_BADGE[s.status]}
                    </span>
                  ) : null}
                </span>
                <span className="num font-semibold">{v ? fmt(v.finalTotal) : "—"}</span>
              </button>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 px-4 pb-3 text-sm">
                <dt className="text-muted-foreground">Gốc</dt>
                <dd className="num text-right">{fmt(s.principal)}</dd>
                <dt className="text-muted-foreground">Lãi trước thuế · Thuế</dt>
                <dd className="num text-right">
                  {v ? `${fmt(v.grossInterest)} · ${fmt(v.tax)}` : "—"}
                </dd>
                <dt className="text-muted-foreground">Lãi ròng</dt>
                <dd className="num text-right">{v ? fmt(v.netInterest) : "—"}</dd>
                <dt className="text-muted-foreground">{needLabel}</dt>
                <dd className="num text-right">
                  {withdrawable == null ? "Chưa tính được" : fmt(withdrawable)}
                </dd>
              </dl>
              {expanded ? (
                <div className="border-t border-border p-4">
                  {s.statusNote ? <p className="mb-2 text-sm font-medium">{s.statusNote}</p> : null}
                  <StrategyDetails s={s} vm={vm} scenarioId={scenarioId} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** D18: nhãn đơn vị lúc lưu khi khác đơn vị hiện tại. */
export function currencyBadge(currency: "JPY" | "VND"): string {
  return currency === "VND" ? "Lưu theo ₫" : "Lưu theo ¥";
}

function FragmentRow({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

export interface CompareActions extends SavingsCalcActions {
  save: SaveScenarioAction;
}

export function CompareView({
  overview,
  actions,
  saved,
}: {
  overview: SavingsOverviewVM;
  actions: CompareActions;
  saved: SavingsScenarioDetailVM | null;
}) {
  const router = useRouter();
  const { draft, setDraft, replaceDraft, result, setResult, stale, hydrated, today, currency } =
    useSavings();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const vm = saved ? saved.result : result;

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  function recalc(valuation?: ValuationValue) {
    const next = valuation ? { ...draft, valuation } : draft;
    if (valuation) setDraft((d) => ({ ...d, valuation }));
    const parsed = parseDraft(next, currency);
    if (!parsed.input) {
      setError("Chưa tính được với dữ liệu hiện tại. Kiểm tra trường được đánh dấu.");
      return;
    }
    const input = parsed.input;
    setError(null);
    start(async () => {
      const res = await actions.calculate(input);
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setResult(res.data, inputKey(input));
    });
  }

  if (!vm) {
    return (
      <EmptyState
        title={hydrated ? "Chưa có kết quả" : "Đang tải bản tính…"}
        description="Chưa có kết quả. Nhập số tiền và lãi suất để bắt đầu."
        action={
          <Button asChild>
            <Link href="/tiet-kiem">Mở Máy tính</Link>
          </Button>
        }
      />
    );
  }

  if (vm.noDeposits) {
    return (
      <EmptyState
        title="Chưa có dòng góp"
        description="Nhập số tiền ban đầu hoặc số góp mỗi tháng để bắt đầu."
        action={
          <Button asChild>
            <Link href="/tiet-kiem">Sửa đầu vào</Link>
          </Button>
        }
      />
    );
  }

  const fmt = moneyFor(vm.currency);
  const ranked = vm.strategies.filter((s) => s.status === "ranked");
  const best = ranked[0];
  const second = ranked[1];
  const ordinary = ranked.find((s) => s.key === "ordinary_only");
  const parsedNow = parseDraft(draft, currency).input;
  const kpiDate = vm.needDate ?? vm.endDate;
  const liquidityStrategy =
    vm.strategies.find((s) => s.key === (vm.liquidityStrategy ?? saved?.input.selected)) ?? best;
  const withdrawable = liquidityStrategy ? liquidityAmount(liquidityStrategy, vm) : null;
  const liquidityWarning = vm.suggestions.find((s) => s.code === "G03");
  const needAmount = vm.needAmount;
  const alternative =
    needAmount === null
      ? undefined
      : ranked.find(
          (s) =>
            s !== liquidityStrategy &&
            s.withdrawableAtNeed !== null &&
            s.withdrawableAtNeed >= needAmount,
        );

  return (
    <div className="flex flex-col gap-4" aria-busy={pending}>
      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-block-lg font-bold outline-none"
            data-testid="compare-heading"
          >
            So sánh
          </h2>
          <div className="flex flex-wrap gap-2">
            {saved ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  replaceDraft(draftFromInput(saved.input, draft));
                  router.push("/tiet-kiem");
                }}
              >
                Sao chép để thử
              </Button>
            ) : (
              <Button
                type="button"
                onClick={() => setSaveOpen(true)}
                disabled={stale || !parsedNow}
              >
                Lưu kịch bản
              </Button>
            )}
          </div>
        </div>
        <p className="text-sm text-muted-foreground" data-testid="compare-scope">
          Cùng {vm.depositCount} lần góp · Gốc {fmt(vm.totalPrincipal)} · Tính đến{" "}
          {formatDateFullVi(vm.endDate)} · Hồ sơ thuế {vm.taxLabel}
        </p>
        {saved ? (
          <Notice
            tone="info"
            title={`Kịch bản ${saved.name}`}
            action={
              saved.currencyDiffers ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    replaceDraft(draftFromInput(saved.input, draft));
                    router.push("/tiet-kiem");
                  }}
                >
                  Tính lại theo đơn vị hiện tại
                </Button>
              ) : undefined
            }
          >
            {saved.currencyDiffers ? (
              <span
                className="mr-2 rounded border border-border px-1.5 text-caption font-semibold"
                data-testid="currency-badge"
              >
                {currencyBadge(saved.currency)}
              </span>
            ) : null}
            Tính ngày {formatDateFullVi(saved.calculatedOn)}.{" "}
            {saved.rateTableLabel && saved.rateTableRecordedOn
              ? `Bảng lãi ${saved.rateTableLabel} ghi ngày ${formatDateFullVi(saved.rateTableRecordedOn)}. `
              : ""}
            Thuế {saved.taxLabel}. Giả định tính {saved.modelVersion}.
            {saved.rateTableChanged ? " Bảng lãi nguồn đã đổi. Tính lại để xem số mới." : ""}
            {saved.modelChanged ? " Giả định của hệ thống đã đổi kể từ bản tính này." : ""}
          </Notice>
        ) : null}
        {!saved && stale ? (
          <Notice
            tone="warning"
            title="Cần tính lại"
            action={
              vm.currency !== currency ? (
                <Button asChild size="sm">
                  <Link href="/tiet-kiem">Về Máy tính để tính lại</Link>
                </Button>
              ) : (
                <Button type="button" size="sm" onClick={() => recalc()} disabled={pending}>
                  Tính lại
                </Button>
              )
            }
          >
            {vm.currency !== currency
              ? `Đơn vị tiền của sổ vừa thay đổi. Kiểm tra số tiền theo ${currency} và tính lại.`
              : "Đầu vào đã thay đổi. Tính lại để xem kết quả mới."}
          </Notice>
        ) : null}
        {error ? (
          <Notice tone="negative" role="alert">
            {error}
          </Notice>
        ) : null}
      </section>

      <fieldset
        className="flex flex-wrap items-center gap-3 text-sm"
        disabled={Boolean(saved) || pending}
      >
        <legend className="mb-1 font-medium">Cách định giá</legend>
        {(["at_end", "hold_to_maturity"] as const).map((v) => (
          <label key={v} className="flex min-h-11 items-center gap-2">
            <input
              type="radio"
              name="valuation"
              className="size-5"
              checked={vm.valuation === v}
              onChange={() => recalc(v)}
            />
            {VALUATION_LABEL[v]}
          </label>
        ))}
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-3">
        <KpiCard
          testId="kpi-final"
          label="Tổng cuối sau thuế"
          value={
            best?.valuation ? <span className="num">{fmt(best.valuation.finalTotal)}</span> : "—"
          }
          caption={
            best
              ? `${best.label} · ${vm.valuationLabel}`
              : "Chưa đủ hai phương án có cùng dòng tiền để xếp hạng."
          }
        />
        <div id="so-rut-duoc" className="flex min-w-0 flex-col gap-2">
          <KpiCard
            testId="kpi-withdrawable"
            label={`Rút được không mất lãi vào ${formatDateFullVi(kpiDate)}`}
            value={withdrawable == null ? "Chưa tính được" : fmt(withdrawable)}
            caption={
              liquidityStrategy
                ? `${liquidityStrategy.label}${needAmount === null ? "" : ` · Cần ${fmt(needAmount)}`}`
                : undefined
            }
          />
          {liquidityWarning ? (
            <ul aria-label="Cảnh báo về nhu cầu rút tiền">
              <SuggestionCard
                s={liquidityWarning}
                action={
                  alternative && needAmount !== null ? (
                    <div>
                      <a
                        className="hidden min-h-11 items-center font-medium text-primary underline md:inline-flex"
                        href={`#so-sanh-${alternative.key}`}
                      >
                        Xem phương án đủ {fmt(needAmount)}
                      </a>
                      <a
                        className="inline-flex min-h-11 items-center font-medium text-primary underline md:hidden"
                        href={`#the-${alternative.key}`}
                      >
                        Xem phương án đủ {fmt(needAmount)}
                      </a>
                    </div>
                  ) : undefined
                }
              />
            </ul>
          ) : null}
        </div>
        <KpiCard
          testId="kpi-diff"
          label="Chênh lệch"
          value={
            best?.valuation && second?.valuation ? (
              <span className="num">
                {fmt(best.valuation.finalTotal - second.valuation.finalTotal)}
              </span>
            ) : (
              "—"
            )
          }
          caption={
            second
              ? `${best!.label} so với ${second.label}${ordinary && ordinary !== best && best?.valuation && ordinary.valuation ? ` · hơn không kỳ hạn ${fmt(best.valuation.finalTotal - ordinary.valuation.finalTotal)}` : ""}`
              : "Chưa đủ hai phương án có cùng dòng tiền để xếp hạng."
          }
        />
      </div>

      <SuggestionList suggestions={vm.suggestions.filter((s) => s.code !== "G03")} />

      <section aria-label="Bảng so sánh" className="flex flex-col gap-2">
        <h2 className="text-block font-[650]">Bảng so sánh</h2>
        <StrategyRows vm={vm} scenarioId={saved?.id ?? null} />
        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-medium">
            Giả định của kết quả
          </summary>
          <ul className="list-disc pl-5 text-muted-foreground">
            {vm.assumptions.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
            <li>
              Lợi suất năm xét cả ngày của các khoản góp. Chọn phương án theo số cuối và ngày bạn
              cần dùng tiền.
            </li>
            <li>
              Cách định giá: {vm.valuationLabel}. Mô hình {vm.modelVersion}, tính ngày{" "}
              {formatDateFullVi(vm.calculatedOn ?? today)}.
            </li>
          </ul>
        </details>
      </section>

      <StrategyChart strategies={vm.strategies} currency={vm.currency} />

      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <Link href={`/tiet-kiem/dao-han${saved ? `?kich-ban=${saved.id}` : ""}`}>
            Mở lịch đáo hạn
          </Link>
        </Button>
        {!saved ? (
          <Button asChild variant="outline">
            <Link href="/tiet-kiem">Sửa đầu vào</Link>
          </Button>
        ) : null}
      </div>

      {!saved && parsedNow ? (
        <SaveScenarioDialog
          open={saveOpen}
          onOpenChange={setSaveOpen}
          calc={parsedNow}
          computedCurrency={vm.currency}
          goals={overview.goals}
          defaultGoalId={draft.goalId}
          save={actions.save}
          summary={`Gốc ${fmt(vm.totalPrincipal)} · Tính đến ${formatDateFullVi(vm.endDate)} · Thuế ${vm.taxLabel} · Mô hình ${vm.modelVersion}`}
        />
      ) : null}
    </div>
  );
}
