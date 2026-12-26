"use client";

/**
 * D57: Gửi về nhà theo chiến thuật của chủ: lương về (ngày 15–18) gửi cả số mỗi tháng trong MỘT
 * lệnh qua DCOM, không chia nhỏ, không gom tháng, không chờ tỷ giá; trước khi bấm chỉ so tỷ giá
 * dịch vụ với giá giữa thị trường. Tiền thưởng gửi ngay một lệnh riêng.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  CalendarCheck,
  CalendarHeart,
  Gift,
  Loader2,
  Plus,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { Result } from "@/contracts";
import type { PaydayExplanation } from "@/contracts/payday";
import type { RemittanceVM, UpdateRemittanceSettingsInput } from "@/contracts/tools";
import type { LocalDate } from "@/domain/dates";
import type { FeeTier, RemitPlan } from "@/domain/remittance/advisor";
import { tierFee } from "@/domain/remittance/advisor";
import { spreadCheck, type ScheduleStatus } from "@/domain/remittance/schedule";
import { DateInput } from "@/components/forms/date-input";
import { MoneyInput } from "@/components/forms/money-input";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import { plannedRecipientFor } from "@/domain/remittance/dependents";
import { RemitDependents } from "./remit-dependents";
import { RemitRecordDialog, type RecordRemittanceAction } from "./remit-record-dialog";
import { RemitSendWizard, type RemitSendActions } from "./remit-send-wizard";

export interface RemitAdvisorActions extends RemitSendActions {
  updateRemittanceSettings: (i: UpdateRemittanceSettingsInput) => Promise<Result<{ saved: true }>>;
  backfillFxHistory: () => Promise<Result<{ added: number; missing: number }>>;
  explainRemittance: () => Promise<Result<PaydayExplanation>>;
  /** D58 */
  recordRemittance: RecordRemittanceAction;
}

const vndText = (n: number) => `${new Intl.NumberFormat("vi-VN").format(Math.round(n))} ₫`;
const rateText = (r: number) => r.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
const pctText = (p: number) => `${p.toLocaleString("vi-VN", { maximumFractionDigits: 2 })} %`;
const num = (s: string) => Number(s.replace(",", "."));

const STATUS: Record<ScheduleStatus, { label: string; cls: string }> = {
  sent: { label: "Đã gửi tháng này", cls: "bg-positive-surface text-positive" },
  partial: { label: "Mới gửi một phần", cls: "bg-warning-surface text-warning" },
  before_window: { label: "Chưa tới lịch", cls: "bg-muted text-muted-foreground" },
  in_window: { label: "Đến lịch gửi", cls: "bg-accent text-accent-foreground" },
  last_day: { label: "Ngày cuối khung", cls: "bg-warning-surface text-warning" },
  overdue: { label: "Quá lịch, chưa gửi", cls: "bg-negative-surface text-negative" },
};

const card = "flex flex-col gap-3 rounded-2xl border border-border bg-card p-5";

