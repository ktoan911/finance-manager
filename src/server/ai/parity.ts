import type { ProposalKind } from "@/contracts/assistant";
import type { OpenFormName } from "./open-form";

/**
 * Nguyên tắc dự án (memory `ai-parity-goal`, UX #14): AI làm được mọi việc người dùng làm trong app.
 * Mỗi server action ghi của người dùng (`src/server/actions/*.ts`, trừ `assistant.ts`) phải có một
 * đường AI: đề xuất kèm Xác nhận (`propose`), công cụ đọc (`read`, cho action chỉ tính toán), thẻ
 * "Mở form điền sẵn" (`form`), hoặc nằm trong danh sách loại trừ có lý do. Test
 * `tests/ai/parity.test.ts` đọc mã nguồn các action và bắt buộc bảng này đầy đủ: thêm action mới
 * mà quên đường AI thì test đỏ.
 */
export type ActionCoverage =
  | { via: "propose"; kind: ProposalKind }
  | { via: "read"; tool: string }
  | { via: "form"; form: OpenFormName }
  | { via: "excluded"; reason: string };

/**
 * D33: máy tính lãi D15 đã bỏ khỏi giao diện theo yêu cầu chủ dự án (mục Tiết kiệm chỉ còn Tổng
 * tiết kiệm và sổ gửi). Action cũ giữ lại để dữ liệu/sao lưu cũ vẫn đọc được, nhưng không còn đường
 * nào dẫn tới nên AI cũng không dùng.
 */
const CALCULATOR_REMOVED: ActionCoverage = {
  via: "excluded",
  reason: "Máy tính lãi đã bỏ khỏi giao diện (D33); dùng sổ gửi ở trang Tiết kiệm",
};
const P = (kind: ProposalKind): ActionCoverage => ({ via: "propose", kind });
const F = (form: OpenFormName): ActionCoverage => ({ via: "form", form });

