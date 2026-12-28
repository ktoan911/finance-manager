/**
 * Cho vay và đang nợ (D27, đặc tả `docs/superpowers/specs/2026-12-15-month-plan-loans-design.md` §5).
 *
 * Mô hình: mỗi khoản là một **tài khoản đặc biệt** (`loan_receivable` = tôi cho vay,
 * `loan_payable` = tôi đang nợ) + một dòng `loans` (bên kia, hạn/lịch trả, ghi chú).
 * - Đưa/nhận tiền vay và trả nợ là **chuyển nội bộ** giữa tài khoản thật và tài khoản vay: không
 *   tính chi/thu, không đụng ngân sách. Lãi là giao dịch chi ("Lãi vay") hoặc thu ("Lãi cho vay") riêng.
 * - Số còn phải thu/trả = số dư tài khoản vay (mọi giao dịch còn sống, kể cả ngày tương lai).
 *   Trạng thái `open`/`settled` **tính khi đọc** từ số dư (D19), không lưu cột, nên sửa/xóa giao
 *   dịch trả ở trang Giao dịch không làm lệch trạng thái.
 * - Khoản đến hạn tính khi đọc từ hạn trả hoặc lịch trả góp và số đã trả (không cron, không bản ghi).
 *
 * Query (Server Component, ném khi lỗi) — `src/server/queries/loans.ts`:
 *   - `getLoans(): Promise<LoansVM>` — trang Vay & nợ: tổng, danh sách, theo người, sắp đến hạn.
 *   - `getLoan({ id }): Promise<LoanDetailVM | null>` — chi tiết + lịch sử trả + lịch còn lại.
 *   - `getLoanReminders(): Promise<LoanRemindersVM>` — nhắc trang chủ (quá hạn + 7 ngày tới).
 *   - `getLoanRepaymentsDue({ start, endExclusive }): Promise<LoanRepaymentsDueVM>` — khoản **trả nợ**
 *     đến hạn trong kỳ cho bộ tính 50/30/20 (xô 20 %). Repo: `loadLoanRepaymentsDue(ex, range, today)`
 *     trong `src/server/repo/loans.ts` (dùng trong transaction/bộ tính phía server).
 * Action (`src/server/actions/loans.ts`, trả `Result<T>`, có `requireOwnerForAction`, idempotency,
 * `moneyEpoch` D23, một transaction):
 *   - `createLoan(CreateLoanInput)` → `Result<LoanResult>`
 *   - `recordLoanPayment(RecordLoanPaymentInput)` → `Result<LoanResult>` (trả một phần)
 *   - `settleLoan(SettleLoanInput)` → `Result<LoanResult>` (trả hết số còn lại)
 *   - `updateLoan(UpdateLoanInput)` → `Result<LoanResult>`
 *   - `archiveLoan(ArchiveLoanInput)` → `Result<LoanResult>`
 *   - `writeOffLoan(WriteOffLoanInput)` → `Result<LoanResult>` (xóa nợ khó đòi / được miễn nợ)
 *   - `deleteLoan(DeleteLoanInput)` → `Result<LoanResult>` (xóa khoản nhập nhầm, chưa có lần trả)
 *   - `restoreLoan(RestoreLoanInput)` → `Result<LoanResult>` (Hoàn tác xóa)
 * Input là Zod phẳng, mô tả rõ từng trường để công cụ AI (D24, nguyên tắc parity) gọi lại được.
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import {
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  moneyWriteBase,
  noteSchema,
  positiveYenSchema,
} from "./primitives";
import type { AccountRef } from "./view-models/common";
import type { PersonRef } from "./wave3/sharing";

// ---------------------------------------------------------------------------
// Enum
// ---------------------------------------------------------------------------

/** `lent` = tôi cho vay (người khác nợ tôi), `borrowed` = tôi vay (tôi đang nợ). */
export const LOAN_DIRECTIONS = ["lent", "borrowed"] as const;
export type LoanDirection = (typeof LOAN_DIRECTIONS)[number];

/** Tính khi đọc: số còn lại = 0 ⇒ `settled`. */
export const LOAN_STATUSES = ["open", "settled"] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];

/** `person` = người trong bảng Người (`/nguoi`), `organization` = ngân hàng, công ty… (chỉ tên). */
export const LOAN_COUNTERPARTY_KINDS = ["person", "organization"] as const;
export type LoanCounterpartyKind = (typeof LOAN_COUNTERPARTY_KINDS)[number];

export const LOAN_DIRECTION_LABELS: Record<LoanDirection, string> = {
  lent: "Cho vay",
  borrowed: "Đang nợ",
};

