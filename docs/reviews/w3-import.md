# Kiểm định độc lập vòng 4: backend Đợt 3A (nhập CSV, quy tắc, đối soát, cảnh báo)

- Người kiểm: worker kiểm định độc lập (Claude Opus 5.5), task `task_06bb9a1bf315`, `develop` tại `dad79ec`.
- Phạm vi:
  - `src/server/{queries,actions}/{import,rules,reconciliation}.ts`;
  - `src/server/repo/{import,import-views,rules,alerts,reconciliation}.ts`;
  - `src/domain/import/**`.
- Ghi chú: phiên làm bị tạm dừng vì hạn mức. Điều phối dừng mà không trả lời, nên worker tự quyết định làm nốt với ít lệnh nhất. `getAlerts` ghi DB không được báo ở đây, vì worker 3A đang sửa.

## Tóm tắt

| Mức      | Số lỗi | Mã                  |
| -------- | ------ | ------------------- |
| critical | 0      |                     |
| high     | 1      | IMP-1               |
| medium   | 3      | IMP-2, IMP-3, IMP-4 |
| low      | 3      | IMP-5, IMP-6, IMP-7 |

Test: `tests/review/import-review.test.ts` có 4 đạt và 4 `it.fails`. Mỗi `it.fails` đã được chạy thử ở dạng `it` để chắc nó fail đúng lý do. `tests/integration/import-backend.test.ts`, `reconciliation-backend.test.ts` và `rules-alerts-backend.test.ts` đã có sẵn và bao phủ tốt luồng chính.

## Lỗi

### IMP-1 · high · Bộ kiểm regex chống ReDoS bị vượt qua, có thể treo tiến trình server

- File: `src/domain/import/category-rules.ts:39-54` (`validateRegexPattern`), `:71-76` (`ruleMatches`).
- Quan sát:
  - `(a|a)*c`, `((a+))+c`, `(.|.)*c` và `(?:a|a)*c` đều qua bộ kiểm. Phép kiểm "lượng từ lồng nhau" chỉ bắt nhóm không có ngoặc bên trong và không xét phép chọn chồng lấn.
  - Đo trên đầu vào `"a"×n + "!"`: n=24 mất 170–650 ms, n=28 mất 3–12 giây, và mỗi ký tự thêm làm thời gian gấp đôi. Đầu vào được cắt ở 256 ký tự, nên thực tế là treo vô hạn.
  - Hàm chạy trong `previewImport`, nằm **bên trong** `withWriteTransaction`, nên giữ khóa ghi DB suốt thời gian treo. Hàm cũng chạy trong `testCategoryRules` và `getCategorySuggestion`.
  - Chỉ chủ sở hữu tạo được quy tắc, nhưng một mẫu trông bình thường như `(foo|fo)*bar` cũng đủ gây treo, và mô tả trong CSV ngân hàng là đầu vào không kiểm soát được.
- Tái hiện: `pnpm vitest run tests/review/import-review.test.ts -t IMP-1`.
- Đề xuất:
  - Đổi sang engine tuyến tính (RE2 qua `re2-wasm`), hoặc chỉ cho một tập con an toàn: không nhóm lặp, chỉ lớp ký tự, `.*`, neo.
  - Nếu giữ regex JS: chạy so khớp trong worker có timeout (ví dụ 50 ms), và chặn mọi nhóm có lượng từ phía sau mà bên trong có `|` hoặc lượng từ, kể cả nhóm lồng nhau.
  - Không chạy quy tắc bên trong transaction ghi.

### IMP-2 · medium · Giới hạn tệp 5 MB không bao giờ đạt được: Next mặc định chặn body ở 1 MB

