import "server-only";
/** STUB frontend Đợt 2: gợi ý khớp kế hoạch ↔ giao dịch từ fixture (`src/fixtures/ui-wave2.ts`). */
import {
  AppError,
} from "@/contracts";
import {
  matchCandidatesQuerySchema,
  type MatchCandidatesQuery,
  type MatchCandidatesVM,
} from "@/contracts/wave2";
import { buildFixture } from "@/fixtures";
import { fixtureMatchCandidatesVM } from "@/fixtures/ui-wave2";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";

export async function getMatchCandidates(query: MatchCandidatesQuery): Promise<MatchCandidatesVM> {
  await requireOwner();
  const parsed = matchCandidatesQuerySchema.safeParse(query);
  if (!parsed.success) throw new AppError("VALIDATION", "Chọn đúng một kế hoạch hoặc giao dịch.");
  const vm = fixtureMatchCandidatesVM(buildFixture(getToday()), parsed.data);
  if (!vm) throw new AppError("NOT_FOUND", "Không tìm thấy khoản cần khớp.");
  return vm;
}
