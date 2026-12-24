"use client";

/**
 * D38: gửi tiền về nhà — tổng đã gửi theo tháng/năm (từ danh mục gửi tiền), tỷ giá JPY→VND hằng
 * ngày (so với trung bình 30 ngày), quy đổi nhanh, báo khi tỷ giá chạm mức đặt.
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { ArrowDownRight, ArrowUpRight, Bell, Loader2, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import type { RemittanceVM, UpdateRemittanceSettingsInput } from "@/contracts/tools";
import { parseMoneyInput } from "@/domain/money";
import { yenToVnd } from "@/domain/remittance";
import { MoneyInput } from "@/components/forms/money-input";
import { useMoney } from "@/components/providers/currency-provider";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import { RemitAdvisor, type RemitAdvisorActions } from "./remit-advisor";
import {
  RemitDetailsDialog,
  RemitServicesSection,
  type RemitServicesActions,
} from "./remit-services";

export interface RemittanceActions extends RemitAdvisorActions {
  updateRemittanceSettings: (i: UpdateRemittanceSettingsInput) => Promise<Result<{ saved: true }>>;
  /** D55 */
  recordRemitDetails: RemitServicesActions["recordRemitDetails"];
  refreshFxRate: (i: { force?: boolean }) => Promise<Result<{ updated: boolean }>>;
}

const STALE_MS = 6 * 60 * 60 * 1000;
const vnd = (n: number) => `${new Intl.NumberFormat("vi-VN").format(n)} ₫`;
const rateText = (r: number) => r.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
const pct = (p: number) => `${p > 0 ? "+" : ""}${p.toLocaleString("vi-VN")}%`;

function Sparkline({ points }: { points: { rate: number }[] }) {
  if (points.length < 2) return null;
  const rates = points.map((p) => p.rate);
  const min = Math.min(...rates);
  const max = Math.max(...rates);
  const span = max - min || 1;
  const w = 240;
  const h = 56;
  const d = rates
    .map((r, i) => `${(i / (rates.length - 1)) * w},${h - 4 - ((r - min) / span) * (h - 8)}`)
    .join(" ");
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="h-14 w-full"
      role="img"
      aria-label="Tỷ giá 90 ngày gần nhất"
    >
      <polyline
        points={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className="text-primary"
      />
    </svg>
  );
}

