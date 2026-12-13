# HANDOFF — task_e5d290ac01a5 (D16.1/D16.2/D16.3), code CHƯA xanh
Đã xong (chưa chạy test):
- D16.2: contract `updateTransactionSplitInputSchema` (id?) + `confirmDetach?` (src/contracts/inputs/transactions.ts); repo `updateTransaction` đồng bộ dòng tách theo id (`planSplitSync` trong src/server/repo/transactions.ts); action truyền id/confirmDetach.
- D16.1: contract confirmRestore bắt buộc `content` + `previewHash`; VM có `previewHash`; bỏ bộ nhớ đệm trong src/server/repo/backup-restore.ts.
Đang dở:
- tests/integration/wave3-backend.test.ts: lỗi typecheck (restoreInto dùng `original` -> đổi thành `content`; ca too_new có `content` trùng key). Thêm test: previewHash lệch => CONFLICT.
- Chưa có test D16.2 (sửa số tiền dòng giữ cost_share; bỏ dòng có liên kết => CONFLICT, confirmDetach:true gỡ) và chưa cập nhật docs/contracts.md.
- D16.3 chưa làm: reset.ts `deleteBusinessData` -> dùng `wipeBusinessData` (repo/backup.ts); tạo src/fixtures/seed-wave3b.ts (2 người, 1 chia tiền, 1 nhận lại, 1 hoàn liên kết), gọi từ scripts/seed.ts --reset / insert-fixture.
Kiểm: pnpm lint && typecheck && test && test:acceptance && build && smoke; merge develop trước khi commit.
