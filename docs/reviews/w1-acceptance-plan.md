# Kế hoạch nghiệm thu Đợt 1 (bộ test độc lập)

- Người viết: worker kiểm định độc lập (Claude Opus 5.5), task `task_d83338e792f7`. Ngày 2026-12-13, trên `develop` `69a5761`.
- Mục tiêu: có một thước đo khách quan cho Đợt 1. Bộ test được suy từ đặc tả và hợp đồng (`docs/spec/so-tien-spec.md`, `docs/decisions.md`, `docs/contracts.md`, `src/contracts/**`). **Tôi không đọc thân action/query của backend**, chỉ đọc tên và chữ ký hàm export.
- Chạy: `pnpm test:acceptance` (config riêng `vitest.acceptance.config.mts`, file đuôi `.acc.ts`). `pnpm test` mặc định không chạy bộ này, nên CI chưa đỏ.

## Cách test gọi ứng dụng

- Mỗi test tạo một DB libSQL mới đã chạy toàn bộ migration (`tests/support/test-db.ts`).
- `getDb()` của `@/db/client` (docs/contracts.md §7) được mock để trả DB của test. Nó là `vi.fn`, nên kịch bản 13 kiểm được "không chạm dữ liệu".
- `requireOwner` / `requireOwnerForAction` / `requireOwnerForRoute` được mock như `tests/auth`: chế độ `owner` (mặc định) hoặc `anon`. `next/cache`, `next/headers`, `next/navigation` được thay bằng bản không cần runtime Next.
- "Hôm nay" cố định bằng `APP_FIXED_NOW` (`src/server/clock.ts`); mỗi file chạy trong một process riêng.
- **Chỉ gọi** `src/server/actions/*` và `src/server/queries/*` với input đúng kiểu `src/contracts`. Không gọi repo/domain, không ghi DB trực tiếp. Dữ liệu ban đầu tạo bằng `completeOnboarding`; id lấy theo tên qua `getFormOptions()`.
- Dữ liệu hư cấu (D11). Thiết lập chuẩn:
  - Ngày lương 25. Tài khoản: Tiền mặt 20.000, Ngân hàng chính 300.000, PASMO 0, Thẻ tín dụng 0; số dư đầu ngày 01/11/2026. Thanh khoản ban đầu là 320.000.
  - Danh mục chi (hạn mức mặc định, chính sách phần dư): Tiền nhà 80.000; Ăn ngoài 30.000, `carry`; Siêu thị 40.000, `return_unassigned`; Tàu điện 10.000, `carry`; Mua sắm 20.000, `carry`; Phí (không có hạn mức). Danh mục thu: Thu nhập.

## Ánh xạ kịch bản → đặc tả

