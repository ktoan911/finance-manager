"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarOff, Plus, Trash2 } from "lucide-react";
import type { Result } from "@/contracts";
import {
  OFF_RATIOS,
  WORK_CALENDAR_MAX_RANGES,
  type UpdateWorkCalendarInput,
} from "@/contracts/work-calendar";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import type { DayKind, WorkCalendar } from "@/domain/work-calendar";
import { DateInput } from "@/components/forms/date-input";
import { Field, NativeSelect } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

const DAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"] as const;
const DAY_NAMES = ["thứ Hai", "thứ Ba", "thứ Tư", "thứ Năm", "thứ Sáu", "thứ Bảy", "Chủ nhật"];
const KIND_LABEL: Record<DayKind, string> = { off: "Nghỉ", work: "Đi làm" };

/** D68: Cài đặt → Lịch nghỉ làm. Mỗi thao tác lưu ngay. */
export function WorkCalendarSection({
  calendar,
  today,
  update,
}: {
  calendar: WorkCalendar;
  today: LocalDate;
  update: (input: UpdateWorkCalendarInput) => Promise<Result<WorkCalendar>>;
}) {
  const id = useId();
  const router = useRouter();
  const [cal, setCal] = useState(calendar);
  const [pending, setPending] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [kind, setKind] = useState<DayKind>("off");
  const [error, setError] = useState<string>();

  const save = async (next: WorkCalendar): Promise<boolean> => {
    const before = cal;
    setCal(next);
    setPending(true);
    try {
      const r = await update(next);
      if (!r.ok) {
        setCal(before);
        toast.error(r.error.message);
        return false;
      }
      setCal(r.data);
      toast.success("Đã lưu lịch nghỉ.");
      router.refresh();
      return true;
    } catch {
      setCal(before);
      toast.error("Chưa lưu được. Thử lại.");
      return false;
    } finally {
      setPending(false);
    }
  };

  const addRange = async (e: React.FormEvent) => {
    e.preventDefault();
    const last = end || start;
    if (!isLocalDate(start) || !isLocalDate(last)) return setError("Chọn ngày hợp lệ.");
    if (last < start) return setError("Ngày cuối phải từ ngày đầu trở đi.");
    setError(undefined);
    const ok = await save({
      ...cal,
      ranges: [...cal.ranges, { start: start as LocalDate, end: last as LocalDate, kind }],
    });
    if (ok) {
      setStart("");
      setEnd("");
    }
  };

  return (
    <section
      id="lich-nghi"
      aria-labelledby={`${id}-h`}
      data-testid="work-calendar"
      className="flex scroll-mt-24 flex-col gap-4 rounded-xl border border-border bg-card p-4 lg:p-6"
    >
      <div className="flex flex-col gap-1">
        <h2
          id={`${id}-h`}
          className="flex items-center gap-2 type-block font-[650] lg:type-block-lg"
        >
          <CalendarOff aria-hidden="true" className="size-5 text-primary" />
          Lịch nghỉ làm
        </h2>
        <p className="text-sm text-muted-foreground">
          App chia tiền hằng ngày theo lịch này: ngày nghỉ được tiêu nhiều hơn, hôm nào tiêu lố thì
          trừ vào ngày đi làm trước.
        </p>
      </div>

      <fieldset className="flex flex-col gap-2" disabled={pending}>
        <legend className="mb-2 text-sm font-medium">Nghỉ hằng tuần</legend>
        <div className="flex flex-wrap gap-2">
          {DAYS.map((d, i) => {
            const on = cal.restWeekdays.includes(i + 1);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                aria-label={`${d}: nghỉ ${DAY_NAMES[i]}`}
                onClick={() =>
                  void save({
                    ...cal,
                    restWeekdays: on
                      ? cal.restWeekdays.filter((x) => x !== i + 1)
                      : [...cal.restWeekdays, i + 1],
                  })
                }
                className={cn(
                  "min-h-11 min-w-11 rounded-lg border px-2 text-sm font-medium",
                  on ? "border-primary bg-accent" : "border-input bg-card hover:bg-muted",
                )}
              >
                {d}
              </button>
            );
          })}
        </div>
      </fieldset>

      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
        <input
          type="checkbox"
          checked={cal.holidays}
          disabled={pending}
          onChange={(e) => void save({ ...cal, holidays: e.target.checked })}
          className="size-4 accent-[var(--primary)]"
        />
        Nghỉ ngày lễ Nhật và 31/12, 2/1, 3/1
      </label>

      <div className="max-w-72">
        <Field label="Ngày nghỉ được tiêu gấp mấy lần ngày đi làm">
          {(p) => (
            <NativeSelect
              {...p}
              value={String(cal.offRatio)}
              disabled={pending}
              onChange={(e) => void save({ ...cal, offRatio: Number(e.target.value) })}
            >
              {OFF_RATIOS.map((r) => (
                <option key={r} value={r}>
                  {r === 1 ? "Bằng nhau" : `${String(r).replace(".", ",")} lần`}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      </div>

      <div className="flex flex-col gap-3 border-t border-border pt-4">
        <h3 className="text-sm font-medium">Ngày riêng</h3>
        <p className="-mt-2 text-sm text-muted-foreground">
          Nghỉ phép, công ty nghỉ dài, hoặc ngày nghỉ mà vẫn đi làm.
        </p>
        {cal.ranges.length > 0 ? (
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {cal.ranges.map((r, i) => {
              const label =
                r.start === r.end
                  ? fmtDate(r.start, today)
                  : `${fmtDate(r.start, today)} đến ${fmtDate(r.end, today)}`;
              return (
                <li
                  key={`${r.start}-${r.end}-${i}`}
                  className="flex min-h-11 items-center gap-3 pl-3"
                >
                  <span className="num flex-1 text-sm">
                    {label} · <strong className="font-semibold">{KIND_LABEL[r.kind]}</strong>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Xóa ${label}`}
                    disabled={pending}
                    onClick={() =>
                      void save({ ...cal, ranges: cal.ranges.filter((_, j) => j !== i) })
                    }
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </li>
              );
            })}
          </ul>
        ) : null}
        {cal.ranges.length < WORK_CALENDAR_MAX_RANGES ? (
          <form noValidate onSubmit={addRange} className="grid items-end gap-3 sm:grid-cols-4">
            <Field label="Từ ngày" error={error}>
              {(p) => <DateInput {...p} className="num" value={start} onValueChange={setStart} />}
            </Field>
            <Field label="Đến ngày (nếu nhiều ngày)">
              {(p) => <DateInput {...p} className="num" value={end} onValueChange={setEnd} />}
            </Field>
            <Field label="Loại ngày">
              {(p) => (
                <NativeSelect
                  {...p}
                  value={kind}
                  onChange={(e) => setKind(e.target.value as DayKind)}
                >
                  <option value="off">Nghỉ</option>
                  <option value="work">Đi làm</option>
                </NativeSelect>
              )}
            </Field>
            <Button type="submit" variant="outline" disabled={pending}>
              <Plus aria-hidden="true" />
              Thêm
            </Button>
          </form>
        ) : null}
      </div>
    </section>
  );
}
