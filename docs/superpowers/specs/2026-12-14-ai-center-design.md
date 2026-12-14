# Thiết kế: AI làm trung tâm Sổ Tiền (tư vấn phân bổ, đánh giá tháng, giao diện mới)

Ngày 2026-12-14 · Chủ dự án duyệt hướng trong hội thoại (phương án A, "chất lượng đặt lên hàng đầu").

## 1. Ý định

Chủ dự án thấy trợ lý AI hiện quá yếu (lỗi "quá lớn" trên Groq) và muốn **AI là trung tâm của web**:

1. Trợ lý dùng được thật trên Groq miễn phí (việc riêng D24a, worker `ai-lean`).
2. **Mỗi tháng AI đánh giá chi tiêu và đề xuất phân bổ toàn bộ thu nhập** (phương án A): chi cố định, hạn mức từng danh mục, tiết kiệm, nạp từng quỹ mục tiêu. Bấm một lần để áp dụng.
3. **AI gợi ý nhiều hơn**: ngân sách nên chia thế nào; muốn tiết kiệm X thì phân bổ ra sao; muốn có T sau H tháng thì mỗi tháng cần bao nhiêu.
4. **Làm lại giao diện điện thoại và máy tính** quanh AI.
5. Sửa lỗi biểu đồ "Dự báo số dư theo ngày" bị dính chữ.

## 2. Mục tiêu / không làm / phản mục tiêu

- **Mục tiêu**: số liệu tư vấn đúng và ổn định; lời khuyên dễ hiểu bằng tiếng Việt; mọi thay đổi dữ liệu qua thẻ đề xuất có nút xác nhận; chạy được trên Groq miễn phí (7.000 token vào/phút, 1.000 token ra/phút, 100 request/ngày) và tự tốt hơn khi đổi model.
- **Không làm**: tư vấn đầu tư cụ thể (cổ phiếu, coin); tự động ghi dữ liệu không qua xác nhận; chatbot nhiều phiên lưu server (để sau).
- **Phản mục tiêu** (làm ra mà thế này là hỏng): AI bịa hoặc tự tính số tiền; đề xuất tháng này khác hẳn tháng sau dù dữ liệu gần như không đổi; trang chủ chậm hoặc trắng khi Groq lỗi; mất các màn hình/URL đang có.

## 3. Hướng tiếp cận (đã chọn)

| Hướng | Đánh giá |
|---|---|
| **A. Bộ tính tư vấn tất định + AI diễn giải** (chọn) | Mọi con số do hàm thuần trong `src/domain/advisor/` tính từ dữ liệu thật; AI chỉ nhận bản tóm tắt gọn rồi giải thích, khuyên, trả lời câu "nếu…". Số không bịa, ổn định, ít token; Groq lỗi vẫn có gợi ý theo luật. |
| B. AI tự gọi công cụ và tự tính | Linh hoạt nhưng số dễ lệch, tốn nhiều vòng gọi (không hợp Groq miễn phí), kết quả không ổn định giữa các tháng. |
| C. Chỉ luật cố định, không AI | Rẻ, chắc nhưng không đúng ý "AI làm trung tâm". |

## 4. Bộ tính tư vấn (`src/domain/advisor/`, hàm thuần, tiền số nguyên)

**Đầu vào** (query server gom sẵn, lọc ở SQL theo kỳ): chi theo danh mục của tối đa 6 kỳ ngân sách đã qua (theo chế độ kỳ lương hoặc tháng lịch hiện có), kỳ hiện tại tới hôm nay, thu nhập thực nhận đã khớp hoặc kế hoạch (D13.2), khoản cố định (nhóm `fixed` + định kỳ + nghĩa vụ thẻ), các quỹ mục tiêu (mục tiêu, đã có, hạn), số dư hiện có, hạn mức hiện tại.

**Đầu ra**:

1. **Đánh giá chi tiêu**: mỗi danh mục có trung vị/trung bình N kỳ, kỳ vừa qua so với trung vị (± yên, ± %), xu hướng (tăng/giảm/ổn định), số kỳ vượt hạn mức, độ biến động. Cờ: vượt mạnh, tăng đều, khoản bất thường lớn. Tỷ lệ tiết kiệm thực tế của kỳ.
2. **Phương án phân bổ thu nhập kỳ tới** (phương án A), dạng xô: cố định → thiết yếu → linh hoạt → tiết kiệm/quỹ dự phòng → từng quỹ mục tiêu. Có 2–3 biến thể: *Cân bằng*, *Tiết kiệm mạnh*, *Theo mục tiêu (người dùng nhập số tiết kiệm/tháng hoặc chọn quỹ)*. Mỗi biến thể cho hạn mức cơ bản đề xuất từng danh mục, số nạp từng quỹ, số tiết kiệm, phần dư; tổng luôn ≤ thu nhập dự kiến.
   - Thuật toán gợi ý: khởi điểm = trung vị lịch sử từng danh mục; thiết yếu giữ ≥ ~95% trung vị; phần cắt lấy trước từ danh mục linh hoạt có dư địa lớn (cao hơn trung vị nhiều, biến động cao); quỹ có hạn thì cần/tháng = còn thiếu ÷ số kỳ còn lại; quỹ dự phòng mục tiêu = 3 tháng chi thiết yếu (cấu hình được). Không khả thi thì nói rõ mức tiết kiệm tối đa khả thi và danh sách cắt xếp theo tác động.
   - Làm tròn hạn mức theo bước (JPY: ¥500; VND: 50.000 ₫ — *điều phối chọn, builder chỉnh được*), phần lẻ cộng dồn theo largest-remainder để tổng khớp.
