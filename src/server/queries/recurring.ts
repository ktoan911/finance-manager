import "server-only";
/**
 * STUB frontend Đợt 2 (docs/wave23-server-surface.md): trả view-model dựng từ fixture
 * (`src/fixtures/ui-wave2.ts`). Khi tích hợp, điều phối thay bằng bản của backend, giữ chữ ký.
 */
import {
  timeFilterSchema,
  type TimeFilter,
} from "@/contracts";
import {
  type RecurringListVM,
  type SeriesChangePreviewVM,
} from "@/contracts/wave2";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { buildFixture } from "@/fixtures";
import { fixtureRecurringListVM, fixtureSeriesChangePreview } from "@/fixtures/ui-wave2";
import { resolveTimeFilter } from "@/contracts";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";

export interface GetRecurringListParams {
  /** Khoảng của bảng "Các lần trong khoảng"; bỏ trống = kỳ hiện tại. */
  time?: TimeFilter;
}

/** Tab Định kỳ: các lịch, ba lần kế tiếp và mọi lần trong khoảng đang xem (`upcoming`). */
export async function getRecurringList(params: GetRecurringListParams = {}): Promise<RecurringListVM> {
  await requireOwner();
  const fx = buildFixture(getToday());
  const parsed = params.time ? timeFilterSchema.safeParse(params.time) : undefined;
  const range = parsed?.success ? resolveTimeFilter(parsed.data, { payDay: fx.payDay }) : undefined;
  return fixtureRecurringListVM(fx, range);
}

export interface PreviewSeriesChangeParams {
  ruleId: string;
  /** Lần đang xem (ngày gốc). */
  fromOriginalDate: LocalDate;
  mode?: "from_this" | "from_next";
  /** `update` = Sửa cả chuỗi; `pause`/`resume`/`end` = bảng ảnh hưởng của thao tác tương ứng. */
  action?: "update" | "pause" | "resume" | "end";
  changes?: { amount?: number };
}

/** Xem trước "Sửa cả chuỗi"/tạm dừng/tiếp tục/kết thúc; `previewToken` gửi kèm khi lưu. */
export async function previewSeriesChange(
  params: PreviewSeriesChangeParams,
): Promise<SeriesChangePreviewVM | null> {
  await requireOwner();
  if (!isLocalDate(params.fromOriginalDate)) return null;
  return fixtureSeriesChangePreview(buildFixture(getToday()), params);
}
