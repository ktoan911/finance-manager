import type { NextRequest } from "next/server";
import { timeFilterParamError } from "@/contracts/time-filter";
import { getDb } from "@/db/client";
import { requireOwnerForRoute } from "@/server/auth/require-owner";
import { privateJson, privateNoStoreHeaders } from "@/server/auth/http";
import { getToday } from "@/server/clock";
import { buildTransactionsCsv, exportInputFromSearchParams } from "@/server/repo/backup-export";
import { withWriteTransaction } from "@/server/repo/executor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * R6-3: trả CSV theo luồng (từng khối dòng, mã hóa UTF-8 dần) để phản hồi không bị giới hạn 4,5 MB
 * của Vercel Functions khi xuất hàng chục nghìn giao dịch. Cắt theo ranh giới dòng (`\r\n`) nên
 * không bao giờ tách đôi một ký tự nhiều byte; BOM ở đầu chuỗi (nếu có) đi trong khối đầu tiên.
 */
function streamCsv(text: string, linesPerChunk = 2_000): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= text.length) {
        controller.close();
        return;
      }
      let end = offset;
      for (let i = 0; i < linesPerChunk && end < text.length; i++) {
        const next = text.indexOf("\r\n", end);
        end = next === -1 ? text.length : next + 2;
      }
      controller.enqueue(encoder.encode(text.slice(offset, end)));
      offset = end;
    },
  });
}

/** Xuất CSV giao dịch theo bộ lọc đang áp dụng (toàn bộ kết quả, không phân trang), dạng stream. */
export async function GET(request: NextRequest) {
  const auth = await requireOwnerForRoute();
  if (!auth.ok) return auth.response;
  const rangeError = timeFilterParamError(request.nextUrl.searchParams);
  if (rangeError)
    return privateJson({ error: { code: "VALIDATION", message: rangeError } }, { status: 400 });
  try {
    const today = getToday();
    const input = exportInputFromSearchParams(request.nextUrl.searchParams, today);
    // Đọc đơn vị và số tiền trong cùng snapshot khi có thao tác đổi đơn vị đồng thời.
    const result = await withWriteTransaction(await getDb(), (tx) =>
      buildTransactionsCsv(tx, input, { today }),
    );
    const headers = privateNoStoreHeaders({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${result.fileName}"`,
      "X-Content-Type-Options": "nosniff",
    });
    return new Response(streamCsv(result.body), { status: 200, headers });
  } catch (error) {
    console.error("[export] failed", error);
    return privateJson(
      { error: { code: "INTERNAL", message: "Không xuất được tệp. Thử lại nhé." } },
      { status: 500 },
    );
  }
}
