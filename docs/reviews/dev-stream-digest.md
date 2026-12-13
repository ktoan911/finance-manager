# Digest 2797519704 khi Playwright kết thúc ca kiểm thử

Next dev ghi lỗi khi kết nối của yêu cầu đọc React Server Components (RSC) bị đóng trong lúc ghi phản hồi. Các yêu cầu này làm mới giao diện sau thao tác đã được xác nhận. Không phát hiện lỗi ứng dụng hoặc mất dữ liệu liên quan đến digest này.

## Đối chiếu năm ca trong log ban đầu

| Ca kiểm thử | Yêu cầu bị ngắt khi tái hiện | Hàm kích hoạt | ID yêu cầu trong log tái hiện |
| --- | --- | --- | --- |
| Ngân sách, ca mẫu 36.000 | `GET /ngan-sach` | `AdvanceBudgetDialog` làm mới sau khi ứng kỳ sau | 7, 76, 164 |
| UI-12, đổi nguồn ở tab thứ hai | `GET /ngan-sach` | Cùng hộp thoại, Playwright đóng tab bằng `other.close()` | 84 |
| Áp dụng mẫu ngân sách | `GET /ngan-sach/phuong-phap` | `BudgetMethodsView.doApply` | 23 |
| Bỏ qua lần định kỳ | `GET /dong-tien?tab=dinh-ky` | `OccurrencePanel.runConfirm` | 177 |
| Lưu kế hoạch từ mô phỏng mua | `GET /dong-tien?tab=du-bao` | `SimulationForm.savePlan`; POST ghi dữ liệu ở `/dong-tien/mo-phong` | 158, 185 |

Log gốc thiếu thông tin request. Bảng trên là đối chiếu theo các ca liền kề trong log gốc và xác nhận bằng cách tái hiện riêng từng ca.

## Bằng chứng

- Lượt tái hiện lặp ba lần trên desktop và mobile có 27 ca qua, 3 ca bỏ qua theo cấu hình. Cả 8 lần ghi đúng digest đều nằm trên GET RSC, với `response-close` khi `writableFinished=false` trước lỗi React 1–3 ms. Các POST ghi tương ứng đã trả HTTP 200 hoàn chỉnh, UI tiếp tục kiểm được kết quả thành công, và mỗi thao tác lưu ghi DB trước khi trả thành công.
- Probe sâu ghi nhận `write EPIPE` trên socket, rồi phản hồi đóng sớm, sau đó mới đến sự kiện lỗi của `Transform` và log của React. Hook bọc `Duplex.emit` thêm một frame nên đổi digest ở lượt đó. Bỏ hook này tái hiện đúng `2797519704`.
- Next tạo `ResponseAborted` trong `next/dist/server/web/spec-extension/adapters/next-request.js` khi nhận `close` trước `finish`. Handler lỗi của React RSC trong `next/dist/compiled/react-server-dom-turbopack/cjs/react-server-dom-turbopack-server.node.development.js` bọc lỗi đích stream bằng thông báo chung. Thứ tự này quy lỗi cho việc đóng kết nối, không phải redirect lỗi hoặc Server Component ném lỗi trước khi đóng.
- Đối chứng UI-12 chỉ đợi `response.finished()` của GET RSC ở tab thứ hai trước `other.close()`. Ba lần đều pass, ba GET đều finish và không có phản hồi đóng sớm hay log lỗi stream. Phép đối chứng giữ nguyên kiểm tra luồng ghi và xung đột.

Đã bỏ spec đối chứng tạm sau khi chạy. Cây làm việc sạch và không cần commit sửa mã.

Log máy cục bộ

- `/tmp/sotien-d18-integrated-e2e-first.log`
- `/tmp/sotien-stream-probe.log`
- `/tmp/sotien-stream-repeat.log`
- `/tmp/sotien-stream-control.log`
