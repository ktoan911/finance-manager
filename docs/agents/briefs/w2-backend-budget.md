Backend Đợt 2 (B): Quỹ mục tiêu, phương pháp ngân sách và mẫu, Kakeibo, chuyển dư sang quỹ

Phạm vi sở hữu: `src/server/{queries,actions}/{goals,budget-methods,kakeibo}.ts`, `src/server/repo/{goals,budget-methods,kakeibo}*`, `src/domain/budget/**` (engine ngân sách).
Việc:
1. Quỹ mục tiêu: CRUD/lưu trữ; giữ/nhả tiền qua movement `goal_hold`/`goal_release` (idempotent), số không được vượt số đang giữ; liên kết khoản chi dùng quỹ để tiền không bị trừ hai lần.
2. Engine ngân sách theo D14.1: `goal_hold`/`goal_release` nằm trong transferIn/Out, có nhãn quỹ. Chính sách phần dư `to_goal` khi chốt kỳ ghi vào quỹ, idempotent.
3. Phương pháp ngân sách: lưu cấu hình; `previewBudgetTemplate` (không ghi) và `applyBudgetTemplate` (idempotent, có lịch sử áp dụng) cho phong bì, zero-based (tiền chưa phân bổ), pay yourself first (thứ tự ưu tiên), sinking funds (dư làm tròn dồn kỳ cuối), 50/30/20 (tỷ lệ chỉnh được, theo D13.2), cộng kết hợp nhiều phương pháp. Mỗi đồng giữ cho quỹ chỉ được tính một lần (có test bất biến).
4. Kakeibo: câu hỏi phản tư và ghi chú cuối kỳ.
Lưu ý: worker A sẽ đọc Σ goal_hold − goal_release để đưa vào dòng tiền. Bạn giữ đúng ngữ nghĩa này.
