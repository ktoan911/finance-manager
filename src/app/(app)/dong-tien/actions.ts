"use server";
/**
 * Bọc query Đợt 2 thành server action để client gọi lại theo tương tác (tìm ứng viên khớp, xem
 * trước thay đổi chuỗi). Cổng chủ sở hữu trước tiên (D8); query bên trong cũng tự kiểm.
 */
import { ok, type Result } from "@/contracts";
import type {
  MatchCandidatesQuery,
  MatchCandidatesVM,
  SeriesChangePreviewVM,
} from "@/contracts/wave2";
import { toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getMatchCandidates } from "@/server/queries/matching";
import { previewSeriesChange, type PreviewSeriesChangeInput } from "@/server/queries/recurring";

export async function findMatchCandidates(
  query: MatchCandidatesQuery,
): Promise<Result<MatchCandidatesVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  try {
    return ok(await getMatchCandidates(query));
  } catch (error) {
    return toErr(error);
  }
}

export async function previewSeriesChangeAction(
  params: PreviewSeriesChangeInput,
): Promise<Result<SeriesChangePreviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  try {
    return ok(await previewSeriesChange(params));
  } catch (error) {
    return toErr(error);
  }
}
