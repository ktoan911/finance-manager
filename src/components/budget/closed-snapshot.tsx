import { LockKeyhole } from "lucide-react";
import {
  UNASSIGNED_LABEL,
  type BudgetLineVM,
  type ClosedSnapshotVM,
  type UnassignedFundVM,
} from "@/contracts";
import { tokyoDateOf, type LocalDate } from "@/domain/dates";
import { formatYen } from "@/domain/money";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

interface Row {
  key: string;
  name: string;
  snap: { adjustedLimit: number; spent: number; remaining: number } | null;
  live: { adjustedLimit: number; spent: number; remaining: number } | null;
}

/**
 * Kỳ đã chốt (D6): "Số liệu khi chốt" bất biến. Khi có thay đổi sau chốt (cờ xem lại hoặc
 * `snapshotDiff`), hiện song song cột "Hiện tại" và chênh lệch còn lại để người dùng điều chỉnh.
 */
export function ClosedSnapshotPanel({
  snapshot,
  lines,
  unassigned,
  today,
  showLive,
}: {
  snapshot: ClosedSnapshotVM;
  lines: BudgetLineVM[];
  unassigned: UnassignedFundVM;
  today: LocalDate;
  showLive: boolean;
}) {
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const s of snapshot.lines) {
    const key = s.categoryId ?? "__unassigned";
    seen.add(key);
    const live =
      s.categoryId === null ? unassigned : lines.find((l) => l.category.id === s.categoryId);
    rows.push({ key, name: s.category?.name ?? UNASSIGNED_LABEL, snap: s, live: live ?? null });
  }
  for (const l of lines) {
    if (!seen.has(l.category.id))
      rows.push({ key: l.category.id, name: l.category.name, snap: null, live: l });
  }
  const changed = (r: Row) =>
    r.snap === null ||
    r.live === null ||
    r.snap.adjustedLimit !== r.live.adjustedLimit ||
    r.snap.spent !== r.live.spent ||
    r.snap.remaining !== r.live.remaining;
  const closedDay = fmtDate(tokyoDateOf(Date.parse(snapshot.closedAt)), today);
  const anyChange = rows.some(changed) || lines.some((l) => l.snapshotDiff);
  const live = showLive || anyChange;
  const cell = (v: number | undefined) => (v === undefined ? "—" : formatYen(v));

  return (
    <section
      aria-labelledby="so-lieu-khi-chot"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:p-5"
      data-testid="closed-snapshot"
    >
      <div className="flex flex-wrap items-center gap-2">
        <LockKeyhole aria-hidden="true" className="size-4 text-muted-foreground" />
        <h2 id="so-lieu-khi-chot" className="text-block font-[650] lg:text-block-lg">
          Số liệu khi chốt
        </h2>
        <span className="num text-sm text-muted-foreground">Chốt ngày {closedDay}</span>
      </div>
      {live ? (
        <p className="text-sm text-muted-foreground">
          Số liệu khi chốt giữ nguyên. Cột Hiện tại gồm các thay đổi sau ngày chốt; dòng có thay đổi
          được đánh dấu.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">Chưa có thay đổi sau khi chốt.</p>
      )}
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[640px] text-sm">
          <caption className="sr-only">
            Số liệu khi chốt{live ? " và hiện tại" : ""} theo danh mục
          </caption>
          <thead className="bg-muted">
            <tr>
              <th
                scope="col"
                rowSpan={2}
                className="px-3 py-2 text-left align-bottom font-semibold"
              >
                Danh mục
              </th>
              <th
                scope="colgroup"
                colSpan={3}
                className="border-b border-border px-3 pt-2 text-center font-semibold"
              >
                Số liệu khi chốt
              </th>
              {live ? (
                <>
                  <th
                    scope="colgroup"
                    colSpan={2}
                    className="border-b border-l border-border px-3 pt-2 text-center font-semibold"
                  >
                    Hiện tại
                  </th>
                  <th
                    scope="col"
                    rowSpan={2}
                    className="border-l border-border px-3 py-2 text-right align-bottom font-semibold"
                  >
                    Chênh lệch còn lại
                  </th>
                </>
              ) : null}
            </tr>
            <tr>
              <th scope="col" className="px-3 pb-2 text-right font-medium">
                Hạn mức sau điều chỉnh
              </th>
              <th scope="col" className="px-3 pb-2 text-right font-medium">
                Đã chi
              </th>
              <th scope="col" className="px-3 pb-2 text-right font-medium">
                Còn lại
              </th>
              {live ? (
                <>
                  <th
                    scope="col"
                    className="border-l border-border px-3 pb-2 text-right font-medium"
                  >
                    Đã chi
                  </th>
                  <th scope="col" className="px-3 pb-2 text-right font-medium">
                    Còn lại
                  </th>
                </>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const diff =
                r.snap && r.live
                  ? r.live.remaining - r.snap.remaining
                  : r.live
                    ? r.live.remaining
                    : undefined;
              const isChanged = live && changed(r);
              return (
                <tr
                  key={r.key}
                  className={cn("border-t border-border", isChanged && "bg-warning-surface/60")}
                >
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    {r.name}
                    {isChanged ? (
                      <span className="ml-2 text-caption font-semibold text-warning">
                        Có thay đổi
                      </span>
                    ) : null}
                  </th>
                  <td className="num px-3 py-2 text-right">{cell(r.snap?.adjustedLimit)}</td>
                  <td className="num px-3 py-2 text-right">{cell(r.snap?.spent)}</td>
                  <td
                    className={cn(
                      "num px-3 py-2 text-right font-semibold",
                      (r.snap?.remaining ?? 0) < 0 && "text-over-budget",
                    )}
                  >
                    {cell(r.snap?.remaining)}
                  </td>
                  {live ? (
                    <>
                      <td className="num border-l border-border px-3 py-2 text-right">
                        {cell(r.live?.spent)}
                      </td>
                      <td
                        className={cn(
                          "num px-3 py-2 text-right font-semibold",
                          (r.live?.remaining ?? 0) < 0 && "text-over-budget",
                        )}
                      >
                        {cell(r.live?.remaining)}
                      </td>
                      <td className="num border-l border-border px-3 py-2 text-right">
                        {diff === undefined || diff === 0
                          ? "¥0"
                          : formatYen(diff, { sign: "always" })}
                      </td>
                    </>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
