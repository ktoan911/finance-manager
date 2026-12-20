import type { Metadata } from "next";
import { AssistantChat } from "@/components/assistant/assistant-chat";
import { PageHeader } from "@/components/shell/page-header";
import { askAssistant, executeAssistantProposal } from "@/server/actions/assistant";
import { requireOwner } from "@/server/auth/require-owner";
import { isAiEnabled } from "@/server/ai/provider";
import { getServerEnv } from "@/server/env";

export const dynamic = "force-dynamic";
/** Như trang Trợ lý: phải là số literal và khớp `ASSISTANT_MAX_DURATION_SECONDS`. */
export const maxDuration = 120;
export const metadata: Metadata = { title: "AI cố vấn tài chính" };

const SUGGESTIONS = [
  "Nhìn tổng thể, tài chính của mình đang ổn không? Điểm yếu lớn nhất là gì?",
  "Tháng này nên gửi về nhà bao nhiêu mà vẫn an toàn?",
  "Mình nên cắt khoản chi nào để để dành thêm 20.000 yên mỗi tháng?",
  "Quỹ khẩn cấp hiện tại đủ chưa nếu mình mất việc 3 tháng?",
];

/**
 * D53: chế độ AI cố vấn tài chính riêng: AI đọc ảnh chụp toàn bộ tài chính (dòng tiền, tài khoản,
 * ngân sách, tiết kiệm, sổ gửi, quỹ, vay nợ, thu chi 6 tháng, gửi về nhà, cảnh báo) rồi trả lời và
 * khuyên. Chỉ đọc, không ghi gì; lịch sử trò chuyện riêng (`advisor-chat`).
 */
export default async function AdvisorPage() {
  await requireOwner();
  const enabled = isAiEnabled(getServerEnv());
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="AI cố vấn tài chính"
        description="AI tổng hợp toàn bộ tài chính của bạn rồi trả lời và đưa lời khuyên. Chỉ khuyên, không thay đổi dữ liệu."
        showAdd={false}
      />
      <AssistantChat
        ask={askAssistant}
        execute={executeAssistantProposal}
        enabled={enabled}
        mode="advisor"
        suggestions={SUGGESTIONS}
        placeholder="Hỏi cố vấn về tiền của bạn…"
      />
    </div>
  );
}
