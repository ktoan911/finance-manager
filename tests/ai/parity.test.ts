import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROPOSAL_KINDS } from "@/contracts/assistant";
import { ALL_TOOLS } from "@/server/ai/assistant";
import { OPEN_FORM_NAMES } from "@/server/ai/open-form";
import { ACTION_COVERAGE } from "@/server/ai/parity";
import type { WriteTool } from "@/server/ai/tool-types";

/**
 * Nguyên tắc dự án (memory `ai-parity-goal`, UX #14): mỗi action ghi của người dùng phải có đường
 * AI hoặc nằm trong danh sách loại trừ có lý do. Thêm action mới mà chưa khai báo ở
 * `src/server/ai/parity.ts` thì test này đỏ.
 */
const ACTIONS_DIR = join(process.cwd(), "src/server/actions");

function userActions(): string[] {
  return readdirSync(ACTIONS_DIR)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "assistant.ts")
    .flatMap((file) => {
      const src = readFileSync(join(ACTIONS_DIR, file), "utf8");
      const base = file.replace(/\.ts$/, "");
      return [...src.matchAll(/^export async function (\w+)/gm)].map((m) => `${base}.${m[1]}`);
    })
    .sort();
}

describe("UX #14: AI làm được mọi việc người dùng làm (parity)", () => {
  it("mỗi server action của người dùng có đường AI hoặc lý do loại trừ", () => {
    const missing = userActions().filter((a) => !(a in ACTION_COVERAGE));
    expect(missing, `Thiếu đường AI cho: ${missing.join(", ")}`).toEqual([]);
    // Không khai báo action đã bị xóa.
    const stale = Object.keys(ACTION_COVERAGE).filter((a) => !userActions().includes(a));
    expect(stale).toEqual([]);
  });

  it("đường propose có công cụ ghi thật; đường form có form thật; read có công cụ đọc", () => {
    const writeKinds = new Set(
      ALL_TOOLS.filter((t): t is WriteTool => t.kind === "write").flatMap((t) =>
        Object.values(t.actions).map((a) => a.proposalKind),
      ),
    );
    const readNames = new Set(ALL_TOOLS.filter((t) => t.kind === "read").map((t) => t.name));
    for (const [action, c] of Object.entries(ACTION_COVERAGE)) {
      if (c.via === "propose") expect(writeKinds.has(c.kind), action).toBe(true);
      if (c.via === "form") expect(OPEN_FORM_NAMES, action).toContain(c.form);
      if (c.via === "read") expect(readNames.has(c.tool), action).toBe(true);
      if (c.via === "excluded") expect(c.reason.length, action).toBeGreaterThan(10);
    }
    // Mọi ProposalKind đều được dùng bởi một action của người dùng.
    for (const kind of PROPOSAL_KINDS) expect(writeKinds.has(kind), kind).toBe(true);
  });

  it("chỉ loại trừ đúng các nhóm đã thống nhất (sao lưu, khôi phục, mật khẩu, đổi đơn vị, đặt lại dữ liệu, việc tự động nội bộ, máy tính lãi đã bỏ, tùy chọn giao diện, thông báo AI định kỳ, báo về điện thoại, công cụ, công tắc tự động)", () => {
    const excluded = Object.entries(ACTION_COVERAGE)
      .filter(([, c]) => c.via === "excluded")
      .map(([a]) => a)
      .sort();
    expect(excluded).toEqual([
      "advisor.ensureMonthlyReview",
      "advisor.runAdvisorAutomation",
      // D51: công tắc tự động và "đã đối soát nhanh" (không đổi số liệu sổ).
      "automation.markQuickCheckDone",
      "automation.updateAutomationSettings",
      "backup.confirmRestore",
      "backup.previewRestore",
      "insights.catchUpInsights",
      "insights.generateInsightNow",
      "insights.markInsightsRead",
      "password.setOwnerPassword",
      "payday.applyPayday",
      "payday.explainPaydayPlan",
      "payday.paydaySweep",
      "payday.planPayday",
      "preferences.setPreference",
      "push.sendTestPush",
      "push.subscribePush",
      "push.unsubscribePush",
      "reset.resetAllData",
      "savings-pool.previewSavingsEffect",
      "savings.calculateSavings",
      "savings.createSavingsReminder",
      "savings.deleteSavingsRateTable",
      "savings.deleteSavingsReminder",
      "savings.deleteSavingsScenario",
      "savings.saveSavingsScenario",
      "savings.solveSavings",
      "savings.upsertSavingsRateTable",
      "settings.changeCurrency",
      "settings.completeOnboarding",
      "tools.addSubscriptionToRecurring",
      "tools.backfillFxHistory",
      "tools.createChallenge",
      "tools.deleteChallenge",
      "tools.deletePayslip",
      "tools.dismissSubscription",
      "tools.endChallenge",
      "tools.evaluateRemitSend",
      "tools.readPayslip",
      "tools.recordRemitDetails",
      "tools.recordRemittance",
      "tools.refreshFxRate",
      "tools.savePayslip",
      "tools.saveReturnPlan",
      "tools.sendRemittance",
      "tools.toggleReturnChecklistItem",
      "tools.updatePayslipBaseline",
      "tools.updateRemittanceSettings",
    ]);
  });
});
