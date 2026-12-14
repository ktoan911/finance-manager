/**
 * Lặp lịch cho hóa đơn định kỳ và lương thực nhận (Đợt 2).
 *
 * Quy ước chung:
 * - Mọi ngày là `LocalDate` Tokyo (D4). Khoảng truy vấn là nửa mở `[start, endExclusive)`.
 * - `startDate` và `endDate` của luật đều **bao gồm** (UI: "ngày kết thúc bao gồm").
 * - Ngày gốc (`originalDate`) là ngày luật sinh ra, sau khi dời ngày 29–31 về cuối tháng nếu tháng
 *   ngắn hơn (có xét năm nhuận). Khóa lần đến hạn = `ruleId + ":" + originalDate`, không đổi khi
 *   người dùng sửa ngày của riêng lần đó → backend dùng làm UNIQUE để sinh `planned_items`
 *   idempotent (tải lại hoặc chạy đồng thời vẫn chỉ một khoản cho một lần).
 * - Ngoại lệ một lần (`exceptions`) gắn theo ngày gốc: `skip` (Bỏ qua lần này, vẫn để lại dấu vết)
 *   hoặc `modify` (Sửa lần này: đổi ngày và/hoặc vá payload).
 * - "Sửa cả chuỗi từ một mốc" không sửa luật cũ mà **tách chuỗi** (`splitRecurrence`): luật cũ kết
 *   thúc trước mốc, luật mới (id mới) bắt đầu từ mốc. Lần đã qua/đã khớp giữ nguyên lịch sử.
 * - Theo ngày nhận lương: backend đọc ngày lương trong Cài đặt rồi tạo `monthly` với
 *   `dayOfMonth = payDay`. Hàm ở đây không đọc Cài đặt.
 */
import {
  addDays,
  MAX_PAYDAY_SHIFT_DAYS,
  previousJpBusinessDay,
  daysInMonth,
  diffDays,
  isLocalDate,
  isoWeekday,
  makeLocalDate,
  parseLocalDate,
  type DateRange,
  type LocalDate,
} from "../dates";
import { ensure, isIntIn, PlanningInputError } from "./issues";

// ---------------------------------------------------------------------------
// Kiểu
// ---------------------------------------------------------------------------

export type RecurrenceFrequency =
  /**
   * Hằng tháng vào ngày `dayOfMonth` (1–31), mỗi `intervalMonths` tháng (mặc định 1).
   * `businessDayShift: "previous_jp"` (#33, D28): ngày hiệu lực lùi về ngày làm việc trước nếu ngày
   * gốc là ngày nghỉ ngân hàng Nhật (khóa lần vẫn theo ngày gốc). Dùng cho lương "theo ngày lương".
   */
  | {
      kind: "monthly";
      dayOfMonth: number;
      intervalMonths?: number;
      businessDayShift?: "previous_jp";
    }
  /** Hằng tuần vào thứ `weekday` (ISO: 1 = thứ Hai … 7 = Chủ nhật), mỗi `intervalWeeks` tuần. */
  | { kind: "weekly"; weekday: number; intervalWeeks?: number }
  /** Hằng năm vào ngày `dayOfMonth` tháng `month` (29/02 → 28/02 năm thường). */
  | { kind: "yearly"; month: number; dayOfMonth: number };

/** Khoảng tạm dừng: ngày gốc thuộc `[start, endExclusive)` bị loại. `endExclusive: null` = chưa tiếp tục. */
export interface RecurrencePause {
  start: LocalDate;
  endExclusive: LocalDate | null;
}

export type RecurrenceException<P> =
  | { originalDate: LocalDate; kind: "skip" }
  | {
      originalDate: LocalDate;
      kind: "modify";
      /** Ngày mới của riêng lần này. Bỏ trống = giữ ngày gốc. */
      date?: LocalDate;
      /** Các trường payload thay cho lần này (số tiền, tài khoản, ghi chú, đã xác nhận…). */
      patch?: Partial<P>;
    };

/**
 * Luật lặp. `P` là payload sao chép vào từng lần (ví dụ `{ amount, accountId, categoryId, label,
 * confirmed }`); hàm ở đây không đọc nội dung payload.
 */
export interface RecurrenceRule<P = unknown> {
  id: string;
  frequency: RecurrenceFrequency;
  /** Ngày bắt đầu (bao gồm). Với `monthly`/`weekly` có khoảng cách K, đây cũng là mốc neo pha. */
  startDate: LocalDate;
  /** Ngày kết thúc (bao gồm). `null`/bỏ trống = không có ngày kết thúc. */
  endDate?: LocalDate | null;
  payload: P;
  exceptions?: readonly RecurrenceException<P>[];
  pauses?: readonly RecurrencePause[];
}

