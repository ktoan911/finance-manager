# HANDOFF · task_d7c8c5a435fc (kiểm định vòng 3 frontend, docs/reviews/w1-frontend.md)

- Đã merge develop. FE-1 xong (commit daf74b1): safeBackHref chặt + src/lib/ui/drilldown.test.ts; bỏ it.fails/test.fail FE-1.
- FE-2 xong code (WIP): src/hooks/use-return-focus.ts, gắn vào ResponsiveDialog và ConfirmDialog; đã bỏ test.fail FE-2; e2e "trả focus" xanh trên desktop.
- Chưa làm: FE-3 (accounts-view.tsx dùng Tabs không TabsContent → đổi sang nhóm nút aria-pressed; tabs.tsx chữ tab không chọn text-foreground/60 → text-muted-foreground), rồi bỏ test.fail FE-3.
- Chưa làm: FE-5 (page.tsx: khi spending.range.start === endExclusive hiện "Kỳ này chưa bắt đầu", ẩn so sánh; bỏ test.fail FE-5).
- Chưa làm: FE-7 (thêm src/app/error.tsx, src/app/global-error.tsx dùng ErrorState; nút Thử lại: startTransition(() => { router.refresh(); reset(); }) cả ở (app)/error.tsx).
- Chưa làm: FE-8 (e2e kiểm dữ liệu sau thao tác ghi; axe cho mọi trang + khi mở hộp thoại; cổng đã cấu hình được qua E2E_PORT/E2E_REUSE).
- Chưa làm: FE-9 (transaction-form.tsx: lỗi "splits" có id, role="alert", aria-describedby trên fieldset).
- FE-4/FE-6: chờ điều phối báo backend có dataStartDate, prevAnchor/nextAnchor.
- Kiểm lại: pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e (thêm SCREENSHOTS=1 nếu cần chụp lại).
