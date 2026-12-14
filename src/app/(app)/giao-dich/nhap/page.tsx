import type { Metadata } from "next";
import { ChevronLeft } from "lucide-react";
import { getParam } from "@/contracts";
import { TextLink } from "@/components/common/text-link";
import { ImportWizard } from "@/components/import/import-wizard";
import { PageHeader } from "@/components/shell/page-header";
import type { PageSearchParams } from "@/lib/ui/page-context";
import { suggestImportCategories } from "@/server/actions/assistant";
import { abandonImport, commitImport, previewImport } from "@/server/actions/import";
import { createCategoryRule } from "@/server/actions/rules";
import { isAiEnabled } from "@/server/ai/provider";
import { getServerEnv } from "@/server/env";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { getFormOptions } from "@/server/queries/reference";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Nhập CSV" };

/** Nhập CSV dạng wizard (wave3-spec §2): chọn tệp → ánh xạ cột → kiểm tra → xác nhận. */
export default async function ImportPage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const [params, options] = await Promise.all([searchParams, getFormOptions()]);
  return (
    <div className="flex flex-col gap-5">
      <TextLink href="/giao-dich" className="self-start">
        <ChevronLeft aria-hidden="true" className="size-4" />
        Về Giao dịch
      </TextLink>
      <PageHeader title="Nhập CSV" showAdd={false} />
      <ImportWizard
        accounts={options.accounts}
        categories={options.categories}
        today={getToday()}
        initialAccountId={getParam(params, "account")}
        actions={{
          previewImport,
          commitImport,
          abandonImport,
          createRule: createCategoryRule,
          // UX #13: chỉ khi trợ lý AI bật mới có nút gợi ý danh mục bằng AI.
          ...(isAiEnabled(getServerEnv()) ? { suggestCategories: suggestImportCategories } : {}),
        }}
      />
    </div>
  );
}
