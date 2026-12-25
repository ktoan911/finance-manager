"use client";

/**
 * D57: "Tiền ở quê" — bạn đang có bao nhiêu ₫ ở Việt Nam: mọi lần gửi về cộng dồn, lãi tự tính
 * theo tháng, và các lần gửi sắp tới kỳ đáo hạn kèm khuyến nghị (tái tục / cho đáo hạn).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { CalendarClock, Landmark, RefreshCw } from "lucide-react";
import type { Result } from "@/contracts";
import type { UpdateRemittanceSettingsInput, VnPotVM } from "@/contracts/tools";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { DateInput } from "@/components/forms/date-input";
import { NativeSelect } from "@/components/forms/field";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

const vnd = (n: number) => `${new Intl.NumberFormat("vi-VN").format(Math.round(n))} ₫`;
const card = "flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card p-5";
const monthLabel = (m: string) => `${m.slice(5)}/${m.slice(0, 4)}`;

export function VnPotView({
  vm,
  actions,
}: {
  vm: VnPotVM;
  actions: {
    updateRemittanceSettings: (
      i: UpdateRemittanceSettingsInput,
    ) => Promise<Result<{ saved: true }>>;
  };
}) {
  const money = useMoney();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const l = vm.ledger;
  const s = vm.settings;
  const [rate, setRate] = useState(String(s.ratePct).replace(".", ","));
  const [term, setTerm] = useState(String(s.termMonths));
  const [opening, setOpening] = useState(s.openingVnd ? String(s.openingVnd) : "");
  const [openingDate, setOpeningDate] = useState<string>(s.openingDate ?? "");
  const [usageDate, setUsageDate] = useState<string>(s.usageDate ?? "");
  const upcoming = l.tranches.filter((t) => t.daysLeft <= 30);
  const months = [...l.months].reverse();

  const save = () =>
    startTransition(async () => {
      const r = Number(rate.replace(",", "."));
      if (!Number.isFinite(r) || r < 0 || r > 30) {
        toast.error("Lãi suất từ 0 đến 30 %/năm.");
        return;
      }
      const r2 = await actions.updateRemittanceSettings({
        plan: {
          ...vm.plan,
          vnRatePct: Math.round(r * 100) / 100,
          vnTermMonths: Number(term),
          vnOpeningVnd: Number(opening.replace(/\D/g, "")) || 0,
          vnOpeningDate: isLocalDate(openingDate) ? (openingDate as LocalDate) : null,
          usageDate: isLocalDate(usageDate) ? (usageDate as LocalDate) : null,
        },
      });
      if (r2.ok) {
        toast.success("Đã lưu. Số dư đã tính lại.");
        router.refresh();
      } else toast.error(r2.error.message);
    });

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <section className="flex flex-col gap-4 rounded-2xl border border-primary/30 bg-linear-to-br from-primary/15 via-accent/30 to-card p-5 lg:p-7">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-primary">
            <Landmark aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight">Tiền ở quê</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Mọi lần gửi về cộng dồn, lãi {String(s.ratePct).replace(".", ",")}%/năm tự tính theo
              tháng.
            </p>
          </div>
        </div>
        <p className="num text-4xl font-bold tracking-tight" data-testid="vn-pot-balance">
          {vnd(l.balance)}
        </p>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 [&>*]:min-w-0">
          <div className="rounded-xl bg-card/90 p-3 shadow-xs">
            <dt className="text-xs text-muted-foreground">Gốc đã gửi về</dt>
            <dd className="num font-semibold">{vnd(l.principal)}</dd>
          </div>
          <div className="rounded-xl bg-card/90 p-3 shadow-xs">
            <dt className="text-xs text-muted-foreground">Lãi đã có</dt>
            <dd className="num font-semibold text-positive">{vnd(l.interestTotal)}</dd>
          </div>
          <div className="rounded-xl bg-card/90 p-3 shadow-xs">
            <dt className="text-xs text-muted-foreground">Lãi tháng này (tạm tính)</dt>
            <dd className="num font-semibold">{vnd(l.interestThisMonth)}</dd>
          </div>
          <div className="rounded-xl bg-card/90 p-3 shadow-xs">
            <dt className="text-xs text-muted-foreground">Quy ra yên hôm nay</dt>
            <dd className="num font-semibold">
              {vm.rate ? money.format(Math.round(l.balance / vm.rate)) : "—"}
            </dd>
          </div>
        </dl>
        {l.estimatedCount > 0 ? (
          <p className="text-xs text-muted-foreground">
            {l.estimatedCount} lần gửi chưa có số ₫ thật nên đang ước tính theo tỷ giá thị trường
            ngày gửi. Ghi số ₫ nhận ở{" "}
            <Link
              href="/gui-ve-nha"
              className="font-medium text-primary underline underline-offset-2"
            >
              Gửi về nhà → Lần gửi gần đây
            </Link>{" "}
            để chính xác.
          </p>
        ) : null}
      </section>

      {upcoming.length > 0 ? (
        <section className={card} aria-labelledby="pot-due" data-testid="vn-pot-due">
          <h2 id="pot-due" className="font-semibold">
            Sắp đáo hạn (30 ngày tới)
          </h2>
          <ul className="flex flex-col gap-2">
            {upcoming.map((t) => (
              <li
                key={`${t.startDate}-${t.amount}`}
                className="rounded-xl border border-border p-3"
              >
                <p className="num flex flex-wrap items-center gap-2 text-sm font-medium">
                  <CalendarClock aria-hidden="true" className="size-4 text-muted-foreground" />
                  Khoản gửi ngày {fmtDate(t.startDate, vm.today)} · {vnd(t.amount)} →{" "}
                  {t.daysLeft === 0
                    ? "đáo hạn hôm nay"
                    : `đáo hạn ${fmtDate(t.nextMaturity, vm.today)} (còn ${t.daysLeft} ngày)`}
                  , ≈ {vnd(t.valueAtMaturity)}
                </p>
                <p
                  className={cn(
                    "mt-1 flex items-start gap-1.5 text-sm",
                    t.advice.kind === "mature" ? "text-warning" : "text-positive",
                  )}
                >
                  <RefreshCw aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  {t.advice.text}
                </p>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            Bản tin sáng nhắc trước 7 ngày và đúng ngày đáo hạn.
          </p>
        </section>
      ) : null}

      <section className={card} aria-labelledby="pot-months">
        <h2 id="pot-months" className="font-semibold">
          Theo tháng
        </h2>
        {months.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Chưa có lần gửi nào. Khi bạn ghi khoản gửi về nhà, số tiền sẽ cộng vào đây.
          </p>
        ) : (
          <div className="-mx-1 overflow-x-auto px-1">
            <table className="num w-full min-w-[24rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th scope="col" className="py-1.5 font-medium">
                    Tháng
                  </th>
                  <th scope="col" className="py-1.5 text-right font-medium">
                    Gửi thêm
                  </th>
                  <th scope="col" className="py-1.5 text-right font-medium">
                    Lãi
                  </th>
                  <th scope="col" className="py-1.5 text-right font-medium">
                    Cuối tháng
                  </th>
                </tr>
              </thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m.month} className="border-b border-border last:border-0">
                    <th scope="row" className="py-1.5 text-left font-medium">
                      {monthLabel(m.month)}
                      {m.partial ? (
                        <span className="text-xs font-normal text-muted-foreground">
                          {" "}
                          (đến nay)
                        </span>
                      ) : null}
                    </th>
                    <td className="py-1.5 text-right">
                      {m.deposited > 0 ? vnd(m.deposited) : "—"}
                    </td>
                    <td className="py-1.5 text-right text-positive">
                      {m.interest > 0 ? vnd(m.interest) : "—"}
                    </td>
                    <td className="py-1.5 text-right font-semibold">{vnd(m.closing)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={card} aria-labelledby="pot-settings">
        <details>
          <summary
            id="pot-settings"
            className="flex min-h-11 cursor-pointer items-center font-semibold"
          >
            Cách tính (lãi suất, kỳ hạn, số dư ban đầu, ngày cần dùng tiền)
          </summary>
          <div className="grid gap-3 pt-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-medium">
              Lãi suất (%/năm)
              <Input
                inputMode="decimal"
                className="num"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Kỳ hạn mỗi lần gửi
              <NativeSelect value={term} onChange={(e) => setTerm(e.target.value)}>
                <option value="6">6 tháng</option>
                <option value="12">12 tháng</option>
              </NativeSelect>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Số ₫ đã có ở quê trước đó
              <Input
                inputMode="numeric"
                className="num"
                value={
                  opening
                    ? new Intl.NumberFormat("vi-VN").format(Number(opening.replace(/\D/g, "")))
                    : ""
                }
                placeholder="0"
                onChange={(e) => setOpening(e.target.value.replace(/\D/g, "").slice(0, 13))}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Tính lãi từ ngày
              <DateInput value={openingDate} onValueChange={setOpeningDate} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium sm:col-span-2">
              Ngày cần dùng tiền (không bắt buộc)
              <DateInput value={usageDate} onValueChange={setUsageDate} />
              <span className="text-xs font-normal text-muted-foreground">
                Lần gửi nào tái tục sẽ kết thúc sau ngày này thì app khuyên cho đáo hạn thay vì tái
                tục.
              </span>
            </label>
            <Button type="button" className="self-start" onClick={save} disabled={pending}>
              Lưu
            </Button>
          </div>
          <p className="pt-3 text-xs text-muted-foreground">
            Lãi tính theo ngày (số dư × lãi suất / 365), nhập vào số dư cuối mỗi tháng; tiền gửi có
            lãi từ hôm sau ngày gửi. Số ₫ mỗi lần gửi lấy theo thứ tự: số nhà thực nhận bạn ghi, ¥ ×
            tỷ giá dịch vụ lúc gửi, hoặc ước tính theo tỷ giá thị trường. Đây là ước tính; số thật
            theo sổ ngân hàng.
          </p>
        </details>
      </section>
    </div>
  );
}
