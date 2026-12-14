/**
 * D29 – Chuyển giữa các "hũ" (chủ dự án yêu cầu 2026-12-15).
 *
 * Hũ = chỗ giữ tiền theo mục đích trong ngân sách của một kỳ:
 * - `unassigned`: "Chưa phân bổ" của kỳ (cũng là phần tiết kiệm tự do, gồm tiền thừa kỳ trước
 *   chuyển sang theo D25b). Số khả dụng = `computeUnassigned` (thu nhập + Chưa phân bổ − hạn mức
 *   cơ bản), đúng số mà "Nạp quỹ" dùng.
 * - `category`: hạn mức còn lại (`remaining`) của một danh mục chi trong kỳ.
 * - `goal`: số đang giữ của một quỹ mục tiêu (không phụ thuộc kỳ).
 *
 * Chuyển tiền giữa TÀI KHOẢN thật (ngân hàng → PASMO…) là "Chuyển tiền" ở Giao dịch, không thuộc đây.
 * Chuyển hũ chỉ đổi phân bổ, không bao giờ chạm giao dịch hay số dư tài khoản (D6).
 *
 * Query (Server Component): `src/server/queries/jars.ts`
 *   - `getJarList({ periodStart? })` → `JarListVM`
 * Action (`src/server/actions/jars.ts`, trả `Result<T>`):
 *   - `listJars(ListJarsInput)` → `Result<JarListVM>` (chỉ đọc; dùng cho hộp thoại và trợ lý AI)
 *   - `transferBetweenJars(TransferBetweenJarsInput)` → `Result<JarTransferResult>`
 *   - `undoJarTransfer(UndoJarTransferInput)` → `Result<JarTransferResult>` (`undone: true`)
 *
 * Quy tắc:
 * - Một transaction, có `moneyEpoch` (D23). Kỳ mặc định là kỳ chứa hôm nay; kỳ chưa tạo thì được
 *   tạo theo D6a; kỳ đã chốt → `PERIOD_CLOSED`.
 * - Không vượt số khả dụng của hũ nguồn → `VALIDATION`, thông điệp tiếng Việt có số còn lại,
 *   `fieldErrors.amount = ["Tối đa ¥X"]`, `details.available`.
 * - Idempotent theo `idempotencyKey` (gửi lại → bản gốc, `replayed: true`); `transferId` của kết quả
 *   chính là khóa đó và dùng để hoàn tác.
 * - Hoàn tác đảo mọi chân (movement `reversal`, mỗi chân một lần); hũ đích phải còn đủ tiền để trả
 *   lại (không làm hũ nào âm). Hoàn tác lại → `replayed: true`.
 * - Lịch sử danh mục/quỹ hiện lý do "Chuyển hũ: A → B" (+ " · lý do").
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import {
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  moneyWriteBase,
  positiveYenSchema,
  reasonSchema,
} from "./primitives";

export const JAR_KINDS = ["unassigned", "category", "goal"] as const;
export type JarKind = (typeof JAR_KINDS)[number];

export const jarRefSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("unassigned") }),
  z.object({ kind: z.literal("category"), categoryId: idSchema }),
  z.object({ kind: z.literal("goal"), goalId: idSchema }),
]);
export type JarRef = z.output<typeof jarRefSchema>;

/** Nhãn hiển thị của hũ Chưa phân bổ (cũng là tiết kiệm tự do của kỳ, D25b). */
export const UNASSIGNED_JAR_LABEL = "Chưa phân bổ / Tiết kiệm";

const jarKeyOf = (r: JarRef) =>
  r.kind === "unassigned" ? "unassigned" : r.kind === "category" ? r.categoryId : r.goalId;

export const transferBetweenJarsInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    idempotencyKey: idempotencyKeySchema,
    /** Ngày bất kỳ trong kỳ đích; bỏ trống = kỳ chứa hôm nay. */
    periodStart: localDateSchema.optional(),
    from: jarRefSchema,
    to: jarRefSchema,
    amount: positiveYenSchema,
    /** Lý do tùy chọn, nối sau "Chuyển hũ: A → B". */
    reason: reasonSchema,
    /** Xem trước: chạy đủ kiểm tra rồi rollback (`movementIds` rỗng). */
    dryRun: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (v.from.kind === v.to.kind && jarKeyOf(v.from) === jarKeyOf(v.to)) {
      ctx.addIssue({ code: "custom", path: ["to"], message: "Chọn hũ đích khác hũ nguồn" });
    }
  });
export type TransferBetweenJarsInput = z.input<typeof transferBetweenJarsInputSchema>;
export type TransferBetweenJarsData = z.output<typeof transferBetweenJarsInputSchema>;

export const undoJarTransferInputSchema = z.object({
  /** `transferId` của kết quả chuyển (= `idempotencyKey` của lần chuyển). */
  transferId: idempotencyKeySchema,
  reason: reasonSchema,
});
export type UndoJarTransferInput = z.input<typeof undoJarTransferInputSchema>;

export const listJarsInputSchema = z.object({
  periodStart: localDateSchema.optional(),
});
export type ListJarsInput = z.input<typeof listJarsInputSchema>;

export interface JarVM {
  ref: JarRef;
  /** Khóa ổn định: `unassigned`, `category:<id>`, `goal:<id>`. */
  key: string;
  kind: JarKind;
  label: string;
  /** Số chuyển đi được tối đa: còn lại của danh mục / Chưa phân bổ / đang giữ của quỹ. Có thể âm. */
  available: Yen;
  /** Quỹ: mục tiêu (nếu có). */
  targetAmount?: Yen | null;
}

export interface JarListVM {
  periodStart: LocalDate;
  endExclusive: LocalDate;
  periodStatus: "open" | "closed" | "not_created";
  /** Thứ tự: Chưa phân bổ, danh mục chi (theo sortOrder), quỹ đang dùng. */
  jars: JarVM[];
}

export interface JarSideVM {
  ref: JarRef;
  label: string;
  before: Yen;
  after: Yen;
}

export interface JarTransferResult {
  /** = `idempotencyKey` của lần chuyển; truyền vào `undoJarTransfer`. */
  transferId: string;
  periodStart: LocalDate;
  amount: Yen;
  /** "Chuyển hũ: A → B". */
  label: string;
  from: JarSideVM;
  to: JarSideVM;
  /** Id các movement đã ghi (chuyển) hoặc đã đảo (hoàn tác); rỗng khi `dryRun`. */
  movementIds: string[];
  undone: boolean;
}
