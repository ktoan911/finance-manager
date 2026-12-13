import Link from "next/link";
import { BookOpen } from "lucide-react";
import { SkipLink } from "@/components/shell/skip-link";
import { requireOwner } from "@/server/auth/require-owner";

export const dynamic = "force-dynamic";

/** Vỏ tối giản cho thiết lập ban đầu: không có thanh dưới hay nút thêm (design-spec). */
export default async function SetupLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  return (
    <>
      <SkipLink />
      <header className="mx-auto flex w-full max-w-[880px] items-center px-4 pt-5 md:px-6">
        <Link href="/" className="flex min-h-11 items-center gap-2 text-lg font-bold">
          <BookOpen aria-hidden="true" className="size-6 text-primary" />
          Sổ Tiền
        </Link>
      </header>
      <main
        id="noi-dung"
        tabIndex={-1}
        className="mx-auto w-full max-w-[880px] px-4 py-6 outline-none md:px-6"
      >
        {children}
      </main>
    </>
  );
}
