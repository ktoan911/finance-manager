Thiết kế UI/UX và nội dung tiếng Việt cho Sổ Tiền (Đợt 1 chi tiết, Đợt 2–3 ở mức khung)

## Vai trò
Bạn là agent **thiết kế và sáng tạo** (thay vai ChatGPT trong đặc tả). Bạn không viết code ứng dụng. Kỹ sư Claude sẽ hiện thực hóa giao diện dựa trên tài liệu bạn trả về.

## Đọc trước
- `docs/spec/so-tien-spec.md`: đặc tả gốc, đặc biệt mục 2, 4, 5, 6.
- `docs/decisions.md`: quyết định kỹ thuật, đặc biệt D3 (định dạng tiền `¥36.000`, số âm `−¥4.000`), D4 (kỳ nửa mở, hiển thị "25/11–24/12"), D6 (các cột ngân sách), D7 (dòng tiền), D12.
- Tham khảo (chỉ lấy ý tưởng cấu trúc, không sao chép thương hiệu/màu/hình): Figma "Finaity – Personal Finance Dashboard" https://www.figma.com/community/file/1699564495019965862 và https://dribbble.com/shots/27854100-Finaity-personal-finance-dashboard. Nếu không mở được, dựa vào mô tả: sidebar gọn bên trái, header có bộ lọc thời gian, lưới thẻ KPI, biểu đồ chính lớn, danh sách gần đây. Sổ Tiền phải có chủ đề và component riêng.

## Phạm vi bạn sở hữu
Chỉ tạo/sửa file trong `docs/design/`. Không sửa file khác.

## Đầu ra (tất cả bằng tiếng Việt, trừ tên token/biến)
1. `docs/design/design-spec.md`
   - Sơ đồ thông tin (IA): sidebar desktop **Tổng quan, Giao dịch, Ngân sách, Dòng tiền, Quỹ mục tiêu, Báo cáo**, cộng thêm Tài khoản và Cài đặt (đặt ở đâu, vì sao). Điều hướng mobile: thanh dưới + nút **Thêm giao dịch** trong tầm ngón cái.
   - Mỗi màn hình Đợt 1 có wireframe ASCII cho desktop (1440px) và mobile (390px), thứ tự ưu tiên nội dung, và hành vi tương tác:
     Đăng nhập; Chào mừng/Thiết lập ban đầu (ngày lương, số dư đầu từng tài khoản, danh mục + chính sách phần dư); Tổng quan; Giao dịch (danh sách, bộ lọc ngày/tài khoản/danh mục, form thêm/sửa chi/thu/hoàn/điều chỉnh có tách dòng, form chuyển nội bộ có phí); Tài khoản; Ngân sách (bảng danh mục theo kỳ với đủ cột: hạn mức cơ bản, điều chỉnh/ngoại lệ, chuyển vào/ra, ứng/phải bù, đã chi, còn lại; hộp thoại chuyển giữa danh mục; hộp thoại ứng kỳ sau có cảnh báo kỳ nguồn thiếu; lịch sử phân bổ có nút đảo; chốt kỳ có danh sách thâm hụt; cờ "kỳ đã chốt có thay đổi cần xem lại"); Dòng tiền (ba chỉ số tách riêng: số dư hiện tại, số dư dự kiến theo ngày, còn tiêu được đến kỳ lương; bảng dòng cấu thành bấm xem được; biểu đồ dự báo có mốc đến hạn, ngày thấp nhất, ngày lương; danh sách khoản kế hoạch nhập tay); Cài đặt.
   - Tổng quan: con số chính **Còn tiêu được đến kỳ lương**, cạnh đó là **Số dư hiện tại** và **Đã chi trong kỳ**; tiếp theo là biểu đồ dòng tiền thực tế (nét liền)/dự báo (nét đứt), ngân sách theo danh mục, dòng nổi bật **Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000**, các khoản sắp đến hạn, chi theo danh mục so với kỳ trước.
   - Bộ lọc thời gian: cùng vị trí trên mọi màn hình, có **Kỳ lương / Tháng / Quý / Năm** (và Tuần ở Báo cáo), nút trước/sau, luôn hiện ngày bắt đầu–kết thúc. Mô tả cách drill-down: bấm số liệu → danh sách giao dịch đã lọc → quay lại vẫn giữ bộ lọc (trạng thái nằm trên URL).
   - Đợt 2 (Quỹ mục tiêu, hóa đơn định kỳ, mô phỏng "Nếu mua món này?", các mẫu phương pháp ngân sách) và Đợt 3 (Báo cáo so sánh, nhập CSV, sao lưu/khôi phục): chỉ cần khung bố cục và luồng chính, đủ để IA Đợt 1 không phải làm lại.
   - Trong Đợt 1, màn hình chưa triển khai hiện trạng thái "Sắp có" rõ ràng; ghi nội dung cho trạng thái đó.
