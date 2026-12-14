import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth/auth";
import { checkOwner } from "@/server/auth/owner-session";
import { getServerEnv } from "@/server/env";
import { SignUpForm } from "./sign-up-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Đăng ký · Sổ Tiền" };

/** D8a: đăng ký bằng email + mật khẩu, chỉ nhận OWNER_EMAIL và chỉ một lần (xem gates.ts). */
export default async function SignUpPage() {
  const env = getServerEnv();
  const auth = await getAuth();
  const raw = await auth.api.getSession({ headers: await headers() });
  if (checkOwner(raw, env.OWNER_EMAIL).ok) redirect("/");

  return (
    <main className="flex min-h-svh items-center justify-center p-4">
      <div className="bg-card text-card-foreground w-full max-w-sm space-y-6 rounded-xl border p-6">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Đăng ký</h1>
          <p className="text-muted-foreground text-sm">
            Tạo mật khẩu cho email chủ sở hữu Sổ Tiền. Chỉ làm được một lần.
          </p>
        </div>
        <SignUpForm />
      </div>
    </main>
  );
}