export function RemittanceView({ vm, actions }: { vm: RemittanceVM; actions: RemittanceActions }) {
  const money = useMoney();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [refreshing, setRefreshing] = useState(false);
  const [convertText, setConvertText] = useState("50000");
  const [alertText, setAlertText] = useState(
    vm.alertRate === null ? "" : String(vm.alertRate).replace(".", ","),
  );
  const auto = useRef(false);
  const [details, setDetails] = useState<RemittanceVM["recent"][number] | null>(null);
  const fx = vm.fx;
  const rate = fx?.latest.rate ?? null;
  const maxMonth = Math.max(1, ...vm.months.map((m) => m.amount));
  const convert = parseMoneyInput(convertText, "JPY");

  useEffect(() => {
    if (auto.current) return;
    auto.current = true;
    if (fx && Date.now() - fx.fetchedAt < STALE_MS) return;
    void actions.refreshFxRate({}).then((r) => {
      if (r.ok && r.data.updated) router.refresh();
    });
  }, [actions, fx, router]);

  const refresh = () => {
    setRefreshing(true);
    void actions.refreshFxRate({ force: true }).then((r) => {
      setRefreshing(false);
      if (!r.ok) toast.error(r.error.message);
      else router.refresh();
    });
  };

  const save = (patch: UpdateRemittanceSettingsInput, message: string) =>
    startTransition(async () => {
      const r = await actions.updateRemittanceSettings(patch);
      if (!r.ok) toast.error(r.error.message);
      else {
        toast.success(message);
        router.refresh();
      }
    });

  const toggleCategory = (id: string) => {
    const next = vm.categoryIds.includes(id)
      ? vm.categoryIds.filter((x) => x !== id)
      : [...vm.categoryIds, id];
    save({ categoryIds: next }, "Đã lưu danh mục gửi tiền.");
  };

  const saveAlert = () => {
    const v = Number(alertText.replace(",", "."));
    if (alertText.trim() === "") return save({ alertRate: null }, "Đã tắt báo tỷ giá.");
    if (!Number.isFinite(v) || v <= 0) return toast.error("Nhập tỷ giá, ví dụ 165 hoặc 165,5.");
    save({ alertRate: v }, `Sẽ báo khi 1 ¥ ≥ ${rateText(v)} ₫.`);
  };

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <RemitAdvisor vm={vm} actions={actions} />
      <section className="flex flex-col gap-4 rounded-2xl border border-primary/30 bg-linear-to-br from-primary/15 via-accent/30 to-card p-5 lg:p-7">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold tracking-wide text-primary uppercase">
              Đã gửi về nhà năm {vm.today.slice(0, 4)}
            </p>
            <p className="num text-4xl leading-tight font-bold tracking-tight">
              {money.format(vm.thisYear)}
            </p>
            {vm.thisYearVnd !== null ? (
              <p className="num text-sm text-muted-foreground">
                ≈ {vnd(vm.thisYearVnd)} theo tỷ giá hôm nay
              </p>
            ) : null}
          </div>
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">12 tháng gần nhất</dt>
              <dd className="num font-semibold">{money.format(vm.last12)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">TB tháng có gửi</dt>
              <dd className="num font-semibold">{money.format(vm.avgPerMonth)}</dd>
            </div>
          </dl>
        </div>
        <div
          className="flex h-32 items-end gap-1.5"
          role="img"
          aria-label="Số tiền gửi về nhà 12 tháng gần nhất"
        >
          {vm.months.map((m) => (
            <div
              key={m.month}
              className="flex h-full flex-1 flex-col items-center justify-end gap-1"
            >
              <div
                className={cn("w-full rounded-t-md", m.amount > 0 ? "bg-primary/70" : "bg-muted")}
                style={{ height: `${Math.max(3, (m.amount / maxMonth) * 100)}%` }}
                title={`${m.label}: ${money.format(m.amount)}`}
              />
              <span className="text-[0.625rem] text-muted-foreground">{m.label}</span>
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section
          aria-label="Tỷ giá"
          className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-muted-foreground">Tỷ giá yên → đồng</h2>
              {fx ? (
                <p className="num text-3xl font-bold">1 ¥ = {rateText(fx.latest.rate)} ₫</p>
              ) : (
                <p className="text-sm text-muted-foreground">Đang lấy tỷ giá…</p>
              )}
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={refresh} disabled={refreshing}>
              {refreshing ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <RefreshCw aria-hidden="true" className="size-4" />
              )}
              Cập nhật
            </Button>
          </div>
          {fx ? (
            <>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {fx.changePct !== null ? (
                  <span
                    className={cn(
                      "flex items-center gap-1",
                      fx.changePct >= 0 ? "text-positive" : "text-negative",
                    )}
                  >
                    {fx.changePct >= 0 ? (
                      <ArrowUpRight aria-hidden="true" className="size-4" />
                    ) : (
                      <ArrowDownRight aria-hidden="true" className="size-4" />
                    )}
                    {pct(fx.changePct)} so với lần trước
                  </span>
                ) : null}
                <span className="text-muted-foreground">
                  TB 30 ngày {rateText(fx.avg30)} ₫ (thấp {rateText(fx.low30)} – cao{" "}
                  {rateText(fx.high30)})
                </span>
              </div>
              <p
                className={cn(
                  "rounded-lg px-3 py-2 text-sm",
                  fx.vsAvg30Pct >= 0.5
                    ? "bg-positive-surface text-positive"
                    : fx.vsAvg30Pct <= -0.5
                      ? "bg-warning-surface text-warning"
                      : "bg-muted",
                )}
              >
                {fx.points30 < 5
                  ? "Đang gom dữ liệu tỷ giá; sau vài ngày sẽ so được với trung bình."
                  : fx.vsAvg30Pct >= 0.5
                    ? `Hôm nay được nhiều đồng hơn trung bình 30 ngày ${pct(fx.vsAvg30Pct)}: thời điểm tốt để gửi.`
                    : fx.vsAvg30Pct <= -0.5
                      ? `Hôm nay thấp hơn trung bình 30 ngày ${pct(fx.vsAvg30Pct)}: nếu chưa gấp, có thể chờ thêm.`
                      : "Tỷ giá quanh mức trung bình 30 ngày."}
              </p>
              <Sparkline points={fx.history.slice(-90)} />
              <p className="text-xs text-muted-foreground">
                Ngày {fmtDate(fx.latest.date, vm.today)} · nguồn {fx.latest.source}. Tỷ giá tham
                khảo (giữa thị trường); ngân hàng/dịch vụ chuyển tiền tính phí và tỷ giá riêng.
              </p>
            </>
          ) : null}

          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <label htmlFor="fx-convert" className="text-sm font-medium">
              Quy đổi nhanh
            </label>
            <div className="flex items-center gap-2">
              <div className="max-w-40">
                <MoneyInput id="fx-convert" value={convertText} onValueChange={setConvertText} />
              </div>
              <span className="num text-sm font-semibold">
                ≈ {rate && convert.ok ? vnd(yenToVnd(convert.value, rate)) : "—"}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <label htmlFor="fx-alert" className="flex items-center gap-1.5 text-sm font-medium">
              <Bell aria-hidden="true" className="size-4" />
              Báo khi 1 ¥ ≥ … ₫
            </label>
            <div className="flex items-center gap-2">
              <Input
                id="fx-alert"
                inputMode="decimal"
                value={alertText}
                onChange={(e) => setAlertText(e.target.value)}
                placeholder={rate ? rateText(Math.ceil(rate + 1)) : "165"}
                className="max-w-32"
              />
              <Button type="button" variant="outline" onClick={saveAlert} disabled={pending}>
                Lưu
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Kiểm mỗi tối 21:00 và báo về điện thoại (bật ở trang Thông báo). Để trống rồi Lưu để
              tắt.
            </p>
          </div>
        </section>

        <RemitServicesSection vm={vm} actions={actions} />
        {details ? (
          <RemitDetailsDialog
            item={details}
            serviceNames={vm.serviceNames}
            today={vm.today}
            action={actions.recordRemitDetails}
            onClose={() => setDetails(null)}
          />
        ) : null}
        <section
          aria-label="Lần gửi gần đây"
          className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5"
        >
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-muted-foreground">
            <Send aria-hidden="true" className="size-4" />
            Lần gửi gần đây
          </h2>
          {vm.recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Chưa có giao dịch nào trong danh mục gửi tiền. Ghi khoản gửi về nhà là một khoản chi
              trong danh mục bên dưới (phí chuyển tiền ghi riêng nếu muốn).
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {vm.recent.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setDetails(r)}
                    className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left"
                    aria-label={`Lần gửi ${fmtDate(r.date, vm.today)}: ghi dịch vụ và số ₫ nhận`}
                    data-testid="remit-recent-row"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{r.label ?? "Gửi về nhà"}</p>
                      <p className="text-xs text-muted-foreground">
                        {fmtDate(r.date, vm.today)} · {r.account}
                        {r.service ? ` · ${r.service}` : ""}
                      </p>
                      {r.receivedVnd === null ? (
                        <p className="text-xs font-medium text-primary">Ghi dịch vụ, số ₫ nhận</p>
                      ) : null}
                    </div>
                    <div className="text-right">
                      <p className="num font-semibold">{money.format(r.amount)}</p>
                      {r.receivedVnd !== null ? (
                        <p className="num text-xs text-muted-foreground">
                          nhà nhận {vnd(r.receivedVnd)}
                          {r.lossPct !== null
                            ? ` · hao hụt ${r.lossPct.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%`
                            : ""}
                        </p>
                      ) : r.vndNow !== null ? (
                        <p className="num text-xs text-muted-foreground">
                          ≈ {vnd(r.vndNow)} hôm nay
                        </p>
                      ) : null}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <p className="text-sm font-medium">Danh mục tính là gửi về nhà</p>
            {vm.categories.length === 0 ? (
              <p className="text-sm text-muted-foreground">Chưa có danh mục chi nào.</p>
            ) : (
              <div role="group" aria-label="Danh mục gửi về nhà" className="flex flex-wrap gap-2">
                {vm.categories
                  .filter((c) => !c.archived || vm.categoryIds.includes(c.id))
                  .map((c) => {
                    const on = vm.categoryIds.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        aria-pressed={on}
                        disabled={pending}
                        onClick={() => toggleCategory(c.id)}
                        className={cn(
                          "min-h-11 rounded-lg border px-3 text-sm font-medium",
                          on
                            ? "border-primary bg-accent text-accent-foreground"
                            : "border-input bg-card hover:bg-muted",
                        )}
                      >
                        {c.name}
                      </button>
                    );
                  })}
              </div>
            )}
            {vm.autoDetected ? (
              <p className="text-xs text-muted-foreground">
                {vm.categoryIds.length > 0
                  ? "App tự nhận theo tên danh mục; bấm để chọn lại."
                  : "Chưa thấy danh mục kiểu “Gửi tiền về nhà”. Chọn danh mục bạn dùng, hoặc tạo mới ở Cài đặt → Danh mục."}
              </p>
            ) : null}
          </div>
        </section>
      </div>

      {vm.categoryIds.length === 0 && !vm.autoDetected ? (
        <Notice title="Chưa chọn danh mục">Chọn ít nhất một danh mục để tính tổng đã gửi.</Notice>
      ) : null}
    </div>
  );
}
