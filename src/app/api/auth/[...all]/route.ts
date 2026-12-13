import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/server/auth/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Better Auth khởi tạo lười (cần DB async), nên bọc handler theo từng request.
async function handle(method: "GET" | "POST", request: Request): Promise<Response> {
  const auth = await getAuth();
  return toNextJsHandler(auth.handler)[method](request);
}

export const GET = (request: Request) => handle("GET", request);
export const POST = (request: Request) => handle("POST", request);
