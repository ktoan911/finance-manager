# HANDOFF — task_e301e0619a24 (Backend Đợt 2 A), tạm dừng vì hạn mức

- Nhánh ktoan911/w1-foundation, đã merge develop 9ee8aec. Toàn bộ code đã commit, cây sạch.
- XONG (lint + typecheck + `pnpm test` 940 pass, test riêng tests/integration/wave2-planning.test.ts 21/21):
  - Định kỳ: src/server/repo/recurring{,-ops,-views}.ts, src/server/{actions,queries}/recurring.ts
  - Thẻ: src/server/repo/cards{,-views}.ts, src/server/{actions,queries}/cards.ts
  - Khớp: src/server/repo/matching.ts, src/server/queries/matching.ts
  - Mô phỏng: src/server/repo/simulation.ts, src/server/actions/simulation.ts
  - Seed: src/fixtures/seed-wave2.ts (gọi từ scripts/seed.ts); reset bảng Đợt 2/3: src/server/repo/reset-wave23.ts (+2 dòng trong reset.ts)
  - Domain: src/domain/cashflow/goal-reserve.ts + `goalReserve` trong computeAvailableUntilPayday (dòng "Tiền giữ cho quỹ").
- CHƯA LÀM (chờ điều phối báo bản sửa BE-1..8/BE-3 đã merge develop): mở rộng getCashflow
  (src/server/repo/views/cashflow.ts `cashflowCore`/`components`):
  1. truyền `goalReserve: computeGoalReserve(ds.movements, goal_spendings).total`; map line kind "goal_hold" → component "goal_hold";
  2. occurrence định kỳ chưa sinh trong tầm dự báo → PlannedFlow ảo (expandRecurrence, key chưa có trong recurring_occurrences);
  3. kế hoạch trả thẻ: ghi đè số tiền bằng outstanding tươi (computeCard) và thêm flow ảo cho kỳ còn nợ chưa có planned item.
- CHƯA CHẠY sau commit cuối: `pnpm test:acceptance`, `pnpm build` (bị ngắt giữa chừng).
- Kiểm lại: `pnpm lint && pnpm typecheck && pnpm test && pnpm test:acceptance && pnpm build`;
  `rm -f .data/dev.db && pnpm db:migrate && pnpm db:seed --reset && pnpm db:overview`.
- Ghi chú cho báo cáo: matching nằm ở src/server/repo/matching.ts (ngoài danh sách phạm vi); sửa nhỏ reset.ts (Đợt 1).
