import "server-only";

/**
 * D24a: rút gọn kết quả công cụ trước khi gửi model. Bỏ trường nội bộ (thời điểm tạo/sửa, cờ kỹ
 * thuật, điều hướng UI, khóa idempotency…), đổi tham chiếu tài khoản/danh mục thành tên và khoảng
 * ngày thành "đầu..cuối", bỏ giá trị rỗng. Tiền giữ là số nguyên.
 */
const DROP_KEYS = new Set([
  "createdAt",
  "updatedAt",
  "archivedAt",
  "closedAt",
  "sortOrder",
  "nav",
  "historyNav",
  "options",
  "query",
  "idempotencyKey",
  "periodId",
  "isTransition",
  "transition",
  "hasHistory",
  "owner",
  "currencyChanges",
  "rolloverGoal",
  "supersedesRuleId",
  "autoConfirm",
  "transactionIds",
  "refundTransactionIds",
  "linkedOriginalIds",
  "idsTruncated",
  "excludedPeriods",
  "plannedItemId",
  "matchedPlannedItemId",
  "feeOfTransactionId",
  "signedAmount",
  "primaryCategory",
  "canReverse",
  "touchesClosedPeriod",
  "reversesMovementId",
  "reversedByMovementId",
  "defaultTaxKind",
  "generatedUntil",
  "generatedFor",
  "dataStart",
  "previewToken",
  "pendingPlannedCount",
  "openingDate",
  "openingBalance",
  "transactionCount",
  "lastActivityDate",
  "includeInCashflow",
]);

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Tham chiếu tài khoản/danh mục ({id, name, type|kind, archived}). */
function isRef(o: Record<string, unknown>): boolean {
  return (
    typeof o.id === "string" &&
    typeof o.name === "string" &&
    "archived" in o &&
    ("kind" in o || "type" in o) &&
    !("balance" in o) &&
    !("defaultLimit" in o)
  );
}

/** Khoảng ngày `DateRangeVM` → "2026-11-25..2026-12-24" (gồm cả ngày cuối). */
export function rangeText(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.start === "string" && typeof value.lastDay === "string") {
    return `${value.start}..${value.lastDay}`;
  }
  return undefined;
}

function isEmpty(value: Json | undefined): boolean {
  return (
    value === undefined ||
    value === null ||
    value === false ||
    value === "" ||
    (Array.isArray(value) && value.length === 0) ||
    (isRecord(value) && Object.keys(value).length === 0)
  );
}

/** Rút gọn đệ quy một view-model bất kỳ (xem chú thích đầu file). */
export function slim(value: unknown): Json | undefined {
  if (value === undefined || typeof value === "function") return undefined;
  if (value === null || typeof value !== "object") return value as Json;
  if (Array.isArray(value)) {
    return value.map((v) => slim(v)).filter((v): v is Json => !isEmpty(v));
  }
  const o = value as Record<string, unknown>;
  if (isRef(o)) return o.name as string;
  const range = rangeText(o);
  if (range && "endExclusive" in o) return range;
  const out: Record<string, Json> = {};
  for (const [key, raw] of Object.entries(o)) {
    if (DROP_KEYS.has(key)) continue;
    const v = slim(raw);
    if (!isEmpty(v)) out[key] = v as Json;
  }
  return out;
}

/** Bỏ khóa có giá trị rỗng ở một object phẳng (không đệ quy). */
export function clean<T extends Record<string, unknown>>(o: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (!isEmpty(v as Json)) out[k] = v;
  return out as Partial<T>;
}
