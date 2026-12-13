import { getDb } from "@/db/client";
import { requireOwnerForRoute } from "@/server/auth/require-owner";
import { privateJson, privateNoStoreHeaders } from "@/server/auth/http";
import { getToday } from "@/server/clock";
import { exportBackupEnvelope } from "@/server/repo/backup";
import { serializeBackup } from "@/domain/backup";
import { withWriteTransaction } from "@/server/repo/executor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Tải bản sao lưu JSON (D13.6). Đọc trong một transaction để các bảng nhất quán với nhau. */
export async function GET() {
  const auth = await requireOwnerForRoute();
  if (!auth.ok) return auth.response;
  try {
    const envelope = await withWriteTransaction(await getDb(), (tx) => exportBackupEnvelope(tx));
    const headers = privateNoStoreHeaders({
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="so-tien-sao-luu_${getToday()}.json"`,
      "X-Content-Type-Options": "nosniff",
    });
    return new Response(serializeBackup(envelope), { status: 200, headers });
  } catch (error) {
    console.error("[backup] failed", error);
    return privateJson(
      { error: { code: "INTERNAL", message: "Không tạo được bản sao lưu. Thử lại nhé." } },
      { status: 500 },
    );
  }
}
