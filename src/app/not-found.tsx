import Link from "next/link";
import { connection } from "next/server";

// Render động để Next gắn nonce CSP (trang tĩnh không nhận được nonce của proxy, SEC-9).
export default async function NotFound() {
  await connection();
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-3 p-4 text-center">
      <h1 className="text-xl font-semibold">Không tìm thấy trang</h1>
      <Link href="/" className="text-primary text-sm underline-offset-4 hover:underline">
        Về Sổ Tiền
      </Link>
    </main>
  );
}
