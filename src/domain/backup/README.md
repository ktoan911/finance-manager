# backup: phong bì sao lưu JSON (Đợt 3)

Thuần, không biết schema bảng. Import từ `@/domain/backup`. Envelope D13.6: `{ format: "so-tien-backup", schemaVersion, exportedAt (ISO UTC), appVersion, data: { [bảng]: bản ghi[] } }`; mỗi bản ghi cần `id` chuỗi.

## API

| Hàm / kiểu                                                                                                  | Việc                                                                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createBackupEnvelope({schemaVersion, exportedAt: Date\|string, appVersion, data})`, `serializeBackup(env)` | Tạo (kiểm Zod) và ghi JSON. Bảng secrets/auth không đưa vào `data` (việc của backend).                                                                                                                        |
| `backupEnvelopeSchema`                                                                                      | Zod schema của envelope.                                                                                                                                                                                      |
| `createMigratorRegistry([{from, to, description?, migrate(data)}])`                                         | Đăng ký migrator (to > from, mỗi `from` một cái). `plan(from, to)`, `oldestSupported(current)`. Migrator thuần, chạy trên bản sao.                                                                            |
| `parseBackup(textOrObject, spec)`                                                                           | `{ok:true, envelope (đã chuyển lên currentVersion), fileVersion, migrations[], summary, issues[], restorable}` hoặc `{ok:false, error:{code, message (vi), table?, recordIndex?, fileVersion?, supported?}}`. |
| `BackupSpec`                                                                                                | `{currentVersion, registry, requiredTables, references?: [{table, field, refTable, nullable?}]}` do backend khai báo.                                                                                         |
| `summarizeBackup(env)`                                                                                      | Số bản ghi theo bảng (sắp theo tên), tổng, thời điểm, phiên bản.                                                                                                                                              |
| `previewRestore(env, currentIds)`                                                                           | Theo bảng: hiện tại / sau khôi phục / thêm / thay / không còn (ghi đè toàn bộ).                                                                                                                               |
| `findBackupIssues(data, references)`                                                                        | Id trùng và tham chiếu tới bản ghi không có trong tệp.                                                                                                                                                        |

Mã lỗi: `invalid_json`, `wrong_format`, `invalid_envelope`, `version_too_new`, `version_too_old`, `migration_failed`, `missing_table`, `invalid_records`.

## Quy ước phiên bản

Bằng `currentVersion` thì nhận; thấp hơn và có chuỗi migrator liên tục thì chạy chuỗi và báo `migrations` để hiện trong xem trước; cao hơn, hoặc thấp hơn mà không có đường đi, thì từ chối: "Phiên bản tệp {v} chưa được hỗ trợ. Có thể khôi phục các phiên bản {min}–{max}." Dừng trước xác nhận.

## Giả định

- Lỗi cấu trúc là `ok:false`; tham chiếu sai/trùng id là `ok:true` với `issues` và `restorable:false`, để UI vẫn hiện xem trước và danh sách vấn đề. Backend không được ghi khi `restorable` là false.
- Tệp có thể mở đầu bằng BOM. Khóa ngoài thiếu ở cột không `nullable` bị tính là tham chiếu sai.
- Ghi, giao dịch DB nguyên tử và idempotency của khôi phục thuộc về backend.
