"use client";

import { useMoney } from "@/components/providers/currency-provider";

import { LockKeyhole } from "lucide-react";
import {
  UNASSIGNED_LABEL,
  type BudgetLineVM,
  type ClosedSnapshotVM,
  type UnassignedFundVM,
} from "@/contracts";
import { tokyoDateOf, type LocalDate } from "@/domain/dates";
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
 * `snapshotDiff`), hiện song song cột "Số liệu sau thay đổi" (CP-18) và chênh lệch còn lại để người dùng điều chỉnh.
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
  const money = useMoney();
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
  const cell = (v: number | undefined) => (v === undefined ? "—" : money.format(v));
  const deltaText = (r: Row) => {
    const d =
      r.snap && r.live ? r.live.remaining - r.snap.remaining : r.live ? r.live.remaining : 0;
    return d === 0 ? money.format(0) : money.format(d, { sign: "always" });
  };
  // Mục có thay đổi lên đầu (giữ thứ tự gốc trong mỗi nhóm).
  const ordered = live ? [...rows.filter(changed), ...rows.filter((r) => !changed(r))] : rows;

  return (
    <section
      id="so-lieu-khi-chot-panel"
      aria-labelledby="so-lieu-khi-chot"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:p-5"
      data-testid="closed-snapshot"
    >
      <div className="flex flex-wrap items-center gap-2">
        <LockKeyhole aria-hidden="true" className="size-4 text-muted-foreground" />
        <h2 id="so-lieu-khi-chot" className="type-block font-[650] lg:type-block-lg">
          Số liệu khi chốt
        </h2>
        <span className="num text-sm text-muted-foreground">Chốt ngày {closedDay}</span>
      </div>
      {live ? (
        <p className="text-sm text-muted-foreground">
          Số liệu khi chốt giữ nguyên. Cột Số liệu sau thay đổi dùng dữ liệu mới của kỳ này; dòng có
          thay đổi được đánh dấu.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">Chưa có thay đổi sau khi chốt.</p>
      )}
      {/* ≥ 1024 px: bảng hai mốc. */}
      <div className="hidden overflow-x-auto rounded-lg border border-border lg:block">
        <table className="w-full text-sm">
          <caption className="sr-only">
            Số liệu khi chốt{live ? " và số liệu hiện tại" : ""} theo danh mục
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
                    colSpan={3}
                    className="border-b border-l border-border px-3 pt-2 text-center font-semibold"
                  >
                    Số liệu sau thay đổi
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
                    Hạn mức sau điều chỉnh
                  </th>
                  <th scope="col" className="px-3 pb-2 text-right font-medium">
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
            {ordered.map((r) => {
              const isChanged = live && changed(r);
              return (
                <tr
                  key={r.key}
                  className={cn("border-t border-border", isChanged && "bg-warning-surface/60")}
                >
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    {r.name}
                    {isChanged ? (
                      <span className="ml-2 type-caption font-semibold whitespace-nowrap text-warning">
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
                        {cell(r.live?.adjustedLimit)}
                      </td>
                      <td className="num px-3 py-2 text-right">{cell(r.live?.spent)}</td>
                      <td
                        className={cn(
                          "num px-3 py-2 text-right font-semibold",
                          (r.live?.remaining ?? 0) < 0 && "text-over-budget",
                        )}
                      >
                        {cell(r.live?.remaining)}
                      </td>
                      <td className="num border-l border-border px-3 py-2 text-right">
                        {deltaText(r)}
                      </td>
                    </>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* < 1024 px (UI-11): thẻ theo danh mục, mục có thay đổi lên đầu, hai mốc trên cùng một thẻ. */}
      <ul className="flex flex-col gap-2 lg:hidden" data-testid="closed-snapshot-cards">
        {ordered.map((r) => {
          const isChanged = live && changed(r);
          return (
            <li
              key={r.key}
              className={cn(
                "rounded-lg border border-border p-3",
                isChanged && "border-warning/50 bg-warning-surface/60",
              )}
            >
              <p className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-semibold">{r.name}</span>
                {isChanged ? (
                  <span className="type-caption font-semibold text-warning">Có thay đổi</span>
                ) : null}
              </p>
              <dl className="mt-2 grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-1 text-sm">
                <dt className="sr-only">Mốc</dt>
                <dd className="type-caption font-medium text-muted-foreground">&nbsp;</dd>
                <dd className="type-caption text-right font-semibold text-muted-foreground">
                  Khi chốt
                </dd>
                <dd className="type-caption text-right font-semibold text-muted-foreground">
                  {live ? "Sau thay đổi" : ""}
                </dd>
                {(
                  [
                    ["Hạn mức sau điều chỉnh", "adjustedLimit"],
                    ["Đã chi", "spent"],
                    ["Còn lại", "remaining"],
                  ] as const
                ).map(([label, k]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className={cn("num text-right", k === "remaining" && "font-semibold")}>
                      <span className="sr-only">Khi chốt: </span>
                      {cell(r.snap?.[k])}
                    </dd>
                    <dd className={cn("num text-right", k === "remaining" && "font-semibold")}>
                      {live ? (
                        <>
                          <span className="sr-only">Số liệu sau thay đổi: </span>
                          {cell(r.live?.[k])}
                        </>
                      ) : null}
                    </dd>
                  </div>
                ))}
              </dl>
              {isChanged ? (
                <p className="num mt-2 text-sm font-medium">Chênh lệch còn lại {deltaText(r)}</p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