/**
 * - `scheduled`: theo lịch.
 * - `modified`: có ngoại lệ `modify`.
 * - `skipped`: người dùng bỏ qua lần này (vẫn trả về để hiện "Đã bỏ qua").
 * - `paused`: ngày gốc nằm trong khoảng tạm dừng.
 */
export type OccurrenceStatus = "scheduled" | "modified" | "skipped" | "paused";

export interface Occurrence<P = unknown> {
  /** Khóa ổn định `ruleId:originalDate`. */
  key: string;
  ruleId: string;
  /** Ngày luật sinh ra (đã dời cuối tháng). */
  originalDate: LocalDate;
  /** Ngày hiệu lực: bằng `originalDate` trừ khi lần này được sửa ngày. */
  date: LocalDate;
  /** Payload của luật, đã áp `patch` nếu có. Luôn là bản sao nông mới. */
  payload: P;
  status: OccurrenceStatus;
  /** `true` khi ngày bị dời vì tháng ngắn hơn (ví dụ ngày 31 → 30/04). UI hiện lưu ý "ngày dịch". */
  clamped: boolean;
  /** `true` với `scheduled`/`modified`: được sinh kế hoạch và vào dự báo. */
  active: boolean;
}

/** Số lần tối đa một lần gọi được trả về (chặn khoảng truy vấn vô lý). */
export const MAX_OCCURRENCES_PER_CALL = 5000;

// ---------------------------------------------------------------------------
// Kiểm tra
// ---------------------------------------------------------------------------

/** Ném `PlanningInputError` nếu luật không hợp lệ. */
export function assertValidRule<P>(rule: RecurrenceRule<P>): void {
  ensure(typeof rule.id === "string" && rule.id.length > 0, "Luật lặp cần id");
  ensure(isLocalDate(rule.startDate), `Ngày bắt đầu không hợp lệ: ${String(rule.startDate)}`);
  if (rule.endDate != null) {
    ensure(isLocalDate(rule.endDate), `Ngày kết thúc không hợp lệ: ${String(rule.endDate)}`);
    ensure(rule.endDate >= rule.startDate, "Ngày kết thúc phải từ ngày bắt đầu trở đi");
  }
  const f = rule.frequency;
  switch (f.kind) {
    case "monthly":
      ensure(isIntIn(f.dayOfMonth, 1, 31), `Ngày trong tháng phải từ 1 đến 31: ${f.dayOfMonth}`);
      ensure(
        f.intervalMonths === undefined || isIntIn(f.intervalMonths, 1, 120),
        `Khoảng cách tháng phải từ 1 đến 120: ${String(f.intervalMonths)}`,
      );
      break;
    case "weekly":
      ensure(isIntIn(f.weekday, 1, 7), `Thứ phải từ 1 (thứ Hai) đến 7 (Chủ nhật): ${f.weekday}`);
      ensure(
        f.intervalWeeks === undefined || isIntIn(f.intervalWeeks, 1, 52),
        `Khoảng cách tuần phải từ 1 đến 52: ${String(f.intervalWeeks)}`,
      );
      break;
    case "yearly":
      ensure(isIntIn(f.month, 1, 12), `Tháng phải từ 1 đến 12: ${f.month}`);
      ensure(
        isIntIn(f.dayOfMonth, 1, daysInMonth(2000, f.month)),
        `Ngày ${f.dayOfMonth} không có trong tháng ${f.month}`,
      );
      break;
    default:
      throw new PlanningInputError(`Kiểu lặp không hỗ trợ: ${JSON.stringify(f)}`);
  }
  const seen = new Set<string>();
  for (const ex of rule.exceptions ?? []) {
    ensure(isLocalDate(ex.originalDate), `Ngày gốc ngoại lệ không hợp lệ: ${ex.originalDate}`);
    ensure(!seen.has(ex.originalDate), `Trùng ngoại lệ cho ngày ${ex.originalDate}`);
    seen.add(ex.originalDate);
    if (ex.kind === "modify" && ex.date !== undefined) {
      ensure(isLocalDate(ex.date), `Ngày mới của ngoại lệ không hợp lệ: ${ex.date}`);
    }
  }
  for (const p of rule.pauses ?? []) {
    ensure(isLocalDate(p.start), `Ngày bắt đầu tạm dừng không hợp lệ: ${p.start}`);
    if (p.endExclusive !== null) {
      ensure(isLocalDate(p.endExclusive), `Ngày tiếp tục không hợp lệ: ${p.endExclusive}`);
      ensure(p.endExclusive > p.start, "Ngày tiếp tục phải sau ngày tạm dừng");
    }
  }
}