/** Khóa: `<tên file không đuôi>.<tên hàm>`. */
export const ACTION_COVERAGE: Record<string, ActionCoverage> = {
  // Giao dịch
  "transactions.createTransaction": P("createTransaction"),
  "transactions.updateTransaction": P("updateTransaction"),
  "transactions.createTransfer": P("createTransfer"),
  "transactions.updateTransfer": P("updateTransfer"),
  "transactions.deleteTransaction": P("deleteTransaction"),
  // D30 · UX #28: nút Hoàn tác 8 giây sau khi xóa. Với trợ lý, hoàn tác một lần xóa = ghi lại
  // giao dịch cùng dữ liệu (thẻ thêm giao dịch, người dùng xác nhận).
  "transaction-undo.restoreDeletedTransaction": P("createTransaction"),
  // Danh mục
  "categories.createCategory": P("createCategory"),
  "categories.updateCategory": P("updateCategory"),
  "categories.archiveCategory": P("archiveCategory"),
  // D48: đổi nhóm nhiều danh mục một lần; với trợ lý là các thẻ sửa danh mục (đổi nhóm chi tiêu).
  "categories.setSpendingGroups": P("updateCategory"),
  // D51: công tắc tính năng tự động và đánh dấu đã đối soát nhanh là thao tác giao diện, không đổi
  // số liệu sổ; phần ghi tiền (điều chỉnh số dư) đi qua createTransaction mà trợ lý đã có.
  "automation.updateAutomationSettings": {
    via: "excluded",
    reason: "Công tắc thông báo/nhắc ở Cài đặt → Tự động, không đổi số liệu sổ",
  },
  "automation.markQuickCheckDone": {
    via: "excluded",
    reason: "Chỉ ẩn thẻ đối soát nhanh 7 ngày; điều chỉnh số dư đi qua createTransaction",
  },
  // Ngân sách
  "budget.setupBudgetPeriod": F("budget"),
  "budget.setBaseAllocations": P("setBaseAllocations"),
  "budget.transferBudget": P("transferBudget"),
  "budget.advanceBudget": P("advanceBudget"),
  "budget.adjustBudget": P("adjustBudget"),
  "budget.reverseMovement": P("reverseMovement"),
  "budget.closePeriod": P("closePeriod"),
  "budget.resolveReviewFlag": F("budget"),
  "budget-methods.saveBudgetMethodConfig": F("budget_method"),
  "budget-methods.previewBudgetTemplate": F("budget_method"),
  "budget-methods.applyBudgetTemplate": F("budget_method"),
  "kakeibo.saveReflection": F("kakeibo"),
  // Tư vấn (D25)
  "advisor.planAllocation": { via: "read", tool: "get_advice" },
  "advisor.applyAllocationPlan": P("applyAllocationPlan"),
  "advisor.regenerateMonthlyReview": F("review"),
  "advisor.dismissMonthlyReview": F("review"),
  "advisor.savePeriodPlan": P("savePeriodPlan"),
  "advisor.undoAdvisorAction": P("undoAdvisorAction"),
  "advisor.updateAdvisorSettings": P("updateAdvisorSettings"),
  "advisor.runAdvisorAutomation": {
    via: "excluded",
    reason:
      "Việc nội bộ tự chạy khi mở app (tự phân bổ sau 3 ngày, nạp quỹ khi có tiền) do bộ tính tất định " +
      "quyết; AI không kích hoạt mà đọc kết quả qua lookup ai_log và hoàn tác bằng undo_ai",
  },
  // Vay & nợ (D27)
  "loans.createLoan": P("createLoan"),
  "loans.recordLoanPayment": P("recordLoanPayment"),
  "loans.settleLoan": P("settleLoan"),
  "loans.updateLoan": P("updateLoan"),
  "loans.archiveLoan": P("archiveLoan"),
  "loans.writeOffLoan": P("writeOffLoan"),
  "loans.deleteLoan": P("deleteLoan"),
  "loans.restoreLoan": P("restoreLoan"),
  "advisor.ensureMonthlyReview": {
    via: "excluded",
    reason: "Tự chạy khi mở app ở kỳ mới, không phải thao tác của người dùng",
  },
  // Hũ (D29)
  "jars.listJars": { via: "read", tool: "lookup" },
  "jars.transferBetweenJars": P("transferBetweenJars"),
  "jars.undoJarTransfer": P("undoJarTransfer"),
  // Quỹ mục tiêu
  "goals.createGoal": P("createGoal"),
  "goals.updateGoal": P("updateGoal"),
  "goals.archiveGoal": P("archiveGoal"),
  "goals.holdToGoal": P("holdToGoal"),
  "goals.releaseFromGoal": P("releaseFromGoal"),
  "goals.linkGoalSpending": F("goal"),
  "goals.unlinkGoalSpending": F("goal"),
  // Định kỳ
  "recurring.createRecurringRule": P("createRecurringRule"),
  "recurring.updateRecurringSeries": F("cashflow"),
  "recurring.modifyOccurrence": P("modifyOccurrence"),
  "recurring.skipOccurrence": P("skipOccurrence"),
  "recurring.restoreOccurrence": F("cashflow"),
  "recurring.pauseRecurringRule": P("pauseRecurringRule"),
  "recurring.resumeRecurringRule": P("resumeRecurringRule"),
  "recurring.endRecurringRule": P("endRecurringRule"),
  // D54: tự ghi khi đến hạn, "Đã trả", đổi giá từ lần tới — mở tab Định kỳ.
  "recurring.setRecurringAutoRecord": F("cashflow"),
  "recurring.recordRecurringOccurrence": F("cashflow"),
  "recurring.changeRecurringAmount": F("cashflow"),
  // Kế hoạch dòng tiền
  "planned.createPlannedItem": P("createPlannedItem"),
  "planned.updatePlannedItem": P("updatePlannedItem"),
  "planned.cancelPlannedItem": P("cancelPlannedItem"),
  "planned.matchPlannedItem": P("matchPlannedItem"),
  "planned.unmatchPlannedItem": F("cashflow"),
  "simulation.simulatePurchase": F("simulate"),
  "simulation.savePlannedPurchase": F("simulate"),
  // Chia tiền
  "sharing.createPerson": F("people"),
  "sharing.archivePerson": F("people"),
  "sharing.upsertCostShare": P("upsertCostShare"),
  "sharing.deleteCostShare": F("people"),
  "sharing.linkReimbursement": F("people"),
  "sharing.unlinkReimbursement": F("people"),
  "sharing.linkRefund": F("transactions"),
  "sharing.unlinkRefund": F("transactions"),
  // Tài khoản, thẻ, đối soát, nhập CSV
  "accounts.createAccount": F("account"),
  "accounts.updateAccount": F("account"),
  "accounts.archiveAccount": F("account"),
  "cards.setCardSchedule": F("card"),
  "cards.overrideStatementDueDate": F("card"),
  "cards.setManualPaymentAllocations": F("card"),
  "cards.linkStatementPlannedItem": F("card"),
  "reconciliation.saveReconciliation": F("reconcile"),
  "import.previewImport": F("import"),
  "import.commitImport": F("import"),
  "import.saveImportProfile": F("import"),
  "import.abandonImport": F("import"),
  // Quy tắc và cảnh báo
  "rules.createCategoryRule": F("rules"),
  "rules.updateCategoryRule": F("rules"),
  "rules.deleteCategoryRule": F("rules"),
  "rules.reorderCategoryRules": F("rules"),
  "rules.testCategoryRules": F("rules"),
  "rules.createAlertThreshold": F("alerts"),
  "rules.updateAlertThreshold": F("alerts"),
  "rules.deleteAlertThreshold": F("alerts"),
  "rules.dismissAlert": F("alerts"),
  "rules.restoreAlert": F("alerts"),
  // Tiết kiệm
  "savings.calculateSavings": CALCULATOR_REMOVED,
  "savings.solveSavings": CALCULATOR_REMOVED,
  "savings.upsertSavingsRateTable": CALCULATOR_REMOVED,
  "savings.deleteSavingsRateTable": CALCULATOR_REMOVED,
  "savings.saveSavingsScenario": CALCULATOR_REMOVED,
  "savings.deleteSavingsScenario": CALCULATOR_REMOVED,
  "savings.createSavingsReminder": CALCULATOR_REMOVED,
  "savings.deleteSavingsReminder": CALCULATOR_REMOVED,
  // D33: Tổng tiết kiệm và sổ gửi (trích trong app).
  "savings-pool.openSavingsBook": F("savings_book"),
  "savings-pool.closeSavingsBook": F("savings_book"),
  "savings-pool.deleteSavingsBook": F("savings_book"),
  "savings-pool.adjustSavings": F("savings_book"),
  "savings-pool.linkSavingsAdjustment": F("savings_book"),
  // D53: kỳ hạn + lãi rút trước hạn của sổ: form trang Tiết kiệm.
  "savings-pool.setSavingsBookTerms": F("savings_book"),
  "savings-pool.renewSavingsBook": F("savings_book"),
  "savings-pool.emergencyWithdraw": F("savings_book"),
  // Cài đặt
  "settings.updateSettings": P("updateSettings"),
  "settings.completeOnboarding": {
    via: "excluded",
    reason: "Chỉ chạy một lần ở bước thiết lập ban đầu, trước khi có trợ lý",
  },
  "settings.changeCurrency": {
    via: "excluded",
    reason: "Đổi đơn vị tiền cần xem trước và sao lưu; AI chỉ hướng dẫn, dẫn tới form",
  },
  // Không cho AI ghi (D8): chỉ hướng dẫn và dẫn link.
  "backup.previewRestore": {
    via: "excluded",
    reason: "Khôi phục ghi đè toàn bộ dữ liệu; AI chỉ dẫn tới trang Sao lưu",
  },
  "backup.confirmRestore": {
    via: "excluded",
    reason: "Khôi phục ghi đè toàn bộ dữ liệu; AI chỉ dẫn tới trang Sao lưu",
  },
  "password.setOwnerPassword": {
    via: "excluded",
    reason: "Mật khẩu đăng nhập (D8): AI không bao giờ đặt hay đổi",
  },
  "preferences.setPreference": {
    via: "excluded",
    reason: "Tùy chọn giao diện (D34) app tự lưu khi bấm, không phải thao tác dữ liệu",
  },
  // D36: nhận xét định kỳ bản thân là việc AI chạy nền; trợ lý tự phân tích được qua get_advice.
  "insights.catchUpInsights": {
    via: "excluded",
    reason: "Việc tự động nội bộ: tạo bù nhận xét AI định kỳ khi mở trang Thông báo (D36)",
  },
  "insights.generateInsightNow": {
    via: "excluded",
    reason: "Nút tạo nhận xét AI định kỳ (D36); trong chat trợ lý tự phân tích qua get_advice",
  },
  "insights.markInsightsRead": {
    via: "excluded",
    reason: "Trạng thái đã đọc của thông báo (D36), app tự đánh dấu khi mở trang",
  },
  // D38: báo về điện thoại là thiết lập của thiết bị (trình duyệt phải tự đăng ký).
  "push.subscribePush": {
    via: "excluded",
    reason: "Đăng ký báo về điện thoại phải làm trên chính trình duyệt của máy đó (D38)",
  },
  "push.unsubscribePush": {
    via: "excluded",
    reason: "Hủy báo về điện thoại phải làm trên chính trình duyệt của máy đó (D38)",
  },
  "push.sendTestPush": {
    via: "excluded",
    reason: "Gửi tin thử tới máy vừa bật báo về điện thoại (D38)",
  },
  // D38: công cụ — tính từ giao dịch; người dùng chỉnh trên trang tương ứng.
  "tools.addSubscriptionToRecurring": {
    via: "excluded",
    reason: "Nút trên trang サブスク, điền sẵn từ khoản tự phát hiện (D54)",
  },
  "tools.dismissSubscription": {
    via: "excluded",
    reason: "Đánh dấu một khoản không phải サブスク, chỉ ảnh hưởng hiển thị (D38)",
  },
  "tools.updateRemittanceSettings": {
    via: "excluded",
    reason: "Cài đặt trang Gửi về nhà (danh mục, ngưỡng báo tỷ giá) (D38)",
  },
  "tools.refreshFxRate": {
    via: "excluded",
    reason: "Việc tự động nội bộ: lấy tỷ giá khi mở trang Gửi về nhà (D38)",
  },
  "tools.backfillFxHistory": {
    via: "excluded",
    reason: "Việc tự động nội bộ: tải bù tỷ giá 6 tháng cho gợi ý gửi về nhà (D52)",
  },
  "tools.evaluateRemitSend": {
    via: "excluded",
    reason: "Bước đánh giá trong quy trình Gửi tiền về nhà (chỉ đọc + AI diễn giải) (D53)",
  },
  "tools.recordRemitDetails": {
    via: "excluded",
    reason: "Ghi dịch vụ + số ₫ nhận của một lần gửi trên trang Gửi về nhà (D55)",
  },
  "tools.deletePayslip": {
    via: "excluded",
    reason: "Phiếu lương chỉ để tham khảo, quản lý trên trang Phiếu lương (D59)",
  },
  "tools.readPayslip": {
    via: "excluded",
    reason: "Đọc ảnh phiếu lương trên trang Phiếu lương, không ghi vào sổ (D59)",
  },
  "tools.savePayslip": {
    via: "excluded",
    reason: "Lưu số phiếu lương để so tham khảo, không phải giao dịch (D59)",
  },
  "tools.updatePayslipBaseline": {
    via: "excluded",
    reason: "Mức chuẩn để so phiếu lương, chỉnh trên trang Phiếu lương (D59)",
  },
  "tools.recordRemittance": {
    via: "excluded",
    reason:
      "Ghi lần gửi đã chuyển ngoài app trên trang Gửi về nhà (số ₫ thật, người nhận, phí) (D58)",
  },
  "tools.saveReturnPlan": {
    via: "excluded",
    reason: "Trang Kế hoạch về nước, người dùng tự nhập ngày về và hưu trí (D56)",
  },
  "tools.toggleReturnChecklistItem": {
    via: "excluded",
    reason: "Đánh dấu việc trước khi về trên trang Kế hoạch về nước (D56)",
  },
  "tools.sendRemittance": {
    via: "excluded",
    reason: "Quy trình Gửi tiền về nhà nhiều bước, người dùng tự đọc và quyết định cuối (D53)",
  },
  // D52: trợ lý đọc cùng bộ tính qua lookup what="remit".
  "tools.explainRemittance": { via: "read", tool: "lookup" },
  "tools.createChallenge": {
    via: "excluded",
    reason: "Thử thách không chi tiêu là việc người dùng tự cam kết trên trang Thử thách (D38)",
  },
  "tools.endChallenge": {
    via: "excluded",
    reason: "Dừng thử thách không chi tiêu trên trang Thử thách (D38)",
  },
  "tools.deleteChallenge": {
    via: "excluded",
    reason: "Xóa thử thách không chi tiêu trên trang Thử thách (D38)",
  },
  // D39: trang Nhận lương (trình hỏi đáp nhiều bước); trong chat trợ lý lập phương án qua get_advice.
  "payday.paydaySweep": {
    via: "excluded",
    reason: "Bước dồn tiền của trang Nhận lương, người dùng xem trước rồi bấm (D39)",
  },
  "payday.planPayday": {
    via: "excluded",
    reason: "Tính phương án của trang Nhận lương (chỉ đọc); trợ lý dùng get_advice (D39)",
  },
  "payday.explainPaydayPlan": {
    via: "excluded",
    reason: "AI giải thích phương án ngay trên trang Nhận lương (D39)",
  },
  "payday.applyPayday": {
    via: "excluded",
    reason: "Áp dụng phương án Nhận lương sau khi người dùng sửa số trong bảng (D39)",
  },
  "savings-pool.previewSavingsEffect": {
    via: "excluded",
    reason: "Xem trước Tiết kiệm tự do trong hộp thoại sửa hạn mức, chỉ đọc (D39)",
  },
  "reset.resetAllData": {
    via: "excluded",
    reason:
      "Xóa toàn bộ dữ liệu, không hoàn tác được (D32): chỉ người dùng tự làm ở Cài đặt, AI chỉ dẫn tới đó",
  },
};
