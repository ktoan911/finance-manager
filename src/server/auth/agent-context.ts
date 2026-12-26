import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { timingSafeEqual } from "node:crypto";

/**
 * D60: cửa cho app quản lý (hub). Chỉ route `/api/agent` gọi `runAsAgent` sau khi đã kiểm khóa
 * `HUB_API_KEY`; trong phạm vi đó các cổng `requireOwner*` coi như chủ sở hữu. Khóa không có tác dụng
 * với bất kỳ trang, action hay route nào khác vì ngữ cảnh này không đọc từ header của request.
 */
const agentContext = new AsyncLocalStorage<true>();

export const runAsAgent = <T>(fn: () => Promise<T>): Promise<T> => agentContext.run(true, fn);

export const isAgentContext = (): boolean => agentContext.getStore() === true;

/** So khớp `Authorization: Bearer <khóa>` trong thời gian hằng; chưa đặt khóa thì luôn từ chối. */
export function isAgentRequest(request: Request, key: string | undefined): boolean {
  if (!key) return false;
  const got = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${key}`);
  return got.length === want.length && timingSafeEqual(got, want);
}
