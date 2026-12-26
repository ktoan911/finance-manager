"use client";

/**
 * D53: "Gửi tiền về nhà" từng bước: (1) chọn nguồn tiền — Tiết kiệm tự do, rút sổ (hiện lãi mất nếu
 * rút trước hạn), rút quỹ mục tiêu; (2) quy ra ₫ sau phí; (3) AI đánh giá có thật sự nên gửi không;
 * (4) người dùng tự quyết định gửi hay không.
 */
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { CircleAlert, CircleCheck, Info, Loader2, Sparkles } from "lucide-react";
import type { Result } from "@/contracts";
import type { SetSavingsBookTermsInput, SavingsBookVM } from "@/contracts/savings-pool";
import type {
  RemitSendChoiceInput,
  RemitSendEvaluation,
  RemitSendOptions,
  SendRemittanceInput,
} from "@/contracts/tools";
import type { LocalDate } from "@/domain/dates";
import {
  receiveVnd,
  remitFee,
  type RemitAdvice,
  type RemitPlan,
} from "@/domain/remittance/advisor";
import { serviceKey, type ServiceStat } from "@/domain/remittance/services";
import { bonusMerge, spreadCheck, type MonthSchedule } from "@/domain/remittance/schedule";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { DateInput } from "@/components/forms/date-input";
import { FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useActionForm } from "@/hooks/use-action-form";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

export interface RemitSendActions {
  evaluateRemitSend: (i: RemitSendChoiceInput) => Promise<Result<RemitSendEvaluation>>;
  sendRemittance: (
    i: SendRemittanceInput,
  ) => Promise<Result<{ transactionId: string; receiveVnd: number | null }>>;
  setSavingsBookTerms: (i: SetSavingsBookTermsInput) => Promise<Result<{ book: SavingsBookVM }>>;
}

const vndText = (n: number) => `${new Intl.NumberFormat("vi-VN").format(n)} ₫`;
const rateText = (r: number) => r.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
const ppmToPercent = (ppm: number) =>
  (ppm / 10_000).toLocaleString("vi-VN", { maximumFractionDigits: 3 });

function BookTermsForm({
  bookId,
  maturityDate,
  earlyRatePpm,
  save,
}: {
  bookId: string;
  maturityDate: LocalDate | null;
  earlyRatePpm: number | null;
  save: RemitSendActions["setSavingsBookTerms"];
}) {
  const router = useRouter();
  const [date, setDate] = useState<string>(maturityDate ?? "");
  const [rate, setRate] = useState(earlyRatePpm === null ? "" : ppmToPercent(earlyRatePpm));
  const [pending, setPending] = useState(false);
  return (
    <div className="mt-2 grid gap-2 rounded-lg bg-muted/60 p-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <label className="flex flex-col gap-1 text-xs font-medium">
        Ngày đáo hạn (để trống nếu không kỳ hạn)
        <DateInput value={date} onValueChange={setDate} />
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium">
        Lãi suất khi rút trước hạn (%/năm)
        <Input
          inputMode="decimal"
          value={rate}
          onChange={(e) => setRate(e.target.value)}
          placeholder="0,02"
        />
      </label>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          try {
            const r = await save({
              id: bookId,
              maturityDate: /^\d{4}-\d{2}-\d{2}$/.test(date) ? (date as LocalDate) : null,
              earlyRatePercent: rate.trim() === "" ? null : rate.trim(),
            });
            if (r.ok) {
              toast.success("Đã lưu kỳ hạn sổ.");
              router.refresh();
            } else toast.error(r.error.message);
          } finally {
            setPending(false);
          }
        }}
      >
        Lưu kỳ hạn
      </Button>
    </div>
  );
}