/** Giới hạn tên khoản và tên bên kia. */
export const LOAN_LABEL_MAX = 60;
export const LOAN_COUNTERPARTY_MAX = 40;
/** Nhắc trang chủ: khoản quá hạn và khoản đến hạn trong N ngày tới. */
export const LOAN_REMINDER_DAYS = 7;
/** Trang Vay & nợ: danh sách "Sắp đến hạn" trong N ngày tới (kèm quá hạn). */
export const LOAN_UPCOMING_DAYS = 31;

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const labelSchema = z
  .string()
  .trim()
  .min(1, "Nhập tên khoản")
  .max(LOAN_LABEL_MAX, `Tối đa ${LOAN_LABEL_MAX} ký tự`);
const counterpartyNameSchema = z
  .string()
  .trim()
  .min(1, "Nhập tên người hoặc tổ chức")
  .max(LOAN_COUNTERPARTY_MAX, `Tối đa ${LOAN_COUNTERPARTY_MAX} ký tự`);

/**
 * Lịch trả góp tùy chọn: mỗi `intervalMonths` tháng trả `amount`, lần đầu `firstDueDate`
 * (ngày 29–31 dời về cuối tháng ngắn). Lần cuối là phần còn lại.
 */
export const loanInstallmentSchema = z.object({
  amount: positiveYenSchema,
  firstDueDate: localDateSchema,
  intervalMonths: z.coerce.number().int().min(1, "Tối thiểu 1 tháng").max(12).default(1),
});
export type LoanInstallmentInput = z.input<typeof loanInstallmentSchema>;

/**
 * Bên kia: chọn người có sẵn (`personId`), hoặc nhập tên (`counterpartyName`). Với
 * `counterpartyKind = "person"` và chỉ có tên, server dùng người cùng tên (không phân biệt hoa
 * thường, chưa lưu trữ) hoặc tạo người mới trong cùng transaction.
 */
const counterpartyShape = {
  counterpartyKind: z.enum(LOAN_COUNTERPARTY_KINDS).default("person"),
  personId: idSchema.nullish(),
  counterpartyName: counterpartyNameSchema.nullish(),
};

function checkCounterparty(
  v: {
    counterpartyKind: LoanCounterpartyKind;
    personId?: string | null;
    counterpartyName?: string | null;
  },
  ctx: z.RefinementCtx,
) {
  if (v.counterpartyKind === "organization") {
    if (v.personId)
      ctx.addIssue({ code: "custom", path: ["personId"], message: "Tổ chức không chọn người" });
    if (!v.counterpartyName)
      ctx.addIssue({ code: "custom", path: ["counterpartyName"], message: "Nhập tên tổ chức" });
  } else if (!v.personId && !v.counterpartyName) {
    ctx.addIssue({ code: "custom", path: ["personId"], message: "Chọn người hoặc nhập tên" });
  }
}

/**
 * Tạo khoản cho vay / đang nợ.
 * - `recordDisbursement = true` (mặc định): ghi chuyển nội bộ ngày `startDate` — cho vay: từ
 *   `accountId` sang tài khoản vay; vay: từ tài khoản vay vào `accountId`.
 * - `false`: khoản có từ trước (tiền đã đưa/nhận trước khi dùng app) hoặc cho vay bằng tiền ngoài
 *   app (D62): ghi số dư đầu của tài khoản
 *   vay, không có dòng tiền. `accountId` vẫn bắt buộc: tài khoản mặc định để trả/nhận trả và để
 *   đưa khoản đến hạn vào dự báo dòng tiền.
 * - Hạn trả: một ngày (`dueDate`) **hoặc** lịch trả góp (`installment`), hoặc không có.
 */
export const createLoanInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    idempotencyKey: idempotencyKeySchema,
    direction: z.enum(LOAN_DIRECTIONS),
    ...counterpartyShape,
    /** Tên khoản; bỏ trống = "Cho vay · {bên kia}" / "Nợ · {bên kia}". */
    label: labelSchema.nullish(),
    amount: positiveYenSchema,
    startDate: localDateSchema,
    accountId: idSchema,
    recordDisbursement: z.boolean().default(true),
    dueDate: localDateSchema.nullish(),
    installment: loanInstallmentSchema.nullish(),
    note: noteSchema,
  })
  .superRefine((v, ctx) => {
    checkCounterparty(v, ctx);
    if (v.dueDate && v.installment)
      ctx.addIssue({
        code: "custom",
        path: ["installment"],
        message: "Chọn một hạn trả hoặc lịch trả góp",
      });
    if (v.dueDate && v.dueDate < v.startDate)
      ctx.addIssue({ code: "custom", path: ["dueDate"], message: "Hạn trả trước ngày bắt đầu" });
    if (v.installment && v.installment.firstDueDate < v.startDate)
      ctx.addIssue({
        code: "custom",
        path: ["installment", "firstDueDate"],
        message: "Kỳ trả đầu trước ngày bắt đầu",
      });
  });
