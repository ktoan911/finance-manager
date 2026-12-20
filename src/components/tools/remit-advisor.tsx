"use client";

/**
 * D52: "Khi nào nên gửi về nhà, gửi bao nhiêu" — kết luận của bộ tính (tỷ giá 6 tháng, lịch sử gửi,
 * năng lực, tiền dư, phí gửi, dịp sắp tới) + kế hoạch gửi người dùng đặt + AI diễn giải.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  CalendarHeart,
  CircleAlert,
  CircleCheck,
  Info,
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
import type { RemitAdvice, RemitPlan } from "@/domain/remittance/advisor";
import { DateInput } from "@/components/forms/date-input";
import { MoneyInput } from "@/components/forms/money-input";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import { RemitSendWizard, type RemitSendActions } from "./remit-send-wizard";

export interface RemitAdvisorActions extends RemitSendActions {
  updateRemittanceSettings: (i: UpdateRemittanceSettingsInput) => Promise<Result<{ saved: true }>>;
  backfillFxHistory: () => Promise<Result<{ added: number; missing: number }>>;
  explainRemittance: () => Promise<Result<PaydayExplanation>>;
}

const vndText = (n: number) => `${new Intl.NumberFormat("vi-VN").format(n)} ₫`;
const rateText = (r: number) => r.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
const pctText = (p: number) => `${p.toLocaleString("vi-VN", { maximumFractionDigits: 2 })} %`;

const VERDICT: Record<RemitAdvice["verdict"], { label: string; cls: string }> = {
  send_now: { label: "Nên gửi bây giờ", cls: "bg-positive-surface text-positive" },
  send_part: { label: "Gửi một phần", cls: "bg-accent text-accent-foreground" },
  wait: { label: "Nên chờ", cls: "bg-warning-surface text-warning" },
  accumulate: { label: "Gom lại gửi một lần", cls: "bg-warning-surface text-warning" },
  no_money: { label: "Chưa đủ tiền dư", cls: "bg-muted text-muted-foreground" },
  no_data: { label: "Chưa đủ dữ liệu", cls: "bg-muted text-muted-foreground" },
};

const card = "flex flex-col gap-3 rounded-2xl border border-border bg-card p-5";

/** Tỷ giá 180 ngày: đường tỷ giá, trung bình 6 tháng, mức "tốt" (phân vị 75), các lần gửi. */
function RateChart({
  history,
  avg,
  good,
  sends,
  today,
}: {
  history: { date: LocalDate; rate: number }[];
  avg: number;
  good: number;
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
  const min = Math.min(...rates, avg, good);
  const max = Math.max(...rates, avg, good);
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
        aria-label={`Tỷ giá ${history.length} ngày; trung bình ${rateText(avg)}, mức tốt ${rateText(good)}`}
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
        <line
          x1={padL}
          x2={w - padR}
          y1={y(good)}
          y2={y(good)}
          stroke="var(--positive)"
          strokeWidth="1.5"
          strokeDasharray="5 4"
        />
        <text x={w - padR + 4} y={y(good) - 2} className="fill-positive text-[11px]">
          Tốt {rateText(good)}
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
        Đường liền: tỷ giá giữa thị trường mỗi ngày. Nét đứt xanh: mức tốt (cao hơn 75% số ngày).
        Vòng tròn: các lần bạn đã gửi.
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
  const [feeFixed, setFeeFixed] = useState(String(plan.feeFixedJpy));
  const [feePct, setFeePct] = useState(String(plan.feePct).replace(".", ","));
  const [maxFee, setMaxFee] = useState(String(plan.maxFeePct).replace(".", ","));
  const [events, setEvents] = useState(plan.events);
  const [evName, setEvName] = useState("");
  const [evDate, setEvDate] = useState("");
  const [evAmount, setEvAmount] = useState("");
  const num = (s: string) => Number(s.replace(",", "."));
  const targetValue = money.read(target);

  const submit = () => {
    const next: RemitPlan = {
      monthlyTargetJpy: target.trim() === "" ? null : (targetValue ?? null),
      feeFixedJpy: money.read(feeFixed) ?? 0,
      feePct: Number.isFinite(num(feePct)) ? num(feePct) : 0,
      maxFeePct: Number.isFinite(num(maxFee)) && num(maxFee) > 0 ? num(maxFee) : 1,
      events,
    };
    save(next);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Mục tiêu gửi mỗi tháng (¥)
          <MoneyInput
            value={target}
            onValueChange={setTarget}
            placeholder="Để trống = theo mức bền vững"
          />
          <span className="num text-xs font-normal text-muted-foreground">
            {targetValue && rate
              ? `≈ ${vndText(Math.round((targetValue * rate) / 1000) * 1000)}`
              : "Để trống: app tự lấy 80 % phần dư trung bình 6 tháng."}
          </span>
        </label>
        <p className="flex flex-col gap-1 rounded-lg bg-muted p-3 text-sm">
          <span className="font-medium">Quỹ khẩn cấp</span>
          <span className="text-xs text-muted-foreground">
            Luôn giữ 20% Tiết kiệm tự do, không đem gửi. Muốn dùng tới phần này phải ghi lý do.
          </span>
        </p>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Phí cố định mỗi lần gửi (¥)
          <MoneyInput value={feeFixed} onValueChange={setFeeFixed} />
          <span className="text-xs font-normal text-muted-foreground">
            Xem trong app dịch vụ bạn dùng (phí chuyển, phí nhận).
          </span>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Phí theo % / chênh tỷ giá của dịch vụ
          <Input inputMode="decimal" value={feePct} onChange={(e) => setFeePct(e.target.value)} />
          <span className="text-xs font-normal text-muted-foreground">
            So tỷ giá dịch vụ báo với tỷ giá ở trang này; ví dụ thấp hơn 1 % thì nhập 1.
          </span>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Phí tối đa chấp nhận mỗi lần (%)
          <Input inputMode="decimal" value={maxFee} onChange={(e) => setMaxFee(e.target.value)} />
          <span className="text-xs font-normal text-muted-foreground">
            Phí vượt mức này thì app khuyên gom lại gửi một lần.
          </span>
        </label>
      </div>

      <fieldset className="flex flex-col gap-2 border-t border-border pt-3">
        <legend className="flex items-center gap-1.5 text-sm font-semibold">
          <CalendarHeart aria-hidden="true" className="size-4" />
          Dịp cần gửi
        </legend>
        <p className="text-xs text-muted-foreground">
          Tết Nguyên đán được tự thêm. Thêm dịp khác (đám cưới, học phí, sửa nhà…) và số ₫ cần để
          app nhắc gửi đủ trước ngày đó.
        </p>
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
  const [sendOpen, setSendOpen] = useState(false);
  const started = useRef(false);
  const a = vm.advice;
  const today = vm.today;
  const coverage = a?.fx?.coverageDays ?? 0;

  // Chưa đủ 6 tháng tỷ giá ⇒ tải bù một lần khi mở trang.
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

  const history = useMemo(() => {
    const from = vm.fx?.history ?? [];
    return from.slice(-181);
  }, [vm.fx]);

  const savePlan = (plan: RemitPlan) =>
    startTransition(async () => {
      const r = await actions.updateRemittanceSettings({ plan });
      if (!r.ok) toast.error(r.error.message);
      else {
        toast.success("Đã lưu kế hoạch gửi. Gợi ý đã tính lại.");
        router.refresh();
      }
    });

  const setAlert = (rate: number) =>
    startTransition(async () => {
      const r = await actions.updateRemittanceSettings({ alertRate: Math.round(rate * 100) / 100 });
      if (!r.ok) toast.error(r.error.message);
      else {
        toast.success(`Sẽ báo về điện thoại khi 1 ¥ ≥ ${rateText(rate)} ₫.`);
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

  const remitCat = vm.categoryIds[0];
  const recordHref = (amount: number) =>
    `?ai=1&form=transaction&type=expense&amount=${amount}${remitCat ? `&categoryId=${encodeURIComponent(remitCat)}` : ""}&note=${encodeURIComponent("Gửi về nhà")}`;

  if (!a) {
    return (
      <section className={card} data-testid="remit-advisor">
        <h2 className="text-lg font-semibold">Khi nào nên gửi về nhà?</h2>
        <p className="text-sm text-muted-foreground">
          {loadingHistory
            ? "Đang tải tỷ giá 6 tháng…"
            : "Chưa tính được gợi ý (cần sổ đơn vị yên và có tỷ giá)."}
        </p>
      </section>
    );
  }

  const v = VERDICT[a.verdict];
  const fx = a.fx;
  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="remit-advisor">
      {vm.send && sendOpen ? (
        <RemitSendWizard
          open={sendOpen}
          onOpenChange={setSendOpen}
          options={vm.send}
          plan={vm.plan}
          advice={a}
          actions={actions}
          today={today}
        />
      ) : null}
      {/* Kết luận */}
      <section className="flex flex-col gap-4 rounded-2xl border border-primary/30 bg-accent/30 p-5 lg:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Khi nào nên gửi về nhà?</h2>
          <span
            className={cn("rounded-full px-3 py-1 text-sm font-semibold", v.cls)}
            data-testid="remit-verdict"
          >
            {v.label}
            {fx ? ` · ${a.score}/100` : ""}
          </span>
        </div>
        <p className="num text-base font-medium" data-testid="remit-headline">
          {a.headline}
        </p>

        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
          <div className="rounded-xl bg-card p-3">
            <dt className="text-xs text-muted-foreground">Gửi lần này</dt>
            <dd className="num text-xl font-bold">
              {a.suggestedJpy > 0 ? money.format(a.suggestedJpy) : "—"}
            </dd>
            {a.suggestedJpy > 0 ? (
              <dd className="text-xs text-muted-foreground tabular-nums">
                ≈ {vndText(a.suggestedVnd)}; sau phí {money.format(a.feeJpy)} nhận ≈{" "}
                {vndText(a.receiveVnd)}
              </dd>
            ) : null}
          </div>
          <div className="rounded-xl bg-card p-3">
            <dt className="text-xs text-muted-foreground">Có thể gửi ngay (an toàn)</dt>
            <dd className="num text-xl font-bold">{money.format(a.maxSendJpy)}</dd>
            <dd className="text-xs text-muted-foreground tabular-nums">
              đã chừa ngân sách, khoản phải trả và quỹ khẩn cấp 20% ({money.format(a.money.keepJpy)}
              )
            </dd>
          </div>
          <div className="rounded-xl bg-card p-3">
            <dt className="text-xs text-muted-foreground">Tháng này</dt>
            <dd className="num text-xl font-bold">
              {money.format(a.month.sentJpy)}
              {a.month.targetJpy > 0 ? (
                <span className="text-sm font-medium text-muted-foreground">
                  {" "}
                  / {money.format(a.month.targetJpy)}
                </span>
              ) : null}
            </dd>
            <dd className="text-xs text-muted-foreground">
              {a.month.targetSource === "plan"
                ? "theo mục tiêu bạn đặt"
                : "mức bền vững (80 % phần dư TB 6 tháng)"}
            </dd>
          </div>
        </dl>

        {a.later && a.later.amountJpy > 0 ? (
          <p className="num rounded-lg bg-card px-3 py-2 text-sm">
            {a.verdict === "accumulate" ? "Gửi gộp" : "Phần còn lại"}{" "}
            <strong>{money.format(a.later.amountJpy)}</strong>
            {a.verdict === "accumulate"
              ? ` sau ngày lương ${fmtDate(a.later.deadline ?? a.money.nextPayday, today)}`
              : ` khi 1 ¥ ≥ ${rateText(a.later.atRate)} ₫${a.later.deadline ? `, muộn nhất ${fmtDate(a.later.deadline, today)} thì vẫn gửi` : ""}`}
            .
          </p>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {vm.send ? (
            <Button type="button" onClick={() => setSendOpen(true)} data-testid="remit-send-open">
              <Send aria-hidden="true" />
              Gửi tiền về nhà
            </Button>
          ) : null}
          {a.suggestedJpy > 0 ? (
            <Button asChild variant="outline">
              <Link href={recordHref(a.suggestedJpy)} data-testid="remit-record">
                Ghi lần gửi {money.format(a.suggestedJpy)}
              </Link>
            </Button>
          ) : null}
          {fx ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setAlert(a.later?.atRate ?? fx.goodRate)}
            >
              Báo khi 1 ¥ ≥ {rateText(a.later?.atRate ?? fx.goodRate)} ₫
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            disabled={aiPending}
            onClick={askAi}
            data-testid="remit-ai"
          >
            {aiPending ? (
              <Loader2 aria-hidden="true" className="animate-spin" />
            ) : (
              <Sparkles aria-hidden="true" />
            )}
            Nhờ AI phân tích
          </Button>
        </div>

        {ai ? (
          <div
            className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-sm"
            data-testid="remit-ai-result"
          >
            <p className="font-medium">{ai.summary}</p>
            <ul className="flex list-disc flex-col gap-1 pl-5 text-muted-foreground">
              {ai.tips.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              {ai.source === "ai"
                ? "AI diễn giải từ số của bộ tính, không tự tính số."
                : "Giải thích theo luật (AI chưa trả lời được)."}
            </p>
          </div>
        ) : null}
      </section>

      {/* Vì sao */}
      <section className={card}>
        <h3 className="font-semibold">Vì sao app khuyên như vậy</h3>
        <ul className="flex flex-col gap-2">
          {a.reasons.map((r, i) => {
            const Icon = r.tone === "good" ? CircleCheck : r.tone === "bad" ? CircleAlert : Info;
            return (
              <li key={i} className="num flex gap-2 text-sm">
                <Icon
                  aria-hidden="true"
                  className={cn(
                    "mt-0.5 size-4 shrink-0",
                    r.tone === "good"
                      ? "text-positive"
                      : r.tone === "bad"
                        ? "text-negative"
                        : "text-muted-foreground",
                  )}
                />
                <span>{r.text}</span>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted-foreground">
          App không đoán trước tỷ giá; chỉ so hôm nay với 6 tháng qua. Tỷ giá ở đây là giữa thị
          trường, dịch vụ gửi thường báo thấp hơn một chút (phần đó là “phí theo %”).
        </p>
      </section>

      {/* Gửi một lần cho đáng */}
      <section className={card} data-testid="remit-batch">
        <h3 className="font-semibold">Gửi một lần cho đáng</h3>
        <p className="text-sm text-muted-foreground">
          Mỗi lần gửi mất phí cố định {money.format(vm.plan.feeFixedJpy)}
          {vm.plan.feePct > 0 ? ` và ${pctText(vm.plan.feePct)} số gửi` : ""}. So sánh gửi ngay hết
          số an toàn với gom tới sau ngày lương:
        </p>
        <div className="overflow-x-auto">
          <table className="num w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th scope="col" className="py-2 font-medium">
                  Cách gửi
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  Số gửi
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  Phí
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  Nhận ≈
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border">
                <th scope="row" className="py-2 text-left font-medium">
                  Gửi ngay
                </th>
                <td className="py-2 text-right">{money.format(a.batch.nowJpy)}</td>
                <td className="py-2 text-right">
                  {money.format(a.batch.nowFeeJpy)}
                  {a.batch.nowFeePct !== null ? ` (${pctText(a.batch.nowFeePct)})` : ""}
                </td>
                <td className="py-2 text-right">{vndText(a.batch.nowReceiveVnd)}</td>
              </tr>
              <tr>
                <th scope="row" className="py-2 text-left font-medium">
                  Gom tới sau lương {fmtDate(a.money.nextPayday, today)}
                </th>
                <td className="py-2 text-right">{money.format(a.batch.afterPaydayJpy)}</td>
                <td className="py-2 text-right">
                  {money.format(a.batch.afterPaydayFeeJpy)}
                  {a.batch.afterPaydayFeePct !== null
                    ? ` (${pctText(a.batch.afterPaydayFeePct)})`
                    : ""}
                </td>
                <td className="py-2 text-right">{vndText(a.batch.afterPaydayReceiveVnd)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          Số sau lương là ước tính: số an toàn hiện tại + phần dư trung bình một tháng (
          {money.format(Math.max(0, a.capacity.avgSurplus))}), quy theo tỷ giá hôm nay.
          {a.minEfficientJpy !== null
            ? ` Gửi từ ${money.format(a.minEfficientJpy)} trở lên thì phí không quá ${pctText(vm.plan.maxFeePct)}.`
            : ""}
        </p>
      </section>

      {/* Tỷ giá 6 tháng */}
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
          <div className="flex flex-col gap-1">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Thấp {rateText(fx.low180)}</span>
              <span>Hôm nay cao hơn {fx.percentile}% số ngày</span>
              <span>Cao {rateText(fx.high180)}</span>
            </div>
            <div
              className="relative h-2 rounded-full bg-muted"
              role="img"
              aria-label={`Hôm nay cao hơn ${fx.percentile}% số ngày`}
            >
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-primary/60"
                style={{ width: `${fx.percentile}%` }}
              />
              <div
                className="absolute -top-1 size-4 -translate-x-1/2 rounded-full border-2 border-card bg-primary"
                style={{ left: `${fx.percentile}%` }}
              />
            </div>
          </div>
          <RateChart
            history={history}
            avg={fx.avg180}
            good={fx.goodRate}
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
              <dd className="font-semibold">{money.format(a.capacity.sustainableMonthly)}/tháng</dd>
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
              Bạn đang gửi nhiều hơn phần dư mỗi tháng; nên giảm hoặc tăng thu để không hụt quỹ khẩn
              cấp.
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

      {/* Kế hoạch gửi */}
      <section className={card} data-testid="remit-plan">
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
            Kế hoạch gửi của bạn (mục tiêu, phí dịch vụ, dịp)
          </summary>
          <div className="pt-3">
            <PlanForm plan={vm.plan} rate={fx?.rate ?? null} save={savePlan} pending={pending} />
          </div>
        </details>
      </section>
    </div>
  );
}