- File: `src/contracts/wave3/import.ts` (`MAX_IMPORT_FILE_BYTES = 5 MB`, base64 tối đa khoảng 6,7 MB); `next.config.ts` không có `experimental.serverActions.bodySizeLimit`.
- Quan sát: Next 16 mặc định 1 MB (`next/dist/server/app-render/action-handler.js:513`). Tệp trên khoảng 750 KB, sau khi base64, bị trả 413 trước khi vào action, nên người dùng không nhận thông báo tiếng Việt. Ngoài ra, body của Vercel Functions tối đa 4,5 MB: kể cả khi nâng giới hạn của Next, base64 của tệp 5 MB vẫn vượt.
- Tái hiện: `-t IMP-2` (kiểm tĩnh cấu hình).
- Đề xuất:
  - Đặt `serverActions.bodySizeLimit`.
  - Hạ `MAX_IMPORT_FILE_BYTES` xuống khoảng 3 MB, hoặc gửi `File` qua FormData (bỏ chi phí 33% của base64).
  - Ghi giới hạn thật vào UI.
  - Thêm e2e tải tệp khoảng 1 MB.

### IMP-3 · medium · Đối soát sai với sao kê xếp mới nhất trước

- File: `src/domain/import/reconcile.ts:156-160`.
- Quan sát: số dư sao kê của một ngày được lấy từ dòng **cuối cùng của ngày theo thứ tự trong tệp**. Nhiều ngân hàng Nhật xuất CSV mới nhất trước. Với hai giao dịch trong một ngày, ngày đó bị báo "chênh 100" dù sổ khớp (mong đợi 800, nhận 900).
- Tái hiện: `-t IMP-3`.
- Đề xuất: nhận dạng thứ tự tệp bằng cách so `balance` với `signedAmount` giữa các dòng liền nhau, hoặc dựa vào thứ tự ngày tăng/giảm của cả tệp. Số dư của ngày lấy từ dòng **sau cùng theo thời gian**. Nếu không nhận dạng được thì cho người dùng chọn.

### IMP-4 · medium · Nhập CSV không tạo được giao dịch chuyển, nên trả thẻ và nạp PASMO thành chi tiêu

- File: `src/server/repo/import.ts` (`commitImportWrite`: `type` chỉ là `expense`, `income` hoặc `refund`; dòng âm bắt buộc danh mục chi); `IMPORT_ROW_DECISIONS` chỉ có `import`, `keep_both`, `skip`.
- Quan sát: sao kê ngân hàng nào cũng có dòng trả thẻ (カード引落) và nạp PASMO. Các dòng này chỉ có thể nhập thành `expense` hoặc bị bỏ qua. Nhập vào thì chi tiêu bị tính hai lần cùng với các lần quẹt thẻ, trái D5 ("Trả thẻ là `transfer`, không phải chi tiêu").
- Đề xuất: thêm quyết định dòng "Chuyển tới/từ tài khoản…" (`transferAccountId`), tạo `transfer` trong cùng transaction, có thể khớp với kế hoạch trả thẻ (D13.1). Cho quy tắc gợi ý đánh dấu được loại "chuyển".

### IMP-5 · low · Lô nhập nháp hoặc đã bỏ không bao giờ được dọn; ô thô lưu nguyên

- File: `src/server/repo/import.ts` (`previewImportWrite`: `raw: JSON.stringify(r.cells)` cho mọi dòng; mỗi lần xem trước với ánh xạ khác tạo lô mới, còn lô cũ chỉ chuyển sang `abandoned`).
- Quan sát: mỗi lần xem trước một tệp 5 MB ghi thêm khoảng 5 MB vào `import_rows`, và lô `draft`/`abandoned` không bị xóa. Phân tích CSV bom 2,5 triệu dòng mất khoảng 650 ms rồi bị từ chối đúng (tức chấp nhận được về thời gian), nhưng giới hạn dòng chỉ được kiểm sau khi đã phân tích hết.
- Đề xuất: xóa `import_rows` của lô `abandoned`, và lô `draft` cũ hơn 7 ngày, ngay trong lần xem trước kế tiếp. Dừng phân tích khi vượt `MAX_IMPORT_ROWS + 1` bản ghi.

### IMP-6 · low · Ngày nhập không theo D4b; niên hiệu không kiểm biên