export type CreateLoanInput = z.input<typeof createLoanInputSchema>;
export type CreateLoanData = z.output<typeof createLoanInputSchema>;

/**
 * Lãi kèm lần trả (tùy chọn): giao dịch riêng trên cùng tài khoản, cùng ngày. Đang nợ → chi,
 * danh mục chi; cho vay → thu, danh mục thu. Bỏ trống `categoryId` = danh mục "Lãi vay" (chi,
 * nhóm cố định) / "Lãi cho vay" (thu), server tạo nếu chưa có.
 */
export const loanInterestSchema = z.object({
  amount: positiveYenSchema,
  categoryId: idSchema.nullish(),
});

/**
 * D62: được trả bằng tiền ngoài app, chỉ giảm số còn phải thu, không tài khoản nào đổi. Chỉ dùng
 * cho khoản cho vay có `LoanVM.outsideMoney`; không kèm lãi hay `accountId`.
 */
const outsidePaymentSchema = z.boolean().optional();
function checkOutsidePayment(
  v: { outside?: boolean | undefined; interest?: unknown; accountId?: string | null | undefined },
  ctx: z.RefinementCtx,
) {
  if (!v.outside) return;
  if (v.accountId)
    ctx.addIssue({
      code: "custom",
      path: ["accountId"],
      message: "Tiền ngoài app không vào tài khoản nào",
    });
  if (v.interest)
    ctx.addIssue({
      code: "custom",
      path: ["interest", "amount"],
      message: "Chỉ ghi lãi khi tiền vào tài khoản trong app",
    });
}

/**
 * Ghi nhận trả một phần: chuyển nội bộ `amount` ngày `date` — đang nợ: từ `accountId` sang tài
 * khoản vay; cho vay: từ tài khoản vay về `accountId`. `amount` không được vượt số còn lại
 * (VALIDATION ở `amount`, `details.outstanding`). Trả đủ ⇒ khoản thành `settled`.
 */
export const recordLoanPaymentInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    idempotencyKey: idempotencyKeySchema,
    loanId: idSchema,
    amount: positiveYenSchema,
    date: localDateSchema,
    /** Bỏ trống = tài khoản mặc định của khoản. */
    accountId: idSchema.nullish(),
    outside: outsidePaymentSchema,
    interest: loanInterestSchema.nullish(),
    note: noteSchema,
  })
  .superRefine(checkOutsidePayment);
export type RecordLoanPaymentInput = z.input<typeof recordLoanPaymentInputSchema>;
export type RecordLoanPaymentData = z.output<typeof recordLoanPaymentInputSchema>;

/** Tất toán: trả đúng số còn lại (server tính). Đã hết nợ → CONFLICT `details.reason = "settled"`. */
export const settleLoanInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    idempotencyKey: idempotencyKeySchema,
    loanId: idSchema,
    date: localDateSchema,
    accountId: idSchema.nullish(),
    outside: outsidePaymentSchema,
    interest: loanInterestSchema.nullish(),
    note: noteSchema,
  })
  .superRefine(checkOutsidePayment);
export type SettleLoanInput = z.input<typeof settleLoanInputSchema>;
export type SettleLoanData = z.output<typeof settleLoanInputSchema>;

/**
 * Sửa thông tin (không sửa số tiền: số tiền nằm ở giao dịch, sửa ở trang Giao dịch).
 * Trường bỏ qua (`undefined`) giữ nguyên; `null` xóa (hạn trả, lịch trả góp, ghi chú).
 * Đặt `dueDate` thì lịch trả góp bị xóa và ngược lại.
 */
export const updateLoanInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    id: idSchema,
    expectedUpdatedAt: z.number().int().nonnegative().optional(),
    label: labelSchema.optional(),
    counterpartyKind: z.enum(LOAN_COUNTERPARTY_KINDS).optional(),
    personId: idSchema.nullish(),
    counterpartyName: counterpartyNameSchema.nullish(),
    accountId: idSchema.optional(),
    dueDate: localDateSchema.nullish(),
    installment: loanInstallmentSchema.nullish(),
    note: noteSchema,
  })
  .superRefine((v, ctx) => {
    if (v.dueDate && v.installment)
      ctx.addIssue({
        code: "custom",
        path: ["installment"],
        message: "Chọn một hạn trả hoặc lịch trả góp",
      });
    if (v.counterpartyKind) checkCounterparty({ ...v, counterpartyKind: v.counterpartyKind }, ctx);
  });
