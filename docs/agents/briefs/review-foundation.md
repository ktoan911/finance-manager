Kiểm định độc lập vòng 1b: nghiệp vụ nền móng — tiền, ngày/kỳ, hợp đồng, fixture, seed, CI

## Vai trò
Agent kiểm định độc lập. Không sửa code tính năng. Rà, chạy, ghi lỗi theo mức độ, và viết test tái hiện trong `tests/review/**` (đánh dấu `it.fails` nếu đang lỗi).

## Đọc trước
`docs/spec/so-tien-spec.md` (mục 4, 7), `docs/decisions.md` (D3, D4, D4a, D6, D6a, D7, D11, D13), `docs/contracts.md`.

## Phạm vi rà (trên develop)
- `src/domain/money.ts`, `src/domain/dates/**`: tính kỳ lương qua cuối tháng, năm nhuận, ngày lương 29–31, ranh giới ngày Tokyo (đặc biệt 15:00Z), nửa mở, qua năm, tuần thứ Hai, quý; định dạng `¥36.000`/`−¥4.000`; `parseYenInput` (full-width, dấu, ¥, 円, số quá lớn, số thực); chia nguyên phần dư.
- `src/contracts/**`: Zod có chặn đủ không (tiền nguyên trong phạm vi, ngày hợp lệ, tổng dòng tách, chuyển cùng tài khoản, idempotencyKey bắt buộc ở mutation có thể gửi lại); view-model có đủ để thể hiện spec (6 cột ngân sách, dòng cấu thành availableUntilPayday, thiếu hụt kèm ngày/khoản…).
- `src/fixtures/**` và seed: chỉ dữ liệu hư cấu, có ca bắt buộc, xác định với `today`; seed có từ chối production/URL remote đúng không.
- `.github/workflows/ci.yml`: có đủ lint/typecheck/test/build, frozen lockfile, không lộ secret; đề xuất thêm `pnpm check:secrets` (cần `fetch-depth: 0`).
- Thử property-based (fast-check nếu tiện, có thể thêm devDependency trong nhánh của bạn) cho hàm kỳ: mọi ngày thuộc đúng một kỳ; các kỳ liền nhau không chồng không hở.

## Đầu ra
`docs/reviews/w1-foundation.md`: mã FND-1…, mức độ, file:dòng, hành vi quan sát, mong đợi, lệnh tái hiện, đề xuất sửa; kèm mục "Đã kiểm và đạt". Commit trên nhánh của bạn, sau đó `worker_done` với bảng tóm tắt.
