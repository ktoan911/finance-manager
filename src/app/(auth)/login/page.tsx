import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth/auth";
import { isDevLoginEnabled } from "@/server/auth/owner";
import { checkOwner } from "@/server/auth/owner-session";
import { getServerEnv } from "@/server/env";
import { LoginForm } from "./login-form";
import { loginErrorMessage } from "./login-messages";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Đăng nhập · Sổ Tiền" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const env = getServerEnv();
  const auth = await getAuth();
  const raw = await auth.api.getSession({ headers: await headers() });
  if (checkOwner(raw, env.OWNER_EMAIL).ok) redirect("/");

  const message = loginErrorMessage((await searchParams).error);

  return (
    <main className="flex min-h-svh items-center justify-center p-4">
      <div className="bg-card text-card-foreground w-full max-w-sm space-y-6 rounded-xl border p-6">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Đăng nhập</h1>
          <p className="text-muted-foreground text-sm">Dành cho chủ sở hữu Sổ Tiền.</p>
        </div>
        {message ? (
          <p role="alert" className="text-destructive text-sm">
            {message}
          </p>
        ) : null}
        <LoginForm devLoginEnabled={isDevLoginEnabled(env)} />
      </div>
    </main>
  );
}
