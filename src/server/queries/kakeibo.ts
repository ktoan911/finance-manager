import "server-only";
/** STUB frontend Đợt 2: phản tư Kakeibo từ fixture (`src/fixtures/ui-wave2.ts`). */
import type {
  KakeiboReflectionVM,
} from "@/contracts/wave2";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { buildFixture } from "@/fixtures";
import { fixtureKakeiboVM } from "@/fixtures/ui-wave2";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";

export async function getKakeiboReflection(params: {
  periodStart: LocalDate;
}): Promise<KakeiboReflectionVM> {
  await requireOwner();
  const fx = buildFixture(getToday());
  return fixtureKakeiboVM(fx, isLocalDate(params.periodStart) ? params.periodStart : undefined);
}
