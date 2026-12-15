"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { RotateCcw } from "lucide-react";
import {
  isResetConfirmed,
  RESET_CONFIRM_PHRASE,
  type ResetAllDataInput,
  type ResetAllDataResult,
  type Result,
} from "@/contracts";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type ResetAllDataAction = (input: ResetAllDataInput) => Promise<Result<ResetAllDataResult>>;

/** Xóa phần nhớ của app trong trình duyệt (khóa đều bắt đầu bằng "so-tien:"). */
function clearBrowserMemory() {
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key?.startsWith("so-tien:")) keys.push(key);
      }
      for (const key of keys) storage.removeItem(key);
    } catch {
      // Trình duyệt chặn storage: bỏ qua.
    }
  }
}

/** D32: "Đặt lại về ban đầu", xóa toàn bộ dữ liệu, giữ tài khoản đăng nhập. */
export function ResetSection({ reset }: { reset: ResetAllDataAction }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmed = isResetConfirmed(phrase);

  async function confirm() {
    if (pending) return;
    if (!confirmed) {
      setError(`Gõ đúng "${RESET_CONFIRM_PHRASE}" để xác nhận.`);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await reset({ confirm: phrase });
      if (!result.ok) {
        setError(result.error.message);
        setPending(false);
        return;
      }
      clearBrowserMemory();
      router.replace(result.data.redirectTo);
      router.refresh();
    } catch {
      setError("Chưa đặt lại được. Thử lại nhé.");
      setPending(false);
    }
  }

  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-negative/40 bg-card p-4 lg:p-6"
      aria-labelledby="dat-lai"
    >
      <h2 id="dat-lai" className="type-block font-[650] lg:type-block-lg">
        Đặt lại về ban đầu
      </h2>
      <p className="text-sm text-muted-foreground">
        Xóa toàn bộ dữ liệu: giao dịch, tài khoản tiền, danh mục, ngân sách, quỹ mục tiêu, lịch định
        kỳ, vay nợ, nhật ký trợ lý và cài đặt. Sổ Tiền quay về màn thiết lập như lúc mới dùng. Tài
        khoản đăng nhập (email, mật khẩu, Google) vẫn giữ.
      </p>
      <p className="text-sm text-muted-foreground">
        Không hoàn tác được. Nên{" "}
        <Link
          href="/cai-dat/sao-luu"
          className="font-medium text-foreground underline underline-offset-2"
        >
          tải bản sao lưu
        </Link>{" "}
        trước.
      </p>
      <Button
        variant="destructive"
        className="self-start"
        onClick={() => {
          setPhrase("");
          setError(null);
          setOpen(true);
        }}
      >
        <RotateCcw aria-hidden="true" />
        Đặt lại về ban đầu…
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Xóa toàn bộ dữ liệu?"
        confirmLabel="Xóa hết và đặt lại"
        pendingLabel="Đang xóa…"
        pending={pending}
        destructive
        onConfirm={confirm}
        error={error}
      >
        <p>Mọi dữ liệu tài chính sẽ bị xóa vĩnh viễn. Thao tác này không hoàn tác được.</p>
        <label htmlFor="reset-confirm" className="font-medium">
          Gõ <strong>{RESET_CONFIRM_PHRASE}</strong> để xác nhận
        </label>
        <Input
          id="reset-confirm"
          value={phrase}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          onChange={(e) => {
            setPhrase(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && confirmed && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void confirm();
            }
          }}
          disabled={pending}
        />
      </ConfirmDialog>
    </section>
  );
}
