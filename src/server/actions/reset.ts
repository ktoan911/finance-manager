"use server";

import {
  ok,
  resetAllDataInputSchema,
  type ResetAllDataInput,
  type ResetAllDataResult,
  type Result,
} from "@/contracts";
import { getDb } from "@/db/client";
import { revalidateFinancialPages } from "@/server/action-support";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { withWriteTransaction } from "@/server/repo/executor";
import { insightReports } from "@/db/insights-schema";
import { writePreference } from "@/server/repo/preferences";
import { SERVER_KEYS, writeServerValue } from "@/server/repo/server-kv";
import { deleteBusinessData } from "@/server/repo/reset";

/**
 * D32: đặt lại sổ về như lúc mới cài. Xóa TOÀN BỘ dữ liệu nghiệp vụ trong một transaction (cùng hàm
 * với khôi phục sao lưu và `db:seed --reset`), giữ tài khoản đăng nhập (user, mật khẩu, Google) và
 * nhật ký khôi phục. Sau đó app tự đưa về màn thiết lập `/chao-mung`.
 */
export async function resetAllData(input: ResetAllDataInput): Promise<Result<ResetAllDataResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(resetAllDataInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    await withWriteTransaction(await getDb(), async (tx) => {
      await deleteBusinessData(tx);
      // D34: lịch sử chat và lựa chọn thêm nhanh nói về dữ liệu cũ; tùy chọn hiển thị giữ nguyên.
      await writePreference(tx, "assistant-chat", null);
      await writePreference(tx, "quick-add", null);
      // D36/D38: nhận xét, thử thách và cài đặt gắn với danh mục cũ cũng bỏ; giữ thiết bị nhận
      // báo về điện thoại và lịch sử tỷ giá.
      await tx.delete(insightReports);
      await writeServerValue(tx, SERVER_KEYS.challenges, null);
      await writeServerValue(tx, SERVER_KEYS.subscriptionsDismissed, null);
      await writeServerValue(tx, SERVER_KEYS.remittance, null);
      await writeServerValue(tx, SERVER_KEYS.payday, null);
    });
    revalidateFinancialPages();
    return ok({ redirectTo: "/chao-mung" });
  } catch (error) {
    return toErr(error);
  }
}
