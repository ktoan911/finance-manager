"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  PASSWORD_MIN_LENGTH,
  type PasswordStatusVM,
  type Result,
  type SetPasswordInput,
  type SetPasswordResult,
} from "@/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FormError } from "@/components/forms/field";
import { firstError, focusFirstInvalid, type FieldErrors } from "@/hooks/use-action-form";

export type SetPasswordAction = (input: SetPasswordInput) => Promise<Result<SetPasswordResult>>;

const section = "flex flex-col gap-4 rounded-xl border border-border bg-card p-4 lg:p-6";
const h2 = "type-block font-[650] lg:type-block-lg";

/** D8a: đặt hoặc đổi mật khẩu để đăng nhập bằng email + mật khẩu ngoài Google. */
export function PasswordSection({
  status,
  setPassword,
}: {
  status: PasswordStatusVM;
  setPassword: SetPasswordAction;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setFormError(null);
    setFieldErrors({});
    try {
      const result = await setPassword({
        ...(status.hasPassword ? { currentPassword: current } : {}),
        newPassword: next,
        confirmPassword: confirm,
      });
      if (!result.ok) {
        const errors = result.error.fieldErrors ?? {};
        setFieldErrors(errors);
        setFormError(Object.keys(errors).length > 0 ? null : result.error.message);
        focusFirstInvalid(formRef.current);
        return;
      }
      setCurrent("");
      setNext("");
      setConfirm("");
      toast.success(
        result.data.changed
          ? "Đã đổi mật khẩu. Các phiên đăng nhập khác đã bị đăng xuất."
          : "Đã đặt mật khẩu. Từ giờ có thể đăng nhập bằng email và mật khẩu.",
      );
      router.refresh();
    } catch {
      setFormError("Chưa lưu được mật khẩu. Thử lại nhé.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className={section} aria-labelledby="mat-khau">
      <div className="flex flex-col gap-1">
        <h2 id="mat-khau" className={h2}>
          Mật khẩu đăng nhập
        </h2>
        <p className="text-sm text-muted-foreground">
          {status.hasPassword
            ? `Đã bật đăng nhập bằng ${status.email} và mật khẩu.`
            : `Đặt mật khẩu để đăng nhập bằng ${status.email} mà không cần Google.`}
        </p>
      </div>
      <form ref={formRef} className="flex max-w-md flex-col gap-3" onSubmit={submit} noValidate>
        {/* Cho trình quản lý mật khẩu biết mật khẩu này thuộc email nào. */}
        <input
          type="email"
          name="username"
          autoComplete="username"
          value={status.email}
          readOnly
          hidden
        />
        {status.hasPassword ? (
          <Field label="Mật khẩu hiện tại" error={firstError(fieldErrors, "currentPassword")}>
            {(p) => (
              <Input
                {...p}
                type="password"
                autoComplete="current-password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
              />
            )}
          </Field>
        ) : null}
        <Field
          label={status.hasPassword ? "Mật khẩu mới" : "Mật khẩu"}
          hint={`Ít nhất ${PASSWORD_MIN_LENGTH} ký tự. Nên dùng cụm từ dài.`}
          error={firstError(fieldErrors, "newPassword")}
        >
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
          )}
        </Field>
        <Field label="Nhập lại mật khẩu" error={firstError(fieldErrors, "confirmPassword")}>
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          )}
        </Field>
        <FormError message={formError} />
        <Button type="submit" className="self-start" disabled={pending || next === ""}>
          {pending ? "Đang lưu…" : status.hasPassword ? "Đổi mật khẩu" : "Đặt mật khẩu"}
        </Button>
      </form>
    </section>
  );
}
