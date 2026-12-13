"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { GENERIC_ERROR_MESSAGE } from "./login-messages";

export function LoginForm({ devLoginEnabled }: { devLoginEnabled: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState<"google" | "dev" | null>(null);
  const [error, setError] = useState<string | null>(null);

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
    <div className="flex flex-col gap-3">
      <Button size="lg" className="w-full" disabled={pending !== null} onClick={signInWithGoogle}>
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
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}