2. `docs/design/tokens.css`: CSS custom properties cho light và dark, đặt tên tương thích shadcn/ui (`--background`, `--foreground`, `--card`, `--primary`, `--muted`, `--accent`, `--destructive`, `--border`, `--ring`, `--chart-1..5`, `--radius`...) cộng token ngữ nghĩa riêng (`--positive`, `--negative`, `--warning`, `--forecast`, `--over-budget`...). Dùng giá trị `oklch`. Kiểm độ tương phản chữ/nền đạt WCAG AA và ghi tỉ lệ trong comment.
3. `docs/design/typography-layout.md`: font hỗ trợ đầy đủ dấu tiếng Việt, có trên Google Fonts (dùng qua `next/font`), giải thích lựa chọn; thang cỡ chữ; số dùng `tabular-nums` và căn phải theo cột; lưới, khoảng cách, breakpoint, kích thước vùng chạm ≥ 44px; quy tắc focus ring và điều hướng bàn phím.
4. `docs/design/charts.md`: loại biểu đồ cho từng chỉ số; thực tế nét liền, dự báo nét đứt; chú giải; tooltip; bảng/danh sách thay thế để truy cập được; vượt ngân sách luôn có chữ + số, không chỉ dựa vào màu; màu chart theo token.
5. `docs/design/copy-vi.md`: toàn bộ microcopy, gồm nhãn điều hướng, nhãn KPI, chú thích giải thích công thức (ví dụ "Còn tiêu được = …"), label/placeholder/validation của form, nội dung các trạng thái: chưa có dữ liệu, đang tải, lỗi, kỳ thiếu dữ liệu, số âm/thiếu hụt (kèm ngày và khoản), xác nhận thao tác nhạy cảm (xóa giao dịch, đảo điều chỉnh, ứng làm kỳ sau thiếu, chốt kỳ), thông báo thành công. Giọng văn ngắn, thân thiện, rõ.
6. `docs/design/assets.md`: ánh xạ icon (tên icon `lucide-react`) cho điều hướng, loại tài khoản, loại giao dịch, danh mục mẫu. Illustration chỉ khi có ích (màn chào mừng): mô tả, hoặc cung cấp SVG đơn giản tự vẽ, lưu `docs/design/assets/*.svg`. Không dùng ảnh có bản quyền.

## Ràng buộc
- Chỉ dùng số liệu hư cấu (ví dụ của đặc tả: ngày lương 25, ăn ngoài ¥30.000/¥36.000, tiền nhà, siêu thị, tàu điện, PASMO, thẻ tín dụng). Không tên ngân hàng/cửa hàng có thật.
- Ứng dụng không có chatbot/LLM; đừng đề xuất tính năng AI.
- Dashboard ưu tiên số liệu, icon chức năng và khoảng trắng.

## Hoàn thành khi
- Đủ 6 đầu ra ở trên, nhất quán với `docs/decisions.md`.
- Commit vào nhánh của worktree bạn, message `docs(design): ...`. Không merge, không push.
- Báo `worker_done` kèm danh sách file, các quyết định thiết kế chính và câu hỏi mở (nếu có).
