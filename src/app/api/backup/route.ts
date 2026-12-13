import { getDb } from "@/db/client";
import { requireOwnerForRoute } from "@/server/auth/require-owner";
import { privateJson, privateNoStoreHeaders } from "@/server/auth/http";
import { getToday } from "@/server/clock";
import { exportBackupEnvelope } from "@/server/repo/backup";
import { gzipText } from "@/server/repo/backup-gzip";
import { serializeBackup } from "@/domain/backup";
import { withWriteTransaction } from "@/server/repo/executor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Trả byte theo luồng: phản hồi dạng stream không bị giới hạn 4,5 MB của Vercel Functions (D17). */
function streamBytes(bytes: Uint8Array, chunk = 64 * 1024): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.subarray(offset, offset + chunk));
      offset += chunk;
    },
  });
}

/**
 * Tải bản sao lưu (D13.6, D17). `?format=gz` → `so-tien-sao-luu_<ngày>.json.gz` (gzip, tải như tệp, KHÔNG
 * đặt Content-Encoding để trình duyệt không tự giải nén); mặc định/`?format=json` → `.json`. Đọc trong một
 * transaction để các bảng nhất quán với nhau.
 */
export async function GET(request?: Request) {
  const auth = await requireOwnerForRoute();
  if (!auth.ok) return auth.response;
  const format = (request ? new URL(request.url).searchParams.get("format") : null) ?? "json";
  if (format !== "json" && format !== "gz") {
    return privateJson(
      { error: { code: "VALIDATION", message: "format chỉ nhận json hoặc gz." } },
      { status: 400 },
    );
  }
  try {
    const envelope = await withWriteTransaction(await getDb(), (tx) => exportBackupEnvelope(tx));
    const json = serializeBackup(envelope);
    const base = `so-tien-sao-luu_${getToday()}`;
    if (format === "gz") {
      const gz = await gzipText(json);
      return new Response(streamBytes(gz), {
        status: 200,
        headers: privateNoStoreHeaders({
          "Content-Type": "application/gzip",
          "Content-Disposition": `attachment; filename="${base}.json.gz"`,
          "Content-Length": String(gz.length),
          "X-Content-Type-Options": "nosniff",
        }),
      });
    }
    const bytes = new TextEncoder().encode(json);
    return new Response(streamBytes(bytes), {
      status: 200,
      headers: privateNoStoreHeaders({
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${base}.json"`,
        "Content-Length": String(bytes.length),
        "X-Content-Type-Options": "nosniff",
      }),
    });
  } catch (error) {
    console.error("[backup] failed", error);
    return privateJson(
      { error: { code: "INTERNAL", message: "Không tạo được bản sao lưu. Thử lại nhé." } },
      { status: 500 },
    );
  }
}