export type UpdateLoanInput = z.input<typeof updateLoanInputSchema>;
export type UpdateLoanData = z.output<typeof updateLoanInputSchema>;

/** Lưu trữ chỉ khi đã hết nợ (VALIDATION nếu còn số dư). `archived: false` = bỏ lưu trữ. */
export const archiveLoanInputSchema = z.object({
  id: idSchema,
  archived: z.boolean().default(true),
});
export type ArchiveLoanInput = z.input<typeof archiveLoanInputSchema>;

/**
 * Xóa nợ phần còn lại (người dùng đã xác nhận). Server tính số = số còn lại. Ghi đúng bản chất:
 * - cho vay không đòi được = **khoản lỗ**: khoản chi trên chính tài khoản cho vay, danh mục
 *   "Nợ khó đòi" (nhóm phát sinh), nên số dư cho vay về 0 và báo cáo chi tiêu thấy khoản lỗ;
 * - đang nợ được bên kia miễn = **khoản thu** trên tài khoản nợ, danh mục "Được miễn nợ".
 * Không có dòng tiền thật. Bỏ trống `categoryId` = danh mục mặc định (tạo nếu chưa có).
 * Đã hết nợ → CONFLICT `details.reason = "settled"`.
 */
export const writeOffLoanInputSchema = z.object({
  ...moneyWriteBase.shape,
  idempotencyKey: idempotencyKeySchema,
  loanId: idSchema,
  date: localDateSchema,
  categoryId: idSchema.nullish(),
  note: noteSchema,
});
export type WriteOffLoanInput = z.input<typeof writeOffLoanInputSchema>;
export type WriteOffLoanData = z.output<typeof writeOffLoanInputSchema>;

/**
 * Xóa khoản nhập nhầm: chỉ khi chưa có lần trả hay xóa nợ nào (CONFLICT `details.reason =
 * "has_payments"`). Xóa mềm khoản và các giao dịch đưa/nhận tiền vay trong một transaction; số dư
 * tài khoản thật trở lại như trước. Gửi lại khi đã xóa → `replayed`.
 */
export const deleteLoanInputSchema = z.object({ id: idSchema });
export type DeleteLoanInput = z.input<typeof deleteLoanInputSchema>;

/** Hoàn tác `deleteLoan`: khôi phục khoản và đúng các giao dịch đã xóa cùng lúc. */
export const restoreLoanInputSchema = z.object({ id: idSchema });
export type RestoreLoanInput = z.input<typeof restoreLoanInputSchema>;

export const loanRangeQuerySchema = z
  .object({ start: localDateSchema, endExclusive: localDateSchema })
  .refine((r) => r.start < r.endExclusive, { message: "Khoảng ngày rỗng" });

// ---------------------------------------------------------------------------
// View-model
// ---------------------------------------------------------------------------

export type LoanCounterpartyVM =
  | { kind: "person"; person: PersonRef; name: string }
  | { kind: "organization"; person: null; name: string };

/** Một lần đến hạn (tính khi đọc). `amount` = phần còn phải trả của lần này (> 0). */
export interface LoanDueVM {
  loanId: string;
  direction: LoanDirection;
  label: string;
  counterpartyName: string;
  date: LocalDate;
  amount: Yen;
  /** Ngày đến hạn < hôm nay. */
  overdue: boolean;
  /** Số thứ tự lần trả góp (1, 2…); null với hạn trả một lần. */
  installmentNo: number | null;
  /** Tài khoản mặc định để trả/nhận trả. */
  accountId: string;
}