export function RemitSendWizard({
  open,
  onOpenChange,
  options,
  plan,
  advice,
  actions,
  today,
  services = [],
  serviceNames = [],
  schedule = null,
  bonus = false,
  defaultRecipientId,
  initialServiceRate = null,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  options: RemitSendOptions;
  plan: RemitPlan;
  advice: RemitAdvice | null;
  actions: RemitSendActions;
  today: LocalDate;
  /** D55: số liệu thật của từng dịch vụ (hao hụt %). */
  services?: ServiceStat[];
  serviceNames?: string[];
  /** D57: lịch tháng này; tiền thưởng; tỷ giá dịch vụ đã nhập ở trang. */
  schedule?: MonthSchedule | null;
  bonus?: boolean;
  /** D59: người nhận chọn sẵn (theo lịch người nhận của tháng). */
  defaultRecipientId?: string | null | undefined;
  initialServiceRate?: number | null;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  // D58: tiền thưởng có thể gộp vào lệnh tháng ⇒ thành lần gửi thường.
  const [isBonus, setIsBonus] = useState(bonus);
  const [recipientId, setRecipientId] = useState(
    (defaultRecipientId === undefined ? plan.defaultRecipientId : defaultRecipientId) ?? "",
  );
  // D57: mặc định gửi cả số còn lại của tháng (thưởng thì người dùng tự nhập).
  const monthLeft = schedule
    ? Math.max(0, schedule.target - schedule.sentJpy)
    : (plan.monthlyTargetJpy ?? 0);
  const [freeText, setFreeText] = useState(!bonus && monthLeft > 0 ? String(monthLeft) : "");
  const [svcRateText, setSvcRateText] = useState(
    initialServiceRate ? String(initialServiceRate).replace(".", ",") : "",
  );
  const svcRateNum = Number(svcRateText.replace(",", "."));
  const serviceRate = Number.isFinite(svcRateNum) && svcRateNum > 0 ? svcRateNum : null;
  const [books, setBooks] = useState<Set<string>>(new Set());
  const [goalText, setGoalText] = useState<Record<string, string>>({});
  const [accountId, setAccountId] = useState(options.defaultAccountId ?? "");
  const [evaluating, setEvaluating] = useState(false);
  const [evaluation, setEvaluation] = useState<RemitSendEvaluation | null>(null);
  const [sent, setSent] = useState<{ receiveVnd: number } | null>(null);
  const [editTerms, setEditTerms] = useState<string | null>(null);
  const [service, setService] = useState(plan.service || serviceNames[0] || "");
  const serviceListId = useId();
  const stat = services.find((x) => serviceKey(x.service) === serviceKey(service)) ?? null;
  // Dịch vụ đã có số liệu thật ⇒ tính hao hụt theo đó thay cho phí tự nhập.
  const effPlan: RemitPlan = stat
    ? { ...plan, feeFixedJpy: 0, feePct: Math.max(0, stat.avgLossPct) }
    : plan;

  const fromFree = Math.max(0, money.read(freeText) ?? 0);
  const goals = options.goals
    .map((g) => ({
      id: g.id,
      amount: Math.min(g.held, Math.max(0, money.read(goalText[g.id] ?? "") ?? 0)),
    }))
    .filter((g) => g.amount > 0);
  const chosenBooks = options.books.filter((b) => books.has(b.id));
  const total =
    fromFree +
    chosenBooks.reduce((s, b) => s + b.quote.payout, 0) +
    goals.reduce((s, g) => s + g.amount, 0);
  const choice = {
    fromFree,
    bookIds: [...books],
    goals,
    service: service.trim() || null,
    serviceRate,
    bonus: isBonus,
    recipientId: recipientId || null,
  };
  const merge = isBonus ? bonusMerge(plan, schedule, total) : null;
  const mid = advice?.fx?.rate ?? null;
  const rate = serviceRate ?? mid;
  const fee = serviceRate ? remitFee({ ...effPlan, feePct: 0 }, total) : remitFee(effPlan, total);
  const receive = serviceRate
    ? Math.round(total * serviceRate)
    : rate
      ? receiveVnd(effPlan, total, rate)
      : 0;
  const check = serviceRate && mid ? spreadCheck(mid, serviceRate, plan, schedule) : null;
  const intoReserveHint = Math.min(
    options.free.reserve,
    Math.max(0, fromFree - Math.min(options.budgetLeft, total) - options.free.spendable),
  );
  const lostTotal = chosenBooks.reduce(
    (s, b) => s + (b.quote.early ? Math.max(b.quote.lostAccrued, b.quote.lostVsMaturity ?? 0) : 0),
    0,
  );
  const stepTitles = ["Chọn nguồn tiền", "Quy ra tiền Việt", "AI đánh giá", "Quyết định"];

  const evaluate = async () => {
    setEvaluating(true);
    setEvaluation(null);
    setStep(3);
    try {
      const r = await actions.evaluateRemitSend(choice);
      if (r.ok) setEvaluation(r.data);
      else {
        toast.error(r.error.message);
        setStep(2);
      }
    } finally {
      setEvaluating(false);
    }
  };

  const send = async () => {
    const r = await form.run((key, submitMoney) =>
      submitMoney(actions.sendRemittance, { idempotencyKey: key, accountId, ...choice }),
    );
    if (r?.ok) {
      setSent({ receiveVnd: r.data.receiveVnd ?? evaluation?.summary.receiveVnd ?? 0 });
      setStep(4);
      router.refresh();
    }
  };

  const verdictCls = useMemo(
    () =>
      evaluation?.summary.verdict === "nen_gui"
        ? "bg-positive-surface text-positive"
        : evaluation?.summary.verdict === "khong_nen"
          ? "bg-negative-surface text-negative"
          : "bg-warning-surface text-warning",
    [evaluation],
  );

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Gửi tiền về nhà"
      description={`Bước ${step}/4 · ${stepTitles[step - 1]}`}
      testId="remit-send-wizard"
      className="sm:max-w-2xl"
    >
      {step === 1 ? (
        <div className="flex flex-col gap-4">
          {isBonus ? (
            <p className="rounded-xl bg-accent p-3 text-sm">
              <strong>Tiền thưởng:</strong> gửi ngay trong một lệnh riêng, không chờ lịch tháng.
              Nhập số tiền thưởng muốn gửi.
            </p>
          ) : schedule ? (
            <p className="num rounded-xl bg-muted p-3 text-sm">{schedule.headline}</p>
          ) : null}
          <section className="flex flex-col gap-2 rounded-xl border border-border p-3">
            <h3 className="text-sm font-semibold">Số gửi</h3>
            <p className="num text-xs text-muted-foreground">
              Dùng tự do {money.format(options.free.spendable)} · quỹ khẩn cấp 20% ={" "}
              {money.format(options.free.reserve)}
              {options.budgetLeft > 0
                ? ` · ngân sách gửi về nhà kỳ này còn ${money.format(options.budgetLeft)}`
                : ""}
            </p>
            <MoneyInput value={freeText} onValueChange={setFreeText} aria-label="Số gửi" />
            <p className="text-xs text-muted-foreground">
              Lấy từ ngân sách gửi về nhà của kỳ trước, thiếu mới lấy Tiết kiệm tự do.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {!isBonus && monthLeft > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setFreeText(String(monthLeft))}
                >
                  Số tháng này {money.format(monthLeft)}
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setFreeText(String(options.free.spendable + options.budgetLeft))}
              >
                Hết phần dùng tự do
              </Button>
            </div>
            {merge ? (
              <div
                className="num flex flex-col gap-2 rounded-lg bg-positive-surface p-2 text-xs font-medium text-positive"
                data-testid="remit-bonus-merge"
              >
                {merge.now ? (
                  <>
                    <span>
                      Tháng này còn {money.format(merge.remainingJpy)} chưa gửi: gộp tiền thưởng vào
                      cùng một lệnh {money.format(merge.totalJpy)} thì phí{" "}
                      {money.format(merge.feeMergedJpy)} thay vì{" "}
                      {money.format(merge.feeSeparateJpy)} (đỡ {money.format(merge.savingJpy)}).
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="self-start"
                      onClick={() => {
                        setIsBonus(false);
                        setFreeText(String(fromFree + merge.remainingJpy));
                      }}
                    >
                      Gộp vào lệnh tháng
                    </Button>
                  </>
                ) : (
                  <span>
                    Lương tháng này chưa về: nếu chờ gộp với lệnh tháng thì đỡ{" "}
                    {money.format(merge.savingJpy)} phí. Chiến thuật là gửi thưởng ngay; bạn chọn.
                  </span>
                )}
              </div>
            ) : null}
            {intoReserveHint > 0 ? (
              <p className="num text-xs font-medium text-warning">
                Lấn quỹ khẩn cấp khoảng {money.format(intoReserveHint)}: khi gửi app sẽ hỏi lý do.
              </p>
            ) : null}
          </section>

          {options.books.length > 0 ? (
            <section
              className="flex flex-col gap-2 rounded-xl border border-border p-3"
              data-testid="remit-books"
            >
              <h3 className="text-sm font-semibold">Rút sổ tiết kiệm</h3>
              <ul className="flex flex-col gap-2">
                {options.books.map((b) => {
                  const q = b.quote;
                  const lost = Math.max(q.lostAccrued, q.lostVsMaturity ?? 0);
                  const on = books.has(b.id);
                  return (
                    <li
                      key={b.id}
                      className={cn(
                        "rounded-lg border p-2",
                        on ? "border-primary bg-accent/50" : "border-input",
                      )}
                    >
                      <label className="flex cursor-pointer items-start gap-3">
                        <input
                          type="checkbox"
                          className="mt-1 size-5 accent-primary"
                          checked={on}
                          onChange={() =>
                            setBooks((prev) => {
                              const next = new Set(prev);
                              if (next.has(b.id)) next.delete(b.id);
                              else next.add(b.id);
                              return next;
                            })
                          }
                        />
                        <span className="num flex min-w-0 flex-1 flex-col gap-0.5 text-sm">
                          <span className="font-medium">{b.name}</span>
                          <span>
                            Rút hôm nay nhận <strong>{money.format(q.payout)}</strong>
                          </span>
                          {q.early ? (
                            <span className="font-medium text-negative">
                              Rút trước hạn (đáo hạn{" "}
                              {b.maturityDate ? fmtDate(b.maturityDate, today) : "?"}): mất khoảng{" "}
                              {money.format(lost)} lãi
                              {q.maturityValue !== null
                                ? ` so với giữ tới hạn (${money.format(q.maturityValue)})`
                                : ""}
                              {q.termsKnown ? "" : "; chưa nhập lãi rút trước hạn nên tính như 0 %"}
                              .
                            </span>
                          ) : b.maturityDate ? (
                            <span className="text-positive">Đã tới hạn: nhận đủ lãi.</span>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              Chưa nhập kỳ hạn: đang tính như sổ không kỳ hạn (nhận đủ lãi tới hôm
                              nay). Nếu là sổ có kỳ hạn, nhập để biết lãi mất khi rút sớm.
                            </span>
                          )}
                        </span>
                      </label>
                      <div className="pl-8">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="min-h-9 px-0 text-primary"
                          onClick={() => setEditTerms((x) => (x === b.id ? null : b.id))}
                        >
                          {b.maturityDate ? "Sửa kỳ hạn" : "Nhập kỳ hạn sổ"}
                        </Button>
                        {editTerms === b.id ? (
                          <BookTermsForm
                            bookId={b.id}
                            maturityDate={b.maturityDate}
                            earlyRatePpm={b.earlyRatePpm}
                            save={actions.setSavingsBookTerms}
                          />
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {options.goals.length > 0 ? (
            <section className="flex flex-col gap-2 rounded-xl border border-border p-3">
              <h3 className="text-sm font-semibold">Rút từ quỹ mục tiêu</h3>
              <ul className="flex flex-col gap-2">
                {options.goals.map((g) => (
                  <li key={g.id} className="grid items-center gap-2 sm:grid-cols-[1fr_12rem]">
                    <span className="num text-sm">
                      <span className="font-medium">{g.name}</span>{" "}
                      <span className="text-muted-foreground">
                        đang giữ {money.format(g.held)}
                        {g.targetAmount ? ` / ${money.format(g.targetAmount)}` : ""}
                      </span>
                    </span>
                    <MoneyInput
                      value={goalText[g.id] ?? ""}
                      onValueChange={(v) => setGoalText((t) => ({ ...t, [g.id]: v }))}
                      aria-label={`Rút từ quỹ ${g.name}`}
                      placeholder="0"
                    />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <label className="flex flex-col gap-1 text-sm font-medium">
            Dịch vụ gửi
            <Input
              list={serviceListId}
              value={service}
              maxLength={40}
              placeholder="Ví dụ: Wise, ngân hàng…"
              onChange={(e) => setService(e.target.value)}
            />
            <datalist id={serviceListId}>
              {serviceNames.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
            {services.length > 1 ? (
              <span className="num text-xs font-normal text-muted-foreground">
                Theo các lần gửi trước, {services[0]!.service} hao hụt ít nhất (
                {services[0]!.avgLossPct.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%).
              </span>
            ) : null}
          </label>
          {plan.recipients.length > 0 ? (
            <label className="flex flex-col gap-1 text-sm font-medium">
              Người nhận
              <NativeSelect value={recipientId} onChange={(e) => setRecipientId(e.target.value)}>
                <option value="">(Không ghi)</option>
                {plan.recipients.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </NativeSelect>
              <span className="text-xs font-normal text-muted-foreground">
                Để cộng vào mức 38 man/người của 扶養控除.
              </span>
            </label>
          ) : null}
          <label className="flex flex-col gap-1 text-sm font-medium">
            Gửi đi từ tài khoản
            <NativeSelect value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {options.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </NativeSelect>
            <span className="text-xs font-normal text-muted-foreground">
              Tiền rút sổ về tài khoản này rồi gửi đi; khoản gửi ghi vào{" "}
              {options.category?.name ?? "danh mục Gửi tiền về nhà"}.
            </span>
          </label>

          <div className="num flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted p-3">
            <span className="text-sm">
              Tổng gửi <strong className="text-lg">{money.format(total)}</strong>
              {lostTotal > 0 ? (
                <span className="text-negative"> · mất lãi {money.format(lostTotal)}</span>
              ) : null}
            </span>
            <Button type="button" disabled={total <= 0 || !accountId} onClick={() => setStep(2)}>
              Tiếp: quy ra ₫
            </Button>
          </div>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="flex flex-col gap-4">
          <dl className="num grid gap-2 rounded-xl border border-border p-3 text-sm">
            <div className="flex justify-between">
              <dt>Tổng gửi</dt>
              <dd className="font-semibold">{money.format(total)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Phí {plan.feeTiers.length > 0 ? "(trả thêm)" : "ước tính"}</dt>
              <dd>{money.format(fee)}</dd>
            </div>
            <div className="flex flex-col gap-1">
              <label className="flex items-center justify-between gap-2">
                <span>Tỷ giá {plan.service || "dịch vụ"} đang báo</span>
                <Input
                  inputMode="decimal"
                  className="num h-9 w-28 text-right"
                  value={svcRateText}
                  placeholder={mid ? rateText(mid) : ""}
                  aria-label="Tỷ giá dịch vụ đang báo"
                  onChange={(e) => setSvcRateText(e.target.value)}
                />
              </label>
              <span className="text-xs text-muted-foreground">
                Giá giữa thị trường hôm nay {mid ? `1 ¥ = ${rateText(mid)} ₫` : "—"}.
              </span>
            </div>
            {check ? (
              <div
                className={cn(
                  "rounded-lg px-3 py-2 text-xs font-medium",
                  check.verdict === "wait"
                    ? "bg-warning-surface text-warning"
                    : "bg-positive-surface text-positive",
                )}
              >
                {check.text}
              </div>
            ) : null}
            <div className="flex justify-between border-t border-border pt-2 text-base">
              <dt className="font-semibold">{serviceRate ? "Nhà nhận" : "Nhà nhận khoảng"}</dt>
              <dd className="font-bold">{rate ? vndText(receive) : "—"}</dd>
            </div>
            {serviceRate ? null : stat ? (
              <div className="text-xs text-muted-foreground">
                Phí tính theo hao hụt thật của {stat.service}: trung bình{" "}
                {stat.avgLossPct.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}% qua{" "}
                {stat.count} lần.
              </div>
            ) : plan.feeTiers.length === 0 && plan.feeFixedJpy === 0 && plan.feePct === 0 ? (
              <div className="text-xs text-warning">
                Chưa nhập phí dịch vụ ở Kế hoạch gửi nên phí đang tính là 0.
              </div>
            ) : null}
          </dl>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <Button type="button" variant="outline" onClick={() => setStep(1)}>
              Quay lại
            </Button>
            <Button type="button" onClick={evaluate} data-testid="remit-send-evaluate">
              <Sparkles aria-hidden="true" />
              Nhờ AI đánh giá
            </Button>
          </div>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="flex flex-col gap-4">
          {evaluating || !evaluation ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              AI đang xem xét tỷ giá, nguồn tiền, lãi mất, quỹ khẩn cấp…
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn("rounded-full px-3 py-1 text-sm font-semibold", verdictCls)}
                  data-testid="remit-send-verdict"
                >
                  {evaluation.summary.verdictLabel}
                </span>
                <span className="num text-sm">
                  Gửi {money.format(evaluation.summary.totalJpy)} → nhà nhận ≈{" "}
                  {vndText(evaluation.summary.receiveVnd)}
                </span>
              </div>
              <div className="rounded-xl border border-border p-3 text-sm">
                <p className="font-medium">{evaluation.explanation.summary}</p>
                <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-muted-foreground">
                  {evaluation.explanation.tips.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">
                  {evaluation.explanation.source === "ai"
                    ? "AI diễn giải từ số của app, không tự tính số."
                    : "Đánh giá theo luật (AI chưa trả lời được)."}
                </p>
              </div>
              <ul className="flex flex-col gap-1.5">
                {evaluation.summary.reasons.map((r, i) => {
                  const Icon =
                    r.tone === "good" ? CircleCheck : r.tone === "bad" ? CircleAlert : Info;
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
                      {r.text}
                    </li>
                  );
                })}
              </ul>
              <p className="text-sm font-medium">Bạn đọc kỹ rồi tự quyết định:</p>
              <FormError message={form.formError} />
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={() => setStep(1)}>
                    Sửa nguồn tiền
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                    Không gửi
                  </Button>
                </div>
                <Button
                  type="button"
                  disabled={form.pending}
                  onClick={send}
                  data-testid="remit-send-confirm"
                >
                  {form.pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                  Gửi về nhà {money.format(evaluation.summary.totalJpy)}
                </Button>
              </div>
            </>
          )}
        </div>
      ) : null}

      {step === 4 && sent ? (
        <div className="flex flex-col gap-3">
          <p className="flex items-center gap-2 text-base font-semibold text-positive">
            <CircleCheck aria-hidden="true" className="size-5" />
            Đã ghi khoản gửi về nhà.
          </p>
          <p className="num text-sm text-muted-foreground">
            Nhà nhận khoảng {vndText(sent.receiveVnd)}. Nhớ chuyển tiền thật trên app ngân hàng/dịch
            vụ của bạn; sổ và quỹ đã chọn đã được rút trong app. Khi nhà nhận được, bấm lần gửi này
            ở <strong>Lần gửi gần đây</strong> và ghi số ₫ thực nhận để so sánh dịch vụ.
          </p>
          <Button type="button" onClick={() => onOpenChange(false)}>
            Xong
          </Button>
        </div>
      ) : null}
    </ResponsiveDialog>
  );
}
