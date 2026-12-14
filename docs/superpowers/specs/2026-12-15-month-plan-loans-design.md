# Thiết kế bổ sung: kế hoạch tháng 50/30/20 tự động, tự bù vượt hạn mức, cho vay & đang nợ

Ngày 2026-12-15 · Yêu cầu trực tiếp của chủ dự án (sau UX audit). Bổ sung cho `2026-12-14-ai-center-design.md`.

## 1. Yêu cầu nguyên văn (tóm tắt)

1. Mỗi tháng AI **hỏi tháng này có việc gì cần dùng tiền, tối đa bao nhiêu**, rồi **tự động phân bổ** theo quy tắc **50% nhu cầu thiết yếu · 30% sở thích · 20% tiết kiệm hoặc trả nợ**.
2. Nếu phát sinh **chi lố**, AI **tự xử lý**: trừ khoản khác để bù, hoặc không làm gì nếu hợp lý.
3. Có phần **cho vay** và **đang nợ**.
4. Chỉ dùng **Cloudflare Workers AI**, bỏ Groq. Sửa xong thì merge lên `main`.
5. (Đã có từ trước) AI phải làm được mọi việc người dùng làm (memory `ai-parity-goal`).

## 2. Quy tắc 50/30/20 (bộ tính tất định, `src/domain/advisor`)

- Cơ sở = thu nhập thực nhận dự kiến của kỳ (D13.2: lương đã khớp, chưa có thì kế hoạch).
- **Nhu cầu (50%)** = nhóm cố định + thiết yếu. **Sở thích (30%)** = nhóm linh hoạt. **Tiết kiệm/trả nợ (20%)** = tiết kiệm tự do + nạp quỹ mục tiêu + khoản trả nợ đến hạn trong kỳ (từ module nợ).
- Tuân thủ: xô 20% luôn được giữ trước. Nếu nhu cầu thực tế (không cắt được, ví dụ tiền nhà) vượt 50% thì phần vượt lấy từ xô sở thích, tức nhu cầu + sở thích ≤ 80%. Nói rõ trong phương án là nhu cầu đang chiếm bao nhiêu %. Nếu nhu cầu + sở thích < 80% thì phần dư vào tiết kiệm.
- Trong mỗi xô, chia cho danh mục theo trung vị lịch sử và các giới hạn ổn định D25a (dữ liệu mỏng không hạ thiết yếu, hạ tối đa 15%/kỳ, tối thiểu một bước làm tròn).
- **Tiền thừa kỳ này là tiết kiệm của kỳ sau** (chủ dự án bổ sung 2026-12-15): cuối kỳ, phần hạn mức chưa tiêu và phần thu nhập chưa phân bổ không cộng vào tiền tiêu kỳ sau. Phần này được cộng vào xô tiết kiệm của kỳ sau (`carryoverSavings`), ngoài 20% tính trên thu nhập. Khi chế độ tự động bật, chính sách chuyển dư mặc định khi chốt kỳ là chuyển vào tiết kiệm. Tự bù không bao giờ lấy từ phần này.
- 50/30/20 là **phương án mặc định**. Các biến thể cũ (Cân bằng / Tiết kiệm mạnh / Theo mục tiêu) vẫn giữ làm lựa chọn phụ hoặc gộp lại, tùy builder, nhưng mặc định và chế độ tự động luôn dùng 50/30/20.

## 3. Hỏi đầu kỳ ("Kế hoạch tháng này")

- Khi sang kỳ mới (cùng lúc tạo đánh giá tháng), trang chủ và trợ lý hiện câu hỏi: *"Tháng này có khoản nào cần dùng tiền không? Tối đa bao nhiêu?"* Người dùng có thể:
  - nhập nhanh từng dòng: tên, số tối đa, danh mục tùy chọn;
  - trả lời bằng chat, ví dụ "đi đám cưới bạn tối đa ¥30.000, sửa xe ¥20.000". AI dùng công cụ ghi để điền.
  - bấm "Không có gì đặc biệt".
- Lưu cho từng kỳ (bảng mới). Sửa được trong kỳ; sửa xong thì phương án tự tính lại.
- Khoản đặc biệt được lấy **trước từ xô sở thích**. Không đủ thì lấy từ xô tiết kiệm, có cảnh báo và hiện % tiết kiệm còn lại. **Không bao giờ lấy từ nhu cầu.** Khoản đặc biệt có hạn mức riêng (danh mục có sẵn, hoặc danh mục "Khoản đặc biệt tháng này").

## 4. Tự động (cài đặt "AI tự phân bổ và tự bù", mặc định BẬT theo yêu cầu chủ dự án)

