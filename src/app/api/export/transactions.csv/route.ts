import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { requireOwnerForRoute } from "@/server/auth/require-owner";
import { privateJson, privateNoStoreHeaders } from "@/server/auth/http";
import { getToday } from "@/server/clock";
import { buildTransactionsCsv, exportInputFromSearchParams } from "@/server/repo/backup-export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Xuất CSV giao dịch theo bộ lọc đang áp dụng (toàn bộ kết quả, không phân trang). */
export async function GET(request: NextRequest) {
  const auth = await requireOwnerForRoute();
  if (!auth.ok) return auth.response;
  try {
    const today = getToday();
    const input = exportInputFromSearchParams(request.nextUrl.searchParams, today);
    const result = await buildTransactionsCsv(await getDb(), input, { today });
    const headers = privateNoStoreHeaders({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${result.fileName}"`,
      "X-Content-Type-Options": "nosniff",
    });
    return new Response(result.body, { status: 200, headers });
  } catch (error) {
    console.error("[export] failed", error);
    return privateJson(
      { error: { code: "INTERNAL", message: "Không xuất được tệp. Thử lại nhé." } },
      { status: 500 },
    );
  }
}
