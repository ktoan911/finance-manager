# HANDOFF · Frontend Đợt 3 (task_fd955fbc6194) — tạm dừng vì hạn mức

**Task:** docs/agents/briefs/w3-frontend.md (đã merge develop 30d0425).

**Đã xong (typecheck sạch lúc dừng):**
- Fixture `src/fixtures/ui-wave3.ts`; stub server `src/server/queries/{reports,import,reconciliation,rules,sharing}.ts`, `src/server/actions/{import,reconciliation,rules,sharing,backup}.ts`, helper `src/server/wave3-stub-support.ts`. previewImport/previewRestore/testCategoryRules chạy domain thuần (không ghi DB); action ghi trả NOT_IMPLEMENTED.
- `/bao-cao` (components/reports/*, loading.tsx, error.tsx) — e2e `e2e/wave3-reports.spec.ts` xanh.
- `/giao-dich/nhap` (components/import/*) — e2e `e2e/wave3-import.spec.ts` xanh.
- `/tai-khoan/[id]/doi-soat` (components/reconciliation/reconciliation-view.tsx) — chưa có e2e.
- `playwright.w3.config.ts` (cổng 3700, E2E_PORT), `e2e/helpers/wave3.ts`, `e2e/fixtures/w3-sao-ke.csv`; next.config bodySizeLimit 8mb; nav bỏ "Sắp có" ở Báo cáo; PAGE_NAMES thêm /bao-cao, /nguoi.

**Đang dở:** `/nguoi` — đã có `components/sharing/people-view.tsx`, `sharing-labels.ts`; CHƯA có `transaction-sharing.tsx` (chi tiết giao dịch ?giao-dich=<id>: Chia tiền/Chi hộ dùng splitEvenly, Ghi hoàn tiền = createTransaction(refund)+linkRefund, Liên kết khoản nhận lại) và page `src/app/(app)/nguoi/page.tsx`.

**Còn lại:** `/cai-dat/quy-tac`, `/cai-dat/canh-bao` (+ AlertsBanner ở Tổng quan/Ngân sách), `/cai-dat/sao-luu` (link /api/backup, previewRestore → confirm), nút Nhập/Xuất CSV ở giao-dich/page.tsx (ExportCsv link `/api/export/transactions.csv`), link Đối soát ở accounts-view, link /nguoi trong dialog chi tiết transaction-list, link Cài đặt; e2e + ảnh `docs/screenshots/w3-*` cho mọi màn; lint.

**Kiểm lại:** `pnpm lint && pnpm typecheck && pnpm test && pnpm build`; `pnpm exec playwright test -c playwright.w3.config.ts`.