| #   | File / test                                          | Câu trong đặc tả / quyết định                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `01-mandatory-budget-case.acc.ts` (3 test)           | Spec §4 **"Ca kiểm thử bắt buộc"**: "Kỳ A có hạn mức ăn ngoài ¥30.000, đã chi ¥36.000, chuyển ¥2.000 từ mua sắm và ứng ¥4.000 của kỳ B. Kỳ A ghi đã chi ¥36.000, hạn mức sau điều chỉnh ¥36.000, còn ¥0. Kỳ B có hạn mức gốc ¥30.000 và chỉ còn ¥26.000… Gửi lại thao tác ứng vẫn chỉ trừ ¥4.000 một lần." · D6 "Hai lần gửi song song → vẫn một lần" · D6a "kỳ B được tạo khi ứng sẽ có base 30.000 và còn 26.000" · D11 "Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000" (`OverviewVM.advanceSummary`) · D5 `replayed: true`.          |
| 2   | `02-transactions.acc.ts` › Thẻ tín dụng (2 test)     | Spec §4: "Quẹt thẻ ghi chi tiêu vào ngày mua và tăng dư nợ. Ngày trích nợ thì tiền rời tài khoản ngân hàng và dư nợ giảm, báo cáo chi tiêu không cộng thêm lần nữa." · D5 "Trả thẻ là `transfer` từ bank sang thẻ, không phải chi tiêu", "số dư thẻ âm thể hiện dư nợ", `include_in_cashflow` tắt với thẻ.                                                                                                                                                                                                                      |
| 3   | › PASMO                                              | Spec §4: "Nạp PASMO từ ngân hàng là chuyển nội bộ. Lượt tàu thanh toán bằng PASMO mới là khoản chi." · D5 PASMO.                                                                                                                                                                                                                                                                                                                                                                                                                |
| 4   | › Chuyển có phí                                      | Spec §4: "Chuyển nội bộ giảm một tài khoản và tăng tài khoản kia như một thao tác nguyên tử… Phí chuyển phát sinh được ghi riêng." · D5 "Phí chuyển là một giao dịch `expense` riêng, liên kết tới giao dịch chuyển".                                                                                                                                                                                                                                                                                                           |
| 5   | › Hoàn tiền                                          | D5 "Báo cáo chi tiêu theo danh mục = Σ dòng tách expense − Σ dòng tách refund", "refund cộng" vào số dư.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 6   | › Dòng tách (2 test)                                 | Spec §4 "Tổng các dòng tách phải khớp giao dịch." · D5 "tổng dòng tách bằng `amount`… kiểm ở Zod và ở tầng ghi" · contracts §3 `VALIDATION` kèm `fieldErrors` `"splits…"`.                                                                                                                                                                                                                                                                                                                                                      |
| 7   | `03-cashflow.acc.ts` › availableUntilPayday (2 test) | Spec §4 "Dòng tiền": "tiền có thể dùng từ số dư thanh khoản hiện tại cộng các khoản thu đã xác nhận… trừ các khoản phải trả đã biết trước kỳ lương và khoản dự phòng… Luôn cho bấm xem các dòng tạo nên con số. Số âm hiển thị là thiếu hụt, kèm ngày và khoản liên quan." · Spec §4 "Khi một kế hoạch đã khớp với giao dịch thật… loại phần dự kiến tương ứng khỏi dự báo." · D7 (công thức, quá hạn vẫn tính + cờ, ngày lương kế bị loại theo nửa mở, matched/cancelled không vào).                                           |
| 8   | › Dự báo cuối ngày                                   | Spec §4: "Đường dự báo có các mốc đến hạn, ngày số dư thấp nhất và ngày lương tiếp theo. Nếu nhiều dòng cùng ngày, quy ước tính số dư cuối ngày." · D7 "Số dư lấy theo **cuối ngày**… Trả về điểm thấp nhất".                                                                                                                                                                                                                                                                                                                   |
| 9   | `04-period-closing.acc.ts`                           | Spec §4: "mỗi danh mục chọn cách xử lý phần dư: giữ sang kỳ kế tiếp, trả về tiền chưa phân bổ…", "Khi chốt kỳ hoặc chạy lại tác vụ chuyển dư, cùng một kỳ không sinh bản ghi trùng", "Nếu dữ liệu thay đổi sau khi chốt, báo xung đột hoặc ghi điều chỉnh có thể kiểm tra, tránh tự sửa báo cáo đã chốt trong im lặng." · D6 (chỉ `remaining > 0`, `carry`/`return_unassigned`, UNIQUE rollover, `period_review_flags`, không sửa snapshot) · contracts: `closePeriod` chạy lại → `replayed`, cảnh báo `CLOSED_PERIOD_FLAGGED`. |
| 10  | `05-pay-schedule.acc.ts` (3 test)                    | Spec §4 "Khi đổi cấu hình kỳ lương, giữ mốc của kỳ đã tạo và áp dụng lịch mới cho các kỳ tương lai", "Ngày lương 29–31 được dời về ngày cuối tháng" · Spec §7 "Kiểm thử logic kỳ lương qua cuối tháng, năm nhuận… Kiểm thử đổi cấu hình ngày lương rồi mở kỳ cũ." · D4 (kỳ chuyển tiếp, `effective_from` = hết kỳ cuối đã tạo).                                                                                                                                                                                                 |
| 11  | `06-filters-archive.acc.ts` › Lọc                    | Spec §6 Đợt 1 mục 2 "lọc giao dịch theo ngày, tài khoản, danh mục" · Spec §4 / D4 khoảng nửa mở "kỳ 25/11–24/12 là từ đầu 25/11 đến trước đầu 25/12" · contracts `categoryId` lọc theo dòng tách.                                                                                                                                                                                                                                                                                                                               |
| 12  | › Lưu trữ (2 test)                                   | Spec §4 "Các khoản đã có lịch sử dùng lưu trữ hoặc vô hiệu hóa khi phù hợp." · D5 "Tài khoản/danh mục đã có lịch sử thì lưu trữ (`archived_at`) thay vì xóa." · D7 thanh khoản chỉ tính tài khoản chưa lưu trữ · contracts mã lỗi `ARCHIVED`.                                                                                                                                                                                                                                                                                   |
| 13  | `07-auth.acc.ts` (36 test, sinh động từ mọi export)  | Spec §7 "Kiểm thử người chưa đăng nhập… với trang, API, action và export." · D8 "kiểm lại trong `requireOwner()` ở mọi page, query, action".                                                                                                                                                                                                                                                                                                                                                                                    |

## Các giả định diễn giải (nếu backend chọn khác thì cần thống nhất, đừng sửa test cho xanh)

