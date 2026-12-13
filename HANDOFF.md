# HANDOFF · W2 frontend (task_306aaa71cca6)

Done (committed on ktoan911/w2-frontend):
- Seed D19: seed-wave2 creates rules with `materialize: false`. It writes only 1 modify (Internet 27/12, plus its plan) and 1 skip (gym), using upsertExceptionRow directly.
- Card due day 5 (build-fixture + seed schedule), so the "Trả thẻ" payment lands in the default forecast horizon.
- Item 3 (stop generating planned_items on rule create) is NOT done. Removing it breaks 6 integration tests in tests/integration/wave2-planning.test.ts and wave2-cashflow.test.ts that assert stored occurrences. Kept as is, per the brief ("Bỏ đi nếu không làm vỡ test").
- D20 backend:
  - matchPlannedItem takes `remainder` / `remainderDate`.
  - Direction/account check; remainder plan keyed `remainder:<id>`; unmatch cancels the remainder.
  - Ranking by amount gap.
  - Tests in tests/integration/match-remainder.test.ts; docs/contracts.md updated.
- D20 UI: RemainderChoice in both match panels, with a confirm dialog when the gap is over 20%.
- UI2-1 to UI2-11 all done. UI2-3 adds `getCashflow({ accountIds })` (accountScope), tested in tests/integration/cashflow-scope.test.ts.

In progress: the full gate run (unit, acceptance, build, e2e with SCREENSHOTS=1). Output goes to the scratchpad file gates.txt.

Next:
- Check gates.txt and fix any failures.
- Revert non-w2 screenshots: `git checkout -- $(git status --short docs/screenshots | grep -v /w2- | awk '{print $2}')`.
- Commit the w2-* screenshots, then send worker_done with the UI2 table.
