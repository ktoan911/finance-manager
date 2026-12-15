import type { Metadata } from "next";
import { AssistantChat } from "@/components/assistant/assistant-chat";
import { PageHeader } from "@/components/shell/page-header";
import { askAssistant, executeAssistantProposal } from "@/server/actions/assistant";
import { requireOwner } from "@/server/auth/require-owner";
import { isAiEnabled } from "@/server/ai/provider";
import { getServerEnv } from "@/server/env";

export const dynamic = "force-dynamic";
/**
 * D24a: áp cho cả server action của trang (askAssistant), gồm thời gian chờ giới hạn theo phút
 * của nhà cung cấp AI gói miễn phí. Phải là số literal và khớp `ASSISTANT_MAX_DURATION_SECONDS`.
 */
export const maxDuration = 120;
export const metadata: Metadata = { title: "Trợ lý AI" };

/** D24: trợ lý AI (DeepInfra D24e, dự phòng Cloudflare Workers AI D24b): hỏi đáp, đọc hóa đơn, đề xuất thao tác chờ xác nhận. */
export default async function AssistantPage() {
  await requireOwner();
  const enabled = isAiEnabled(getServerEnv());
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
