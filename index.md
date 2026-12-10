# Notes page (#350 S2) implementation screenshots

Storybook stories (`SpecFlow/Screens/Specification Notes`, Overview from the same fixtures), DSF 2, light and dark. Desktop 1440 (`d…`), phone 320/375/390 (`m<width>-…`). No page-level horizontal overflow in any shot.

Filter (owner's variant B, `SegmentedControl layout="fit"`): one row where the labels fit (English, 1-digit counts), 2×2 otherwise (Polish: d21, d26, m*-10; large counts in English: d27, m*-22). Re-shot after variant B: every `d…` and m*-01, 02, 10, 14, 22; other phone shots (details, dialogs, Overview) show no filter.

P2.2 (owner review of PR #355): the segments have equal widths, so `fit` now keeps one row only while the widest label with its segment padding fits a quarter of the control; the labels together fitting is no longer enough. Re-shot: m*-01, m*-02, m*-14 and m*-22. At 320 px (m320-01, 02, 14) and for large counts at 375/390 (m375-22, m390-22) the filter is now 2×2 instead of one row whose "Rejected" label had squeezed its segment padding (down to 5 px). Desktop and Polish shots were already 2×2 and are unchanged. New edge case: [p22-segmented-fit-cases-light.png](p22-segmented-fit-cases-light.png), [p22-segmented-fit-cases-dark.png](p22-segmented-fit-cases-dark.png) (the contract story: one row with 2- and 3-digit counts, two columns for unequal labels, one column when a label does not fit two columns, and a label wider than the whole control wrapping inside its segment).

| Shot | Files |
|---|---|
| d01-open-selected | [d01-open-selected-dark.png](d01-open-selected-dark.png), [d01-open-selected-light.png](d01-open-selected-light.png) |
| d02-done-task-created | [d02-done-task-created-dark.png](d02-done-task-created-dark.png), [d02-done-task-created-light.png](d02-done-task-created-light.png) |
| d03-rejected | [d03-rejected-dark.png](d03-rejected-dark.png), [d03-rejected-light.png](d03-rejected-light.png) |
| d04-open-again | [d04-open-again-dark.png](d04-open-again-dark.png), [d04-open-again-light.png](d04-open-again-light.png) |
| d05-conflict | [d05-conflict-dark.png](d05-conflict-dark.png), [d05-conflict-light.png](d05-conflict-light.png) |
| d06-empty-filter | [d06-empty-filter-dark.png](d06-empty-filter-dark.png), [d06-empty-filter-light.png](d06-empty-filter-light.png) |
| d07-no-notes | [d07-no-notes-dark.png](d07-no-notes-dark.png), [d07-no-notes-light.png](d07-no-notes-light.png) |
| d08-resolve-task-picker | [d08-resolve-task-picker-dark.png](d08-resolve-task-picker-dark.png), [d08-resolve-task-picker-light.png](d08-resolve-task-picker-light.png) |
| d08b-resolve-task-picker-open | [d08b-resolve-task-picker-open-dark.png](d08b-resolve-task-picker-open-dark.png), [d08b-resolve-task-picker-open-light.png](d08b-resolve-task-picker-open-light.png) |
| d09-resolve-validation | [d09-resolve-validation-dark.png](d09-resolve-validation-dark.png), [d09-resolve-validation-light.png](d09-resolve-validation-light.png) |
| d10-resolve-tasks-unavailable | [d10-resolve-tasks-unavailable-dark.png](d10-resolve-tasks-unavailable-dark.png), [d10-resolve-tasks-unavailable-light.png](d10-resolve-tasks-unavailable-light.png) |
| d11-retarget-dialog | [d11-retarget-dialog-dark.png](d11-retarget-dialog-dark.png), [d11-retarget-dialog-light.png](d11-retarget-dialog-light.png) |
| d12-reopen-dialog | [d12-reopen-dialog-dark.png](d12-reopen-dialog-dark.png), [d12-reopen-dialog-light.png](d12-reopen-dialog-light.png) |
| d13-overview-mixed | [d13-overview-mixed-dark.png](d13-overview-mixed-dark.png), [d13-overview-mixed-light.png](d13-overview-mixed-light.png) |
| d14-overview-only-closed | [d14-overview-only-closed-dark.png](d14-overview-only-closed-dark.png), [d14-overview-only-closed-light.png](d14-overview-only-closed-light.png) |
| d15-overview-long-titles | [d15-overview-long-titles-dark.png](d15-overview-long-titles-dark.png), [d15-overview-long-titles-light.png](d15-overview-long-titles-light.png) |
| d16-long-titles-and-body | [d16-long-titles-and-body-dark.png](d16-long-titles-and-body-dark.png), [d16-long-titles-and-body-light.png](d16-long-titles-and-body-light.png) |
| d17-selection-before-resolve | [d17-selection-before-resolve-dark.png](d17-selection-before-resolve-dark.png), [d17-selection-before-resolve-light.png](d17-selection-before-resolve-light.png) |
| d18-selection-after-resolve | [d18-selection-after-resolve-dark.png](d18-selection-after-resolve-dark.png), [d18-selection-after-resolve-light.png](d18-selection-after-resolve-light.png) |
| d19-ended-specification | [d19-ended-specification-dark.png](d19-ended-specification-dark.png), [d19-ended-specification-light.png](d19-ended-specification-light.png) |
| d20-load-error | [d20-load-error-dark.png](d20-load-error-dark.png), [d20-load-error-light.png](d20-load-error-light.png) |
| d21-details-polish | [d21-details-polish-dark.png](d21-details-polish-dark.png), [d21-details-polish-light.png](d21-details-polish-light.png) |
| d22-reject-dialog | [d22-reject-dialog-dark.png](d22-reject-dialog-dark.png), [d22-reject-dialog-light.png](d22-reject-dialog-light.png) |
| d23-dialog-specification-ended | [d23-dialog-specification-ended-dark.png](d23-dialog-specification-ended-dark.png), [d23-dialog-specification-ended-light.png](d23-dialog-specification-ended-light.png) |
| d24-dialog-refused-busy | [d24-dialog-refused-busy-dark.png](d24-dialog-refused-busy-dark.png), [d24-dialog-refused-busy-light.png](d24-dialog-refused-busy-light.png) |
| d25-commit-failed-after-resolve | [d25-commit-failed-after-resolve-dark.png](d25-commit-failed-after-resolve-dark.png), [d25-commit-failed-after-resolve-light.png](d25-commit-failed-after-resolve-light.png) |
| d26-list-pl-open-filter | [d26-list-pl-open-filter-dark.png](d26-list-pl-open-filter-dark.png), [d26-list-pl-open-filter-light.png](d26-list-pl-open-filter-light.png) |
| d27-large-counts-en | [d27-large-counts-en-dark.png](d27-large-counts-en-dark.png), [d27-large-counts-en-light.png](d27-large-counts-en-light.png) |
| m320-01-list | [m320-01-list-dark.png](m320-01-list-dark.png), [m320-01-list-light.png](m320-01-list-light.png) |
| m320-02-list-long-titles | [m320-02-list-long-titles-dark.png](m320-02-list-long-titles-dark.png), [m320-02-list-long-titles-light.png](m320-02-list-long-titles-light.png) |
| m320-03-details-open-again | [m320-03-details-open-again-dark.png](m320-03-details-open-again-dark.png), [m320-03-details-open-again-light.png](m320-03-details-open-again-light.png) |
| m320-04-details-open-again-history | [m320-04-details-open-again-history-dark.png](m320-04-details-open-again-history-dark.png), [m320-04-details-open-again-history-light.png](m320-04-details-open-again-history-light.png) |
| m320-05-details-done | [m320-05-details-done-dark.png](m320-05-details-done-dark.png), [m320-05-details-done-light.png](m320-05-details-done-light.png) |
| m320-06-details-conflict | [m320-06-details-conflict-dark.png](m320-06-details-conflict-dark.png), [m320-06-details-conflict-light.png](m320-06-details-conflict-light.png) |
| m320-07-long-title-details | [m320-07-long-title-details-dark.png](m320-07-long-title-details-dark.png), [m320-07-long-title-details-light.png](m320-07-long-title-details-light.png) |
| m320-08-code-block | [m320-08-code-block-dark.png](m320-08-code-block-dark.png), [m320-08-code-block-light.png](m320-08-code-block-light.png) |
| m320-09-resolve-task-picker | [m320-09-resolve-task-picker-dark.png](m320-09-resolve-task-picker-dark.png), [m320-09-resolve-task-picker-light.png](m320-09-resolve-task-picker-light.png) |
| m320-09b-resolve-task-picker-open | [m320-09b-resolve-task-picker-open-dark.png](m320-09b-resolve-task-picker-open-dark.png), [m320-09b-resolve-task-picker-open-light.png](m320-09b-resolve-task-picker-open-light.png) |
| m320-10-list-pl | [m320-10-list-pl-dark.png](m320-10-list-pl-dark.png), [m320-10-list-pl-light.png](m320-10-list-pl-light.png) |
| m320-11-details-pl | [m320-11-details-pl-dark.png](m320-11-details-pl-dark.png), [m320-11-details-pl-light.png](m320-11-details-pl-light.png) |
| m320-12-overview | [m320-12-overview-dark.png](m320-12-overview-dark.png), [m320-12-overview-light.png](m320-12-overview-light.png) |
| m320-13-overview-long-titles | [m320-13-overview-long-titles-dark.png](m320-13-overview-long-titles-dark.png), [m320-13-overview-long-titles-light.png](m320-13-overview-long-titles-light.png) |
| m320-14-empty-filter | [m320-14-empty-filter-dark.png](m320-14-empty-filter-dark.png), [m320-14-empty-filter-light.png](m320-14-empty-filter-light.png) |
| m320-15-no-notes | [m320-15-no-notes-dark.png](m320-15-no-notes-dark.png), [m320-15-no-notes-light.png](m320-15-no-notes-light.png) |
| m320-16-load-error | [m320-16-load-error-dark.png](m320-16-load-error-dark.png), [m320-16-load-error-light.png](m320-16-load-error-light.png) |
| m320-17-ended-specification | [m320-17-ended-specification-dark.png](m320-17-ended-specification-dark.png), [m320-17-ended-specification-light.png](m320-17-ended-specification-light.png) |
| m320-18-resolve-validation | [m320-18-resolve-validation-dark.png](m320-18-resolve-validation-dark.png), [m320-18-resolve-validation-light.png](m320-18-resolve-validation-light.png) |
| m320-19-reject-dialog | [m320-19-reject-dialog-dark.png](m320-19-reject-dialog-dark.png), [m320-19-reject-dialog-light.png](m320-19-reject-dialog-light.png) |
| m320-20-dialog-specification-ended | [m320-20-dialog-specification-ended-dark.png](m320-20-dialog-specification-ended-dark.png), [m320-20-dialog-specification-ended-light.png](m320-20-dialog-specification-ended-light.png) |
| m320-21-overview-none | [m320-21-overview-none-dark.png](m320-21-overview-none-dark.png), [m320-21-overview-none-light.png](m320-21-overview-none-light.png) |
| m320-22-large-counts-en | [m320-22-large-counts-en-dark.png](m320-22-large-counts-en-dark.png), [m320-22-large-counts-en-light.png](m320-22-large-counts-en-light.png) |
| m375-01-list | [m375-01-list-dark.png](m375-01-list-dark.png), [m375-01-list-light.png](m375-01-list-light.png) |
| m375-02-list-long-titles | [m375-02-list-long-titles-dark.png](m375-02-list-long-titles-dark.png), [m375-02-list-long-titles-light.png](m375-02-list-long-titles-light.png) |
| m375-03-details-open-again | [m375-03-details-open-again-dark.png](m375-03-details-open-again-dark.png), [m375-03-details-open-again-light.png](m375-03-details-open-again-light.png) |
| m375-04-details-open-again-history | [m375-04-details-open-again-history-dark.png](m375-04-details-open-again-history-dark.png), [m375-04-details-open-again-history-light.png](m375-04-details-open-again-history-light.png) |
| m375-05-details-done | [m375-05-details-done-dark.png](m375-05-details-done-dark.png), [m375-05-details-done-light.png](m375-05-details-done-light.png) |
| m375-06-details-conflict | [m375-06-details-conflict-dark.png](m375-06-details-conflict-dark.png), [m375-06-details-conflict-light.png](m375-06-details-conflict-light.png) |
| m375-07-long-title-details | [m375-07-long-title-details-dark.png](m375-07-long-title-details-dark.png), [m375-07-long-title-details-light.png](m375-07-long-title-details-light.png) |
| m375-08-code-block | [m375-08-code-block-dark.png](m375-08-code-block-dark.png), [m375-08-code-block-light.png](m375-08-code-block-light.png) |
| m375-09-resolve-task-picker | [m375-09-resolve-task-picker-dark.png](m375-09-resolve-task-picker-dark.png), [m375-09-resolve-task-picker-light.png](m375-09-resolve-task-picker-light.png) |
| m375-09b-resolve-task-picker-open | [m375-09b-resolve-task-picker-open-dark.png](m375-09b-resolve-task-picker-open-dark.png), [m375-09b-resolve-task-picker-open-light.png](m375-09b-resolve-task-picker-open-light.png) |
| m375-10-list-pl | [m375-10-list-pl-dark.png](m375-10-list-pl-dark.png), [m375-10-list-pl-light.png](m375-10-list-pl-light.png) |
| m375-11-details-pl | [m375-11-details-pl-dark.png](m375-11-details-pl-dark.png), [m375-11-details-pl-light.png](m375-11-details-pl-light.png) |
| m375-12-overview | [m375-12-overview-dark.png](m375-12-overview-dark.png), [m375-12-overview-light.png](m375-12-overview-light.png) |
| m375-13-overview-long-titles | [m375-13-overview-long-titles-dark.png](m375-13-overview-long-titles-dark.png), [m375-13-overview-long-titles-light.png](m375-13-overview-long-titles-light.png) |
| m375-14-empty-filter | [m375-14-empty-filter-dark.png](m375-14-empty-filter-dark.png), [m375-14-empty-filter-light.png](m375-14-empty-filter-light.png) |
| m375-15-no-notes | [m375-15-no-notes-dark.png](m375-15-no-notes-dark.png), [m375-15-no-notes-light.png](m375-15-no-notes-light.png) |
| m375-16-load-error | [m375-16-load-error-dark.png](m375-16-load-error-dark.png), [m375-16-load-error-light.png](m375-16-load-error-light.png) |
| m375-17-ended-specification | [m375-17-ended-specification-dark.png](m375-17-ended-specification-dark.png), [m375-17-ended-specification-light.png](m375-17-ended-specification-light.png) |
| m375-18-resolve-validation | [m375-18-resolve-validation-dark.png](m375-18-resolve-validation-dark.png), [m375-18-resolve-validation-light.png](m375-18-resolve-validation-light.png) |
| m375-19-reject-dialog | [m375-19-reject-dialog-dark.png](m375-19-reject-dialog-dark.png), [m375-19-reject-dialog-light.png](m375-19-reject-dialog-light.png) |
| m375-20-dialog-specification-ended | [m375-20-dialog-specification-ended-dark.png](m375-20-dialog-specification-ended-dark.png), [m375-20-dialog-specification-ended-light.png](m375-20-dialog-specification-ended-light.png) |
| m375-21-overview-none | [m375-21-overview-none-dark.png](m375-21-overview-none-dark.png), [m375-21-overview-none-light.png](m375-21-overview-none-light.png) |
| m375-22-large-counts-en | [m375-22-large-counts-en-dark.png](m375-22-large-counts-en-dark.png), [m375-22-large-counts-en-light.png](m375-22-large-counts-en-light.png) |
| m390-01-list | [m390-01-list-dark.png](m390-01-list-dark.png), [m390-01-list-light.png](m390-01-list-light.png) |
| m390-02-list-long-titles | [m390-02-list-long-titles-dark.png](m390-02-list-long-titles-dark.png), [m390-02-list-long-titles-light.png](m390-02-list-long-titles-light.png) |
| m390-03-details-open-again | [m390-03-details-open-again-dark.png](m390-03-details-open-again-dark.png), [m390-03-details-open-again-light.png](m390-03-details-open-again-light.png) |
| m390-04-details-open-again-history | [m390-04-details-open-again-history-dark.png](m390-04-details-open-again-history-dark.png), [m390-04-details-open-again-history-light.png](m390-04-details-open-again-history-light.png) |
| m390-05-details-done | [m390-05-details-done-dark.png](m390-05-details-done-dark.png), [m390-05-details-done-light.png](m390-05-details-done-light.png) |
| m390-06-details-conflict | [m390-06-details-conflict-dark.png](m390-06-details-conflict-dark.png), [m390-06-details-conflict-light.png](m390-06-details-conflict-light.png) |
| m390-07-long-title-details | [m390-07-long-title-details-dark.png](m390-07-long-title-details-dark.png), [m390-07-long-title-details-light.png](m390-07-long-title-details-light.png) |
| m390-08-code-block | [m390-08-code-block-dark.png](m390-08-code-block-dark.png), [m390-08-code-block-light.png](m390-08-code-block-light.png) |
| m390-09-resolve-task-picker | [m390-09-resolve-task-picker-dark.png](m390-09-resolve-task-picker-dark.png), [m390-09-resolve-task-picker-light.png](m390-09-resolve-task-picker-light.png) |
| m390-09b-resolve-task-picker-open | [m390-09b-resolve-task-picker-open-dark.png](m390-09b-resolve-task-picker-open-dark.png), [m390-09b-resolve-task-picker-open-light.png](m390-09b-resolve-task-picker-open-light.png) |
| m390-10-list-pl | [m390-10-list-pl-dark.png](m390-10-list-pl-dark.png), [m390-10-list-pl-light.png](m390-10-list-pl-light.png) |
| m390-11-details-pl | [m390-11-details-pl-dark.png](m390-11-details-pl-dark.png), [m390-11-details-pl-light.png](m390-11-details-pl-light.png) |
| m390-12-overview | [m390-12-overview-dark.png](m390-12-overview-dark.png), [m390-12-overview-light.png](m390-12-overview-light.png) |
| m390-13-overview-long-titles | [m390-13-overview-long-titles-dark.png](m390-13-overview-long-titles-dark.png), [m390-13-overview-long-titles-light.png](m390-13-overview-long-titles-light.png) |
| m390-14-empty-filter | [m390-14-empty-filter-dark.png](m390-14-empty-filter-dark.png), [m390-14-empty-filter-light.png](m390-14-empty-filter-light.png) |
| m390-15-no-notes | [m390-15-no-notes-dark.png](m390-15-no-notes-dark.png), [m390-15-no-notes-light.png](m390-15-no-notes-light.png) |
| m390-16-load-error | [m390-16-load-error-dark.png](m390-16-load-error-dark.png), [m390-16-load-error-light.png](m390-16-load-error-light.png) |
| m390-17-ended-specification | [m390-17-ended-specification-dark.png](m390-17-ended-specification-dark.png), [m390-17-ended-specification-light.png](m390-17-ended-specification-light.png) |
| m390-18-resolve-validation | [m390-18-resolve-validation-dark.png](m390-18-resolve-validation-dark.png), [m390-18-resolve-validation-light.png](m390-18-resolve-validation-light.png) |
| m390-19-reject-dialog | [m390-19-reject-dialog-dark.png](m390-19-reject-dialog-dark.png), [m390-19-reject-dialog-light.png](m390-19-reject-dialog-light.png) |
| m390-20-dialog-specification-ended | [m390-20-dialog-specification-ended-dark.png](m390-20-dialog-specification-ended-dark.png), [m390-20-dialog-specification-ended-light.png](m390-20-dialog-specification-ended-light.png) |
| m390-21-overview-none | [m390-21-overview-none-dark.png](m390-21-overview-none-dark.png), [m390-21-overview-none-light.png](m390-21-overview-none-light.png) |
| m390-22-large-counts-en | [m390-22-large-counts-en-dark.png](m390-22-large-counts-en-dark.png), [m390-22-large-counts-en-light.png](m390-22-large-counts-en-light.png) |
