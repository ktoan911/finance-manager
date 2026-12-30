import "server-only";
import type { ChatMessage, ChatToolDefinition } from "./chat";
import { isGroundingReminder } from "./grounding";

/**
 * D24a: ước tính token đầu vào của một request và cắt cho vừa ngân sách TRƯỚC khi gửi.
 * Gói miễn phí (đo thật): một request vượt ~7.000 token đầu vào/phút bị 413 ngay, nên mỗi request
 * phải nằm dưới ngân sách (mặc định 6.800 từ D64, cấu hình qua `AI_INPUT_TOKEN_BUDGET`; neurons Workers AI tính theo token).
 *
 * Ước tính bảo thủ (tokenizer Qwen đo được ~3,0–3,25 ký tự/token cho lời dặn tiếng Việt, ~4,05 cho
 * JSON schema, chỉ ~2,3–2,6 cho JSON kết quả công cụ vì nhiều số và dấu câu): văn bản ký tự/2,8,
 * kết quả công cụ và đối số gọi công cụ ký tự/2,2, JSON schema công cụ ký tự/3,8, ảnh theo số điểm
 * ảnh, cộng phần khuôn chat (đo trên Groq trước đây: ~1.000 token với 31 công cụ).
 */
export const DEFAULT_INPUT_TOKEN_BUDGET = 6_800;
const TEXT_CHARS_PER_TOKEN = 2.8;
const JSON_CHARS_PER_TOKEN = 2.2;
const SCHEMA_CHARS_PER_TOKEN = 3.8;
/** Khuôn chat (đo trước đây trên Groq): ~1.000 token với 31 công cụ; tách phần cố định + mỗi công cụ cho bảo thủ. */
const TEMPLATE_BASE_TOKENS = 500;
const TEMPLATE_TOKENS_PER_TOOL = 20;
const TEMPLATE_TOKENS_PER_MESSAGE = 8;
/** Ảnh 1200×1600 đo được ~2.050 token (~940 điểm ảnh/token); lấy 850 cho bảo thủ. */
const IMAGE_PIXELS_PER_TOKEN = 850;
const IMAGE_BASE_TOKENS = 100;
/** Không đọc được kích thước ảnh thì coi như ảnh lớn nhất trình duyệt gửi. */
export const IMAGE_FALLBACK_PIXELS = 1_600 * 1_200;

/** Kết quả công cụ cũ bị rút gọn còn ngần này ký tự khi vượt ngân sách. */
const SHRUNK_OLD_RESULT_CHARS = 300;
const SHRUNK_LATEST_RESULT_CHARS = 1_200;
const SHRUNK_NOTE = "…(đã rút gọn cho vừa giới hạn; gọi lại công cụ với bộ lọc hẹp hơn nếu cần)";

export class TokenBudgetError extends Error {
  constructor(readonly estimate: number) {
    super("Request vượt ngân sách token");
    this.name = "TokenBudgetError";
  }
}

export const textTokens = (text: string) => Math.ceil(text.length / TEXT_CHARS_PER_TOKEN);
const jsonTokens = (text: string) => Math.ceil(text.length / JSON_CHARS_PER_TOKEN);

/** Kích thước ảnh JPEG/PNG đọc từ data URL base64 (không giải mã cả ảnh); không đọc được → null. */
export function imageDimensions(dataUrl: string): { width: number; height: number } | null {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return null;
  // Chỉ cần phần đầu file: header PNG nằm ở 24 byte đầu, SOF của JPEG thường trong vài chục KB.
  let bytes: Buffer;
  try {
    bytes = Buffer.from(dataUrl.slice(comma + 1, comma + 1 + 200_000), "base64");
  } catch {
    return null;
  }
  if (bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = bytes[i + 1]!;
      const length = bytes.readUInt16BE(i + 2);
      const isSof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
      if (isSof) return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
      i += 2 + length;
    }
  }
  return null;
}

export function imageTokens(dataUrl: string): number {
  const dims = imageDimensions(dataUrl);
  const pixels = dims ? dims.width * dims.height : IMAGE_FALLBACK_PIXELS;
  return IMAGE_BASE_TOKENS + Math.ceil(pixels / IMAGE_PIXELS_PER_TOKEN);
}

