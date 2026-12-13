Sửa FIN-4 và FIN-5 (HIGH): máy tính tiết kiệm

Phạm vi: src/domain/savings/**, src/server/{repo,actions,queries}/savings*, src/components/savings/**.
Việc:
- FIN-4: khi autoFitTerm chọn một dòng kỳ hạn khác, phải áp đúng điều khoản của dòng đó (lãi suất, nhịp tính kép, trả lãi, hành vi đáo hạn, nơi nhận tiền), không dùng điều khoản của dòng ban đầu. Test bằng đúng ví dụ ¥1.000.000, kỳ 6 tháng lãi 10%/năm, đáo hạn về không kỳ hạn 0%, miễn thuế.
- FIN-5: khi lưu kịch bản, client gửi computedCurrency; server từ chối (CONFLICT) nếu khác đơn vị hiện tại. UI báo đơn vị vừa đổi và cho tính lại.
Lưu ý: worker FIN-A đang thêm moneyEpoch vào input action, kể cả tiết kiệm. Merge develop trước khi commit nếu có xung đột.

Quy trình D22: trong lúc làm chạy typecheck, lint và test của file sửa; cuối task chạy `flock /tmp/sotien-heavy.lock pnpm test` một lần. Đổi it.fails tương ứng trong tests/review/final-*.test.ts thành it. Chạy `git merge develop` (838a9d9) trước. Đọc docs/reviews/final-light.md và docs/decisions.md (D18, D20, D20a, D23). Commit trên nhánh, không merge, không push, rồi gửi worker_done.
