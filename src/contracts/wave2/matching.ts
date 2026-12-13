/**
 * Gợi ý khớp kế hoạch ↔ giao dịch (quy tắc thấy được: cùng hướng, tài khoản, số tiền, ngày gần).
 * Thao tác khớp/bỏ khớp dùng `matchPlannedItem`/`unmatchPlannedItem` của Đợt 1; nhật ký ở
 * `planned_match_events`.
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import { idSchema } from "../primitives";
import type { PlannedItemRef } from "../view-models/common";
import type { TransactionRowVM } from "../view-models/transactions";
import type { MatchEventAction } from "./enums";

export const matchCandidatesQuerySchema = z
  .object({
    /** Từ kế hoạch tìm giao dịch, hoặc từ giao dịch tìm kế hoạch. */
    plannedItemId: idSchema.optional(),
    transactionId: idSchema.optional(),
    /** Khoảng tìm ± ngày quanh ngày gốc. */
    searchDays: z.coerce.number().int().min(0).max(62).default(7),
    q: z.string().trim().max(100).optional(),
  })
  .refine((v) => Boolean(v.plannedItemId) !== Boolean(v.transactionId), {
    message: "Chọn đúng một trong kế hoạch hoặc giao dịch",
  });
export type MatchCandidatesQuery = z.input<typeof matchCandidatesQuerySchema>;

export interface MatchCandidateVM {
  transaction: TransactionRowVM | null;
  plannedItem: PlannedItemRef | null;
  /** Ngày giao dịch − ngày kế hoạch. */
  dayDiff: number;
  amountMatches: boolean;
  /** Lý do xếp hạng/không tự chọn (tiếng Việt). */
  reasons: string[];
  /** Đã khớp với bản ghi khác. */
  alreadyMatchedElsewhere: boolean;
}

export interface MatchCandidatesVM {
  source: { plannedItem: PlannedItemRef | null; transaction: TransactionRowVM | null };
  candidates: MatchCandidateVM[];
  /** Ứng viên tự chọn; null khi nhiều kết quả ngang nhau (để trống lựa chọn). */
  autoSelectedId: string | null;
  searchRange: { start: LocalDate; endExclusive: LocalDate };
}

export interface MatchEventVM {
  id: string;
  action: MatchEventAction;
  transactionId: string | null;
  reason: string | null;
  createdAt: number;
}
