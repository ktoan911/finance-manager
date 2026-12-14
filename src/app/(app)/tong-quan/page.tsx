import { redirect } from "next/navigation";
import { requireOwner } from "@/server/auth/require-owner";

export const dynamic = "force-dynamic";

/**
 * D31: Tổng quan đã gộp vào Trang chủ (số chính, sắp tới, cảnh báo), Dòng tiền (biểu đồ số dư theo
 * khoảng thời gian), Ngân sách (thanh theo danh mục, Bù kỳ sau) và Báo cáo (chi so với kỳ trước).
 * Giữ URL cũ: chuyển hướng 307 về Trang chủ (đảo ngược được bằng cách khôi phục trang này từ git).
 */
export default async function OverviewRedirectPage() {
  await requireOwner();
  redirect("/");
}
