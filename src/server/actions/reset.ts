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
import { writePreference } from "@/server/repo/preferences";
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
    });
    revalidateFinancialPages();
    return ok({ redirectTo: "/chao-mung" });
  } catch (error) {
    return toErr(error);
  }
}
