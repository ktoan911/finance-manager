Codex kỹ sư: làm nốt D18 ở backend và cho màn tiết kiệm dùng ô tiền chung

## Vai trò
Bạn là kỹ sư (Codex thay Claude theo D21 vì Claude gần hết hạn mức). Theo đúng chuẩn của dự án.

## Đọc trước
docs/decisions.md (D3, D18, D21), docs/contracts.md, docs/design/currency-spec.md, copy-vi-currency.md, cùng code ở src/domain/money.ts, src/server/actions/settings.ts, src/server/repo/currency.ts, src/app/api/export/**, src/components/common/money*, src/hooks (useMoney/CurrencyProvider).

## Phạm vi sở hữu
- src/server/actions/settings.ts
- src/server/repo/{currency,settings}*
- src/server/queries/settings.ts
- src/contracts/{inputs,view-models}/settings*
- src/app/api/export/**
- src/domain/export/** (tên cột)
- src/server/actions/budget.ts (chỉ phần thông điệp lỗi)
- src/components/savings/** và src/app/(app)/tiet-kiem/** (chỉ phần ô nhập tiền)
- test liên quan
Không đụng các thư mục Đợt 2: cashflow, recurring, cards, matching, simulation, goals, budget-methods, kakeibo. Một worker khác đang sửa ở đó.

## Việc
1. Tên cột khi xuất CSV đi theo currency, ví dụ "Số tiền (VND)" thay cho "(JPY)" cố định.
2. Thông điệp lỗi có số tiền ở server (ví dụ CONFLICT của UI-12 trong advance/transfer) dùng formatMoney theo settings.currency, không dùng formatYen.
3. SettingsVM có lịch sử đổi đơn vị (currency_changes: thời điểm, kiểu, tỷ giá) để màn Cài đặt hiển thị.
4. changeCurrency với dryRun trả thêm vài ví dụ trước/sau lấy từ dữ liệu thật (tối đa 5 bản ghi tiêu biểu), để UI không phải tự tính. Đây là thay đổi hợp đồng dạng thêm vào; ghi vào docs/contracts.md.
5. Màn tiết kiệm: thay SavingsMoneyInput bằng MoneyInput chung, hoặc dùng useMoney() trong CurrencyProvider đã có trên develop. Giữ đúng nhãn "Lưu theo ¥ / ₫".
6. Test cho từng mục.

## Hoàn thành khi
lint, typecheck, pnpm test, pnpm test:acceptance và build xanh. Lệnh nặng chạy qua `flock /tmp/sotien-heavy.lock`. Commit trên nhánh, không merge, không push. Gửi worker_done kèm danh sách thay đổi hợp đồng.
