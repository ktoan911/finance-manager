# export: xuất CSV theo bộ lọc (Đợt 3)

Thuần, import từ `@/domain/export`. Backend lọc và sắp dữ liệu (không giới hạn trang), domain chỉ dựng nội dung.

| Hàm                                                                                          | Việc                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exportTransactionsCsv(transactions, {bom?, delimiter?})`                                    | Chuỗi CSV (CRLF, kết thúc bằng CRLF). `bom: true` thêm U+FEFF; mã hóa thành byte UTF-8 là việc của route (`new TextEncoder().encode`).                                 |
| `previewExport(transactions)`                                                                | `{columns, transactionCount, rowCount, hasSplitRows}` cho hộp xem trước.                                                                                               |
| `EXPORT_COLUMNS`                                                                             | Tiêu đề tiếng Việt: Mã giao dịch, Ngày, Loại, Tài khoản, Tài khoản nhận, Danh mục, Số tiền dòng (JPY), Tổng giao dịch (JPY), Nội dung, Ghi chú, Mã ngoài, Mã liên kết. |
| `exportFileName(first, last)`                                                                | Tên tệp an toàn.                                                                                                                                                       |
| `writeCsv`, `text()`, `integer()`, `escapeCsvField`, `neutralizeFormula`, `formatCsvInteger` | Khối dựng cấp thấp.                                                                                                                                                    |

## Biểu diễn dòng tách

Mỗi dòng tách là một dòng CSV mang cùng `Mã giao dịch`, cột `Số tiền dòng` là số của dòng tách, `Tổng giao dịch` lặp lại tổng (Σ dòng = tổng). Chuyển khoản và điều chỉnh là một dòng, danh mục trống. Số tiền là số nguyên, không `¥`, không dấu nhóm; chi/thu/hoàn/chuyển luôn dương (cột Loại cho chiều), điều chỉnh có dấu.

## Chống formula injection

- **Ô văn bản** bắt đầu bằng `=` `+` `-` `@`, tab, CR hoặc LF (cả dạng full-width `＝＋－＠` sau NFKC) được thêm `'` ở đầu, rồi mới quote theo RFC 4180. Áp dụng cho cả cửa hàng, ghi chú, tên tài khoản/danh mục, mã ngoài.
- **Ô số tiền** do ta tạo từ số nguyên (`formatCsvInteger`, ném lỗi nếu không hợp lệ theo D3), không qua bước trên, nên số âm như `-500` giữ nguyên là số thật. Văn bản người dùng nhập trông như số âm (`-500`) vẫn bị thêm `'` vì không thể biết đó là chữ.
- Tiêu đề là hằng của ta, chỉ escape.

## Giả định

- Dòng "Ghi chú" của dòng tách được nối sau ghi chú giao dịch bằng `·`.
- Nhãn loại (`typeLabel`) do backend truyền (tiếng Việt) để domain không phụ thuộc UI.
