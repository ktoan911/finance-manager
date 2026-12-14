"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";
import { GENERIC_ERROR_MESSAGE, signUpErrorMessage } from "../login/login-messages";

/** Tên hiển thị mặc định lấy từ phần trước @ của email (Better Auth bắt buộc có `name`). */
function defaultName(email: string): string {
  return email.split("@")[0]?.trim() || "Chủ sở hữu";
}

/** D8a: đăng ký một lần bằng email chủ sở hữu + mật khẩu. */
export function SignUpForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    if (password.length < PASSWORD_MIN_LENGTH) {
      setError(`Mật khẩu cần ít nhất ${PASSWORD_MIN_LENGTH} ký tự.`);
      return;
    }
    if (password !== confirm) {
      setError("Hai lần nhập mật khẩu chưa khớp.");
      return;
    }
    setPending(true);
    try {
      const trimmed = email.trim();
      const result = await authClient.signUp.email({
        email: trimmed,
        password,
        name: defaultName(trimmed),
      });
      if (result.error) {
        setError(
          signUpErrorMessage({ status: result.error.status, code: result.error.code ?? undefined }),
        );
        setPending(false);
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError(GENERIC_ERROR_MESSAGE);
      setPending(false);
    }
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="signup-email" className="text-sm font-medium">
          Email
        </label>
        <Input
          id="signup-email"
          type="email"
          name="email"
          autoComplete="username"
          inputMode="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={pending}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="signup-password" className="text-sm font-medium">
          Mật khẩu
        </label>
        <Input
          id="signup-password"
          type="password"
          name="password"
          autoComplete="new-password"
          required
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
          aria-describedby="signup-password-hint"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={pending}
        />
        <p id="signup-password-hint" className="text-xs text-muted-foreground">
          Ít nhất {PASSWORD_MIN_LENGTH} ký tự.
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="signup-confirm" className="text-sm font-medium">
          Nhập lại mật khẩu
        </label>
        <Input
          id="signup-confirm"
          type="password"
          name="confirm"
          autoComplete="new-password"
          required
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          disabled={pending}
        />
      </div>
      <Button
        type="submit"
        size="lg"
        className="w-full"
        disabled={pending || email.trim() === "" || password === "" || confirm === ""}
      >
        {pending ? "Đang tạo tài khoản…" : "Đăng ký"}
      </Button>
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <p className="text-sm text-muted-foreground">
        Đã có tài khoản?{" "}
        <Link href="/login" className="font-medium text-foreground underline underline-offset-2">
          Đăng nhập
        </Link>
      </p>
    </form>
  );
}
