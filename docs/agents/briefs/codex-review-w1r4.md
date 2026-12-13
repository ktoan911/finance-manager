Codex thiết kế: rà ảnh Đợt 1 vòng 4, đổi đơn vị tiền và máy tính tiết kiệm

Chạy `git merge develop` (f3f25e5) trước. Chỉ sửa docs/design/**.
1. Đợt 1 vòng 4:
   - Kiểm lại UI-12 (gửi expectedSourceRemaining; CONFLICT thì bắt xác nhận lại), UI-13 và UI-15 trên các ảnh Đợt 1 đã chụp lại trong docs/screenshots/ (ảnh không có tiền tố w2-/w3-/currency-/savings-).
   - Thêm mục "Vòng 4" vào docs/design/review-w1-screenshots.md.
   - KẾT LUẬN rõ: "Đạt nghiệm thu giao diện Đợt 1" hoặc liệt kê mục còn chặn.
   - Lưu ý: UI-13 trên trang Dòng tiền Đợt 2 (forecast-chart riêng) vẫn đang được sửa, không tính vào Đợt 1.
2. Đơn vị tiền: rà ảnh currency-*-{desktop,mobile}.png so với currency-spec.md và copy-vi-currency.md. Ghi vào docs/design/review-currency-screenshots.md (CUR-1…).
3. Máy tính tiết kiệm: rà ảnh savings-*-{desktop,mobile}.png so với savings-spec.md, savings-rules.md và copy-vi-savings.md. Ghi vào docs/design/review-savings-screenshots.md (SAV-1…).
Mỗi phát hiện có mức độ và đề xuất sửa cụ thể; có mục Đạt. Commit rồi gửi worker_done kèm kết luận Đợt 1.
