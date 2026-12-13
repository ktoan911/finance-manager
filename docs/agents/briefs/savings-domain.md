Domain thuần: máy tính lãi tiết kiệm (lãi theo ngày, thuế Nhật, mở từng sổ hay gửi góp, tính ngược)

## Vai trò
Kỹ sư Claude. Viết **hàm thuần, số nguyên tuyệt đối** cho máy tính lãi tiết kiệm theo D15. Codex đang nghĩ thêm tính năng và luật gợi ý song song; điều phối sẽ giao phần mở rộng sau.

## Đọc trước
`docs/decisions.md` **D15**, D3, D4; `src/domain/money.ts`, `src/domain/dates/**` (dùng lại, không viết lại); `src/domain/planning/README.md` để theo phong cách.

## Phạm vi sở hữu
Chỉ được sửa `src/domain/savings/**` (mới) và test cạnh đó. Không sửa file khác.

## Việc cần làm (unit test kỹ, có ví dụ tính tay trong test)
1. **Kiểu**: `RatePpm` (đơn vị 0,001 %/năm, số nguyên); `TaxProfile` (Nhật 15,315 % + 5 % làm tròn riêng; miễn thuế; tùy chỉnh); `DepositProduct` gồm kỳ hạn (tháng), lãi suất, kiểu tính lãi (đơn đến đáo hạn; nhập gốc tháng/nửa năm/năm), hành vi đáo hạn (tái tục gốc+lãi, tái tục chỉ gốc, rút về không kỳ hạn) và lãi không kỳ hạn cho rút trước hạn.
2. **Lõi lãi**: `interestForPeriod(principal, ratePpm, fromDate, toDate)` theo ngày thực tế/365, làm tròn xuống tới yên. Thuế áp trên từng lần trả lãi theo profile. Không dùng số thực trong phép tính tiền: dùng BigInt hoặc phép nguyên an toàn, rồi kiểm phạm vi D3.
3. **Mô phỏng chiến lược** trên lịch ngày Tokyo thật (ngày gửi = cùng ngày mỗi tháng; ngày 29–31 dời về cuối tháng):
   - (a) mở từng sổ;
   - (b) gửi góp vào một sổ;
   - (c) gửi một lần;
   - (d) để không kỳ hạn.
   Mỗi chiến lược trả về tổng gốc, lãi trước thuế, thuế, lãi ròng, tổng cuối, lợi suất hiệu dụng năm (tính bằng số nguyên, đơn vị như RatePpm), lịch theo tháng, danh sách sổ (ngày mở, ngày đáo hạn, số tiền), và số tiền rút được không mất lãi theo tháng.
4. **So sánh**: `compareStrategies(input)` cùng dòng tiền vào, sắp xếp theo tổng cuối ròng, kèm chênh lệch bằng yên.
5. **Tính ngược**: `requiredMonthlyDeposit(target, horizon, strategy, ...)` dùng nghiệm tuyến tính rồi xác minh bằng mô phỏng, tăng dần tới số nhỏ nhất đạt mục tiêu (có test chứng minh là nhỏ nhất). Thêm `monthsToReach(target, monthly, strategy)`.
6. **Bất biến cần test**:
   - Lãi suất 0 thì tổng cuối = tổng gốc.
   - Thuế 0 thì lãi ròng = lãi trước thuế.
   - Tổng cuối không giảm khi lãi suất tăng.
   - Cùng sản phẩm, kỳ hạn bằng tầm nhìn thì (c) khớp công thức tính tay.
   - Kết quả xác định.
   - Đầu vào không bị thay đổi.
7. `src/domain/savings/README.md` mô tả API và quy ước.

## Hoàn thành khi
`pnpm lint && pnpm typecheck && pnpm test` qua (máy đang tải cao, có thể chạy riêng file của bạn trước). Commit trên nhánh, không merge, không push. `worker_done` kèm danh sách API, ví dụ số, và các giả định.
