/** Phản hồi dữ liệu tài chính không được cache công khai (D8). */
export const PRIVATE_NO_STORE = "private, no-store";

export function privateNoStoreHeaders(init?: HeadersInit): Headers {
  const headers = new Headers(init);
  headers.set("Cache-Control", PRIVATE_NO_STORE);
  return headers;
}

/** JSON với `Cache-Control: private, no-store`. */
export function privateJson(body: unknown, init: ResponseInit = {}): Response {
  const headers = privateNoStoreHeaders(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { ...init, headers });
}
