import { requireOwner } from "@/server/auth/require-owner";

export const dynamic = "force-dynamic";

// Placeholder: frontend thay bằng dashboard thật; mọi page tài chính phải gọi requireOwner().
export default async function Home() {
  const owner = await requireOwner();
  return <main>Sổ Tiền · {owner.email}</main>;
}
