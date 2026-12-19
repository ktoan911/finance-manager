import type { Metadata } from "next";
import { ChevronLeft } from "lucide-react";
import { BackupView } from "@/components/backup/backup-view";
import { IntegrityCard } from "@/components/backup/integrity-card";
import { TextLink } from "@/components/common/text-link";
import { PageHeader } from "@/components/shell/page-header";
import { confirmRestore, previewRestore } from "@/server/actions/backup";
import { requireOwner } from "@/server/auth/require-owner";
import { getDataIntegrity } from "@/server/queries/integrity";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sao lưu và khôi phục" };

export default async function BackupPage() {
  await requireOwner();
  const integrity = await getDataIntegrity();
  return (
    <div className="flex flex-col gap-5">
      <TextLink href="/cai-dat" className="self-start">
        <ChevronLeft aria-hidden="true" className="size-4" />
        Về Cài đặt
      </TextLink>
      <PageHeader title="Dữ liệu" description="Sao lưu và khôi phục" showAdd={false} />
      <BackupView actions={{ previewRestore, confirmRestore }} />
      <IntegrityCard report={integrity} />
    </div>
  );
}