3. **Tính "nếu…"**: muốn tiết kiệm X/kỳ → cần cắt gì; muốn có T sau H tháng → cần mỗi kỳ bao nhiêu (có thể chỉ sang máy tính lãi D15 khi gửi tiết kiệm).
4. **Ổn định**: cùng dữ liệu → cùng kết quả (không ngẫu nhiên, không phụ thuộc thời điểm ngoài ngày neo).

## 5. Đánh giá tháng (persist)

- Bảng mới (migration 0015) lưu đánh giá cho một kỳ: kỳ (UNIQUE), bản kết quả bộ tính (JSON), lời diễn giải AI (JSON có cấu trúc: tiêu đề, 3 điểm chính, 3 khuyến nghị gắn với id trong phương án), model đã dùng, trạng thái `pending|applied|dismissed`, thời điểm tạo. Nằm trong sao lưu/khôi phục và `wipeBusinessData` như mọi bảng nghiệp vụ.
- **Tạo lười**: lần đầu mở app ở kỳ mới thì tạo đánh giá cho kỳ vừa đóng (idempotent theo kỳ); có nút "Đánh giá lại" (giới hạn tần suất). Không cần cron.
- **AI diễn giải**: một request duy nhất, đầu vào ≤ ~2.000 token (tóm tắt bộ tính), đầu ra JSON ngắn. Groq lỗi/chưa cấu hình → văn bản theo luật, trang vẫn hiện đủ số.
- **Áp dụng**: tạo thẻ đề xuất (đặt hạn mức cơ bản kỳ tới + nạp quỹ) qua action có sẵn (idempotency, `moneyEpoch`); người dùng xác nhận.
- Trợ lý chat có công cụ đọc kết quả tư vấn và lập phương án theo yêu cầu (thêm sau khi D24a merge, không làm phình bộ công cụ).

## 6. Giao diện

**Máy tính (≥ 1024 px)**: sidebar giữ nguyên nhóm điều hướng, "Trợ lý" lên đầu. Trang chủ `/` thành **trung tâm AI**:

```
┌───────────── Hỏi Sổ Tiền… [📷] [Gửi] ─────────────┐
│ (gợi ý nhanh: "Tháng này tiêu gì nhiều?" "Muốn tiết kiệm ¥50.000/tháng") │
├──────────────────────────────┬────────────────────┤
│ Đánh giá kỳ 25/11–24/12       │ Còn tiêu được đến   │
│ • 3 điểm chính                │ kỳ lương ¥…         │
│ Phân bổ đề xuất (Cân bằng ▾)  │ Ngân sách còn …     │
│ [bảng xô + hạn mức] [Áp dụng] │ Sắp tới: hóa đơn…   │
│                               │ Cảnh báo            │
└──────────────────────────────┴────────────────────┘
```

Trợ lý mở được từ **mọi trang** dưới dạng panel bên phải (nút + phím tắt Ctrl/Cmd+K), biết trang đang xem để gợi ý câu hỏi.

**Điện thoại (390 px)**: thanh dưới 5 ô: Trang chủ · Giao dịch · **[nút AI ở giữa, nổi bật]** · Ngân sách · Thêm. Nút AI mở trợ lý toàn màn hình, có lối tắt chụp hóa đơn. Trang chủ xếp dọc: ô hỏi → đánh giá tháng → số chính.

**Thẻ gợi ý AI theo trang**: Ngân sách (hạn mức đề xuất kỳ tới), Quỹ mục tiêu (cần nạp/kỳ để kịp hạn), Tiết kiệm (gắn với phương án).

Nội dung Tổng quan cũ không mất: số chính nằm trong trung tâm AI, phần chi tiết còn nguyên ở trang riêng (builder chọn URL, URL cũ phải còn hoạt động hoặc chuyển hướng).

**Sửa biểu đồ** "Dự báo số dư theo ngày" (`src/components/cashflow/forecast-chart.tsx`): nhãn trục/chú thích chồng chữ ở desktop và mobile.

## 7. Ràng buộc

TS strict; Zod; owner-only (D8); CSP nonce, không script inline; tiền nguyên + `useMoney()` cho JPY/VND; tiếng Việt; axe e2e; ảnh 390×844 và 1440×900; kiểm thử nhẹ D22; Groq miễn phí là mặc định (ngân sách token D24a); không gửi dữ liệu thật cho agent (chỉ seed).

## 8. Phân việc

| Worker | Phạm vi |
|---|---|
| `ai-lean` (đang chạy) | D24a: gọn công cụ, ngân sách token, hóa đơn hai bước, chờ theo rate limit |
| `advisor` | §4 + §5 phía server: domain, contract `src/contracts/advisor.ts` (commit sớm), migration 0015, query/action, diễn giải AI, test |
| `ui-ai` | §6: bố cục mới desktop/mobile, trung tâm AI, panel trợ lý mọi trang, thẻ đánh giá/phân bổ theo contract, thẻ gợi ý theo trang, sửa biểu đồ (commit riêng, sớm) |
| điều phối | merge, đo Groq thật, công cụ tư vấn cho chat sau khi D24a merge |

## 9. Để builder quyết

Bước làm tròn cụ thể, ngưỡng cờ, số kỳ lịch sử tối thiểu (khi dữ liệu ít thì nói rõ "chưa đủ dữ liệu"), chi tiết thị giác trong design token hiện có, URL trang chi tiết Tổng quan.
