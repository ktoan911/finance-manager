# reports: báo cáo so sánh (Đợt 3)

Hàm thuần, import từ `@/domain/reports`. Tiền là `Yen` (D3), ngày là `LocalDate` Tokyo, khoảng nửa mở (D4).

## Luồng

```
ReportTransaction[] + ReportCategory[] ──buildSpendEntries──▶ SpendEntry[]
   (tùy chọn) applyMyShare(entries, myShareByTransaction(sharing))   // thước đo "Phần tôi thực sự chịu"
   filterEntries(entries, filter) ──▶ summarizeSpending / comparePeriods / averageOfCompletedPeriods / breakdownBy
```

## API

| Hàm                                                                             | Việc                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `buildSpendEntries(txs, categories)`                                            | Chỉ `expense` (+) và `refund` (−, tính theo **ngày hoàn**, D13.4) theo từng dòng tách. Bỏ transfer/income/adjustment và giao dịch `deleted`. Nhóm = nhóm ở dòng tách ?? nhóm danh mục ?? `unassigned`.              |
| `filterEntries(entries, {accountIds, categoryIds, merchants, groups})`          | Bộ lọc. `merchants` dùng tên đã chuẩn hóa, `null` = chưa ghi cửa hàng.                                                                                                                                              |
| `summarizeSpending(entries, range)`                                             | `{total, byGroup (đủ 5 khóa, tổng = total), purchaseCount, entryCount}`.                                                                                                                                            |
| `sameDayComparison(current, comparison, asOf)`                                  | Khoảng thực dùng của hai kỳ: kỳ đang dở lấy số ngày đã qua (gồm `asOf`), giới hạn ở cuối kỳ đối chiếu (`clamped`); kỳ hoàn tất so trọn kỳ trước (`lengthsDiffer`).                                                  |
| `comparePeriods(entries, current, comparison, asOf)`                            | Tổng hai bên, `difference`, `ratio` (`null` + `noDenominator` khi mẫu số 0), cờ có dữ liệu.                                                                                                                         |
| `listPreviousPeriods(kind, current, ctx, max)`                                  | Các kỳ trước, mới nhất trước. Có kỳ chuyển tiếp thì backend tự truyền danh sách `budget_periods` đã lưu.                                                                                                            |
| `averageOfCompletedPeriods({entries, candidates, asOf, count 1–12, dataStart})` | Trung bình tối đa N kỳ **đã hoàn tất** có dữ liệu. Trả `used`, `excluded` kèm lý do (`not_completed`, `no_data`, `partial_data`), `average` làm tròn nửa ra xa 0 và `averageExact`. Kỳ ¥0 có dữ liệu vẫn được tính. |
| `compareToAverage(currentTotal, avg)`                                           | Chênh lệch tính trên trung bình chưa làm tròn rồi làm tròn.                                                                                                                                                         |
| `breakdownBy(entries, 'merchant'\|'category'\|'group', range?)`                 | Hàng `{key, purchaseCount, total, average, transactionIds, refundTransactionIds, linkedOriginalIds}` + `distinctPurchaseCount`.                                                                                     |
| `sortBreakdown(rows, 'name'\|'purchaseCount'\|'average'\|'total', dir)`         | Sắp ổn định, `null` xuống cuối.                                                                                                                                                                                     |
| `applyMyShare(entries, Map<txId, myShareNet>)`                                  | Thay dòng chi bằng phần mình (chia theo tỷ lệ, dư vào dòng cuối); bỏ dòng hoàn đã tính trong phần mình.                                                                                                             |

## Giả định

- "Số lần mua" chỉ đếm giao dịch chi; hoàn tiền giảm tổng chi nhưng không thêm lần mua. Chưa ghi cửa hàng là `key: null`.
- Kỳ chưa kết thúc (`endExclusive > asOf`, gồm kỳ đang chạy) không vào trung bình. `dataStart` là ngày dữ liệu sớm nhất của bộ lọc: kỳ bắt đầu trước nó là `partial_data`, kết thúc trước hoặc bằng nó là `no_data`.
- Chưa có hàm "Biến động trong ví" theo tài khoản thanh khoản (cần `include_in_cashflow`, trả thẻ, chuyển nội bộ): thuộc backend/queries. Với một khoản chia tiền, dùng `sharing`.
