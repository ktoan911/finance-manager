import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { insightsDueOn } from "@/domain/insights/periods";
import { getClock, getToday } from "@/server/clock";
import { getServerEnv } from "@/server/env";
import { generateInsights } from "@/server/insights";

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
  const results = await generateInsights(await getDb(), insightsDueOn(today), today, {
    replaceCreatedBefore: getClock().now().getTime() - STALE_MS,
  });
  return NextResponse.json({ today, results }, { headers: { "Cache-Control": "no-store" } });
}
