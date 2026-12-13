Nền móng Sổ Tiền: scaffold Next.js, schema Turso/Drizzle, hợp đồng dữ liệu, tiện ích tiền/ngày, fixture và stub

## Vai trò
Bạn là **kỹ sư Claude (nền móng)**. Đầu ra của bạn mở khóa ba worker chạy song song sau đó: backend (logic + DB thật), auth, frontend. Vì vậy hợp đồng phải rõ, ổn định và có kiểu chặt.

## Đọc trước (bắt buộc)
- `docs/spec/so-tien-spec.md`: đặc tả gốc.
- `docs/decisions.md`: D1–D12 là ràng buộc. Muốn lệch thì hỏi điều phối bằng `ask` trước.

## Môi trường
Node 24.24.0 và pnpm 12 đã cài ở `~/.local/bin`. Repo đang trống, ngoài `docs/`. Scaffold ngay tại gốc repo, không tạo thư mục con.

## Phạm vi sở hữu
Toàn bộ repo, trừ `docs/spec/`, `docs/decisions.md` và `docs/agents/` (chỉ đọc).

## Việc cần làm
1. **Scaffold** theo D1. Script trong `package.json`: `dev`, `build`, `start`, `lint`, `typecheck` (`tsc --noEmit`), `test` (vitest run), `test:watch`, `db:generate`, `db:migrate`, `db:seed`, `format`. Thêm `.nvmrc`, `engines`, `packageManager`. Pin version chính xác. `test:e2e` để worker frontend cài Playwright sau.
2. **Tailwind v4 + shadcn/ui**: khởi tạo, thêm các component nền: button, card, input, label, select, dialog, sheet, table, tabs, badge, dropdown-menu, popover, tooltip, skeleton, separator, sonner, checkbox, radio-group, textarea, alert, alert-dialog, scroll-area. Giữ theme mặc định; frontend sẽ áp token thiết kế sau.
3. **`src/domain/money.ts`**: kiểu `Yen`, kiểm tra phạm vi theo D3, `formatYen` (`¥36.000`, `−¥4.000`), `parseYenInput` (chấp nhận "36000", "36.000", "36,000", "¥36.000", chữ số full-width), phép chia nguyên có phần dư dồn vào phần tử cuối.
4. **`src/domain/dates/`** theo D4: `Clock` tiêm được, `todayInTokyo(clock)`, phép tính trên chuỗi `YYYY-MM-DD` (cộng ngày/tháng, so sánh, khoảng nửa mở), `paydayFor(year, month, payDay)` dời 29–31 về cuối tháng, `payPeriodContaining(date, payDay)`, `calendarMonthContaining`, `weekContaining` (thứ Hai), `quarterContaining`, `yearContaining`, `formatRangeVi` ("25/11–24/12"). Kèm unit test đầy đủ: cuối tháng (payDay 31 vào tháng 2 năm thường/nhuận, tháng 4), qua năm (25/12–24/01), ranh giới Tokyo (`2026-12-24T15:00:00Z` là 25/12 ở Tokyo; `14:59:59.999Z` vẫn là 24/12), nửa mở.
5. **`src/db/schema.ts`** (Drizzle, SQLite) cho toàn bộ dữ liệu MVP theo D4–D7: `settings` (một dòng: pay_day, budget_mode, reserve_amount, onboarding_completed…), `pay_schedule_history` (effective_from), `accounts`, `categories` (kind expense/income, group fixed/essential/flexible/one_off, rollover_policy, archived_at, sort_order), `transactions` (+ `idempotency_key` UNIQUE, `external_id`, `fee_of_transaction_id`, `deleted_at`, `merchant`, `note`), `transaction_splits`, `planned_items`, `budget_periods` (UNIQUE start), `budget_allocations` (UNIQUE period+category), `budget_movements` (theo D6, gồm UNIQUE cho rollover và reverses), `period_snapshots`, `period_review_flags`, và một bảng `goals` tối thiểu để FK `to_goal_id` có chỗ trỏ. Có CHECK cho amount > 0 và enum, có FK. Bảng auth KHÔNG nằm ở đây (worker auth thêm `src/db/auth-schema.ts`; cấu hình drizzle phải gom được nhiều file schema). Sinh migration đầu tiên vào `drizzle/`. Viết `src/db/client.ts` (server-only, đọc env, tạo libsql client) và `scripts/migrate.ts` (dùng migrator của drizzle/libsql).
6. **`src/server/env.ts`** theo D9, cùng `.env.example` và `.gitignore` (`.env*` trừ example, `.data/`, `test-results/`, `playwright-report/`).
7. **`src/contracts/`** (hợp đồng chung, phần quan trọng nhất):
   - `Result<T>` = `{ ok: true; data: T } | { ok: false; error: { code: ErrorCode; message: string; fieldErrors?: Record<string, string[]> } }`, cùng danh sách `ErrorCode` (UNAUTHORIZED, FORBIDDEN, VALIDATION, NOT_FOUND, CONFLICT, PERIOD_CLOSED, NOT_IMPLEMENTED, INTERNAL...). Các khoản trả kèm cảnh báo (ví dụ ứng làm kỳ nguồn âm) có trường `warnings`.
   - Zod schema đầu vào cho mọi mutation Đợt 1: thiết lập ban đầu/cài đặt; tài khoản (tạo/sửa/lưu trữ); danh mục (tạo/sửa/lưu trữ, chính sách phần dư); giao dịch (tạo/sửa/xóa mềm, có dòng tách); chuyển nội bộ có phí; khoản kế hoạch (tạo/sửa/hủy/khớp với giao dịch); đặt hạn mức cơ bản; chuyển ngân sách giữa danh mục; ứng kỳ tương lai; điều chỉnh; đảo movement; chốt kỳ. Mutation nào gửi lại được thì có `idempotencyKey`.
   - Type view-model cho mọi màn hình Đợt 1: `OverviewVM` (ba con số chính, đã chi trong kỳ, so với kỳ trước, chuỗi dòng tiền thực tế + dự báo, ngân sách theo danh mục, tóm tắt ứng "Bù kỳ sau ¥X · Kỳ sau còn ¥Y", khoản sắp đến hạn), `TransactionListVM` (+ filter, phân trang), `AccountsVM`, `BudgetPeriodVM` (các dòng danh mục đủ cột D6, quỹ chưa phân bổ, lịch sử movement, cảnh báo, cờ xem lại, trạng thái chốt), `CashflowVM` (các dòng cấu thành của availableUntilPayday, điểm dự báo cuối ngày, điểm thấp nhất, mốc), `SettingsVM`.
   - `TimeFilter` (`kind: 'payPeriod'|'month'|'quarter'|'year'|'week'|'custom'`, anchor/start/endExclusive), cùng hàm chuyển qua lại với URL search params.
