import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { insightsDueOn } from "@/domain/insights/periods";
import { getClock, getToday } from "@/server/clock";
import { getServerEnv } from "@/server/env";
import { buildDailyDigest } from "@/server/digest";
import { backfillFx, refreshFx } from "@/server/fx";
import { generateInsights } from "@/server/insights";
import { broadcast, vapidSubject } from "@/server/push/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Bản tạo tay sớm hơn 3 giờ trước lần chạy (tạm tính) được thay bằng bản đủ ngày. */
const STALE_MS = 3 * 60 * 60 * 1000;

function authorized(request: NextRequest, secret: string | undefined): boolean {
  if (!secret) return false;
  const got = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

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
  // Nhận xét AI và tỷ giá chạy song song (vừa thời gian hàm); lỗi phần nào không chặn phần khác.
  const [insights, fx] = await Promise.allSettled([
    generateInsights(db, insightsDueOn(today), today, {
      replaceCreatedBefore: getClock().now().getTime() - STALE_MS,
    }),
    // D52: lấy tỷ giá mới rồi tải bù các ngày còn thiếu trong 6 tháng (mỗi đêm tối đa 60 ngày).
    refreshFx(db, { force: true }).then(async (r) => {
      await backfillFx(db, today, { maxFetch: 60 }).catch(() => null);
      return r;
    }),
  ]);
  let push: { sent: number; gone: number; failed: number } | { error: string } | null = null;
  try {
    const message = await buildDailyDigest(db, today);
    if (message) {
      push = await broadcast(db, message, {
        subject: vapidSubject(getServerEnv().BETTER_AUTH_URL),
      });
    }
  } catch (error) {
    push = { error: error instanceof Error ? error.message : "lỗi" };
  }
  return NextResponse.json(
    {
      today,
      results: insights.status === "fulfilled" ? insights.value : [],
      fx: fx.status === "fulfilled" ? fx.value.updated : false,
      push,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
