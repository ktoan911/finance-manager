# Nhập CSV: domain thuần (Đợt 3)

Chỉ hàm thuần (dùng `node:crypto` cho sha256), không DB/IO. Import từ `@/domain/import`.
Backend nối vào DB và action; không có dependency CSV ngoài (parser tự viết theo RFC 4180,
`TextDecoder('shift_jis')` của Node = CP932 nên không cần iconv-lite).

## Luồng

```
bytes ──readCsv──▶ {decoded, delimiter, hasHeader, header, data}      Bước 1
      ──suggestMapping / parseMappingProfile / rebindMappingToHeader──▶ ImportMapping   Bước 2
      ──previewImport(read, mapping, accountId, existing)──▶ {rows, valid, invalid, duplicates}   Bước 3
      ──importIdempotencyKey(bytes, accountId, mapping)──▶ khóa idempotency khi xác nhận   Bước 4
```

## API

| Hàm / kiểu                                                                   | Việc                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `decodeCsvBytes(bytes, {encoding?})`                                         | Giải mã. Trả `{text, encoding: 'utf-8'\|'utf-8-bom'\|'shift_jis', detected, confidence: 'certain'\|'high'\|'medium'\|'low', replacementCount, hadBom, alternatives}`. Bỏ BOM. `replacementCount > 0` hoặc `confidence: 'low'` → gợi ý người dùng đổi mã hóa. |
| `parseCsv(text, {delimiter?})`                                               | `{delimiter, records: {line, cells}[], errors}`. `line` là dòng vật lý nơi bản ghi bắt đầu (đúng với ô nhiều dòng). Bỏ dòng trống. Lỗi: `unterminated_quote`, `empty`.                                                                                       |
| `detectDelimiter(text)`                                                      | `,` `;` hoặc tab.                                                                                                                                                                                                                                            |
| `detectHeader(records)`                                                      | `true` nếu dòng đầu không có ô nào đọc được như ngày/tiền.                                                                                                                                                                                                   |
| `readCsv(bytes, {encoding?, delimiter?, hasHeader?})`                        | Gộp ba bước trên.                                                                                                                                                                                                                                            |
| `parseDateCell(s, order)`                                                    | `{ok, value: LocalDate}` hoặc `{ok:false, error: empty\|invalid\|ambiguous}`. `order`: `auto\|ymd\|dmy\|mdy`.                                                                                                                                                |
| `parseAmountCell(s)`                                                         | `Yen` có dấu, hoặc lỗi `empty\|invalid\|decimal\|negative\|out_of_range`. Dựa trên `parseYenInput` (D3).                                                                                                                                                     |
| `ImportMapping` (`version: 1`)                                               | `hasHeader`, `encoding?`, `delimiter?`, `dateOrder`, `dateColumn`, `amount` (`signed` + `negativeIs` hoặc `split` out/in), `descriptionColumn?`, `externalIdColumn?`, `noteColumn?`, `categoryColumn?`, `balanceColumn?`, `headers?`. Cột là chỉ số từ 0.    |
| `validateMapping(m, columnCount?)`                                           | Lỗi thiếu ngày/tiền, cột trùng, ngoài phạm vi.                                                                                                                                                                                                               |
| `suggestMapping(headers, base?)`                                             | Đoán từ tiêu đề EN/VI/JP, `null` nếu thiếu ngày hoặc tiền.                                                                                                                                                                                                   |
| `serializeMapping(m)` / `parseMappingProfile(jsonOrObject)`                  | Lưu/nạp hồ sơ (kiểm hình dạng và version).                                                                                                                                                                                                                   |
| `rebindMappingToHeader(m, headers)`                                          | Dò lại cột theo tên khi tệp mới đổi thứ tự cột.                                                                                                                                                                                                              |
| `validateRows(records, mapping, {expectedColumns})`                          | `RowResult[]`: `{ok:true,row}` hoặc `{ok:false,issues}`; `RowIssue = {line, column, field, code, value, message}` (message đã là tiếng Việt, có "Dòng n: "). Không dừng cả tệp.                                                                              |
| `ImportedRow`                                                                | `{line, date, direction: 'out'\|'in', amount (>0), signedAmount, description, externalId\|null, note, categoryName\|null, balance\|null}`.                                                                                                                   |
| `fingerprint`, `normalizeDescription`                                        | sha256 hex của (tài khoản, ngày, số tiền có dấu, mô tả NFKC + gộp khoảng trắng).                                                                                                                                                                             |
| `classifyDuplicates(rows, accountId, existing)`                              | Mỗi dòng: `verdict` = `new` \| `already_exists` \| `external_id_conflict` \| `possible_duplicate` + `matches` (nguồn `existing`/`file`, `by` mã ngoài/fingerprint).                                                                                          |
| `importIdempotencyKey(bytes, accountId, mapping)`                            | sha256 hex, ổn định theo thứ tự khóa của mapping, bỏ qua `headers`.                                                                                                                                                                                          |
| `previewImport(read, mapping, accountId, existing)`                          | Bước 3 trọn gói.                                                                                                                                                                                                                                             |
| `suggestCategory(name, rules, {unavailableCategoryIds?})`                    | `{suggestion: {categoryId, rule}\|null, matched, ignored}`.                                                                                                                                                                                                  |
| `validateRegexPattern(p)`, `ruleMatches`, `orderRules`                       | Regex an toàn có giới hạn.                                                                                                                                                                                                                                   |
| `reconcile({from, to, ledgerOpening, ledger, statement, statementOpening?})` | Theo ngày: đầu/vào/ra/cuối ngày của sổ, số dư sao kê, `difference` = sổ − sao kê, `status`, và `lines` (thiếu trong sổ / chỉ có trong sổ / số tiền khác).                                                                                                    |