- **Tự phân bổ**: khi người dùng trả lời câu hỏi đầu kỳ, hoặc sau 3 ngày từ đầu kỳ chưa trả lời (coi như không có khoản đặc biệt), app tự áp dụng phương án 50/30/20: đặt hạn mức cơ bản và nạp quỹ trong phạm vi tiền đang có. **Không bao giờ làm Chưa phân bổ âm** (UX #1). Phần chưa nạp được thì ghi "nạp khi có tiền". Áp dụng lại thì chỉ ghi phần chênh (UX #2).
- **Tự bù khi chi lố**: sau mỗi lần ghi hoặc sửa khoản chi, nếu danh mục vượt hạn mức thì bộ tính tất định quyết định:
  - **Không làm gì** khi vượt nhỏ (dưới max(¥500 hoặc 50.000 ₫, 5% hạn mức)), hoặc khi còn ≤ 2 ngày tới cuối kỳ và vượt dưới 10%. Vẫn hiện cờ.
  - **Bù** bằng chuyển hạn mức (movement `transfer`, lý do "AI tự bù"), lấy lần lượt từ: danh mục cùng nhóm còn dư nhiều nhất → nhóm sở thích còn dư → (chỉ khi danh mục vượt thuộc nhu cầu) phần dư của các nhu cầu khác. **Không lấy từ quỹ mục tiêu hay xô tiết kiệm**. Không đủ để bù thì bù phần có thể và báo phần còn vượt.
- Mọi hành động tự động do **bộ tính tất định** quyết định, không phải LLM. Mỗi hành động được ghi vào **nhật ký "AI đã làm"** (thời điểm, việc, lý do, số tiền) và có **Hoàn tác một chạm** (đảo movement). Hiện toast ngay sau khi ghi giao dịch, ví dụ "AI đã chuyển ¥2.000 từ Mua sắm sang Ăn ngoài để bù vượt · Hoàn tác". Trang chủ có mục "AI đã làm gần đây".
- Đây là **ngoại lệ có chủ đích của D24** (mọi thao tác ghi đều cần xác nhận). Ngoại lệ chỉ áp dụng cho movement ngân sách và giữ/nhả quỹ, không bao giờ cho giao dịch tiền thật. Tắt cài đặt thì quay về chế độ đề xuất kèm Xác nhận.

## 5. Cho vay và đang nợ

- **Mô hình đề xuất** (builder kiểm lại với code, đổi được nếu có lý do rõ): mỗi khoản vay hoặc nợ là một **tài khoản đặc biệt** (`loan_receivable` cho cho vay, `loan_payable` cho đang nợ), gắn với một người (bảng người đã có) hoặc tên tổ chức.
  - Đưa tiền cho vay là chuyển từ tài khoản thật sang tài khoản cho vay. Nhận trả là chuyển ngược lại.
  - Vay tiền là chuyển từ tài khoản nợ vào tài khoản thật. Trả nợ là chuyển ngược lại.
  - Vì vậy các khoản này **không tính là chi tiêu hay thu nhập** và không ảnh hưởng ngân sách. Lãi vay là khoản chi riêng (danh mục "Lãi vay"). Số dư tài khoản vay chính là số còn phải thu hoặc phải trả.
- Thông tin thêm: ngày bắt đầu, hạn trả hoặc lịch trả góp tùy chọn, ghi chú, trạng thái (đang mở / đã tất toán). Khoản trả đến hạn hiện trong **dự báo dòng tiền** như khoản kế hoạch, được nhắc trên trang chủ, và tính vào **xô 20%** (trả nợ).
- Giao diện: trang **"Vay & nợ"** (nav), tổng "Người khác nợ tôi" / "Tôi đang nợ", danh sách theo người, ghi nhận trả một phần hoặc tất toán; trang Người hiện cả số dư chia tiền lẫn vay/nợ. Có trong backup/restore và `wipeBusinessData`.
- AI: đọc tổng và danh sách vay/nợ; đề xuất tạo khoản vay/nợ, ghi nhận trả (đúng nguyên tắc parity).

## 6. Nhà cung cấp AI

Chỉ Cloudflare Workers AI (`@cf/qwen/qwen3.8-27b`). Bỏ lớp Groq, các biến `GROQ_*` và tài liệu Groq. Giữ các biến chung `AI_*`.

## 7. Phân việc và số migration

| Worker | Phạm vi | Migration |
|---|---|---|
| `advisor` | UX P0 #1 #2 #4, #11 #27; 50/30/20 (§2); hỏi đầu kỳ (§3); tự phân bổ và tự bù, nhật ký, hoàn tác, cài đặt (§4) | 0016 |
| `loans` | §5 phía dữ liệu, server và trang Vay & nợ | 0017 |
| `be-fix` | UX #3 (formatYen theo đơn vị sổ), #30 #31 #33 | 0018 (nếu cần) |
| `ai-lean` | §6 bỏ Groq; UX #9 #10 #15 #19 #32; parity #14 (mở rộng `propose_*`, thẻ "Mở form điền sẵn", test parity); sau đó công cụ cho §3 và §5 | — |
| `ui-ai` | UX #5 #6 #7 #8 #12 #17 #18 #20 #21 #29, "≈ ¥X/ngày"; sau đó UI hỏi đầu kỳ, nhật ký AI, toast hoàn tác | — |
| `jars` | Chuyển giữa các "hũ" (chủ dự án bổ sung 2026-12-15): hạn mức danh mục ↔ Chưa phân bổ/Tiết kiệm ↔ quỹ mục tiêu, nguyên tử, không cho hũ nguồn âm, hoàn tác được (brief `docs/agents/briefs/jars.md`, D29) | 0019 (nếu cần) |
| `ui-pages` | UX #16 #22 #23 #24 #25 #26 #28 và dọn chữ thừa ở mục 4 của báo cáo | — |

Báo cáo gốc: `docs/reviews/ux-audit-2026-12-14.md`.
