/**
 * Giao dịch thực tế (D5): tác động số dư, kiểm tra hình dạng, dòng tách.
 *
 * - income/expense/refund: một tài khoản, `amount > 0`, ≥ 1 dòng tách, Σ dòng tách = amount.
 * - transfer: `accountId` (nguồn) ≠ `toAccountId` (đích), `amount > 0`, không có dòng tách.
 *   Phí chuyển là một `expense` riêng (`feeOfTransactionId`), tạo trong cùng transaction DB.
 * - adjustment: `amount ≠ 0` có dấu, không dòng tách, không tính vào chi tiêu.
 * - Thẻ tín dụng: quẹt thẻ = expense trên tài khoản thẻ (số dư âm = dư nợ); trả thẻ = transfer
 *   bank → thẻ. PASMO: nạp = transfer bank → ewallet; đi tàu = expense trên ewallet.
 */
import {
  isLoanAccountType,
  type AccountType,
  type CategoryKind,
  type TransactionType,
} from "@/contracts/enums";
import { FieldErrorCollector } from "../errors";
import type { LocalDate } from "../dates";
import { isYen, yen, type Yen } from "../money";

export interface TransactionSplit {
  categoryId: string;
  amount: Yen;
  note?: string | null;
}

/** Giao dịch còn hiệu lực (đã loại bản ghi xóa mềm). */
export interface LedgerTransaction {
  id: string;
  type: TransactionType;
  date: LocalDate;
  /** > 0, trừ adjustment (có dấu, ≠ 0). */
  amount: Yen;
  accountId: string;
  toAccountId: string | null;
  splits: readonly TransactionSplit[];
  feeOfTransactionId?: string | null;
}

export interface BalanceEffect {
  accountId: string;
  amount: Yen;
}

/** D5: income +, expense −, refund +, transfer −nguồn +đích, adjustment theo dấu. */
export function balanceEffects(
  tx: Pick<LedgerTransaction, "type" | "amount" | "accountId" | "toAccountId">,
): BalanceEffect[] {
  switch (tx.type) {
    case "income":
    case "refund":
    case "adjustment":
      return [{ accountId: tx.accountId, amount: tx.amount }];
    case "expense":
      return [{ accountId: tx.accountId, amount: yen(-tx.amount) }];
    case "transfer": {
      if (!tx.toAccountId) throw new Error("transfer thiếu toAccountId");
      return [
        { accountId: tx.accountId, amount: yen(-tx.amount) },
        { accountId: tx.toAccountId, amount: tx.amount },
      ];
    }
  }
}

export interface AccountOpening {
  id: string;
  openingBalance: Yen;
  openingDate: LocalDate;
}

/**
 * Số dư tài khoản cuối ngày `asOf` = số dư đầu + Σ tác động của giao dịch có ngày ≤ `asOf`.
 * (Giao dịch trước `openingDate` bị chặn ở tầng ghi nên không cần lọc ở đây.)
 */
export function accountBalances(
  accounts: readonly AccountOpening[],
  transactions: readonly LedgerTransaction[],
  asOf: LocalDate,
): Map<string, Yen> {
  const totals = new Map<string, number>();
  for (const a of accounts) totals.set(a.id, a.openingBalance);
  for (const tx of transactions) {
    if (tx.date > asOf) continue;
    for (const e of balanceEffects(tx)) {
      if (!totals.has(e.accountId)) continue;
      totals.set(e.accountId, (totals.get(e.accountId) ?? 0) + e.amount);
    }
  }
  const out = new Map<string, Yen>();
  for (const [id, v] of totals) out.set(id, yen(v));
  return out;
}

// ---------------------------------------------------------------------------
// Kiểm tra bản nháp giao dịch (dùng ở tầng ghi, trong cùng transaction DB)
// ---------------------------------------------------------------------------

export interface TransactionDraft {
  type: TransactionType;
  date: LocalDate;
  amount: number;
  accountId: string;
  toAccountId?: string | null;
  splits?: readonly { categoryId: string; amount: number }[];
  fee?: { amount: number; categoryId: string; accountId?: string | null } | null;
}

export interface AccountInfo {
  id: string;
  type: AccountType;
  openingDate: LocalDate;
  archived: boolean;
}

export interface CategoryInfo {
  id: string;
  kind: CategoryKind;
  archived: boolean;
}

export interface DraftContext {
  accounts: ReadonlyMap<string, AccountInfo>;
  categories: ReadonlyMap<string, CategoryInfo>;
  /** Id tài khoản/danh mục đã lưu trữ nhưng vẫn được phép vì bản ghi cũ đang dùng (khi sửa). */
  allowArchivedIds?: ReadonlySet<string>;
  /**
   * D27: tài khoản vay/nợ được nhận một khoản chi/thu (xóa nợ khó đòi / được miễn nợ). Chỉ action
   * `writeOffLoan` truyền tập này; mọi đường ghi khác vẫn bị chặn.
   */
  allowLoanAccountIds?: ReadonlySet<string>;
}

const SPLIT_TYPES = new Set<TransactionType>(["income", "expense", "refund"]);

/** Loại danh mục hợp lệ cho dòng tách: thu → income; chi/hoàn → expense. */
export function expectedCategoryKind(type: TransactionType): CategoryKind | null {
  if (type === "income") return "income";
  if (type === "expense" || type === "refund") return "expense";
  return null;
}

