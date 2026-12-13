Đợt 2 (sớm): domain thuần lập kế hoạch — lặp lịch, kỳ sao kê thẻ, phương pháp ngân sách, mô phỏng mua

## Vai trò
Kỹ sư Claude. Bạn viết **hàm thuần, không IO** cho Đợt 2, chạy song song khi backend Đợt 1 còn đang làm. Backend sẽ nối các hàm này với DB ở bước sau.

## Đọc trước
`docs/spec/so-tien-spec.md` mục 4 và 6 (Đợt 2); `docs/decisions.md` (D3, D4, D5, D6, D6a, D7, D13); `docs/design/wave2-spec.md`; `src/domain/money.ts` và `src/domain/dates/` (dùng lại, không viết lại).

## Phạm vi sở hữu
Chỉ được sửa `src/domain/planning/**` (mới) và test cạnh đó. Không sửa file khác. Nếu cần một tiện ích ngày/tiền mới, viết trong `src/domain/planning/` và ghi chú để gộp sau.

## Việc cần làm (mỗi mục có unit test kỹ, gồm biên)
1. **Lặp lịch** `expandRecurrence(rule, rangeHalfOpen)`: hằng tháng vào ngày N (29–31 dời về cuối tháng), hằng tuần theo thứ, hằng năm, mỗi K tháng; có ngày bắt đầu/kết thúc; ngoại lệ một lần (sửa/bỏ qua); khi sửa cả chuỗi từ một mốc thì tách chuỗi. Đầu ra xác định, kèm khóa occurrence ổn định (ruleId + ngày gốc) để idempotent.
2. **Kỳ sao kê thẻ** theo D13.1: từ (ngày chốt, ngày trích, cùng tháng/tháng sau) tính các khoảng sao kê nửa mở và ngày trích thực tế (dời cuối tháng). Tính nghĩa vụ kỳ từ danh sách chi/hoàn trên thẻ, phân khoản trả FIFO cho kỳ cũ nhất còn nợ, gồm cả trả một phần.
3. **Phương pháp ngân sách**, mỗi phương pháp là một hàm `preview…` trả về đề xuất phân bổ, chưa ghi gì:
   - Phong bì: giữ hạn mức theo danh mục.
   - Zero-based: tính tiền chưa phân bổ = thu nhập cơ sở − Σ phân bổ − giữ quỹ.
   - Pay yourself first: trích quỹ theo thứ tự ưu tiên tới khi hết tiền.
   - Sinking funds: chia mục tiêu theo số kỳ còn lại, phần dư do làm tròn dồn vào kỳ cuối (D3).
   - 50/30/20: tỷ lệ chỉnh được, tổng phải 100, tính trên thu nhập thực nhận theo D13.2.
   - Kakeibo: bộ câu hỏi phản tư và cấu trúc ghi chú cuối kỳ (dữ liệu tĩnh + validate).
   Kết hợp nhiều phương pháp trên một bộ phân bổ chung, và bảo đảm một đồng giữ cho quỹ chỉ tính một lần. Viết test cho bất biến này.
4. **Mô phỏng "Nếu mua món này?"** `simulatePurchase(baseline, purchase)`: nhận dự báo cuối ngày + ngân sách hiện tại, mua bằng tiền mặt/ngân hàng (ra ngay) hoặc thẻ (ra vào ngày trích theo kỳ sao kê). Trả về chênh lệch "còn lại" của danh mục, chênh lệch số dư thấp nhất (ngày + số tiền) và chênh lệch availableUntilPayday. Không đụng dữ liệu gốc (bất biến, kiểm bằng test).
5. Mỗi hàm có JSDoc tiếng Việt nói rõ quy ước. Thêm `src/domain/planning/README.md` tóm tắt API cho backend.

## Hoàn thành khi
`pnpm lint && pnpm typecheck && pnpm test` qua. Commit trên nhánh worktree, không merge, không push. `worker_done` kèm danh sách API, số test và các giả định.