## Quy ước cho backend

- **Mã ngoài là khóa chắc chắn**: DB vẫn phải có UNIQUE(account_id, external_id); `already_exists` /
  `external_id_conflict` chỉ phục vụ xem trước. Fingerprint **không bao giờ** là khóa, chỉ gợi ý
  (`possible_duplicate`, người dùng chọn "Giữ cả hai" hoặc "Bỏ qua dòng").
- Truyền `existing` đã lọc theo đúng tài khoản; `signedAmount` của giao dịch tồn tại tính theo tác động lên số dư
  của tài khoản đó (income/refund/transfer đến +, expense/transfer đi −).
- `categoryName` chỉ là chữ trong tệp; backend tự ánh xạ sang `category_id` (hoặc dùng `suggestCategory`).
- Chuyển nội bộ (hai dòng đối ứng) chưa được ghép ở đây: cần định danh hoặc xác nhận của người dùng (spec).
- Giới hạn kích thước tệp, số dòng, quyền và kiểm tra lại lúc ghi thuộc về server action.
- `importIdempotencyKey` đổi khi đổi mã hóa/dấu phân cách ép chọn vì chúng nằm trong mapping.

## Giả định

- 2 chữ số năm → 20YY; niên hiệu 令和/平成/昭和 (và R/H/S) được nhận, `元` = năm 1.
- Ngày `a/b/yyyy` ở `auto` chỉ tự quyết khi một vế > 12, nếu không báo `ambiguous` (người dùng chọn quy ước).
- Số tiền: `.` và `,` chỉ là dấu nhóm nghìn (như `parseYenInput`); `1,200.50` là lỗi `decimal`. Âm: `-`, `−`, `－`, `△`, `▲`, `(…)`, `…-`.
- Cột tiền ra/vào riêng: ô trống = 0, giá trị âm là lỗi, cả hai khác 0 là lỗi.
- Quy tắc danh mục: so khớp không phân biệt hoa/thường, giữ dấu tiếng Việt; quy tắc trỏ tới danh mục lưu trữ bị bỏ qua và quy tắc kế tiếp có thể thắng.
- Regex: ≤ 80 ký tự, không tham chiếu ngược/lookaround/lượng từ lồng nhau, lặp ≤ 100, đầu vào cắt ở 256 ký tự.
- Đối soát: số dư sao kê của ngày = dòng cuối trong ngày có số dư, và mang sang các ngày sau chỉ có hoạt động ở sổ.
