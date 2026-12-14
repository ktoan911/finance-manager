# Trạng thái điều phối (lưu lúc tạm dừng vì hạn mức Claude ~90%, 2026-12-13 ~22:40 JST)

Run Orca: `run_eb857023268e`. Nhánh tích hợp: `develop` (đã push). `main` chưa đụng.

## Đã merge vào develop
Đợt 1 đầy đủ: nền móng, auth, backend, frontend, deploy/smoke/CSP, sửa SEC-1..13, FND-1..9, ARCHIVED, closedSnapshot, UI-1..10.
Nghiệm thu độc lập 56/56. Đợt 2/3: domain thuần (planning, import, reports/sharing/export/backup), data model + migration 0006/0007, backend 2B (quỹ/phương pháp/kakeibo), backend 3A (import/rules/alerts/reconcile), backend 3B (báo cáo/chia tiền/xuất/backup). Thiết kế Đợt 1–3, rà ảnh vòng 1 và vòng 2.

## Worker đang tạm dừng (mỗi worktree có HANDOFF.md + commit wip)
| Dispatch | Worktree | Việc |
|---|---|---|
| ctx_7a4fb510dd93 | w1-backend | Sửa BE-1..8 (D4c, D6b, D9a, lọc SQL, region hnd1, migration 0008 chỉ mục) + prevAnchor/nextAnchor + dataStartDate (FE-4/6) |
| ctx_652804ee3a2a | w1-frontend | Sửa FE-1 (open redirect, ưu tiên), FE-2,3,5,7,8,9; sau đó FE-4/6 khi backend có trường mới |
| ctx_9ecf0638644d | w1-foundation | Backend 2A: định kỳ, thẻ, khớp, mô phỏng; mở rộng getCashflow SAU khi BE-3 merge. Tiền giữ quỹ lấy từ goalsRepo.totalHeld()/totalGoalHeld() (đã trừ goal_spendings, gồm rollover to_goal), không trừ lại |
| ctx_380718bddb1b | w3-import | 3A tiếp: getAlerts không ghi DB + dismissAlert, cảnh báo số dư thấp nhất, seed-wave3 |
| ctx_e18fa75efa5d | w1-auth | 3B tiếp (D16): restore content+previewHash, updateTransaction giữ id dòng tách (chống mất dữ liệu), wipeBusinessData chung, seed-wave3b |
| ctx_0d7955404123 | w2-frontend | UI Đợt 2 |
| ctx_7d497e986733 | w3-frontend | UI Đợt 3 |
| ctx_fd8834ee55f5 | w4-savings | Domain máy tính lãi tiết kiệm (D15) |
| ctx_8be15af74a9a | w1-review-sec | Kiểm định vòng 4: backend 3A |
| ctx_8776d139126a (Codex, vẫn chạy) | w1-design | Ý tưởng + thiết kế máy tính lãi tiết kiệm |

## Việc chưa giao (làm khi tiếp tục)
- Rà ảnh vòng 2 **chưa đạt**: chặn bởi UI-3 (dải nút phủ nội dung), UI-5 (vùng chạm), UI-11 (so sánh số chốt trên mobile), UI-12 (xác nhận lại khi số nguồn đổi) → giao frontend W1 (docs/design/review-w1-screenshots.md mục Vòng 2).
- 2B tiếp: gắn nhãn quỹ D14.1 vào BudgetLineVM (views + contract), seed-wave2 (quỹ, cấu hình phương pháp, kakeibo).
- Gom UNIQUE cho reconciliations vào migration sau 0008.
- Sau savings domain + ý tưởng Codex: duyệt luật gợi ý, giao backend + UI máy tính tiết kiệm.
- Điều kiện đưa `main` lên: nghiệm thu Đợt 1 đạt (rà ảnh Đạt + BE-1..8 + FE-1..9 đã sửa, cổng xanh).

