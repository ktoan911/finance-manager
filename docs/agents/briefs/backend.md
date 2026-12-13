Backend Đợt 1: repo Turso, engine ngân sách, giao dịch, dòng tiền, seed và test nghiệp vụ

## Vai trò
Bạn là **kỹ sư Claude (backend)**. Nền móng đã có: scaffold, schema, hợp đồng trong `src/contracts/`, stub query/action, fixture. Việc của bạn là thay stub bằng logic thật đọc/ghi Turso (libSQL), và chứng minh nghiệp vụ bằng test.

## Đọc trước (bắt buộc)
`docs/spec/so-tien-spec.md` (mục 4, 6.Đợt 1, 7), `docs/decisions.md` (D3–D7, D10, D11), `docs/contracts.md`, `README.md`.

## Phạm vi sở hữu
- `src/domain/**` (được mở rộng `money`/`dates`, nhưng không làm hỏng test sẵn có), `src/db/**` trừ `src/db/auth-schema.ts`, `drizzle/**`, `src/server/repo/**`, `src/server/queries/**`, `src/server/actions/**`, `src/fixtures/**`, `scripts/seed.ts`, `tests/**` trừ `tests/auth/**`, `docs/calculation-rules.md`.
- Không sửa `src/app/**`, `src/components/**` hay `src/server/auth/**`. Worker frontend và auth đang làm song song ở các phần đó.
- `src/contracts/**`: được thêm trường tùy chọn hoặc type mới, nhưng phải liệt kê trong báo cáo. Muốn đổi hay xóa trường sẵn có thì hỏi điều phối bằng `ask` trước, vì frontend đang dùng.
- Migration: cứ sinh và commit bình thường. Trước khi có DB production, điều phối có thể sinh lại migration từ đầu khi tích hợp (worker auth cũng thêm bảng).

## Khởi động sớm (quan trọng)
Bạn bắt đầu khi worker nền móng mới xong một phần. Nhánh `develop` đã có: scaffold, `src/domain/money.ts`, `src/domain/dates/`, `src/db/schema.ts` + migration, `src/db/client.ts`, `src/server/env.ts`. Nền móng **vẫn đang viết** `src/contracts/`, stub `src/server/queries|actions`, `src/fixtures/`, CI, README.
- Làm ngay phần không phụ thuộc hợp đồng: domain thuần (mục 2), repo (mục 1), test integration của nghiệp vụ (mục 5), `docs/calculation-rules.md`. Kiểu dữ liệu domain tự định nghĩa trong `src/domain/**`.
- Khi điều phối báo "nền móng đã merge", chạy `git merge develop` trong worktree, rồi làm mục 3 (thay thân stub), mục 4 (seed dùng `buildFixture`) và ánh xạ từ type domain sang view-model trong `src/contracts`.
- Không tạo file trong `src/contracts/`, `src/server/queries/`, `src/server/actions/`, `src/fixtures/` trước khi merge, để tránh xung đột với nền móng.
- Nếu buộc phải sửa `src/db/schema.ts`, hãy sửa tối thiểu và ghi lại trong báo cáo.

## Việc cần làm
1. **Repo** (Drizzle, truy vấn tham số hóa) cho mọi thực thể Đợt 1. Mọi thao tác ghi nhiều bản ghi đều nằm trong `db.transaction`. Idempotency dựa vào ràng buộc UNIQUE (`insert … on conflict do nothing`, rồi đọc lại bản gốc), không dùng kiểu "kiểm tra rồi chèn".
2. **Domain thuần**:
   - Giao dịch: tác động số dư, kiểm tổng dòng tách, chuyển nội bộ + phí, thẻ tín dụng, PASMO, hoàn tiền, điều chỉnh (D5).
   - Kỳ: tạo bản ghi kỳ khi cần, đổi lịch ngày lương có `effective_from`, kỳ chuyển tiếp, mở lại kỳ cũ giữ đúng mốc (D4).
   - Ngân sách: `computeBudgetPeriod` là nguồn tính duy nhất; transfer/advance/adjustment/reversal; cảnh báo kỳ nguồn âm; chốt kỳ + snapshot + rollover theo chính sách (idempotent, không chuyển dư phần đã dùng để bù); cờ xem lại khi dữ liệu kỳ đã chốt thay đổi (D6).
   - Dòng tiền: `currentBalance`, `availableUntilPayday` kèm dòng cấu thành, dự báo cuối ngày, điểm thấp nhất, cờ quá hạn, thiếu hụt kèm ngày/khoản (D7).
   - Chi tiêu theo danh mục, so với kỳ trước (cùng số ngày đã trôi qua và cả kỳ).
3. **Thay phần thân** mọi stub trong `src/server/queries/*` và `src/server/actions/*`, giữ nguyên chữ ký. Action làm theo thứ tự: `requireOwner()` → Zod → domain/repo → `Result`, rồi `revalidatePath` các route liên quan. Lỗi không lộ stack/SQL ra client.
4. **Seed an toàn** `pnpm db:seed`: dùng `buildFixture(todayInTokyo())`. Từ chối chạy khi `NODE_ENV=production`, hoặc khi URL không phải `file:`/localhost, trừ khi có cờ `--allow-remote-dev` VÀ biến `SEED_CONFIRM=dev`. Có `--reset` để xóa dữ liệu nghiệp vụ trước khi seed.
5. **Test** (Vitest). Integration chạy trên DB libSQL mới đã migrate:
   - Ca bắt buộc D6 đầy đủ, gồm gửi lại cùng key và hai lần gửi song song (`Promise.all`).
   - Chuyển nội bộ nguyên tử (lỗi giữa chừng thì rollback), phí chuyển.
   - Nạp PASMO là chuyển; đi tàu bằng PASMO là chi.
   - Quẹt thẻ tính chi vào ngày mua; trả thẻ không cộng chi lần nữa; dự báo dùng ngày trả và không tính trùng.
   - Hoàn tiền giảm chi của danh mục; dòng tách lệch tổng bị từ chối.
   - Kỳ rỗng; `availableUntilPayday` âm (thiếu hụt có ngày và khoản); khoản planned đã matched bị loại khỏi dự báo.
   - Sửa giao dịch cũ thuộc kỳ đã chốt sinh cờ xem lại, snapshot giữ nguyên.
   - Chạy rollover hai lần không trùng; đảo một movement chỉ được một lần.
   - Đổi ngày lương rồi mở kỳ cũ thấy đúng mốc; ngày lương 31 qua tháng 2 năm nhuận.
   - Lưu trữ tài khoản/danh mục có lịch sử; chặn xóa cứng.
   - Mọi action/query gọi `requireOwner()` (có thể mock auth trong test).
6. **`docs/calculation-rules.md`** (tiếng Việt): mô tả công thức chính xác của số dư, chi tiêu, từng cột ngân sách, rollover, ứng, đảo, chốt kỳ, availableUntilPayday, dự báo cuối ngày, xử lý thẻ/PASMO, kèm ví dụ số ca bắt buộc.

## Hoàn thành khi (chạy thật, dán kết quả)
- `pnpm lint && pnpm typecheck && pnpm test && pnpm build` qua.
- `pnpm db:migrate && pnpm db:seed --reset` trên `.data/dev.db` chạy được. Thêm một script/lệnh in ra `OverviewVM` thật từ DB, cho thấy "Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000".
- Commit theo bước (Conventional Commits) trên nhánh worktree. Không merge, không push.
- `worker_done` kèm: danh sách thay đổi, thay đổi hợp đồng (nếu có), lệnh + kết quả, giới hạn/việc còn lại.