function messageTokens(m: ChatMessage): number {
  let n = 0;
  if (m.role === "tool") n += jsonTokens(m.content);
  else if (typeof m.content === "string") n += textTokens(m.content);
  else if (Array.isArray(m.content)) {
    for (const part of m.content) {
      n += part.type === "text" ? textTokens(part.text) : imageTokens(part.image_url.url);
    }
  }
  if (m.role === "assistant" && m.tool_calls) {
    n += m.tool_calls.reduce((s, c) => s + jsonTokens(c.function.name + c.function.arguments), 0);
  }
  return n + TEMPLATE_TOKENS_PER_MESSAGE;
}

export function toolsTokens(tools: ChatToolDefinition[] | undefined): number {
  if (!tools || tools.length === 0) return 0;
  return (
    Math.ceil(JSON.stringify(tools).length / SCHEMA_CHARS_PER_TOKEN) +
    TEMPLATE_TOKENS_PER_TOOL * tools.length
  );
}

/** Ước tính token đầu vào của cả request (lời dặn, lịch sử, kết quả công cụ, ảnh, công cụ). */
export function estimateRequestTokens(
  messages: ChatMessage[],
  tools?: ChatToolDefinition[],
): number {
  return (
    TEMPLATE_BASE_TOKENS + toolsTokens(tools) + messages.reduce((s, m) => s + messageTokens(m), 0)
  );
}

function shrink(m: ChatMessage, chars: number): ChatMessage {
  if (m.role !== "tool" || m.content.length <= chars) return m;
  return { ...m, content: m.content.slice(0, chars) + SHRUNK_NOTE };
}

export interface FittedRequest {
  messages: ChatMessage[];
  estimate: number;
  /** Số tin lịch sử cũ đã bỏ. */
  droppedHistory: number;
}

/**
 * Cắt cho vừa ngân sách, theo thứ tự: (1) bỏ tin lịch sử cũ nhất (giữ lời dặn hệ thống và tin
 * người dùng cuối cùng cùng mọi thứ sau nó), (2) rút gọn kết quả công cụ của các vòng trước trong
 * lượt này, rồi của vòng mới nhất, (3) vẫn vượt thì ném `TokenBudgetError`. Không sửa mảng gốc.
 */
export function fitToBudget(
  messages: ChatMessage[],
  tools: ChatToolDefinition[] | undefined,
  budget: number,
): FittedRequest {
  let current = [...messages];
  let estimate = estimateRequestTokens(current, tools);
  let droppedHistory = 0;
  if (estimate <= budget) return { messages: current, estimate, droppedHistory };

  // (1) Lịch sử cũ: các tin giữa lời dặn hệ thống (0) và tin người dùng cuối.
  const lastUser = current.findLastIndex(
    (m) => m.role === "user" && !isGroundingReminder(m.content),
  );
  const hasSystem = current[0]?.role === "system";
  const firstHistory = hasSystem ? 1 : 0;
  let removable = Math.max(0, lastUser - firstHistory);
  while (estimate > budget && removable > 0) {
    current.splice(firstHistory, 1);
    removable -= 1;
    droppedHistory += 1;
    estimate = estimateRequestTokens(current, tools);
  }

  // (2) Kết quả công cụ: vòng cũ trước, vòng mới nhất sau.
  const lastCalls = current.findLastIndex((m) => m.role === "assistant" && !!m.tool_calls);
  for (const [limit, fromIndex, toIndex] of [
    [SHRUNK_OLD_RESULT_CHARS, 0, lastCalls],
    [SHRUNK_LATEST_RESULT_CHARS, lastCalls, current.length],
  ] as const) {
    if (estimate <= budget) break;
    current = current.map((m, i) => (i >= fromIndex && i < toIndex ? shrink(m, limit) : m));
    estimate = estimateRequestTokens(current, tools);
  }

  if (estimate > budget) throw new TokenBudgetError(estimate);
  return { messages: current, estimate, droppedHistory };
}
