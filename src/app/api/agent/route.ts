import type { NextRequest } from "next/server";
import { isAgentRequest, runAsAgent } from "@/server/auth/agent-context";
import { privateJson } from "@/server/auth/http";
import { AgentError, agentRequestSchema, handleAgent } from "@/server/agent";
import { getServerEnv } from "@/server/env";

export const dynamic = "force-dynamic";
/** Đọc ảnh hóa đơn gọi model AI. Khớp ASSISTANT_MAX_DURATION_SECONDS. */
export const maxDuration = 120;

const STATUS: Record<string, number> = {
  VALIDATION: 400,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  NOT_IMPLEMENTED: 503,
  INTERNAL: 502,
};

const fail = (status: number, code: string, message: string) =>
  privateJson({ error: { code, message } }, { status });

/** D60: cửa cho app quản lý. Giao thức: docs/agent-api.md. */
// auth-exempt: app quản lý không có phiên đăng nhập; chặn bằng HUB_API_KEY (so sánh hằng thời gian).
export async function POST(request: NextRequest) {
  const key = getServerEnv().HUB_API_KEY;
  if (!isAgentRequest(request, key)) {
    return fail(401, "UNAUTHORIZED", key ? "Sai khóa HUB_API_KEY." : "Chưa đặt HUB_API_KEY.");
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION", "Nội dung gửi lên không phải JSON.");
  }
  const parsed = agentRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(400, "VALIDATION", `${issue?.path.join(".") || "body"}: ${issue?.message}`);
  }
  try {
    return privateJson(await runAsAgent(() => handleAgent(parsed.data)));
  } catch (error) {
    if (error instanceof AgentError) {
      return fail(STATUS[error.code] ?? 400, error.code, error.message);
    }
    console.error("[agent]", parsed.data.op, error);
    return fail(500, "INTERNAL", "Sổ Tiền gặp lỗi. Hãy thử lại.");
  }
}