/**
 * Kiểm tra đầy đủ quy tắc D5 cho một giao dịch sắp ghi. Ném `DomainError('VALIDATION')` kèm
 * `fieldErrors` (`amount`, `splits`, `splits.0.amount`, `toAccountId`, `fee.amount`…).
 */
export function assertValidTransactionDraft(draft: TransactionDraft, ctx: DraftContext): void {
  const errors = new FieldErrorCollector();
  const allow = ctx.allowArchivedIds ?? new Set<string>();

  if (!isYen(draft.amount))
    errors.add("amount", "Số tiền phải là số nguyên trong phạm vi cho phép");
  else if (draft.type === "adjustment" ? draft.amount === 0 : draft.amount <= 0)
    errors.add(
      "amount",
      draft.type === "adjustment" ? "Số tiền điều chỉnh phải khác 0" : "Số tiền phải lớn hơn 0",
    );

  const checkAccount = (path: string, id: string | null | undefined) => {
    if (!id) {
      errors.add(path, "Chưa chọn tài khoản");
      return undefined;
    }
    const acc = ctx.accounts.get(id);
    if (!acc) {
      errors.add(path, "Tài khoản không tồn tại");
      return undefined;
    }
    if (acc.archived && !allow.has(id)) errors.addArchived(path, "Tài khoản đã lưu trữ");
    if (draft.date < acc.openingDate)
      errors.add("date", "Ngày giao dịch trước ngày số dư đầu của tài khoản");
    return acc;
  };

  const source = checkAccount("accountId", draft.accountId);

  const splits = draft.splits ?? [];
  // D27: tài khoản vay/nợ chỉ nhận chuyển nội bộ với một tài khoản thật (không chi/thu/điều chỉnh).
  if (
    source &&
    isLoanAccountType(source.type) &&
    draft.type !== "transfer" &&
    !ctx.allowLoanAccountIds?.has(source.id)
  )
    errors.add("accountId", "Tài khoản vay/nợ chỉ nhận chuyển nội bộ (ghi ở trang Vay & nợ)");
  if (draft.type === "transfer" && source && draft.toAccountId) {
    const target = ctx.accounts.get(draft.toAccountId);
    if (target && isLoanAccountType(source.type) && isLoanAccountType(target.type))
      errors.add("toAccountId", "Không chuyển trực tiếp giữa hai khoản vay/nợ");
  }
  if (draft.fee?.accountId) {
    const feeAccount = ctx.accounts.get(draft.fee.accountId);
    if (feeAccount && isLoanAccountType(feeAccount.type))
      errors.add("fee.accountId", "Phí không trừ vào tài khoản vay/nợ");
  }
  if (draft.type === "transfer") {
    checkAccount("toAccountId", draft.toAccountId);
    if (draft.toAccountId && draft.toAccountId === draft.accountId)
      errors.add("toAccountId", "Tài khoản nguồn và đích phải khác nhau");
    if (splits.length > 0) errors.add("splits", "Chuyển nội bộ không có dòng tách");
  } else if (draft.toAccountId) {
    errors.add("toAccountId", "Chỉ giao dịch chuyển mới có tài khoản đích");
  }

  if (draft.fee) {
    if (draft.type !== "transfer") errors.add("fee", "Chỉ giao dịch chuyển mới có phí");
    if (!isYen(draft.fee.amount) || draft.fee.amount <= 0)
      errors.add("fee.amount", "Phí phải lớn hơn 0");
    const cat = ctx.categories.get(draft.fee.categoryId);
    if (!cat) errors.add("fee.categoryId", "Danh mục không tồn tại");
    else if (cat.kind !== "expense") errors.add("fee.categoryId", "Phí phải thuộc danh mục chi");
    else if (cat.archived && !allow.has(cat.id))
      errors.addArchived("fee.categoryId", "Danh mục đã lưu trữ");
    if (draft.fee.accountId) checkAccount("fee.accountId", draft.fee.accountId);
  }

  if (SPLIT_TYPES.has(draft.type)) {
    if (splits.length === 0) errors.add("splits", "Cần ít nhất một dòng danh mục");
    const kind = expectedCategoryKind(draft.type);
    let sum = 0;
    splits.forEach((s, i) => {
      if (!isYen(s.amount) || s.amount <= 0)
        errors.add(`splits.${i}.amount`, "Số tiền dòng tách phải lớn hơn 0");
      else sum += s.amount;
      const cat = ctx.categories.get(s.categoryId);
      if (!cat) errors.add(`splits.${i}.categoryId`, "Danh mục không tồn tại");
      else {
        if (cat.kind !== kind)
          errors.add(
            `splits.${i}.categoryId`,
            kind === "income"
              ? "Khoản thu phải dùng danh mục thu"
              : "Khoản chi/hoàn phải dùng danh mục chi",
          );
        if (cat.archived && !allow.has(cat.id))
          errors.addArchived(`splits.${i}.categoryId`, "Danh mục đã lưu trữ");
      }
    });
    if (splits.length > 0 && isYen(draft.amount) && sum !== draft.amount)
      errors.add(
        "splits",
        `Tổng các dòng tách (${sum}) phải bằng số tiền giao dịch (${draft.amount})`,
      );
  } else if (draft.type === "adjustment" && splits.length > 0) {
    errors.add("splits", "Điều chỉnh số dư không có dòng tách");
  }

  errors.throwIfAny("Giao dịch chưa hợp lệ");
}

export { SPLIT_TYPES as CATEGORIZED_TYPES };
