/**
 * Xóa toàn bộ dữ liệu nghiệp vụ (dùng cho `pnpm db:seed --reset` và test). KHÔNG đụng bảng auth.
 * D16.3: dùng chung `wipeBusinessData` với khôi phục sao lưu (mọi bảng Đợt 1/2/3, theo thứ tự khóa ngoại,
 * mở/đóng `ledger_reset_guard`). Gọi trong một transaction ghi.
 */
import { wipeBusinessData } from "./backup";
import type { Executor } from "./executor";

export async function deleteBusinessData(ex: Executor): Promise<void> {
  await wipeBusinessData(ex);
}
