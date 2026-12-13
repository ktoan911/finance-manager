D18 cho các màn Đợt 2: chuyển sang useMoney/formatMoney, sửa UI-13 trên biểu đồ dự báo, thêm lối từ Quỹ mục tiêu sang máy tính tiết kiệm

Quy trình gọn D22. Chạy `git merge develop` trước.
Phạm vi:
- src/components/cashflow/{balance-chart-card,cashflow-view,forecast-chart,forecast-tab,planned-form,plan-tab,w2-ui}.tsx
- recurring/{occurrence-panel,recurring-form,recurring-tab}.tsx
- cards/card-view.tsx
- matching/{match-panel,transaction-match-panel}.tsx
- simulation/simulation-form.tsx
- goals/{goal-forms,goals-view}.tsx
- budget-methods/{budget-methods-view,method-config}.tsx
- kakeibo/kakeibo-view.tsx
- src/app/(app)/{dong-tien,quy-muc-tieu,ngan-sach/phuong-phap,ngan-sach/kakeibo,tai-khoan/[id]/the}/**
Việc:
1. Thay toàn bộ formatYen/parseYenInput/readYen/moneyError bằng useMoney() ở client và formatMoney(currency) ở server. Trục biểu đồ dùng lib/ui/money.axisMoney ("¥1.000.000" trên desktop, "36 nghìn ₫ / 1,2 triệu ₫" trên mobile), bỏ dạng '¥1.000k'.
2. UI-13 trên cashflow/forecast-chart.tsx: nhãn Ngày lương có nền card và vẽ sau đường chọn ngày, giống BalanceChart dùng chung.
3. Trang Quỹ mục tiêu (danh sách và chi tiết) thêm nút "Tính cách gửi tiết kiệm" dẫn tới /tiet-kiem/tinh-nguoc?quy=<id>.
4. Kiểm: `grep -rn "formatYen\|parseYenInput\|readYen" src/components src/app` chỉ còn lại wrapper hợp lệ. e2e currency kèm một màn Đợt 2 ở VND.
Commit rồi gửi worker_done.
