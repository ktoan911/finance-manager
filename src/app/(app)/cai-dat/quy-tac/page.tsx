import type { Metadata } from "next";
import { ChevronLeft } from "lucide-react";
import { TextLink } from "@/components/common/text-link";
import { RulesView } from "@/components/rules/rules-view";
import { RulesAlertsTabs } from "@/components/rules/settings-tabs";
import { PageHeader } from "@/components/shell/page-header";
import {
  createCategoryRule,
  deleteCategoryRule,
  reorderCategoryRules,
  testCategoryRules,
  updateCategoryRule,
} from "@/server/actions/rules";
import { requireOwner } from "@/server/auth/require-owner";
import { getFormOptions } from "@/server/queries/reference";
import { getCategoryRules } from "@/server/queries/rules";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Quy tắc gợi ý" };

export default async function RulesPage() {
  await requireOwner();
  const [rules, options] = await Promise.all([getCategoryRules(), getFormOptions()]);
  return (
    <div className="flex flex-col gap-5">
      <TextLink href="/cai-dat" className="self-start">
        <ChevronLeft aria-hidden="true" className="size-4" />
        Về Cài đặt
      </TextLink>
      <PageHeader title="Danh mục và cảnh báo" showAdd={false} />
      <RulesAlertsTabs current="rules" />
      <RulesView
        rules={rules}
        categories={options.categories}
        accounts={options.accounts}
        actions={{
          createCategoryRule,
          updateCategoryRule,
          deleteCategoryRule,
          reorderCategoryRules,
          testCategoryRules,
        }}
      />
    </div>
  );
}
