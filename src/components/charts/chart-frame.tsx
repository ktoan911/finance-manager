"use client";

import { useId, useState } from "react";
import { ChevronDown, ChevronUp, Table2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Khung biểu đồ theo charts.md: tiêu đề, dòng tóm tắt, chú giải, nút "Xem bảng số liệu"
 * ngay sau chú giải, bảng tương đương (mở rộng tại chỗ).
 */
export function ChartFrame({
  title,
  headingLevel = 2,
  summary,
  legend,
  table,
  actions,
  children,
  className,
  defaultShowTable = false,
}: {
  title: string;
  headingLevel?: 2 | 3;
  summary?: React.ReactNode;
  legend?: React.ReactNode;
  table: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  defaultShowTable?: boolean;
}) {
  const [showTable, setShowTable] = useState(defaultShowTable);
  const tableId = useId();
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <section
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:p-5",
        className,
      )}
      aria-label={title}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <Heading className="text-block font-[650] lg:text-block-lg">{title}</Heading>
        {actions}
      </div>
      {summary ? <div className="text-sm text-muted-foreground">{summary}</div> : null}
      {children}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {legend ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption font-medium">
            {legend}
          </div>
        ) : (
          <span />
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={showTable}
          aria-controls={tableId}
          onClick={() => setShowTable((v) => !v)}
        >
          <Table2 aria-hidden="true" />
          {showTable ? "Ẩn bảng số liệu" : "Xem bảng số liệu"}
          {showTable ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
        </Button>
      </div>
      <div id={tableId} hidden={!showTable}>
        {showTable ? table : null}
      </div>
    </section>
  );
}

/** Mẫu nét trong chú giải. */
export function LegendSwatch({
  label,
  color,
  dashed = false,
  shape = "line",
}: {
  label: string;
  color: string;
  dashed?: boolean;
  shape?: "line" | "bar" | "diamond" | "circle" | "vline" | "bar-outline";
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="24" height="12" aria-hidden="true" className="shrink-0">
        {shape === "line" ? (
          <line
            x1="1"
            y1="6"
            x2="23"
            y2="6"
            stroke={color}
            strokeWidth="2.5"
            strokeDasharray={dashed ? "5 3" : undefined}
          />
        ) : shape === "bar" ? (
          <rect x="2" y="2" width="20" height="8" rx="2" fill={color} />
        ) : shape === "bar-outline" ? (
          <rect
            x="2.75"
            y="2.75"
            width="18.5"
            height="6.5"
            rx="2"
            fill="none"
            stroke={color}
            strokeWidth="1.5"
            strokeDasharray="3 2"
          />
        ) : shape === "diamond" ? (
          <path
            d="M12 1 L17 6 L12 11 L7 6 Z"
            fill="var(--card)"
            stroke={color}
            strokeWidth="1.75"
          />
        ) : shape === "circle" ? (
          <circle cx="12" cy="6" r="4.5" fill={color} stroke="var(--card)" strokeWidth="1.5" />
        ) : (
          <line x1="12" y1="0" x2="12" y2="12" stroke={color} strokeWidth="2" />
        )}
      </svg>
      {label}
    </span>
  );
}
