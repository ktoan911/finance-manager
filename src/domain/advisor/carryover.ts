/**
 * D25b "tiền thừa kỳ này là tiết kiệm kỳ sau". Hàm thuần.
 *
 * Tiền thừa của kỳ P khi chốt:
 *   fromLimits = Σ max(0, còn lại) của danh mục có chính sách hiệu lực "chuyển vào tiết kiệm"
 *                (`return_unassigned`) + max(0, Chưa phân bổ còn lại)
 *   fromIncome = max(0, thu nhập thực nhận − Σ hạn mức cơ bản − Σ chi vượt của mọi danh mục)
 *   total      = fromLimits + fromIncome
 * `fromLimits` đi theo chuyển dư sẵn có (D6); `fromIncome` ghi thành một movement điều chỉnh vào
 * Chưa phân bổ kỳ kế. Không phần nào thành hạn mức tiêu của kỳ kế.
 */
import type { RolloverPolicy } from "@/contracts/enums";
import { yen, type Yen } from "../money";

export interface CarryoverInput {
  lines: readonly { categoryId: string; remaining: number; policy: RolloverPolicy }[];
  unassignedRemaining: number;
  income: number;
  baseTotal: number;
}

export interface Carryover {
  fromLimits: Yen;
  fromIncome: Yen;
  total: Yen;
}

export function computeCarryover(x: CarryoverInput): Carryover {
  let fromLimits = Math.max(0, x.unassignedRemaining);
  let overspend = 0;
  for (const l of x.lines) {
    if (l.remaining > 0 && l.policy === "return_unassigned") fromLimits += l.remaining;
    if (l.remaining < 0) overspend += -l.remaining;
  }
  const fromIncome = Math.max(0, x.income - x.baseTotal - overspend);
  return {
    fromLimits: yen(fromLimits),
    fromIncome: yen(fromIncome),
    total: yen(fromLimits + fromIncome),
  };
}
