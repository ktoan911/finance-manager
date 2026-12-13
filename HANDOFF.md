# HANDOFF task_1447b2f71118 (backend Đợt 3 A, vòng 3)
Task: getAlerts chỉ đọc + dismissAlert/restoreAlert; cảnh báo scope `cashflow` (số dư thấp nhất dự kiến); seed-wave3.
Đã xong: contract (enums/rules.ts), migration drizzle/0008_alert_cashflow_scope.sql (+ snapshot/journal; điều phối gom lại số thứ tự),
src/server/repo/alerts.ts (computeAlerts thuần, dismiss/restoreAlertWrite), actions/rules.ts (dismissAlert, restoreAlert), queries/rules.ts,
src/fixtures/seed-wave3.ts + scripts/seed.ts (đã thử db:seed --reset 2 lần OK), docs/wave23-server-surface.md, tests mới.
Trạng thái kiểm: lint, typecheck, test:acceptance (56/56), build đều xanh; pnpm test còn 1 test đỏ do số đếm export.
Đang dở: tests/integration/import-backend.test.ts dòng "expect(actions.length).toBe(4 + 8 + 1)" → đổi thành 4 + 10 + 1 (có thể đã sửa bằng sed, kiểm lại).
Bước tiếp: sửa dòng trên nếu chưa, chạy `pnpm lint && pnpm typecheck && pnpm test`, rồi worker_done (nêu migration 0008 đánh số tạm, UNIQUE reconciliations vẫn khóa tự nhiên).
