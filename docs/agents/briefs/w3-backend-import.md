Backend Đợt 3 (A): nhập CSV, quy tắc gợi ý danh mục, cảnh báo theo ngưỡng, đối soát

Phạm vi sở hữu: `src/server/{queries,actions}/{import,rules,reconciliation}.ts`, `src/server/repo/{import,rules,alerts,reconciliation}*`.
Việc:
1. `previewImport` (giới hạn kích thước file, mã hóa, mapping, lỗi từng dòng, gợi ý trùng) và `commitImport` (idempotent theo D13.5; UNIQUE(account_id, external_id); cả lô ghi trong một transaction; áp quy tắc gợi ý danh mục). `saveImportProfile`, `abandonImport`, `getImportProfiles`.
2. Quy tắc gợi ý danh mục: CRUD, sắp thứ tự, thử quy tắc (regex an toàn có giới hạn), gợi ý khi nhập tay (dùng `suggestCategory`).
3. Cảnh báo theo ngưỡng do người dùng đặt (theo danh mục, kỳ, số dư thấp nhất…) với danh sách cảnh báo hiện hành; tránh sinh trùng.
4. Đối soát theo tài khoản và ngày (D14.2: truyền `endExclusive − 1`), `saveReconciliation`.
