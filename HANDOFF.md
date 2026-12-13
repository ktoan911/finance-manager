# HANDOFF · Frontend Đợt 2 (task_11411c098879)

Task: UI Đợt 2 theo docs/agents/briefs/w2-frontend.md (dòng tiền mở rộng, định kỳ, thẻ, khớp, mô phỏng, quỹ, phương pháp ngân sách, Kakeibo).

Đã xong (typecheck + lint xanh ở commit trước):
- Fixture `src/fixtures/ui-wave2.ts` (dùng domain/planning). Stub đúng tên server-surface: `src/server/queries/{recurring,matching,cards,goals,budget-methods,kakeibo}.ts`, `src/server/actions/{recurring,cards,goals,budget-methods,kakeibo,simulation}.ts`. Lệch: `simulatePurchase`, `previewBudgetTemplate`, `holdToGoal/releaseFromGoal` khi `dryRun` trả kết quả fixture (không ghi); `getBudgetMethodConfig` trả `{ configs, income }` (kiểu `BudgetMethodConfigListVM` định nghĩa trong stub).
- `/dong-tien` 3 tab (`?tab=du-bao|ke-hoach|dinh-ky`), `/dong-tien/mo-phong`, wrapper action `src/app/(app)/dong-tien/actions.ts`.
- Components: `cashflow/{cashflow-view,forecast-tab,forecast-chart,plan-tab,plan-sources,w2-ui}`, `recurring/*`, `matching/match-panel`, `simulation/*`, `cards/card-schedule-form.tsx` (mới viết, chưa typecheck).

Đang dở / chưa làm:
- `cards/card-view.tsx` + page `src/app/(app)/tai-khoan/[id]/the/page.tsx` (KPI kỳ sao kê, điều hướng `?ky=`, ghi trả thẻ qua `createTransfer`, khớp qua MatchPanel, liên kết kế hoạch sẵn có).
- Goals: `/quy-muc-tieu` (list, `?loc=da-luu-tru`), `/quy-muc-tieu/[id]` (detail, nạp/rút dryRun→xác nhận, sửa, lưu trữ).
- `/ngan-sach/phuong-phap` (chọn/kết hợp phương pháp, cấu hình, xem trước, giải xung đột, áp dụng có idempotencyKey) và `/ngan-sach/kakeibo`.
- Liên kết: bỏ `soon` của Quỹ mục tiêu trong `src/lib/ui/nav.ts`; link thẻ từ accounts-view; link Mẫu ngân sách/Kakeibo từ budget-view.
- E2E: `playwright.wave2.config.ts` cổng 3600/3601, DB riêng; `e2e/wave2-*.spec.ts` + ảnh `docs/screenshots/w2-*.png`.

Lệnh kiểm: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`, rồi e2e Đợt 2.
