import type { Metadata } from "next";
import { AssistantChat } from "@/components/assistant/assistant-chat";
import { PageHeader } from "@/components/shell/page-header";
import { askAssistant, executeAssistantProposal } from "@/server/actions/assistant";
import { requireOwner } from "@/server/auth/require-owner";
import { getServerEnv } from "@/server/env";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Trợ lý AI" };

/** D24: trợ lý AI (Groq): hỏi đáp, đọc hóa đơn, đề xuất thao tác chờ xác nhận. */
export default async function AssistantPage() {
  await requireOwner();
  const enabled = Boolean(getServerEnv().GROQ_API_KEY);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Trợ lý AI"
        description="Hỏi về tiền của bạn, gửi ảnh hóa đơn, hoặc nhờ làm hộ. Thay đổi chỉ được ghi khi bạn xác nhận."
        showAdd={false}
      />
      <AssistantChat ask={askAssistant} execute={executeAssistantProposal} enabled={enabled} />
    </div>
  );
}