// ---------------------------------------------------------------------------
// Ngày gốc theo luật (chưa áp ngoại lệ)
// ---------------------------------------------------------------------------

interface NominalDate {
  date: LocalDate;
  clamped: boolean;
}

const monthIndex = (d: LocalDate) => {
  const { year, month } = parseLocalDate(d);
  return year * 12 + (month - 1);
};

function clampedDate(year: number, month: number, day: number): NominalDate {
  const dim = daysInMonth(year, month);
  return { date: makeLocalDate(year, month, Math.min(day, dim)), clamped: day > dim };
}

/** Ngày gốc của luật trong `[from, toExclusive)`, đã cắt theo `startDate`/`endDate`. Tăng dần. */
function nominalDates<P>(
  rule: RecurrenceRule<P>,
  from: LocalDate,
  toExclusive: LocalDate,
): NominalDate[] {
  const lo = from > rule.startDate ? from : rule.startDate;
  const endExclusive =
    rule.endDate != null && addDays(rule.endDate, 1) < toExclusive
      ? addDays(rule.endDate, 1)
      : toExclusive;
  if (lo >= endExclusive) return [];
  const out: NominalDate[] = [];
  const push = (n: NominalDate) => {
    if (n.date >= lo && n.date < endExclusive) {
      if (out.length >= MAX_OCCURRENCES_PER_CALL) {
        throw new PlanningInputError(
          `Khoảng truy vấn sinh quá ${MAX_OCCURRENCES_PER_CALL} lần; hãy thu hẹp khoảng`,
        );
      }
      out.push(n);
    }
  };
  const f = rule.frequency;
  switch (f.kind) {
    case "monthly": {
      const k = f.intervalMonths ?? 1;
      const anchor = monthIndex(rule.startDate);
      const lastIdx = monthIndex(endExclusive);
      let step = Math.max(0, Math.floor((monthIndex(lo) - anchor) / k));
      for (let idx = anchor + step * k; idx <= lastIdx; step++, idx = anchor + step * k) {
        push(clampedDate(Math.floor(idx / 12), (idx % 12) + 1, f.dayOfMonth));
      }
      break;
    }
    case "weekly": {
      const stepDays = 7 * (f.intervalWeeks ?? 1);
      const anchorMonday = addDays(rule.startDate, 1 - isoWeekday(rule.startDate));
      const first = addDays(anchorMonday, f.weekday - 1);
      const skip = Math.max(0, Math.floor(diffDays(first, lo) / stepDays));
      for (let d = addDays(first, skip * stepDays); d < endExclusive; d = addDays(d, stepDays)) {
        push({ date: d, clamped: false });
      }
      break;
    }
    case "yearly": {
      const fromYear = parseLocalDate(lo).year;
      const toYear = parseLocalDate(endExclusive).year;
      for (let y = fromYear; y <= toYear; y++) push(clampedDate(y, f.month, f.dayOfMonth));
      break;
    }
  }
  return out;
}

/** `true` nếu `date` là một ngày gốc của luật (trong phạm vi bắt đầu/kết thúc). */
export function isOccurrenceDate<P>(rule: RecurrenceRule<P>, date: LocalDate): boolean {
  return nominalDates(rule, date, addDays(date, 1)).length === 1;
}

/** Khóa ổn định của một lần: `ruleId:originalDate`. */
export function occurrenceKey(ruleId: string, originalDate: LocalDate): string {
  return `${ruleId}:${originalDate}`;
}

function isPaused(pauses: readonly RecurrencePause[] | undefined, date: LocalDate): boolean {
  return (pauses ?? []).some(
    (p) => p.start <= date && (p.endExclusive === null || date < p.endExclusive),
  );
}

