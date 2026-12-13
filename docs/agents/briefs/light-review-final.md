Kiểm định nhẹ cuối (D22): chỉ lỗi nghiệp vụ hoặc bảo mật mức HIGH trở lên

Bạn là agent kiểm định độc lập. Không sửa code tính năng. Chạy `git merge develop` trước.
Phạm vi (code mới từ sau các vòng kiểm định trước):
1. Máy tính tiết kiệm: src/domain/savings/**, src/server/*/savings*, src/db/savings-schema.ts, /tiet-kiem.
2. D18 đổi đơn vị JPY/VND: src/server/actions/settings.ts, src/server/repo/currency.ts, UI Cài đặt/Chào mừng, CurrencyProvider/useMoney.
3. D20 khớp kế hoạch một phần: src/server/repo/matching.ts, action matchPlannedItem.
4. UI-12 / CUR-1: chặn ghi khi dữ liệu đổi sau xem trước.
5. Lướt nhanh frontend Đợt 2/3 tìm lỗ hổng bảo mật phía client: props thừa, redirect, dữ liệu lộ.
Chỉ báo lỗi có thể làm sai tiền, mất dữ liệu, lộ dữ liệu hoặc truy cập trái phép. Bỏ qua style và lỗi low.
Mỗi lỗi có test tái hiện it.fails trong tests/review/final-*.test.ts.
Đầu ra: docs/reviews/final-light.md (FIN-1…). Giới hạn 60 phút. Commit rồi gửi worker_done.