export interface LoanVM {
  id: string;
  accountId: string;
  direction: LoanDirection;
  label: string;
  counterparty: LoanCounterpartyVM;
  startDate: LocalDate;
  dueDate: LocalDate | null;
  installment: { amount: Yen; firstDueDate: LocalDate; intervalMonths: number } | null;
  /** Tài khoản mặc định để trả/nhận trả (có thể đã lưu trữ). */
  account: AccountRef;
  note: string | null;
  /** Khoản cho vay chỉ ghi sổ (tiền ngoài app / có từ trước): lúc cho vay không trừ tài khoản nào. */
  outsideMoney: boolean;
  /** Tổng gốc = số dư đầu + Σ lần đưa/nhận tiền vay. */
  principal: Yen;
  /** Σ đã trả (gốc). */
  repaid: Yen;
  /** Σ đã xóa nợ (cho vay không đòi được) hoặc được miễn (đang nợ). */
  writtenOff: Yen;
  /** Còn phải thu (lent) / còn phải trả (borrowed), ≥ 0. */
  outstanding: Yen;
  status: LoanStatus;
  /** Ngày giao dịch cuối làm số còn lại về 0 (null khi còn mở). */
  settledOn: LocalDate | null;
  /** Lần đến hạn gần nhất còn phải trả (gồm quá hạn). */
  nextDue: LoanDueVM | null;
  /** Σ phần quá hạn. */
  overdueAmount: Yen;
  archived: boolean;
  /** Đã xóa (nhập nhầm); chỉ thấy trong kết quả `deleteLoan`, query danh sách bỏ khoản này. */
  deleted: boolean;
  updatedAt: number;
}

/** Lịch sử: mỗi giao dịch chạm tài khoản vay. `amount` > 0. */
export interface LoanEntryVM {
  /** null với số dư đầu (khoản có từ trước). */
  transactionId: string | null;
  date: LocalDate;
  kind: "opening" | "disbursement" | "repayment" | "write_off";
  amount: Yen;
  /** Tài khoản thật bên kia của chuyển nội bộ (null với số dư đầu). */
  account: AccountRef | null;
  note: string | null;
}

export interface LoanDetailVM extends LoanVM {
  entries: LoanEntryVM[];
  /** Các lần đến hạn còn lại (kể cả quá hạn), tối đa 60 lần. */
  schedule: LoanDueVM[];
}

/** Gộp theo bên kia (người hoặc tên tổ chức), chỉ khoản đang mở. */
export interface LoanCounterpartyGroupVM {
  key: string;
  counterparty: LoanCounterpartyVM;
  /** Người đó nợ tôi (Σ outstanding của khoản cho vay). */
  owedToMe: Yen;
  /** Tôi nợ người đó. */
  iOwe: Yen;
  /** owedToMe − iOwe (dương: họ nợ tôi). */
  net: Yen;
  loanIds: string[];
}

export interface LoanTotalsVM {
  /** "Người khác nợ tôi". */
  owedToMe: Yen;
  /** "Tôi đang nợ". */
  iOwe: Yen;
  overdueToMe: Yen;
  overdueIOwe: Yen;
  openCount: number;
}

export interface LoansVM {
  today: LocalDate;
  totals: LoanTotalsVM;
  /** Mọi khoản (mở trước, rồi đã tất toán; khoản lưu trữ ở cuối với `archived`). */
  loans: LoanVM[];
  byCounterparty: LoanCounterpartyGroupVM[];
  /** Quá hạn + đến hạn trong `LOAN_UPCOMING_DAYS` ngày tới, sắp theo ngày. */
  upcoming: LoanDueVM[];
  /** Lựa chọn cho form: tài khoản thật đang dùng (không gồm thẻ, tài khoản vay). */
  accounts: AccountRef[];
  people: PersonRef[];
}

export interface LoanRemindersVM {
  today: LocalDate;
  /** Quá hạn + đến hạn trong `LOAN_REMINDER_DAYS` ngày tới. */
  items: LoanDueVM[];
  totals: Pick<LoanTotalsVM, "owedToMe" | "iOwe" | "openCount">;
}

/**
 * Hợp đồng cho bộ tính 50/30/20 (worker `advisor`, xô 20 % "tiết kiệm/trả nợ"): chỉ khoản
 * **đang nợ** (`borrowed`). `items` = các lần đến hạn có ngày trong `[start, endExclusive)`; nếu
 * `start ≤ hôm nay` thì gồm cả lần quá hạn trước `start` (tiền phải trả ngay). Số tiền là phần còn
 * phải trả sau khi trừ mọi lần đã trả (kể cả giao dịch ghi trước cho ngày tương lai), nên không
 * tính trùng. Khoản không có hạn trả không có mặt.
 */
export interface LoanRepaymentsDueVM {
  range: { start: LocalDate; endExclusive: LocalDate };
  total: Yen;
  items: LoanDueVM[];
}

/** Kết quả mọi action ghi. */
export interface LoanResult {
  loan: LoanVM;
  /** Giao dịch vừa ghi (chuyển nội bộ; lãi nếu có). Rỗng với sửa/lưu trữ, khoản có từ trước. */
  transactionIds: string[];
}
