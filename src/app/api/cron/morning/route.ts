import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { getToday } from "@/server/clock";
import { buildMorningDigest } from "@/server/digest";
import { getServerEnv } from "@/server/env";
import { broadcast, vapidSubject } from "@/server/push/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: NextRequest, secret: string | undefined): boolean {
  if (!secret) return false;
  const got = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

/**
 * D51 · E1: bản tin sáng 8:00 giờ Tokyo (cron 23:00 UTC hôm trước) gửi về các máy đã bật Báo về
 * điện thoại. Tắt ở Cài đặt → Tự động thì không gửi.
 */
// auth-exempt: Vercel Cron không có phiên đăng nhập; chặn bằng CRON_SECRET (so sánh hằng thời gian).
export async function GET(request: NextRequest) {
  const secret = getServerEnv().CRON_SECRET;
  if (!authorized(request, secret)) {
    return NextResponse.json(
      {
        error: {
          code: "UNAUTHORIZED",
          message: secret ? "Sai CRON_SECRET." : "Chưa đặt CRON_SECRET.",
        },
      },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  const today = getToday();
  const db = await getDb();
  let push: { sent: number; gone: number; failed: number } | { error: string } | null = null;
  try {
    const message = await buildMorningDigest(db, today);
    if (message) {
      push = await broadcast(db, message, {
        subject: vapidSubject(getServerEnv().BETTER_AUTH_URL),
      });
    }
  } catch (error) {
    push = { error: error instanceof Error ? error.message : "lỗi" };
  }
  return NextResponse.json({ today, push }, { headers: { "Cache-Control": "no-store" } });
}