1. Id được tra theo tên qua `getFormOptions()` (FormOptionsVM có cả mục đã lưu trữ).
2. `advanceBudget` gửi song song 5 lần cùng khóa: **cả 5** trả `ok` (4 lần `replayed`), cùng một `movement.id`. Trả `CONFLICT` cho lần trùng cũng có thể chấp nhận về nghiệp vụ, nhưng contracts §3 nói "gửi lại cùng `idempotencyKey` → trả kết quả gốc", nên test yêu cầu `ok`.
3. Chuỗi `CashflowVM.series` có **một điểm cho mỗi ngày** từ hôm nay đến hết tầm dự báo (spec: "số dư dự kiến theo ngày"), kể cả ngày không có sự kiện.
4. `closePeriod` gọi lại trên kỳ đã chốt trả `replayed: true` kèm **snapshot đã lưu** (không tính lại). Vì vậy sau khi sửa giao dịch, snapshot vẫn là số lúc chốt.
5. `transferBudget` làm giảm `remaining` của danh mục nguồn (`transferOut`).
6. Tài khoản đã lưu trữ không còn trong `AccountsVM.totals.liquid` (D7: "chưa lưu trữ"), nhưng vẫn hiện với số dư đúng.
7. Tạo giao dịch trên tài khoản hoặc danh mục đã lưu trữ trả mã `ARCHIVED`.
8. `shortfall.date` chỉ được kiểm là nằm trong `[hôm nay, ngày lương kế)`; test không ép ngày cụ thể.
9. Khoản thu **chưa** xác nhận không vào "Còn tiêu được" (D7). Kịch bản 8 chỉ dùng khoản thu đã xác nhận, để không phụ thuộc cách dự báo xử lý khoản thu chưa xác nhận.

## Kết quả trên `develop` hiện tại (69a5761, query/action còn là stub)

`pnpm test:acceptance`: **56 test: 19 đỏ, 37 xanh.**

| #   | Kịch bản             | Test | Kết quả      | Lý do đỏ                                                                                                             |
| --- | -------------------- | ---- | ------------ | -------------------------------------------------------------------------------------------------------------------- |
| 1   | Ca bắt buộc          | 3    | 3 đỏ         | stub: `getFormOptions` trả danh mục của fixture, không phải dữ liệu vừa thiết lập                                    |
| 2   | Thẻ tín dụng         | 2    | 2 đỏ         | như trên                                                                                                             |
| 3   | PASMO                | 1    | 1 đỏ         | như trên                                                                                                             |
| 4   | Chuyển có phí        | 1    | 1 đỏ         | như trên                                                                                                             |
| 5   | Hoàn tiền            | 1    | 1 đỏ         | như trên                                                                                                             |
| 6   | Dòng tách            | 2    | 2 đỏ         | như trên                                                                                                             |
| 7   | availableUntilPayday | 2    | 2 đỏ         | như trên                                                                                                             |
| 8   | Dự báo cuối ngày     | 1    | 1 đỏ         | như trên                                                                                                             |
| 9   | Chốt kỳ              | 1    | 1 đỏ         | như trên                                                                                                             |
| 10  | Lịch lương           | 3    | 3 đỏ         | 1 như trên; 2 ca ngày lương 31: `getOverview` stub trả kỳ theo fixture (bắt đầu ngày 25)                             |
| 11  | Lọc giao dịch        | 1    | 1 đỏ         | như #1                                                                                                               |
| 12  | Lưu trữ              | 2    | 1 đỏ, 1 xanh | đỏ: như #1. Xanh: không có action xóa cứng tài khoản/danh mục                                                        |
| 13  | Không có session     | 36   | 36 xanh      | mọi action (26) trả `UNAUTHORIZED`, mọi query (9) ném redirect `/login`, không gọi `getDb()`; thêm 1 test đếm số hàm |

Vì mọi kịch bản nghiệp vụ hiện dừng ở bước tra id, khi backend thay `getFormOptions` thì các test sẽ đi xa hơn và lộ các bước còn stub tiếp theo. Bộ test được coi là đạt khi cả 56 test xanh.

## Cách dùng khi nghiệm thu

```bash
pnpm test:acceptance                          # toàn bộ
pnpm test:acceptance -- -t "Ca bắt buộc"      # một kịch bản
```

## Phân xử của điều phối (sau khi chạy với backend thật, develop `a7659ab`)

Kết quả lần đầu với backend thật (`0a966bc`): 54/56. Hai test đỏ được phân xử như sau:

1. **Kịch bản 9, snapshot sau chốt** (`04-period-closing.acc.ts`). Bản đầu của test kỳ vọng snapshot Ăn ngoài có đồng thời `remaining = 5.000` và `rolloverOut = 5.000`. Kỳ vọng này tự mâu thuẫn với D6: `adjustedLimit = base + … − rolloverOut` và `remaining = adjustedLimit − spent`. Snapshot là trạng thái **sau** khi chốt, tức đã gồm rollover, nên `adjustedLimit = 30.000 − 5.000 = 25.000` và `remaining = 25.000 − 25.000 = 0`. Phần dư 5.000 nằm trong `rolloverOut` (kỳ A) và `rolloverIn` (kỳ B). Backend đúng; test đã sửa thành `rolloverOut 5.000, adjustedLimit 25.000, remaining 0`, cả ở lần chốt đầu và lần gọi lại sau khi sửa giao dịch.
2. **Kịch bản 12, mã `ARCHIVED`**. Backend trả mã khác với contracts (`ARCHIVED`: "Đã lưu trữ, không dùng cho giao dịch mới"). Test giữ nguyên; backend sẽ sửa.

Khi một test đỏ sau khi backend báo xong, đọc thông báo: `expectOk` in mã lỗi và `fieldErrors` của action. Nếu backend cho rằng test hiểu sai đặc tả, đối chiếu với mục "giả định diễn giải" ở trên và hỏi điều phối; không sửa test chỉ để cho xanh.