8. **`src/server/auth/require-owner.ts`**: chữ ký cuối `requireOwner(): Promise<OwnerSession>`. Bản stub tạm trả owner giả khi `NODE_ENV !== 'production'` và ném lỗi khi ở production (worker auth sẽ thay).
9. **`src/server/queries/*.ts` và `src/server/actions/*.ts`**: chữ ký cuối, có kiểu, gọi `requireOwner()` đầu tiên. Query stub trả dữ liệu dựng từ fixture. Action stub validate bằng Zod rồi trả `ok` với dữ liệu giả hợp lý, đánh dấu `// TODO(backend)`. Worker backend sẽ thay phần thân, không đổi chữ ký.
10. **`src/fixtures/`**: `buildFixture(today)` xác định, toàn dữ liệu hư cấu theo D11, có sẵn ca bắt buộc (kỳ hiện tại A / kỳ kế B), quẹt thẻ + trả thẻ, nạp PASMO + đi tàu, lương ngày 25, tiền nhà, vài khoản kế hoạch. Dùng chung cho stub, seed (backend viết seed thật) và test.
11. Trang `/` tạm render vài số từ `OverviewVM` stub để chứng minh đường nối dữ liệu (frontend sẽ thay).
12. **CI** `.github/workflows/ci.yml`: install (frozen lockfile), lint, typecheck, test, build với env giả.
13. `README.md` (khung: yêu cầu, cài đặt, lệnh) và `docs/contracts.md` (hướng dẫn ngắn: dùng contract/query/action/fixture thế nào; quy tắc ai sở hữu gì theo D2).

## Ngoài phạm vi
Engine ngân sách, tính dòng tiền, repo DB thật, auth thật, UI thật, Playwright.

## Hoàn thành khi (chạy thật, dán kết quả vào báo cáo)
- Trên bản checkout sạch: `pnpm install --frozen-lockfile && pnpm lint && pnpm typecheck && pnpm test && pnpm build` đều qua.
- `pnpm db:migrate` tạo được `.data/dev.db` với đủ bảng (liệt kê bảng bằng một lệnh kiểm tra).
- Unit test tiền/ngày bao đủ các ca ở mục 3–4.
- Không có secret thật nào; `grep -rn "NEXT_PUBLIC_" src` không ra biến nhạy cảm.
- Commit theo từng bước hợp lý (Conventional Commits) trên nhánh worktree. Không merge, không push.
- `worker_done` kèm: cây thư mục chính, tóm tắt hợp đồng (tên file + type chính), lệnh đã chạy và kết quả, các quyết định nhỏ bạn tự chọn, rủi ro/câu hỏi mở.