function buildOccurrence<P>(
  rule: RecurrenceRule<P>,
  nominal: NominalDate,
  exception: RecurrenceException<P> | undefined,
): Occurrence<P> {
  let status: OccurrenceStatus = "scheduled";
  const scheduled = shiftedDate(rule.frequency, nominal.date);
  let date = scheduled;
  let payload: P = clonePayload(rule.payload);
  if (exception?.kind === "skip") {
    status = "skipped";
  } else if (isPaused(rule.pauses, nominal.date)) {
    status = "paused";
  } else if (exception?.kind === "modify") {
    status = "modified";
    date = exception.date ?? scheduled;
    if (exception.patch) payload = { ...payload, ...exception.patch };
  }
  return {
    key: occurrenceKey(rule.id, nominal.date),
    ruleId: rule.id,
    originalDate: nominal.date,
    date,
    payload,
    status,
    clamped: nominal.clamped,
    active: status === "scheduled" || status === "modified",
  };
}

/** Ngày hiệu lực theo lịch của ngày gốc (đã dời ngày làm việc nếu luật yêu cầu). */
function shiftedDate(f: RecurrenceFrequency, nominal: LocalDate): LocalDate {
  return f.kind === "monthly" && f.businessDayShift === "previous_jp"
    ? previousJpBusinessDay(nominal)
    : nominal;
}

function clonePayload<P>(payload: P): P {
  return payload !== null && typeof payload === "object" && !Array.isArray(payload)
    ? { ...payload }
    : payload;
}

const compareOccurrences = (a: Occurrence<unknown>, b: Occurrence<unknown>) =>
  a.date < b.date
    ? -1
    : a.date > b.date
      ? 1
      : a.originalDate < b.originalDate
        ? -1
        : a.originalDate > b.originalDate
          ? 1
          : a.ruleId < b.ruleId
            ? -1
            : a.ruleId > b.ruleId
              ? 1
              : 0;

// ---------------------------------------------------------------------------
// API chính
// ---------------------------------------------------------------------------

/**
 * Sinh các lần đến hạn của luật trong khoảng nửa mở `range`.
 *
 * - Lần đang hiệu lực (`scheduled`/`modified`) được chọn theo **ngày hiệu lực** `date`; vì vậy một
 *   lần được sửa ngày từ ngoài khoảng vào trong khoảng sẽ xuất hiện, và ngược lại.
 * - Lần `skipped`/`paused` được chọn theo **ngày gốc** (để UI hiện dấu vết đúng chỗ).
 * - Ngoại lệ có ngày gốc không còn khớp luật (ví dụ sau khi đổi lịch) bị bỏ qua; dùng
 *   `findOrphanExceptions` để liệt kê.
 * - Kết quả xác định: sắp theo `date`, rồi `originalDate`. Không sửa `rule`.
 */
export function expandRecurrence<P>(rule: RecurrenceRule<P>, range: DateRange): Occurrence<P>[] {
  assertValidRule(rule);
  ensure(isLocalDate(range.start) && isLocalDate(range.endExclusive), "Khoảng ngày không hợp lệ");
  if (range.endExclusive <= range.start) return [];
  const exByDate = new Map((rule.exceptions ?? []).map((e) => [e.originalDate, e]));
  const inRange = (d: LocalDate) => range.start <= d && d < range.endExclusive;
  const result: Occurrence<P>[] = [];
  const seen = new Set<LocalDate>();

  // Lần có ngày gốc ngay sau khoảng có thể bị dời sớm vào trong khoảng (#33).
  const f = rule.frequency;
  const lookahead = f.kind === "monthly" && f.businessDayShift ? MAX_PAYDAY_SHIFT_DAYS : 0;
  for (const nominal of nominalDates(rule, range.start, addDays(range.endExclusive, lookahead))) {
    const occ = buildOccurrence(rule, nominal, exByDate.get(nominal.date));
    seen.add(nominal.date);
    if (inRange(occ.active ? occ.date : occ.originalDate)) result.push(occ);
  }
  // Lần được sửa ngày từ ngoài khoảng vào trong khoảng.
  for (const ex of rule.exceptions ?? []) {
    if (ex.kind !== "modify" || ex.date === undefined || !inRange(ex.date)) continue;
    if (seen.has(ex.originalDate)) continue;
    const nominal = nominalDates(rule, ex.originalDate, addDays(ex.originalDate, 1))[0];
    if (!nominal) continue;
    const occ = buildOccurrence(rule, nominal, ex);
    if (occ.active) result.push(occ);
  }
  return result.sort(compareOccurrences);
}

/** Sinh và gộp nhiều luật trong cùng khoảng, sắp xác định theo ngày, ngày gốc, ruleId. */
export function expandRecurrences<P>(
  rules: readonly RecurrenceRule<P>[],
  range: DateRange,
): Occurrence<P>[] {
  return rules.flatMap((r) => expandRecurrence(r, range)).sort(compareOccurrences);
}

