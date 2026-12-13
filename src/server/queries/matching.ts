import "server-only";
import { AppError, zodFieldErrors } from "@/contracts";
import {
  matchCandidatesQuerySchema,
  type MatchCandidatesQuery,
  type MatchCandidatesVM,
} from "@/contracts/wave2";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildMatchCandidates } from "@/server/repo/matching";
import { loadCore } from "@/server/repo/views";

/**
 * Gợi ý khớp (cùng hướng, tài khoản, số tiền, ngày gần; trả thẻ: đúng thẻ nhận). Không ghi gì;
 * xác nhận/bỏ khớp qua `matchPlannedItem`/`unmatchPlannedItem` (src/server/actions/planned.ts).
 */
export async function getMatchCandidates(query: MatchCandidatesQuery): Promise<MatchCandidatesVM> {
  await requireOwner();
  const parsed = matchCandidatesQuerySchema.safeParse(query);
  if (!parsed.success) {
    throw new AppError("VALIDATION", "Dữ liệu chưa hợp lệ", zodFieldErrors(parsed.error));
  }
  const db = await getDb();
  const today = getToday();
  return buildMatchCandidates(db, await loadCore(db, today), parsed.data, today);
}
