Codex kỹ sư: sửa CUR-1 (high) … CUR-6, SAV-1 … SAV-5, nối UI Cài đặt với lịch sử đổi đơn vị và ví dụ

## Vai trò
Kỹ sư (Codex, theo D21 vì cả hai tài khoản Claude đang gần hết hạn mức). Quy trình gọn theo D22: trong lúc làm chạy typecheck, lint và test của file sửa; cuối task chạy `flock /tmp/sotien-heavy.lock pnpm test` một lần, cùng e2e currency và savings. Không chụp lại ảnh.

## Đọc trước
- docs/design/review-currency-screenshots.md và review-savings-screenshots.md (đã merge vào develop 1500c5a; chạy `git merge develop` trước)
- docs/design/currency-spec.md, savings-spec.md, copy-vi-currency.md, copy-vi-savings.md
- docs/decisions.md D15a, D18, D22
- docs/contracts.md (SettingsVM.currencyChanges, ChangeCurrencyResult.examples, expectedSourceRemaining làm mẫu cho CUR-1)

## Phạm vi
- src/components/settings/**, src/app/(app)/cai-dat/**
- src/components/savings/**, src/app/(app)/tiet-kiem/**
- src/components/{overview,transactions}/** nếu CUR-4 hoặc CUR-5 nằm ở đó
- export-csv dialog
- src/server/actions/settings.ts và src/server/repo/currency.ts (cho CUR-1)
- src/server/{repo,queries,actions}/savings* và src/domain/savings/** (cho SAV-1)
Không đụng các thư mục Đợt 2 (cashflow, recurring, cards, matching, simulation, goals, budget-methods, kakeibo); một worker khác đang sửa ở đó.

## Việc
1. **CUR-1 (high):** confirm phải ghi đúng theo bản xem trước. dryRun trả thêm `previewFingerprint` (băm số bản ghi theo bảng và tổng tiền mỗi nhóm). confirm gửi lại fingerprint đó; nếu lệch thì trả CONFLICT kèm số mới, không ghi gì. UI hiện "Dữ liệu vừa thay đổi…" và yêu cầu xem trước lại. Thêm test.
2. **CUR-2 → CUR-6:** sửa theo báo cáo.
   - Hiện số kỳ đã chốt bị ảnh hưởng và lịch sử đổi đơn vị (dùng SettingsVM.currencyChanges).
   - Bảng ví dụ lấy từ ChangeCurrencyResult.examples.
   - Hộp thoại xuất CSV ghi đơn vị theo currency.
   - KPI VND không tràn trên mobile.
   - Nút tải backup không mở trang khác (tải trực tiếp).
3. **SAV-1 → SAV-5:** sửa theo báo cáo. SAV-1 cho phép chọn ngày góp hằng tháng riêng, không khóa vào ngày gửi ban đầu.
Commit trên nhánh, không merge, không push. Gửi worker_done kèm bảng CUR/SAV đã sửa.