/**
 * Xem trước `count` lần **đang hiệu lực** đầu tiên có ngày hiệu lực ≥ `from` (UI: "Xem trước ít
 * nhất ba lần đầu"). Trả ít hơn nếu luật kết thúc sớm hơn. Quét tối đa 100 năm.
 */
export function previewOccurrences<P>(
  rule: RecurrenceRule<P>,
  from: LocalDate,
  count = 3,
): Occurrence<P>[] {
  ensure(isIntIn(count, 0, 1000), `count phải từ 0 đến 1000: ${count}`);
  const out: Occurrence<P>[] = [];
  let start = from;
  for (let i = 0; i < 100 && out.length < count; i++) {
    if (rule.endDate != null && start > rule.endDate && !hasModifyAfter(rule, start)) break;
    const end = addDays(start, 366);
    for (const occ of expandRecurrence(rule, { start, endExclusive: end })) {
      if (occ.active && out.length < count) out.push(occ);
    }
    start = end;
  }
  return out;
}

function hasModifyAfter<P>(rule: RecurrenceRule<P>, date: LocalDate): boolean {
  return (rule.exceptions ?? []).some(
    (e) => e.kind === "modify" && e.date !== undefined && e.date >= date,
  );
}

/** Ngoại lệ có ngày gốc không còn là ngày của luật (sau khi đổi lịch/ngày bắt đầu/kết thúc). */
export function findOrphanExceptions<P>(rule: RecurrenceRule<P>): RecurrenceException<P>[] {
  return (rule.exceptions ?? []).filter((e) => !isOccurrenceDate(rule, e.originalDate));
}

// ---------------------------------------------------------------------------
// Chỉnh sửa (trả luật mới, không sửa luật cũ)
// ---------------------------------------------------------------------------

/**
 * Thêm hoặc thay ngoại lệ một lần ("Sửa lần này" / "Bỏ qua lần này"). `originalDate` phải là ngày
 * của luật. Trả về luật mới.
 */
export function upsertException<P>(
  rule: RecurrenceRule<P>,
  exception: RecurrenceException<P>,
): RecurrenceRule<P> {
  ensure(
    isOccurrenceDate(rule, exception.originalDate),
    `${exception.originalDate} không phải một lần của lịch ${rule.id}`,
  );
  const rest = (rule.exceptions ?? []).filter((e) => e.originalDate !== exception.originalDate);
  const next = { ...rule, exceptions: [...rest, exception] };
  assertValidRule(next);
  return next;
}

/** "Dùng lại lịch gốc": bỏ ngoại lệ của một lần. Trả về luật mới. */
export function removeException<P>(
  rule: RecurrenceRule<P>,
  originalDate: LocalDate,
): RecurrenceRule<P> {
  return {
    ...rule,
    exceptions: (rule.exceptions ?? []).filter((e) => e.originalDate !== originalDate),
  };
}

/**
 * "Tạm dừng lịch" từ ngày `from` (bao gồm). Nếu đang có khoảng tạm dừng mở thì giữ nguyên.
 * Trả về luật mới.
 */
export function pauseRule<P>(rule: RecurrenceRule<P>, from: LocalDate): RecurrenceRule<P> {
  ensure(isLocalDate(from), `Ngày tạm dừng không hợp lệ: ${from}`);
  const pauses = rule.pauses ?? [];
  if (pauses.some((p) => p.endExclusive === null)) return rule;
  return { ...rule, pauses: [...pauses, { start: from, endExclusive: null }] };
}

/**
 * "Tiếp tục lịch" từ ngày `from` (bao gồm): đóng khoảng tạm dừng đang mở. Nếu `from` ≤ ngày bắt
 * đầu tạm dừng thì xóa hẳn khoảng đó. Trả về luật mới.
 */
export function resumeRule<P>(rule: RecurrenceRule<P>, from: LocalDate): RecurrenceRule<P> {
  ensure(isLocalDate(from), `Ngày tiếp tục không hợp lệ: ${from}`);
  const pauses: RecurrencePause[] = [];
  for (const p of rule.pauses ?? []) {
    if (p.endExclusive !== null) pauses.push(p);
    else if (from > p.start) pauses.push({ start: p.start, endExclusive: from });
  }
  return { ...rule, pauses };
}