## Cách tiếp tục
1. Chủ dự án đổi tài khoản Claude (`orca account add` + `orca account select --agent claude --account <email>`; phiên điều phối: `/login`).
2. Điều phối kiểm `orca account list --json` (rateLimits.claude) và tài nguyên máy (`free -h`, load).
3. Với từng worker tạm dừng: trả lời `ask` của nó để làm tiếp. Nếu tiến trình cũ không dùng được tài khoản mới thì `worker-stop` rồi `worker-start --task <id> --retry-of <dispatch>` (đọc HANDOFF.md).
4. Giới hạn tải: tối đa ~6 worker Claude cùng lúc; RAM trống > 3 GB; swap không đầy.

## WIP đã lưu và câu hỏi đang chờ trả lời (reply --id để đánh thức)
| Worktree | WIP | Message chờ | Ghi chú |
|---|---|---|---|
| w1-backend | d65847e | msg_e126e319c206 | BE-1..8 đã commit ở 18868c4; FE-4/6 (prevAnchor/nextAnchor, dataStartDate, periodHasData) viết xong, test riêng đạt, chưa chạy lại toàn bộ |
| w1-frontend | 1a573e3 | msg_ee4b17bd8865 | FE-1..9 dở |
| w1-foundation (2A) | d58eb7e | msg_50c887b1fdbc | định kỳ/thẻ/khớp/mô phỏng/seed-wave2 xong; còn getCashflow (chờ BE merge), chưa chạy acceptance/build |
| w3-import (3A) | 7d8197f | msg_4d55338e5099 | |
| w1-auth (3B) | 1753b02 | msg_27dd0a4bd96e | code chưa xanh |
| w2-frontend | 02d9259 | msg_451a0694edc6 | |
| w3-frontend | 812a559 | msg_5152cdc8d232 | |
| w4-savings | 59eef7e | msg_0d07046f5e72 | |
| w1-review-sec (vòng 4) | 75fffcc | msg_bd6705a4db0a | |

Thứ tự đề nghị khi tiếp tục: đánh thức backend W1 trước (merge BE-1..8, mở khóa cho 2A/getCashflow và FE-4/6), frontend W1 (FE-1 bảo mật), 3B (D16.2 chống mất dữ liệu); sau đó các worker còn lại, giữ ≤ 6 worker Claude cùng lúc.

