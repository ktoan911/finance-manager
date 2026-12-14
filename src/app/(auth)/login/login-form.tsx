"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";
import { GENERIC_ERROR_MESSAGE, passwordLoginErrorMessage } from "./login-messages";

export function LoginForm({ devLoginEnabled }: { devLoginEnabled: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState<"google" | "dev" | "password" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  async function signInWithGoogle() {
    setPending("google");
    setError(null);
    const result = await authClient.signIn.social({
      provider: "google",
      callbackURL: "/",
      errorCallbackURL: "/login",
    });
    if (result.error) {
      setError(GENERIC_ERROR_MESSAGE);
      setPending(null);
    }
  }

  async function signInWithPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending !== null) return;
    setPending("password");
    setError(null);
    try {
      const result = await authClient.signIn.email({ email: email.trim(), password });
      if (result.error) {
        setError(
          passwordLoginErrorMessage({
            status: result.error.status,
            code: result.error.code ?? undefined,
          }),
        );
        setPassword("");
        setPending(null);
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError(GENERIC_ERROR_MESSAGE);
      setPending(null);
    }
  }

  async function signInDev() {
    setPending("dev");
    setError(null);
    try {
      const res = await fetch("/api/auth/dev-login", { method: "POST" });
      if (!res.ok) throw new Error(String(res.status));
      router.replace("/");
      router.refresh();
    } catch {
      setError(GENERIC_ERROR_MESSAGE);
      setPending(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <form className="flex flex-col gap-3" onSubmit={signInWithPassword} noValidate>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="login-email" className="text-sm font-medium">
            Email
          </label>
          <Input
            id="login-email"
            type="email"
            name="email"
            autoComplete="username"
            inputMode="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={pending !== null}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="login-password" className="text-sm font-medium">
            Mật khẩu
          </label>
          <Input
            id="login-password"
            type="password"
            name="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={pending !== null}
          />
        </div>
        <Button
          type="submit"
          size="lg"
          className="w-full"
          disabled={pending !== null || email.trim() === "" || password === ""}
        >
          {pending === "password" ? "Đang đăng nhập…" : "Đăng nhập"}
        </Button>
      </form>

      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
        hoặc
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
      </div>

      <Button
        size="lg"
        variant="outline"
        className="w-full"
        disabled={pending !== null}
        onClick={signInWithGoogle}
      >
        {pending === "google" ? "Đang mở Google…" : "Đăng nhập bằng Google"}
      </Button>
      {devLoginEnabled ? (
        <Button
          size="lg"
          variant="outline"
          className="w-full"
          disabled={pending !== null}
          onClick={signInDev}
        >
          Đăng nhập dev (chỉ môi trường phát triển)
        </Button>
      ) : null}
      <p className="text-sm text-muted-foreground">
        Chưa có mật khẩu?{" "}
        <Link href="/dang-ky" className="font-medium text-foreground underline underline-offset-2">
          Đăng ký
        </Link>
      </p>
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}
