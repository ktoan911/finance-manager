# Kiểm định cuối D22

**Kết quả: 6 lỗi HIGH, không phát hiện lỗi bảo mật HIGH trong lượt rà frontend Đợt 2/3.** Kiểm định độc lập bằng Codex (GPT-6) trên `develop` tại `73dc559`. Báo cáo và test tái hiện không thay đổi mã tính năng.

## FIN-1 · HIGH · Biểu mẫu mở trước D18 có thể ghi sai đơn vị sau quy đổi

- **Giao dịch.** Mở sửa giao dịch ¥5.000. Ở tab khác, quy đổi theo 1 JPY = 100 VND. Quay lại tab cũ, chỉ đổi ghi chú rồi lưu. Action chấp nhận `expectedUpdatedAt` cũ và ghi đè giao dịch cùng dòng tách từ **500.000 ₫ thành 5.000 ₫**. SQL quy đổi chỉ cập nhật tiền, nên phiên bản mà biểu mẫu dùng để phát hiện sửa đồng thời vẫn hợp lệ. [Cập nhật khi quy đổi](../../src/server/repo/currency.ts#L79) · [Kiểm phiên bản giao dịch](../../src/server/actions/transactions.ts#L67) · [Biểu mẫu sửa giao dịch](../../src/components/transactions/transaction-form.tsx#L282)
- **Cài đặt.** Giữ Cài đặt mở từ lúc dự phòng còn ¥30.000. Quy đổi ở tab khác theo tỷ giá trên, rồi lưu số ngày dự báo từ tab cũ. Biểu mẫu luôn gửi lại dự phòng, làm **3.000.000 ₫ thành 30.000 ₫** và ảnh hưởng ngưỡng cảnh báo dòng tiền. [Biểu mẫu Cài đặt](../../src/components/settings/settings-view.tsx#L70) · [Action Cài đặt](../../src/server/actions/settings.ts#L131) · [Dự phòng trong dự báo](../../src/server/repo/views/cashflow.ts#L72)
- **UI-12.** Xem trước và chấp thuận ứng ¥10.000 khi nguồn còn 0, rồi quy đổi ở tab khác trước lúc ghi. Nguồn vẫn còn 0 nên `expectedSourceRemaining` khớp và action ghi **10.000 ₫** theo xác nhận bằng JPY. Cần ràng buộc xác nhận với đơn vị hoặc phiên bản tiền của sổ tại thời điểm xem trước, đồng thời đổi phiên bản các bản ghi có số tiền đã quy đổi. [Kiểm giá trị nguồn](../../src/server/actions/budget.ts#L150) · [Xác nhận ứng kỳ sau](../../src/components/budget/budget-dialogs.tsx#L443) · [Ba ca tái hiện](../../tests/review/final-integrity.test.ts#L92)

## FIN-2 · HIGH · Khớp lại sau khi bỏ khớp làm mất phần dư đã chọn giữ

Khớp kế hoạch ¥6.800 với giao dịch ¥5.000 và giữ ¥1.800. Bỏ khớp rồi khớp lại với cùng lựa chọn. Action báo thành công nhưng **phần dư trong dự báo là ¥0**. Bỏ khớp chuyển bản ghi dư sang `cancelled` và giữ khóa `remainder:<id>`. Khi khớp lại, thao tác chèn gặp khóa cũ, trả ID của bản ghi đã hủy và không đưa phần dư trở lại dự báo. Cần phân biệt gửi lại cùng một lần khớp với bắt đầu một lần khớp mới. [Lưu và hủy bản ghi dư](../../src/server/repo/matching.ts#L282) · [Ca tái hiện](../../tests/review/final-integrity.test.ts#L171)

## FIN-3 · HIGH · Xóa giao dịch khớp một phần làm dự báo đếm trùng

Khớp kế hoạch ¥6.800 với giao dịch ¥5.000, chọn giữ ¥1.800 rồi xóa giao dịch đã khớp. Xóa giao dịch khôi phục kế hoạch gốc nhưng phần dư vẫn hoạt động, khiến dự báo tính **¥8.600 cho nghĩa vụ ¥6.800**. Luồng xóa cần xử lý liên kết phần dư trong cùng transaction với thao tác bỏ khớp. [Xóa giao dịch](../../src/server/repo/transactions.ts#L498) · [Bỏ khớp trực tiếp](../../src/server/actions/planned.ts#L185) · [Ca tái hiện](../../tests/review/final-integrity.test.ts#L189)

## FIN-4 · HIGH · Máy tính tự chọn kỳ khác nhưng áp sai điều khoản đáo hạn

Chọn dòng 24 tháng có tái tục gốc và lãi, bật **Tự tìm kỳ phù hợp** cho tầm nhìn 12 tháng. Bảng có dòng 6 tháng, lãi 10%/năm, đáo hạn chuyển sang không kỳ hạn lãi 0%. Với ¥1.000.000 và hồ sơ miễn thuế, phương án gửi một lần phải chỉ mở một sổ và có **¥1.049.589** cuối kỳ. Máy tính tự chọn đúng kỳ 6 tháng nhưng dùng điều khoản tái tục của dòng 24 tháng, tạo hai sổ và báo **¥1.102.499**, cao hơn ¥52.910. `applyRateTable` chỉ giữ kỳ hạn và lãi của các dòng thay thế, nên mô phỏng dùng cả quy tắc nhập gốc, trả lãi giữa kỳ và đáo hạn từ dòng ban đầu. [Đặc tả bảng lãi](../design/savings-spec.md#L53) · [Nhập bảng lãi](../../src/components/savings/draft-model.ts#L101) · [Mô phỏng sổ](../../src/domain/savings/engine.ts#L242) · [Ca tái hiện](../../tests/review/final-integrity.test.ts#L207)

## FIN-5 · HIGH · Kịch bản đã xem theo JPY có thể được lưu vĩnh viễn dưới nhãn VND

Tính kịch bản với gốc **¥1.000.000**, giữ tab kết quả, đổi sổ sang VND bằng quy đổi ở tab khác rồi lưu từ tab cũ. Hộp thoại gửi lại các số trong bản tính mà không gửi đơn vị lúc tính. Server lấy đơn vị hiện hành và ghi kịch bản với gốc **1.000.000 ₫**, mặc dù người dùng đã xem và chọn lưu số tiền bằng JPY. Kịch bản lưu là ảnh chụp và giữ đơn vị đó khi mở lại, nên sai lệch tồn tại sau khi làm mới trang. Cần lưu đúng đơn vị của bản kết quả hoặc yêu cầu tính lại trước khi ghi. [Hộp thoại lưu](../../src/components/savings/save-scenario-dialog.tsx#L58) · [Action lưu](../../src/server/actions/savings.ts#L122) · [Ca tái hiện](../../tests/review/final-integrity.test.ts#L240)

## FIN-6 · HIGH · Sửa số tiền giao dịch đã khớp để lại phần dư cũ

Khớp kế hoạch ¥6.800 với giao dịch ¥5.000 và giữ ¥1.800. Sửa giao dịch thực về ¥1.000. Action lưu thành công nhưng dự báo vẫn dùng ¥1.800, **thiếu ¥4.000 so với phần còn lại đúng là ¥5.800**. Sửa giao dịch đang được khớp cần kiểm tra lại phần dư hoặc yêu cầu xử lý liên kết trước khi thay đổi số tiền. [Action sửa giao dịch](../../src/server/actions/transactions.ts#L126) · [Ghi giao dịch](../../src/server/repo/transactions.ts#L388) · [Ca tái hiện](../../tests/review/final-integrity.test.ts#L263)

## Phạm vi xác minh

- Tám ca hồi quy dùng server action thật với libSQL đã migrate, fixture có sẵn và phiên chủ sở hữu giả lập. Mỗi ca đã được chạy tạm bằng `it` để xác minh lỗi xảy ra ở assertion nghiệp vụ, sau đó giữ dạng `it.fails` trong commit.
- Các test tích hợp hiện có xác minh CUR-1 từ chối xác nhận khi số tiền thay đổi sau xem trước, và UI-12 phát hiện thay đổi số dư nguồn thông thường. FIN-1 ghi nhận trường hợp số dư nguồn vẫn bằng 0 khi đơn vị đã đổi.
- Rà tĩnh ranh giới server/client, kiểm tra chủ sở hữu, dữ liệu truyền qua props và đường dẫn động ở các màn kế hoạch, thẻ, định kỳ, dự báo, báo cáo, nhập CSV, đối soát và sao lưu. Phần rà frontend không chạy trình duyệt hoặc kiểm tra môi trường đã triển khai.
- `pnpm typecheck` và `pnpm lint` đều đạt. `pnpm test` có 1.335 test đạt, 8 lỗi tái hiện đúng kỳ vọng và 1 test bỏ qua theo cấu hình hiện có.