/** Tỷ giá 180 ngày: đường tỷ giá, trung bình 6 tháng, các lần gửi (chỉ để xem). */
function RateChart({
  history,
  avg,
  sends,
  today,
}: {
  history: { date: LocalDate; rate: number }[];
  avg: number;
  sends: { date: LocalDate; amount: number }[];
  today: LocalDate;
}) {
  const money = useMoney();
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  if (history.length < 2) return null;
  const w = 600;
  const h = 180;
  const padL = 8;
  const padR = 64;
  const padY = 14;
  const rates = history.map((p) => p.rate);
  const min = Math.min(...rates, avg);
  const max = Math.max(...rates, avg);
  const span = max - min || 1;
  const x = (i: number) => padL + (i / (history.length - 1)) * (w - padL - padR);
  const y = (r: number) => padY + (1 - (r - min) / span) * (h - 2 * padY);
  const line = history.map((p, i) => `${x(i)},${y(p.rate)}`).join(" ");
  const idxOf = (d: LocalDate) => {
    let k = -1;
    history.forEach((p, i) => {
      if (p.date <= d) k = i;
    });
    return k;
  };
  const sel = hover !== null ? history[hover]! : history[history.length - 1]!;
  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="num flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {fmtDate(sel.date, today)}: 1 ¥ ={" "}
          <strong className="text-foreground">{rateText(sel.rate)} ₫</strong>
        </span>
        <span>Di chuột / chạm để xem từng ngày</span>
      </figcaption>
      <svg
        ref={ref}
        viewBox={`0 0 ${w} ${h}`}
        className="h-44 w-full touch-none"
        role="img"
        aria-label={`Tỷ giá ${history.length} ngày; trung bình ${rateText(avg)}`}
        onPointerMove={(e) => {
          const box = ref.current?.getBoundingClientRect();
          if (!box) return;
          const px = ((e.clientX - box.left) / box.width) * w;
          const i = Math.round(((px - padL) / (w - padL - padR)) * (history.length - 1));
          setHover(Math.max(0, Math.min(history.length - 1, i)));
        }}
        onPointerLeave={() => setHover(null)}
      >
        <line
          x1={padL}
          x2={w - padR}
          y1={y(avg)}
          y2={y(avg)}
          stroke="var(--muted-foreground)"
          strokeWidth="1"
          opacity="0.6"
        />
        <text x={w - padR + 4} y={y(avg) + 4} className="fill-muted-foreground text-[11px]">
          TB {rateText(avg)}
        </text>
        <polyline
          points={line}
          fill="none"
          stroke="var(--primary)"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        {sends.map((s, k) => {
          const i = idxOf(s.date);
          if (i < 0) return null;
          return (
            <circle
              key={k}
              cx={x(i)}
              cy={y(history[i]!.rate)}
              r="5"
              fill="var(--card)"
              stroke="var(--foreground)"
              strokeWidth="2"
            >
              <title>{`Đã gửi ${money.format(s.amount)} ngày ${fmtDate(s.date, today)}`}</title>
            </circle>
          );
        })}
        {hover !== null ? (
          <>
            <line
              x1={x(hover)}
              x2={x(hover)}
              y1={padY}
              y2={h - padY}
              stroke="var(--border)"
              strokeWidth="1"
            />
            <circle
              cx={x(hover)}
              cy={y(sel.rate)}
              r="4.5"
              fill="var(--primary)"
              stroke="var(--card)"
              strokeWidth="2"
            />
          </>
        ) : (
          <circle
            cx={x(history.length - 1)}
            cy={y(sel.rate)}
            r="4.5"
            fill="var(--primary)"
            stroke="var(--card)"
            strokeWidth="2"
          />
        )}
      </svg>
      <p className="text-xs text-muted-foreground">
        Đường liền: tỷ giá giữa thị trường mỗi ngày. Vòng tròn: các lần bạn đã gửi. Chỉ để xem:
        chiến thuật gửi đúng lịch, không chờ tỷ giá.
      </p>
    </figure>
  );
}

