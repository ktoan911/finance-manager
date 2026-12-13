# sharing: chi hộ, chia tiền, hoàn tiền, nhận lại (Đợt 3)

Thuần, import từ `@/domain/sharing`. Một "bộ" = một giao dịch chi gốc + phần chia + hoàn tiền + khoản nhận lại.

## Hai thước đo và bất biến

```
walletMovement = −total + Σ hoàn + Σ nhận lại          (biến động tiền trong ví)
myShareNet     = phần mình − hoàn thuộc phần mình      (phần tôi thực sự chịu)
outstanding_i  = phần người i sau hoàn − đã nhận       (dương: còn cần nhận; âm: cần trả lại)
walletMovement + myShareNet + Σ outstanding = 0        (sharingInvariantHolds)
```

Ví dụ trong thiết kế: chi ¥6.000, mình ¥3.000, A ¥2.000, B ¥1.000, đã nhận ¥2.000 → ví −¥4.000, phần mình ¥3.000, còn nhận ¥1.000.

## API

| Hàm                                                                                  | Việc                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `computeSharedExpense({transactionId, total, myShare, people, refunds?, receipts?})` | `{ok:true, result}` hoặc `{ok:false, issues}`. `result`: `refundedTotal`, `refundable`, `myShareGross/myRefund/myShareNet`, `people[]` (`owedGross`, `refundReduction`, `owedNet`, `received`, `outstanding`, `stillToReceive`, `toReturn`, `status: unpaid\|partial\|settled\|overpaid`), `walletMovement`, `refundAllocations`. |
| `sharingInvariantHolds(result)`                                                      | Kiểm bất biến.                                                                                                                                                                                                                                                                                                                    |
| `planSplit(total, parties, 'equal'\|'amount')`                                       | Chia đều (phần dư dồn bên cuối, báo `remainder`/`remainderTo`) hoặc theo số tiền (tổng phải khớp).                                                                                                                                                                                                                                |
| `validateReceiptLinks(receipts, links)`                                              | Một khoản thu không được liên kết vượt số tiền nhận được.                                                                                                                                                                                                                                                                         |
| `summarizeSharing(results)`                                                          | Cộng dồn theo người trên nhiều giao dịch.                                                                                                                                                                                                                                                                                         |
| `myShareByTransaction(results)`                                                      | `Map<txId, myShareNet>` đưa cho `reports.applyMyShare`.                                                                                                                                                                                                                                                                           |

Mã lỗi: `invalid_amount`, `share_sum_mismatch`, `duplicate_person`, `unknown_person`, `refund_exceeds_refundable`, `refund_allocation_mismatch`, `refund_allocation_exceeds_share`. Thông điệp tiếng Việt, kèm `amount` (số lệch hoặc mức tối đa) khi có.

## Giả định

- Hoàn tiền không có `allocation` được quy theo tỷ lệ **phần còn lại** của mỗi bên (thứ tự: mình, rồi từng người), phần dư vào bên cuối, không bên nào bị trừ quá phần của mình. Có `allocation` thì tổng phải bằng số hoàn.
- Hoàn xong người đã trả dư thì `outstanding < 0`, `toReturn > 0` ("Cần trả lại {tên}"), không tính là nhận thêm.
- Khoản nhận lại chỉ được gắn với người có trong phần chia; việc người đó đã nhận bao nhiêu từ nhiều giao dịch thu do backend gom thành `receipts`.
- Sửa chia tiền đã có liên kết: gọi lại `computeSharedExpense` với phần mới, nếu `issues` rỗng thì giữ liên kết (backend so `people[].outstanding` cũ/mới để xem trước ảnh hưởng).