## Cập nhật sau khi tạm dừng
- 2A (ctx_9ecf0638644d) đã gửi worker_done → task đóng ở WIP d58eb7e (lint/typecheck/test 940 qua; chưa chạy acceptance/build). Còn lại phải **giao task mới**: mở rộng getCashflow (goalReserve vào cashflowCore, component goal_hold, occurrence định kỳ ảo, outstanding kế hoạch trả thẻ) sau khi merge BE-1..8; logic khớp nằm ở src/server/repo/matching.ts. Cần merge nhánh ktoan911/w1-foundation@d58eb7e trước.
- frontend W1 (ctx_652804ee3a2a) và w2-frontend (ctx_0d7955404123) kết thúc lượt khi đang tạm dừng (dispatch vẫn mở): khi tiếp tục dùng `orchestration send --to dispatch:<id>` thay vì reply.
- 3A (ctx_380718bddb1b) đã **xong** (không dừng): getAlerts chỉ đọc + dismissAlert/restoreAlert, scope cashflow (số dư thấp nhất), seed-wave3; lint/typecheck/test 921/acceptance 56/56/build qua. Khi tích hợp: migration `0008_alert_cashflow_scope.sql` **trùng số** với 0008 của backend W1 → đánh lại số (W1 = 0008, 3A = 0009, sửa `_journal.json` + snapshot, hoặc sinh lại theo D14.3); seed phải xóa dữ liệu Đợt 2/3 trước khi chèn (gộp vào wipeBusinessData theo D16.3).
- Backend W1 (ctx_7a4fb510dd93) đã **xong** BE-1..8 + FE-4/6 (TimeFilterNavVM ở OverviewVM.filter.nav, TransactionListVM.nav, CashflowVM.historyNav, BudgetPeriodVM.nav); lint/typecheck/test 844/acceptance 56/56/build qua; perf 20k giao dịch: getOverview 36 ms, transferBudget 13 ms/9 câu. **Không có migration 0008** → migration 0008 của 3A không còn trùng số. Khi tiếp tục: merge w1-backend trước, rồi w1-foundation@d58eb7e (2A), w3-import (3A); báo frontend W1 làm FE-4/6 với TimeFilterNavVM; giao task getCashflow cho 2A.
- Codex (ctx_8776d139126a) đã **xong** thiết kế máy tính lãi tiết kiệm @ c38ac4e (nhánh ktoan911/w1-design): savings-ideas/rules/spec/copy-vi-savings, 6 màn hình, 14 luật. Khi tiếp tục: merge, **duyệt 8 đề xuất sửa D15** (làm tròn/đơn vị gốc tính lãi, biên ngày/ngày thực trả, rút sớm và định giá cuối kỳ, tách kỳ nhập gốc khỏi trả lãi/thuế, mô hình từng lần góp, lãi kỳ tái tục và nơi nhận tiền, dòng góp tương đương/lợi suất có ngày, chứng minh mức góp tối thiểu) → cập nhật D15 → gửi cho worker w4-savings (msg_0d07046f5e72) trước khi nó làm engine.
- Kiểm định vòng 4 (ctx_8be15af74a9a) **xong** @ 2b5f235 (ktoan911/w1-review-sec): docs/reviews/w3-import.md, tests/review/import-review.test.ts. **HIGH IMP-1** ReDoS: regex quy tắc ((a|a)*c, ((a+))+c, (.|.)*c) 28 ký tự mất 3–12 s trong transaction ghi của previewImport → dùng engine regex tuyến tính (ví dụ RE2/re2-wasm) hoặc chỉ cho chứa/bắt đầu bằng + giới hạn, và chạy quy tắc NGOÀI transaction ghi. MEDIUM IMP-2 giới hạn 5 MB vượt body server action 1 MB / Vercel 4,5 MB (chọn ≤ 4 MB hoặc tải qua route handler); IMP-3 đối soát lấy số dư theo dòng cuối tệp (sai khi sao kê xếp mới nhất trước); IMP-4 nhập CSV không tạo được transfer (trả thẻ/nạp PASMO thành chi, trái D5) → cho đánh dấu dòng là chuyển nội bộ + chọn tài khoản đối ứng, gợi ý ghép cặp. LOW IMP-5..7. Giao cho 3A (ctx_380718bddb1b) khi tiếp tục; IMP-1 ưu tiên.
- 3B (ctx_e18fa75efa5d) **xong** D16.1/2/3 @ acb1fe8 (ktoan911/w1-auth): restore content+previewHash, updateTransaction giữ id dòng tách + confirmDetach, wipeBusinessData chung, seed-wave3b; test 1024/acceptance 56/56/build/smoke qua. Còn: UI hộp xác nhận confirmDetach (giao frontend W1 hoặc W3), test bấm đúp confirmDetach song song.

## Tiếp tục lúc 22:50 (tài khoản Claude mới, session 9%)
- Đã merge vào develop: w1-auth (3B D16), w3-import (3A alerts/seed), w1-foundation (2A), w1-design (savings design), w1-review-sec (vòng 4); giải xung đột seed.ts/reset.ts; cổng xanh (1066 test, acceptance 56/56), push b168d13. Chưa merge w1-backend (API DataSet mới làm vỡ code Đợt 2/3) → backend W1 đang tự merge + sửa.
- D15a đã chốt. Đang chạy: backend W1 (DataSet), 3A (IMP-1..7), frontend W1 (FE + UI-3/5/11/12 + confirmDetach), w2-frontend, w3-frontend, w4-savings, Codex (user-guide). Hàng chờ: 2A getCashflow (sau backend W1), kiểm định backend Đợt 2 (2A+2B), Codex rà ảnh Đợt 2/3.
- Lưu ý: `worker-start --retry-of` bị từ chối khi dispatch chưa settled; dùng `send --to dispatch:<id>` để mở lại phiên (tiến trình mới dùng tài khoản đang chọn).

