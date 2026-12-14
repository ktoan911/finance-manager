# Brief: Sửa định dạng tiền theo đơn vị sổ và các lỗi số liệu nhỏ (UX audit)

Bạn là kỹ sư Claude dự án Sổ Tiền, làm trong worktree riêng từ `develop`. Đọc `docs/reviews/ux-audit-2026-12-14.md` (các mục #3, #30, #31, #33), `AGENTS.md`, `docs/decisions.md` (D3, D4, D7, D18, D23).

## Việc
1. **#3 (P0)** — `formatYen` viết cứng ở `src/server/repo/views/budget.ts:299` và khoảng 56 chỗ khác trong `src/`: mọi chuỗi hiển thị cho người dùng phải theo đơn vị sổ (JPY/VND) — dùng formatter nhận `currency`, hoặc trả số để client dùng `useMoney()`. Rà từng chỗ gọi, giữ nguyên chỗ chỉ dùng nội bộ/log. Thêm test VND cho các thông điệp server (cảnh báo âm, lỗi action, thông điệp quỹ, tiết kiệm, khớp kế hoạch…).
2. **#31** — ba con số "Đã chi" khác nhau giữa các trang: tìm nguyên nhân (khác định nghĩa/kỳ/loại trừ chuyển nội bộ…), thống nhất hoặc đặt nhãn rõ để người dùng hiểu vì sao khác.
3. **#30** — số dư tiền mặt âm không có cảnh báo: thêm cảnh báo hợp lý (dữ liệu cho UI hiện ở trang chủ/Tài khoản).
4. **#33** — ngày lương rơi vào cuối tuần: thêm cài đặt "Lương trả sớm khi rơi vào cuối tuần/ngày lễ" (mặc định bật theo thông lệ Nhật: lùi về ngày làm việc trước). Chỉ đổi **ngày tiền về** trong dự báo dòng tiền/"còn tiêu được đến ngày lương"/nhãn ngày lương; **không** đổi ranh giới kỳ ngân sách (D4 giữ ổn định). Ngày lễ Nhật: bảng tĩnh 2026–2028 có nguồn ghi trong code. Migration **0018** nếu cần cột cài đặt.

## Ràng buộc
Các worker song song: `advisor` (bộ tính, migration 0016), `loans` (0017), `ai-lean`, `ui-ai`. Không sửa vùng của họ; chỗ chồng lấn tối thiểu thì ghi rõ. Không gọi AI thật. Kiểm thử nhẹ D22 + cuối cùng `flock /tmp/sotien-heavy.lock pnpm test`. Ghi quyết định vào `docs/decisions.md` (D28). Commit trên nhánh của bạn, không merge; báo SHA khi xong.