- File: `src/domain/import/values.ts` (`build()` nhận năm 1900–2999; `ERAS` không có năm kết thúc).
- Quan sát: `2150-01-01` và `1950-06-01` được nhận (D4b: 2000–2100). `平成40年1月1日` (2028) và `平成31年5月1日` (Heisei đã kết thúc ngày 30/04/2019) cũng được nhận.
- Tái hiện: `-t IMP-6`.
- Đề xuất: dùng cùng khoảng D4b với `localDateSchema`. Thêm biên cho niên hiệu: 令和 từ 2019-05-01, 平成 đến 2019-04-30, 昭和 đến 1989-01-07.

### IMP-7 · low · `getCategorySuggestion` không kiểm đầu vào

- File: `src/server/queries/rules.ts:49` (`params.name.slice(0, 256)` không qua Zod).
- Quan sát: `name` không phải chuỗi sẽ ném `TypeError` (500) thay vì `VALIDATION`. Các query khác trong cùng nhóm đều dùng `safeParse`.
- Đề xuất: thêm schema `{ name: z.string().max(256), accountId?: idSchema, kind?: enum }`.

## Đã kiểm và đạt

- **Cổng chủ sở hữu:** 13 action và 5 query đều gọi cổng trước khi chạm DB. Test có sẵn đếm số lần gọi `getDb` bằng 0.
- **Đầu vào tệp:** base64 sai, tệp rỗng, quá kích thước, quá số dòng, tài khoản đã lưu trữ hoặc không tồn tại đều trả lỗi tiếng Việt. Ô và mô tả được cắt (500/200/100 ký tự) trước khi ghi. Truy vấn tham số hóa qua Drizzle. Tên tệp chỉ được lưu, không đưa vào log.
- **Idempotency (D13.5):**
  - khóa = sha256(tệp) + tài khoản + ánh xạ (UNIQUE `import_batches`);
  - mỗi giao dịch có khóa `import:<khóa>:<dòng>`;
  - xác nhận lại hoặc gửi song song trả `replayed`;
  - xem trước lại một tệp đã nhập thì trả lô đã nhập;
  - mã ngoài vừa bị dùng sau lúc xem trước → `CONFLICT`.
- **Chống trùng:** mã ngoài là khóa chắc chắn (UNIQUE `account_id, external_id`). Fingerprint chỉ gợi ý (`possible_duplicate`, phải quyết định). Hai dòng giống hệt nhau trong cùng tệp không bị gộp, có "Giữ cả hai".
- **Rollback:** lỗi giữa lô không để lại giao dịch nào (test có sẵn, và đã kiểm lại khi đọc code).
- **Mã hóa và định dạng:**
  - UTF-8, UTF-8 BOM và Shift-JIS/CP932 (dùng `TextDecoder`, có gợi ý mã hóa khác);
  - ánh xạ một cột có dấu hoặc hai cột rút/nạp;
  - số kiểu Nhật (`△`, `(1,200)`, `1,200-`);
  - niên hiệu `令和8年…`, `R8.12.13`, `元年`.
- **Quy tắc:** ưu tiên theo `priority` tăng dần; quy tắc trỏ danh mục đã lưu trữ hoặc sai loại thì nhường quy tắc kế tiếp; quy tắc theo tài khoản chỉ áp cho tài khoản đó. Regex không dùng được backreference, lookaround hay số lần lặp trên 100 (ngoại lệ: IMP-1).
- **Đối soát:** khoảng nửa mở, `to = endExclusive − 1` (D14.2). Chênh lệch theo ngày = sổ − sao kê. Thẻ nhập "dư nợ" thì đổi dấu. Gửi lại nhận ra bằng khóa tự nhiên trong transaction ghi. Sổ đổi từ lúc xem → `CONFLICT`.
- **Cảnh báo:** so sánh theo phần trăm bằng số nguyên (`spent × 100 ≥ hạn mức × ngưỡng`); hạn mức ≤ 0 thì "không đủ cơ sở"; UNIQUE (ngưỡng × kỳ) không sinh trùng.
- **Hiệu năng (DB file local):** 5.000 dòng (202 KB): xem trước 346 ms, xác nhận 712 ms, heap tăng khoảng 30 MB, đủ 5.000 giao dịch. CSV bom 2,5 triệu dòng bị từ chối sau khoảng 650 ms.