## Cập nhật 2026-12-14 00:30 (Claude phiên 82%, D21: kỹ sư mới giao Codex)
develop = 0bcb557 (đã push): Đợt 1–3 + D18 (backend + UI) + máy tính tiết kiệm đã merge; 1317 test, nghiệm thu 57/57, build xanh; migration tới 0012.
Đang chạy:
- Claude w2-frontend (ctx_a73720beb11e): seed D19, D20 khớp một phần (migration 0013 nếu cần), UI2-1..11.
- Codex cx-d18 (ctx_7ac8b38d2092): D18 backend còn lại (tên cột CSV theo currency, thông điệp server, lịch sử currency_changes, dryRun ví dụ) + savings dùng MoneyInput chung.
- Codex cx-review4 (ctx_fadec7e3d3ca): rà ảnh Đợt 1 vòng 4 (kết luận nghiệm thu), currency-*, savings-*.
Hàng chờ (giao Codex nếu Claude thấp):
1. Sau khi w2-frontend xong: chuyển các file Đợt 2 sang useMoney/formatMoney (danh sách trong báo cáo D18 của frontend W1: cashflow/*, recurring/*, cards/card-view, matching/*, simulation/simulation-form, goals/*, budget-methods/*, kakeibo/kakeibo-view), UI-13 trên forecast-chart Đợt 2 (trục '¥1.000k'), nút "Tính lãi tiết kiệm" ở trang Quỹ mục tiêu → /tiet-kiem/tinh-nguoc?quy=<id>.
2. Kiểm định: savings full-stack; frontend Đợt 2/3 + D18 UI (code review như vòng 3).
3. Sửa theo kết quả rà ảnh CUR-/SAV-/UI2-.
4. Nghiệm thu cuối: lint/typecheck/test/acceptance/build/e2e đầy đủ, check:secrets, README/docs bàn giao, tổng kết từng đợt; nếu Codex kết luận Đợt 1 đạt → fast-forward main = develop và push.

## 2026-12-14 00:50 — chủ dự án đi ngủ, yêu cầu xong hết trước sáng
main = v0.1.0 (63a4937). develop đang tiến. Đang chạy: Claude w2-frontend (D20+UI2), Codex cx-cur-sav (CUR/SAV), Codex cx-docs (README/HANDOFF).
Sau 01:30 (Claude reset): (a) briefs/d18-wave2-sweep.md khi w2-frontend xong; (b) briefs/light-review-final.md (Claude, kiểm định nhẹ); (c) sửa FIN-*; (d) cổng cuối (D22: test, acceptance, build, e2e, check:secrets) → điền số liệu vào docs/HANDOFF.md → main = develop + tag v1.0.0 → push.

## 2026-12-14 ~01:25 — HOÀN TẤT, phát hành v1.0.0
Cổng cuối trên a870b6f: lint/typecheck 0 lỗi; vitest 1.347 đạt (0 it.fails); acceptance 57/57; migrate 0000→0014 + seed; build; e2e 132 đạt / 0 lỗi; check:secrets sạch. Đã sửa FIN-1..6 (D20a, D23) và hồi quy layout key. main = develop, tag v1.0.0. Không còn worker nào chạy. Việc còn lại thuộc chủ dự án: cấu hình Turso/Vercel/Google rồi chạy migration + smoke theo docs/deploy.md; các mục giai đoạn 2 ghi trong docs/HANDOFF.md.

## 2026-12-14 tối — Giai đoạn "AI làm trung tâm"

- Chủ dự án tự merge PR #1 (đăng nhập mật khẩu, D8a) và #2 (trợ lý Groq, D24); develop/main = 1bb0a31 trước giai đoạn này.
- Đo Groq miễn phí thật (`qwen/qwen3.8-27b`): ITPM 7.000, TPM 8.000, OTPM 1.000, 100 req/ngày; app gửi 5.247 token cố định → ảnh 7.295 (413), vòng 2 7.589 (413). Script chẩn đoán: scratchpad `groq-diag.mts` (key trong `.env.local`, gitignored; nhắc chủ dự án đổi key sau).
- Thiết kế: `docs/superpowers/specs/2026-12-14-ai-center-design.md` (phương án A: bộ tính tất định + AI diễn giải).
- Workers (Opus 5.5, worktree từ develop ef4a4de / 1bb0a31):
  - `ai-lean` ctx_87b683612cf1 — D24a gọn công cụ, ngân sách token, hóa đơn hai bước, chờ rate limit.
  - `advisor` ctx_c3676b228cb4 — D25 domain + contract `src/contracts/advisor.ts` (báo SHA sớm) + migration 0015 + đánh giá tháng.
  - `ui-ai` ctx_c1303c748448 — D26 bố cục AI trung tâm + panel trợ lý + sửa biểu đồ dự báo (commit riêng, báo SHA sớm).
- Sau khi merge: điều phối chạy lại groq-diag + bộ câu hỏi thật; kết quả kém → khuyên chủ dự án đổi model/nâng gói (chủ dự án dặn).

## 2026-12-15 ~01:00 — chủ dự án đi ngủ, điều phối tự quyết (autonomy)

- Đã merge vào develop (7360973, đã push): be-fix (#3 #30 #31 #33, migration 0016_payday_early), advisor (P0 #1 #2 #4 #11 #27 + D25b 50/30/20, kế hoạch tháng, tự phân bổ/tự bù, tiền thừa → tiết kiệm; migration 0017_advisor_auto, giữ SQL tay của advisor), ui-ai (UX trang chủ…), jars (D29), ai-lean (chỉ Cloudflare, UX trợ lý, parity, CSV AI, giọng nói).
- Đang chạy: loans (0018_loans, contract getLoanRepaymentsDue + createLoan/recordLoanPayment/settleLoan/updateLoan/archiveLoan), ui-ai (UI kế hoạch tháng/nhật ký AI/toast), ui-pages (dọn trang + nhắc hạn + ≈VND + PWA + D31), ai-lean (công cụ D25b + hũ + điền sẵn form để parity xanh).
- Sau khi loans merge: mở lại advisor (ctx_caee28d9eef9) để đưa trả nợ vào xô 20%; gửi ai-lean làm công cụ vay/nợ.
- D31 (điều phối quyết): gộp Tổng quan, hạ cấp Mẫu ngân sách — giao ui-pages.
- Tài khoản: Claude system 71% (reset 4:20) → đã chọn account 2 nbt.linh (28%) cho launch mới; hết cả hai → Codex.
- Cổng cuối trước main: full test (parity phải xanh), build, e2e đầy đủ, check:secrets, migrate DB trống, kiểm thử sống Cloudflare, rà BACKLOG-2026-12-15.md, cập nhật HANDOFF/deploy (migration 0015–0018 trên Turso; env CLOUDFLARE_*; xóa GROQ_*), rồi merge main + push (chủ dự án đã cho phép).

## 2026-12-15 — v1.1.0 hoàn tất

- Mọi nhánh của giai đoạn "AI làm trung tâm" đã merge vào develop. Cổng cuối: test 1.680, nghiệm thu 57/57, build, e2e 181/0, check:secrets sạch, migrate 0000→0019 + seed, kiểm thử sống Cloudflare 13 câu.
- Sửa ở bước cổng cuối: link sao lưu trùng ở Cài đặt; nghiệm thu lịch lương theo D28; hover nút chính đủ tương phản (`--primary-hover`); axe đợi hiệu ứng kết thúc.
- main fast-forward lên develop, tag v1.1.0, push (chủ dự án đã cho phép). Việc của chủ dự án: migration 0015–0019 trên Turso, env CLOUDFLARE_* trên Vercel, xóa GROQ_*, đổi key/token đã dán vào chat.
