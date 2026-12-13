Sửa FIN-2, FIN-3, FIN-6 (HIGH) theo D20a: vòng đời phần còn lại khi khớp một phần

Phạm vi: src/server/repo/matching.ts, đường xóa và sửa giao dịch (src/server/repo/transactions* và các action liên quan, chỉ phần đụng liên kết khớp), contracts nếu cần, test.
Việc:
- Bỏ khớp rồi khớp lại thì kích hoạt hoặc cập nhật phần còn lại có sẵn.
- Xóa giao dịch đã khớp thì hủy phần còn lại và đưa kế hoạch gốc về planned.
- Sửa số tiền giao dịch đã khớp thì tính lại phần còn lại (đóng nếu giao dịch ≥ kế hoạch; giữ close nếu trước đó đã chọn close).
Tất cả trong cùng transaction. Test theo đúng ví dụ ¥6.800 / ¥5.000 / ¥1.800 trong báo cáo.
Lưu ý: một worker khác đang thêm moneyEpoch vào các input action. Bạn chỉ sửa logic repo; nếu cùng sửa một file action thì merge develop trước khi commit.

Quy trình D22: trong lúc làm chạy typecheck, lint và test của file sửa; cuối task chạy `flock /tmp/sotien-heavy.lock pnpm test` một lần. Đổi it.fails tương ứng trong tests/review/final-*.test.ts thành it. Chạy `git merge develop` (838a9d9) trước. Đọc docs/reviews/final-light.md và docs/decisions.md (D18, D20, D20a, D23). Commit trên nhánh, không merge, không push, rồi gửi worker_done.
