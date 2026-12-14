/**
 * D29 – Chuyển giữa các "hũ". Một hũ là chỗ giữ tiền theo mục đích trong ngân sách của một kỳ:
 * hạn mức còn lại của một danh mục chi, "Chưa phân bổ" (gồm tiền thừa kỳ trước, D25b) hoặc một
 * quỹ mục tiêu. Mỗi lần chuyển được ghép từ các movement có sẵn (D6/D14), không có loại mới:
 *
 * | Nguồn → Đích                | Chân ghi (theo thứ tự)                                   |
 * |-----------------------------|----------------------------------------------------------|
 * | danh mục/Chưa phân bổ ↔ nhau | `transfer`                                               |
 * | danh mục/Chưa phân bổ → quỹ  | `goal_hold` (from_category = danh mục hoặc NULL)         |
 * | quỹ → Chưa phân bổ           | `goal_release`                                           |
 * | quỹ → danh mục               | `goal_release` rồi `transfer` Chưa phân bổ → danh mục     |
 * | quỹ → quỹ                    | `goal_release` rồi `goal_hold` từ Chưa phân bổ            |
 *
 * Các chân của cùng một lần chuyển có khóa `jar:<khóa gốc>:<thứ tự>` và cùng lý do
 * "Chuyển hũ: A → B", nên tìm lại và hoàn tác được trọn gói. Hàm ở đây thuần (không đọc DB).
 */
import { DomainError } from "../errors";

export type JarRef =
  | { kind: "unassigned" }
  | { kind: "category"; categoryId: string }
  | { kind: "goal"; goalId: string };

export const UNASSIGNED_JAR: JarRef = { kind: "unassigned" };

/** Khóa chuỗi ổn định cho select/so sánh: `unassigned`, `category:<id>`, `goal:<id>`. */
export function jarKey(ref: JarRef): string {
  if (ref.kind === "unassigned") return "unassigned";
  if (ref.kind === "category") return `category:${ref.categoryId}`;
  return `goal:${ref.goalId}`;
}

export function parseJarKey(key: string): JarRef | null {
  if (key === "unassigned") return UNASSIGNED_JAR;
  const i = key.indexOf(":");
  if (i <= 0 || i === key.length - 1) return null;
  const kind = key.slice(0, i);
  const id = key.slice(i + 1);
  if (kind === "category") return { kind: "category", categoryId: id };
  if (kind === "goal") return { kind: "goal", goalId: id };
  return null;
}

export const sameJar = (a: JarRef, b: JarRef) => jarKey(a) === jarKey(b);

/** `null` = Chưa phân bổ (đúng quy ước category NULL của D6). */
const categoryIdOf = (ref: JarRef): string | null =>
  ref.kind === "category" ? ref.categoryId : null;

export type JarLeg =
  | { kind: "transfer"; fromCategoryId: string | null; toCategoryId: string | null }
  | { kind: "goal_hold"; goalId: string; fromCategoryId: string | null }
  | { kind: "goal_release"; goalId: string };

/** Các chân movement cần ghi cho một lần chuyển (thứ tự là thứ tự ghi). */
export function planJarLegs(from: JarRef, to: JarRef): JarLeg[] {
  if (sameJar(from, to))
    throw new DomainError("VALIDATION", "Hũ nguồn và hũ đích phải khác nhau", {
      to: ["Chọn hũ đích khác hũ nguồn"],
    });
  if (from.kind !== "goal" && to.kind !== "goal")
    return [
      { kind: "transfer", fromCategoryId: categoryIdOf(from), toCategoryId: categoryIdOf(to) },
    ];
  if (from.kind !== "goal" && to.kind === "goal")
    return [{ kind: "goal_hold", goalId: to.goalId, fromCategoryId: categoryIdOf(from) }];
  if (from.kind !== "goal") throw new Error("unreachable");
  const release: JarLeg = { kind: "goal_release", goalId: from.goalId };
  if (to.kind === "unassigned") return [release];
  if (to.kind === "category")
    return [release, { kind: "transfer", fromCategoryId: null, toCategoryId: to.categoryId }];
  return [release, { kind: "goal_hold", goalId: to.goalId, fromCategoryId: null }];
}

/** Khóa idempotency của chân thứ `index` (0-based) trong lần chuyển có khóa gốc `transferId`. */
export const jarLegKey = (transferId: string, index: number) => `jar:${transferId}:${index + 1}`;
/** Khóa idempotency của bản đảo chân thứ `index`. */
export const jarUndoKey = (transferId: string, index: number) =>
  `jar:${transferId}:undo:${index + 1}`;
/** Tối đa 2 chân (quỹ → danh mục/quỹ). */
export const MAX_JAR_LEGS = 2;

export const JAR_REASON_PREFIX = "Chuyển hũ: ";

/** Lý do ghi trên mọi chân: "Chuyển hũ: A → B" (+ " · lý do" nếu người dùng nhập). */
export function jarReason(fromLabel: string, toLabel: string, note = ""): string {
  const base = `${JAR_REASON_PREFIX}${fromLabel} → ${toLabel}`;
  const extra = note.trim();
  return extra ? `${base} · ${extra}` : base;
}

/** Hũ nguồn/đích suy ra từ một movement (để dựng lại một lần chuyển từ các chân đã ghi). */
export function movementSourceJar(m: {
  fromGoalId?: string | null;
  fromCategoryId: string | null;
}): JarRef {
  if (m.fromGoalId) return { kind: "goal", goalId: m.fromGoalId };
  return m.fromCategoryId ? { kind: "category", categoryId: m.fromCategoryId } : UNASSIGNED_JAR;
}

export function movementDestinationJar(m: {
  toGoalId: string | null;
  toCategoryId: string | null;
}): JarRef {
  if (m.toGoalId) return { kind: "goal", goalId: m.toGoalId };
  return m.toCategoryId ? { kind: "category", categoryId: m.toCategoryId } : UNASSIGNED_JAR;
}

/**
 * Không cho chuyển quá phần còn lại của hũ nguồn (UX #1: không hũ nào bị âm vì thao tác này).
 * `format` định dạng tiền theo đơn vị sổ.
 */
export function assertJarHasEnough(
  available: number,
  amount: number,
  label: string,
  format: (n: number) => string,
  field = "amount",
): void {
  if (amount <= available) return;
  const left = Math.max(0, available);
  throw new DomainError(
    "VALIDATION",
    available <= 0
      ? `${label} đã hết tiền (còn ${format(available)}), không chuyển được.`
      : `${label} chỉ còn ${format(left)}, không chuyển được ${format(amount)}.`,
    { [field]: [`Tối đa ${format(left)}`] },
    { available, requested: amount },
  );
}