export interface SeriesChanges<P> {
  /** Id cho luật mới (nửa sau). Backend tạo UUID. */
  newRuleId: string;
  frequency?: RecurrenceFrequency;
  /** Vá payload cho nửa sau. */
  payloadPatch?: Partial<P>;
  /** Ngày kết thúc của nửa sau; bỏ trống = giữ ngày kết thúc cũ. `null` = không kết thúc. */
  endDate?: LocalDate | null;
}

export interface SeriesSplit<P> {
  /**
   * Luật cũ, kết thúc vào ngày trước mốc. `null` nếu không còn lần nào trước mốc (mốc là lần đầu
   * tiên, cả chuỗi bị thay): backend lưu trữ/kết thúc luật cũ thay vì giữ.
   */
  head: RecurrenceRule<P> | null;
  /** Luật mới bắt đầu từ mốc. */
  tail: RecurrenceRule<P>;
  /** Ngoại lệ từ mốc trở đi vẫn khớp luật mới → chuyển sang luật mới (khóa đổi theo `newRuleId`). */
  carriedExceptions: RecurrenceException<P>[];
  /**
   * Ngoại lệ từ mốc trở đi không còn khớp luật mới (ví dụ đổi ngày 20 → 25). Backend giữ khoản kế
   * hoạch đã sinh của chúng như khoản riêng (lần đã chỉnh riêng/đã khớp được giữ) và hiện trong
   * bản xem trước.
   */
  orphanedExceptions: RecurrenceException<P>[];
  /** Có khi gọi kèm `previewRange`: các lần của chuỗi cũ từ mốc trong khoảng (trước khi sửa). */
  before?: Occurrence<P>[];
  /** Có khi gọi kèm `previewRange`: các lần của luật mới trong khoảng (sau khi sửa). */
  after?: Occurrence<P>[];
}

/**
 * "Sửa cả chuỗi" từ ngày gốc `pivot` (phải là một lần của luật): tách thành `head` (giữ lịch sử,
 * kết thúc `pivot − 1`) và `tail` (luật mới, bắt đầu `pivot`).
 *
 * Lần trước mốc giữ khóa cũ nên các `planned_items` đã sinh/đã khớp không đổi. Backend nên xóa
 * hoặc sinh lại các khoản **chưa khớp** của chuỗi cũ có ngày gốc ≥ mốc, và giữ khoản của
 * `orphanedExceptions`. Không sửa `rule`.
 */
export function splitRecurrence<P>(
  rule: RecurrenceRule<P>,
  pivot: LocalDate,
  changes: SeriesChanges<P>,
  previewRange?: DateRange,
): SeriesSplit<P> {
  assertValidRule(rule);
  ensure(isOccurrenceDate(rule, pivot), `${pivot} không phải một lần của lịch ${rule.id}`);
  ensure(changes.newRuleId && changes.newRuleId !== rule.id, "Luật mới cần id khác luật cũ");

  const exceptions = rule.exceptions ?? [];
  const hasEarlier = nominalDates(rule, rule.startDate, pivot).length > 0;
  const head: RecurrenceRule<P> | null = !hasEarlier
    ? null
    : {
        ...rule,
        endDate: addDays(pivot, -1),
        exceptions: exceptions.filter((e) => e.originalDate < pivot),
      };
  const tailBase: RecurrenceRule<P> = {
    id: changes.newRuleId,
    frequency: changes.frequency ?? rule.frequency,
    startDate: pivot,
    endDate: changes.endDate !== undefined ? changes.endDate : (rule.endDate ?? null),
    payload: changes.payloadPatch
      ? ({ ...clonePayload(rule.payload), ...changes.payloadPatch } as P)
      : clonePayload(rule.payload),
    exceptions: [],
    pauses: (rule.pauses ?? []).filter((p) => p.endExclusive === null || p.endExclusive > pivot),
  };
  assertValidRule(tailBase);
  const carried: RecurrenceException<P>[] = [];
  const orphaned: RecurrenceException<P>[] = [];
  for (const e of exceptions) {
    if (e.originalDate < pivot) continue;
    (isOccurrenceDate(tailBase, e.originalDate) ? carried : orphaned).push(e);
  }
  const tail: RecurrenceRule<P> = { ...tailBase, exceptions: carried };
  const result: SeriesSplit<P> = {
    head,
    tail,
    carriedExceptions: carried,
    orphanedExceptions: orphaned,
  };
  if (previewRange) {
    result.before = expandRecurrence(rule, previewRange).filter((o) => o.originalDate >= pivot);
    result.after = expandRecurrence(tail, previewRange);
  }
  return result;
}