function PlanForm({
  plan,
  rate,
  save,
  pending,
}: {
  plan: RemitPlan;
  rate: number | null;
  save: (p: RemitPlan) => void;
  pending: boolean;
}) {
  const money = useMoney();
  const [target, setTarget] = useState(
    plan.monthlyTargetJpy === null ? "" : String(plan.monthlyTargetJpy),
  );
  const [startDay, setStartDay] = useState(String(plan.windowStartDay));
  const [endDay, setEndDay] = useState(String(plan.windowEndDay));
  const [spread, setSpread] = useState(String(plan.maxSpreadPct).replace(".", ","));
  const [service, setService] = useState(plan.service);
  const [tiers, setTiers] = useState<{ upTo: string; fee: string }[]>(
    plan.feeTiers.map((t) => ({ upTo: String(t.upToJpy), fee: String(t.feeJpy) })),
  );
  const [usageDate, setUsageDate] = useState<string>(plan.usageDate ?? "");
  const [events, setEvents] = useState(plan.events);
  const [evName, setEvName] = useState("");
  const [evDate, setEvDate] = useState("");
  const [evAmount, setEvAmount] = useState("");
  const targetValue = money.read(target);

  const submit = () => {
    const s = Math.round(num(startDay));
    const e = Math.round(num(endDay));
    if (!(s >= 1 && s <= 31 && e >= s && e <= 31)) {
      toast.error("Khung ngày gửi: từ ngày 1–31, ngày cuối không trước ngày đầu.");
      return;
    }
    const feeTiers: FeeTier[] = tiers
      .map((t) => ({ upToJpy: money.read(t.upTo) ?? 0, feeJpy: money.read(t.fee) ?? 0 }))
      .filter((t) => t.upToJpy > 0)
      .sort((a, b) => a.upToJpy - b.upToJpy);
    save({
      ...plan,
      monthlyTargetJpy: target.trim() === "" ? null : (targetValue ?? null),
      windowStartDay: s,
      windowEndDay: e,
      maxSpreadPct: Number.isFinite(num(spread)) && num(spread) >= 0 ? num(spread) : 0.35,
      service: service.trim() || "DCOM",
      feeTiers,
      // Phí theo bậc thay cho phí cố định/% kiểu cũ (tỷ giá dịch vụ nhập mỗi lần đã gồm chênh).
      feeFixedJpy: feeTiers.length > 0 ? 0 : plan.feeFixedJpy,
      feePct: feeTiers.length > 0 ? 0 : plan.feePct,
      usageDate: /^\d{4}-\d{2}-\d{2}$/.test(usageDate) ? (usageDate as LocalDate) : null,
      events,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Số gửi mỗi tháng (¥)
          <MoneyInput value={target} onValueChange={setTarget} placeholder="150.000" />
          <span className="num text-xs font-normal text-muted-foreground">
            {targetValue && rate
              ? `≈ ${vndText(Math.round((targetValue * rate) / 1000) * 1000)} theo giá giữa hôm nay`
              : "Gửi cả số này trong một lệnh mỗi tháng."}
          </span>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Khung gửi: từ ngày
            <Input
              inputMode="numeric"
              className="num"
              value={startDay}
              onChange={(e) => setStartDay(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            đến ngày
            <Input
              inputMode="numeric"
              className="num"
              value={endDay}
              onChange={(e) => setEndDay(e.target.value)}
            />
          </label>
          <span className="col-span-2 text-xs font-normal text-muted-foreground">
            Đã dùng Nhận lương thì khung bắt đầu từ ngày bạn bấm Nhận lương và dài bằng số ngày này
            (15–18 = 4 ngày); ngày ở đây chỉ để đoán khi chưa bấm.
          </span>
        </div>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Dịch vụ gửi
          <Input value={service} maxLength={40} onChange={(e) => setService(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Khoảng cách tỷ giá tối đa để chuyển luôn (%)
          <Input
            inputMode="decimal"
            className="num"
            value={spread}
            onChange={(e) => setSpread(e.target.value)}
          />
          <span className="text-xs font-normal text-muted-foreground">
            Rộng hơn mức này thì chờ 1–2 ngày; tới ngày cuối khung vẫn chuyển.
          </span>
        </label>
      </div>

      <fieldset className="flex flex-col gap-2 border-t border-border pt-3">
        <legend className="text-sm font-semibold">
          Phí theo bậc của dịch vụ (trả thêm mỗi lệnh)
        </legend>
        {tiers.map((t, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
            <label className="flex flex-col gap-1 text-xs font-medium">
              Lệnh đến (¥)
              <MoneyInput
                value={t.upTo}
                onValueChange={(v) =>
                  setTiers((xs) => xs.map((x, k) => (k === i ? { ...x, upTo: v } : x)))
                }
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium">
              Phí (¥)
              <MoneyInput
                value={t.fee}
                onValueChange={(v) =>
                  setTiers((xs) => xs.map((x, k) => (k === i ? { ...x, fee: v } : x)))
                }
              />
            </label>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Xóa bậc phí"
              onClick={() => setTiers((xs) => xs.filter((_, k) => k !== i))}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => setTiers((xs) => [...xs, { upTo: "", fee: "" }])}
        >
          <Plus aria-hidden="true" />
          Thêm bậc phí
        </Button>
      </fieldset>

      <label className="flex flex-col gap-1 border-t border-border pt-3 text-sm font-medium">
        Ngày cần dùng tiền ở Việt Nam (không bắt buộc)
        <DateInput value={usageDate} onValueChange={setUsageDate} />
        <span className="text-xs font-normal text-muted-foreground">
          Sáu tháng trước ngày này, các lần gửi tới kỳ đáo hạn sẽ được khuyên cho đáo hạn thay vì
          tái tục (xem Tiền ở quê).
        </span>
      </label>

      <fieldset className="flex flex-col gap-2 border-t border-border pt-3">
        <legend className="flex items-center gap-1.5 text-sm font-semibold">
          <CalendarHeart aria-hidden="true" className="size-4" />
          Dịp cần gửi
        </legend>
        {events.length > 0 ? (
          <ul className="flex flex-col divide-y divide-border">
            {events.map((e, i) => (
              <li
                key={`${e.date}-${i}`}
                className="num flex items-center justify-between gap-2 py-1.5 text-sm"
              >
                <span>
                  <strong className="font-medium">{e.name}</strong> · {e.date.slice(8)}/
                  {e.date.slice(5, 7)}/{e.date.slice(0, 4)}
                  {e.amountVnd ? ` · ${vndText(e.amountVnd)}` : ""}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Xóa ${e.name}`}
                  onClick={() => setEvents((xs) => xs.filter((_, k) => k !== i))}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto] sm:items-end">
          <label className="flex flex-col gap-1 text-xs font-medium">
            Tên dịp
            <Input
              value={evName}
              onChange={(e) => setEvName(e.target.value)}
              placeholder="Ví dụ: Đám cưới em"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium">
            Ngày
            <DateInput value={evDate} onValueChange={setEvDate} />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium">
            Số ₫ cần
            <Input
              inputMode="numeric"
              value={evAmount}
              onChange={(e) => setEvAmount(e.target.value)}
              placeholder="10.000.000"
            />
          </label>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (!evName.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(evDate)) {
                toast.error("Nhập tên và ngày của dịp.");
                return;
              }
              const amt = Number(evAmount.replace(/[^\d]/g, ""));
              setEvents((xs) => [
                ...xs,
                { name: evName.trim(), date: evDate as LocalDate, amountVnd: amt > 0 ? amt : null },
              ]);
              setEvName("");
              setEvDate("");
              setEvAmount("");
            }}
          >
            <Plus aria-hidden="true" />
            Thêm dịp
          </Button>
        </div>
      </fieldset>

      <div>
        <Button type="button" onClick={submit} disabled={pending} data-testid="remit-plan-save">
          {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          Lưu kế hoạch gửi
        </Button>
      </div>
    </div>
  );
}

export function RemitAdvisor({ vm, actions }: { vm: RemittanceVM; actions: RemitAdvisorActions }) {
  const money = useMoney();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [ai, setAi] = useState<PaydayExplanation | null>(null);
  const [aiPending, setAiPending] = useState(false);
  const [send, setSend] = useState<null | { bonus: boolean; serviceRate: number | null }>(null);
  const [svcRate, setSvcRate] = useState("");
  const [recording, setRecording] = useState(false);
  // D59: người nhận lệnh tháng này theo lịch 扶養控除 (undefined = không có lịch).
  const planned = plannedRecipientFor(vm.dependents.plans, vm.today.slice(0, 7));
  const plannedName =
    planned === undefined || vm.plan.recipients.length === 0
      ? null
      : planned
        ? (vm.plan.recipients.find((r) => r.id === planned)?.name ?? null)
        : "ai cũng được";
  const started = useRef(false);
  const a = vm.advice;
  const today = vm.today;
  const plan = vm.plan;
  const sch = vm.schedule;
  const mid = vm.fx?.latest.rate ?? null;
  const coverage = a?.fx?.coverageDays ?? 0;

  // Chưa đủ 6 tháng tỷ giá ⇒ tải bù một lần khi mở trang (cho biểu đồ).
  useEffect(() => {
    if (started.current || coverage >= 150) return;
    started.current = true;
    setLoadingHistory(true);
    void actions
      .backfillFxHistory()
      .then((r) => {
        if (r.ok && r.data.added > 0) router.refresh();
      })
      .finally(() => setLoadingHistory(false));
  }, [actions, coverage, router]);

  const history = useMemo(() => (vm.fx?.history ?? []).slice(-181), [vm.fx]);

  const savePlan = (next: RemitPlan) =>
    startTransition(async () => {
      // Chiến thuật không chờ tỷ giá ⇒ bỏ luôn báo "khi 1 ¥ ≥ …" cũ nếu có.
      const r = await actions.updateRemittanceSettings({ plan: next, alertRate: null });
      if (!r.ok) toast.error(r.error.message);
      else {
        toast.success("Đã lưu kế hoạch gửi.");
        router.refresh();
      }
    });

  const askAi = async () => {
    setAiPending(true);
    try {
      const r = await actions.explainRemittance();
      if (r.ok) setAi(r.data);
      else toast.error(r.error.message);
    } finally {
      setAiPending(false);
    }
  };

  const target = sch?.target ?? plan.monthlyTargetJpy ?? 150_000;
  const left = sch ? Math.max(0, sch.target - sch.sentJpy) : target;
  const amount = sch?.status === "sent" ? target : left;
  const serviceRate = num(svcRate);
  const check =
    mid && Number.isFinite(serviceRate) && serviceRate > 0
      ? spreadCheck(mid, serviceRate, plan, sch)
      : null;
  const fee = tierFee(plan, amount);
  const remitCat = vm.categoryIds[0];
  const recordHref = `?ai=1&form=transaction&type=expense&amount=${amount}${remitCat ? `&categoryId=${encodeURIComponent(remitCat)}` : ""}&note=${encodeURIComponent("Gửi về nhà")}`;
  // D58: khung theo ngày bấm Nhận lương ⇒ "chưa tới lịch" nghĩa là đang chờ lương.
  const st = sch
    ? sch.status === "before_window" && sch.payMode
      ? sch.payLate
        ? { label: "Lương về chưa?", cls: "bg-warning-surface text-warning" }
        : { label: "Chờ lương", cls: "bg-muted text-muted-foreground" }
      : STATUS[sch.status]
    : null;
  const fx = a?.fx ?? null;

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="remit-advisor">
      {vm.send && send ? (
        <RemitSendWizard
          open
          onOpenChange={(o) => !o && setSend(null)}
          options={vm.send}
          plan={plan}
          advice={a}
          actions={actions}
          today={today}
          services={vm.services}
          serviceNames={vm.serviceNames}
          schedule={sch}
          bonus={send.bonus}
          initialServiceRate={send.serviceRate}
          defaultRecipientId={send.bonus ? undefined : planned}
        />
      ) : null}
      {vm.send && recording ? (
        <RemitRecordDialog
          open
          onOpenChange={(o) => !o && setRecording(false)}
          plan={plan}
          today={today}
          defaultAmount={amount}
          accounts={vm.send.accounts}
          defaultAccountId={vm.send.defaultAccountId ?? null}
          initialServiceRate={check ? serviceRate : null}
          action={actions.recordRemittance}
          defaultRecipientId={planned}
        />
      ) : null}

      <section
        className="flex flex-col gap-4 rounded-2xl border border-primary/30 bg-accent/30 p-5 lg:p-6"
        data-testid="remit-month"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">
            Gửi về nhà tháng {today.slice(5, 7)}/{today.slice(0, 4)}
          </h2>
          {st ? (
            <span
              className={cn("rounded-full px-3 py-1 text-sm font-semibold", st.cls)}
              data-testid="remit-status"
            >
              {st.label}
            </span>
          ) : null}
        </div>
        {sch ? (
          <>
            <p className="num text-base font-medium" data-testid="remit-headline">
              {sch.headline}
            </p>
            {plannedName && sch.status !== "sent" ? (
              <p className="text-sm" data-testid="remit-planned-recipient">
                Lệnh tháng này gửi cho: <strong>{plannedName}</strong>
                <span className="text-muted-foreground"> (theo lịch 扶養控除 bên dưới)</span>
              </p>
            ) : null}
            <div className="flex flex-col gap-1">
              <div className="num flex justify-between text-xs text-muted-foreground">
                <span>
                  Đã gửi {money.format(sch.sentJpy)} / {money.format(sch.target)}
                </span>
                <span>
                  {sch.payMode && !sch.payReceivedOn
                    ? "Chờ bấm Nhận lương"
                    : `Khung ${sch.windowStart.slice(8)}–${sch.windowEnd.slice(8)}/${sch.windowEnd.slice(5, 7)}`}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-primary"
                  style={{
                    width: `${Math.min(100, (sch.sentJpy / Math.max(1, sch.target)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Chọn danh mục gửi tiền về nhà (bên dưới) để app theo dõi lịch gửi mỗi tháng.
          </p>
        )}

        {/* Kiểm khoảng cách tỷ giá dịch vụ */}
        <div
          className="flex flex-col gap-2 rounded-xl bg-card/90 p-3 shadow-xs"
          data-testid="remit-spread"
        >
          <label className="flex flex-col gap-1 text-sm font-medium">
            Tỷ giá {plan.service || "dịch vụ"} đang báo (1 ¥ = ? ₫)
            <Input
              inputMode="decimal"
              className="num"
              value={svcRate}
              placeholder={mid ? rateText(Math.round(mid * 0.9975 * 100) / 100) : "160,5"}
              onChange={(e) => setSvcRate(e.target.value)}
            />
          </label>
          {mid ? (
            <p className="num text-xs text-muted-foreground">
              Giá giữa thị trường hôm nay: 1 ¥ = {rateText(mid)} ₫ · ngưỡng chuyển luôn{" "}
              {pctText(plan.maxSpreadPct)}
              {vm.threshold ? (
                <>
                  {" "}
                  ⇒{" "}
                  <strong data-testid="remit-threshold">
                    {plan.service || "dịch vụ"} báo từ {rateText(vm.threshold)} ₫ trở lên thì chuyển
                  </strong>
                </>
              ) : null}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">Chưa có giá giữa thị trường hôm nay.</p>
          )}
          {check ? (
            <p
              className={cn(
                "num rounded-lg px-3 py-2 text-sm font-medium",
                check.verdict === "wait"
                  ? "bg-warning-surface text-warning"
                  : "bg-positive-surface text-positive",
              )}
              data-testid="remit-spread-verdict"
            >
              {check.text} Gửi {money.format(amount)} ⇒ nhà nhận {vndText(amount * serviceRate)}
              {fee !== null ? `, phí ${money.format(fee)} trả thêm` : ""}.
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-2">
          {vm.send ? (
            <Button
              type="button"
              onClick={() => setSend({ bonus: false, serviceRate: check ? serviceRate : null })}
              data-testid="remit-send-open"
            >
              <Send aria-hidden="true" />
              Gửi tiền về nhà
            </Button>
          ) : null}
          {vm.send ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setSend({ bonus: true, serviceRate: check ? serviceRate : null })}
              data-testid="remit-bonus-open"
            >
              <Gift aria-hidden="true" />
              Gửi tiền thưởng
            </Button>
          ) : null}
          {vm.send ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setRecording(true)}
              data-testid="remit-record"
            >
              Đã gửi rồi, chỉ ghi lại
            </Button>
          ) : (
            <Button asChild variant="outline">
              <Link href={recordHref} data-testid="remit-record">
                Đã gửi rồi, chỉ ghi lại
              </Link>
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={askAi}
            disabled={aiPending}
            data-testid="remit-ai"
          >
            {aiPending ? (
              <Loader2 aria-hidden="true" className="animate-spin" />
            ) : (
              <Sparkles aria-hidden="true" />
            )}
            Nhờ AI xem lại
          </Button>
        </div>
        {ai ? (
          <div className="rounded-xl bg-card p-3 text-sm" data-testid="remit-ai-result">
            <p className="font-medium">{ai.summary}</p>
            <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-muted-foreground">
              {ai.tips.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section className={card} data-testid="remit-rules">
        <h3 className="flex items-center gap-2 font-semibold">
          <CalendarCheck aria-hidden="true" className="size-4" />
          Chiến thuật của bạn
        </h3>
        <ul className="num flex list-disc flex-col gap-1 pl-5 text-sm">
          <li>
            {sch?.payMode
              ? `Bấm Nhận lương xong (thường ngày ${plan.windowStartDay}), trong ${Math.max(0, plan.windowEndDay - plan.windowStartDay) + 1} ngày`
              : `Ngày ${plan.windowStartDay}–${plan.windowEndDay} mỗi tháng (lương về)`}
            : gửi cả {money.format(target)} trong một lệnh {plan.service}, không chia nhỏ, không gom
            tháng.
          </li>
          <li>
            Trước khi bấm, so tỷ giá {plan.service} với giá giữa: khoảng cách ≤{" "}
            {pctText(plan.maxSpreadPct)} thì chuyển luôn; rộng hơn hẳn thì chờ 1–2 ngày, tới ngày
            cuối khung vẫn chuyển.
          </li>
          <li>Yên lên hay xuống vẫn gửi đúng lịch: chờ chỉ mất thêm lãi ở quê.</li>
          <li>Có tiền thưởng: gửi ngay trong một lệnh riêng.</li>
          {plan.feeTiers.length > 0 ? (
            <li>
              Phí {plan.service}:{" "}
              {[...plan.feeTiers]
                .sort((x, y) => x.upToJpy - y.upToJpy)
                .map((t) => `≤ ${money.format(t.upToJpy)}: ${money.format(t.feeJpy)}`)
                .join("; ")}
              .
            </li>
          ) : null}
          <li>
            Tiền về là cộng vào{" "}
            <Link
              href="/tien-viet"
              className="font-medium text-primary underline underline-offset-2"
            >
              Tiền ở quê
            </Link>{" "}
            (lãi tự tính theo tháng, nhắc đáo hạn).
          </li>
        </ul>
      </section>

      <RemitDependents vm={vm} save={actions.updateRemittanceSettings} />

      {/* Tỷ giá 6 tháng (chỉ để xem) */}
      {fx ? (
        <section className={card}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-semibold">Tỷ giá {Math.min(180, fx.coverageDays)} ngày qua</h3>
            {loadingHistory ? (
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Loader2 aria-hidden="true" className="size-3 animate-spin" />
                Đang tải thêm lịch sử…
              </span>
            ) : null}
          </div>
          <RateChart
            history={history}
            avg={fx.avg180}
            sends={vm.recent.map((r) => ({ date: r.date, amount: r.amount }))}
            today={today}
          />
          <dl className="num grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs text-muted-foreground">TB 30 ngày</dt>
              <dd className="font-semibold">{rateText(fx.avg30)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">TB 90 ngày</dt>
              <dd className="font-semibold">{rateText(fx.avg90)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">TB 180 ngày</dt>
              <dd className="font-semibold">{rateText(fx.avg180)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Dao động mỗi ngày</dt>
              <dd className="font-semibold">±{pctText(fx.volatilityPct)}</dd>
            </div>
          </dl>
        </section>
      ) : null}

      {a ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 [&>*]:min-w-0">
          {/* Lịch sử 6 tháng */}
          <section className={card}>
            <h3 className="font-semibold">Bạn đã gửi 6 tháng qua</h3>
            <div className="-mx-1 overflow-x-auto px-1">
              <table className="num w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th scope="col" className="py-1.5 font-medium">
                      Tháng
                    </th>
                    <th scope="col" className="py-1.5 text-right font-medium">
                      Đã gửi
                    </th>
                    <th scope="col" className="py-1.5 text-right font-medium">
                      ≈ ₫ khi gửi
                    </th>
                    <th scope="col" className="py-1.5 text-right font-medium">
                      Tỷ giá TB
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {a.history.months.map((m) => (
                    <tr key={m.month} className="border-b border-border last:border-0">
                      <th scope="row" className="py-1.5 text-left font-medium">
                        {m.month.slice(5)}/{m.month.slice(0, 4)}
                      </th>
                      <td className="py-1.5 text-right">{m.jpy > 0 ? money.format(m.jpy) : "—"}</td>
                      <td className="py-1.5 text-right">{m.vnd > 0 ? vndText(m.vnd) : "—"}</td>
                      <td className="py-1.5 text-right">
                        {m.avgRate !== null ? rateText(m.avgRate) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="num text-sm text-muted-foreground">
              Trung bình {money.format(a.history.avgPerMonth6)}/tháng, {a.history.sends6} lần
              {a.history.typicalDay !== null
                ? `, thường gửi quanh ngày ${Math.round(a.history.typicalDay)}`
                : ""}
              .
              {a.history.timingGainVnd !== null &&
              a.history.achievedRate !== null &&
              a.history.marketRate !== null
                ? ` Tỷ giá bạn được ${rateText(a.history.achievedRate)} so với thị trường ${rateText(a.history.marketRate)}: ${a.history.timingGainVnd >= 0 ? "được thêm" : "hụt"} ≈ ${vndText(Math.abs(a.history.timingGainVnd))}.`
                : ""}
            </p>
          </section>

          {/* Năng lực + nghĩa vụ */}
          <section className={card}>
            <h3 className="font-semibold">Sức gửi của bạn</h3>
            <dl className="num grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Thu TB/tháng</dt>
                <dd className="font-semibold">{money.format(a.capacity.avgIncome)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Chi TB/tháng (không tính gửi)</dt>
                <dd className="font-semibold">{money.format(a.capacity.avgExpense)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Dư TB/tháng</dt>
                <dd className={cn("font-semibold", a.capacity.avgSurplus < 0 && "text-negative")}>
                  {money.format(a.capacity.avgSurplus)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Gửi đều bền vững</dt>
                <dd className="font-semibold">
                  {money.format(a.capacity.sustainableMonthly)}/tháng
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Còn tiêu được tới lương</dt>
                <dd className="font-semibold">{money.format(a.money.availableUntilPayday)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Ngân sách kỳ còn phải tiêu</dt>
                <dd className="font-semibold">
                  {money.format(Math.max(0, a.money.budgetRemaining))}
                </dd>
              </div>
            </dl>
            <p className="text-xs text-muted-foreground">
              Tính từ {a.capacity.monthsWithData} tháng có dữ liệu trong 6 tháng qua.
              {a.money.upcomingTotal > 0
                ? ` Các khoản phải trả sắp tới (${money.format(a.money.upcomingTotal)}) đã được trừ trước.`
                : ""}
            </p>
            {a.capacity.overSending ? (
              <p className="rounded-lg bg-warning-surface px-3 py-2 text-sm text-warning">
                Bạn đang gửi nhiều hơn phần dư mỗi tháng; nên giảm hoặc tăng thu để không hụt quỹ
                khẩn cấp.
              </p>
            ) : null}
            {a.nextEvent ? (
              <p className="num rounded-lg bg-muted px-3 py-2 text-sm">
                <CalendarHeart aria-hidden="true" className="mr-1 inline size-4" />
                {a.nextEvent.name} {fmtDate(a.nextEvent.date, today)} · còn {a.nextEvent.daysLeft}{" "}
                ngày
                {a.nextEvent.needVnd
                  ? ` · cần ${vndText(a.nextEvent.needVnd)} ≈ ${money.format(a.nextEvent.needJpy ?? 0)}`
                  : ""}
              </p>
            ) : null}
          </section>
        </div>
      ) : null}

      {/* Kế hoạch gửi */}
      <section className={card} data-testid="remit-plan">
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
            Kế hoạch gửi (số mỗi tháng, khung ngày, dịch vụ, phí, ngày cần dùng tiền)
          </summary>
          <div className="pt-3">
            <PlanForm plan={plan} rate={mid} save={savePlan} pending={pending} />
          </div>
        </details>
      </section>
    </div>
  );
}
