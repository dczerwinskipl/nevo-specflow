# Notes list filter: variants for the owner (#350 S2, P2-5)

Problem: the Notes list filter has 4 options with counts (Open/Done/Rejected/All). The list pane is
293 px wide at 1440 (the shared 25 % share; the 360 px cap only binds above ~1710 px) and 318 px
on a 320 px phone. The design-system SegmentedControl puts everything on one row, and its width
works out to about the sum of the labels plus 116 px (padding and gaps). English is 287 px, so it
just fits. Polish is 401 px, so the pane cuts off "Odrzucone 1" and hides "Wszystkie 8". Shortening
the labels cannot fix this: even "Otwarte / Gotowe / Odrzuc. / Razem" is about 337 px. English
with two-digit counts would overflow as well.

All shots: light theme, DSF 2, whole screen, the "Single sign-on" story fixture (counts 5/2/1/8).
Desktop shots are 1440×900 (`open-selected` story); phone shots are 320×720 (`phone-list` story).
The prototype code is only in `prototype.diff`. It was made on a throwaway branch that has since
been deleted, and nothing is committed to `feat/notes-page`.

Measured (control width / pane width, rows, clipped):

| Variant | 1440 EN | 1440 PL | 320 EN | 320 PL |
|---|---|---|---|---|
| Current (shipped a99259398) | 287/293, 1 row, fits | 401/293, clipped | 287/318, fits | 401/318, clipped |
| A Select | 277/293, fits | 277/293, fits | 302/318, fits | 302/318, fits |
| B SegmentedControl 2×2 when it does not fit | 1 row, fits | 2×2, fits | 1 row, fits | 2×2, fits |
| C segments without counts + count beside | 243 in 277, fits | 262 in 277, labels overflow their segments | fits | 287 in 302, labels overflow and run into each other |

## Current (for comparison)
Files: `0-current-1440-en.png`, `0-current-1440-pl.png`, `0-current-320-en.png`, `0-current-320-pl.png`.

## A: design-system Select ("Open (5)")
Files: `A-1440-en.png`, `A-1440-pl.png`, `A-320-en.png`, `A-320-pl.png`; the list opened:
`A-*-open.png`.
- Pros:
  - Fits every language and any count; the trigger takes the full width.
  - Uses an existing design-system component as it is (the same Select as in
    `IntegrationBranchChoice` and in the notes dialogs).
  - Nothing changes in the design system, and no sibling is affected.
- Cons:
  - The other options and their counts are hidden behind a click: it is a hidden choice, not a
    visible filter.
  - The owner's "filters with counts" is only half visible (only the selected option's count shows).
  - It differs from the Sessions list, which uses a segmented control.
  - One extra click to switch.
- Design system: no change. Siblings: none.

## B: SegmentedControl wrap variant (prototype in packages/nevo-ui)
Files: `B-1440-en.png`, `B-1440-pl.png`, `B-320-en.png`, `B-320-pl.png`.
- How it works:
  - A new opt-in prop (prototype: `overflow="grid"`) makes the control full width.
  - It measures whether every label fits on one row and otherwise switches to a 2-column grid.
  - English stays one row; Polish becomes 2×2 with equal cells.
- Pros:
  - Every option and count stays visible with one tap, consistent with Sessions' segmented
    control.
  - Fits any language.
  - The layout is decided in one place (the design system), not by a local class.
- Cons:
  - A new design-system variant: it needs a contract, stories and tests in nevo-ui.
  - It needs a decision on how to measure: the prototype uses a ResizeObserver plus a sum of
    label widths, and a production version could use a container query.
  - 2×2 makes the control two rows tall in Polish.
  - Arrow-key order in a grid needs checking (the radiogroup stays horizontal).
  - More than 4 options would need a rule for 3+ columns.
- Design system: one new opt-in variant of SegmentedControl. Siblings: none change unless they opt
  in. Current consumers are DateTimePicker, Git ChangesView, the Sessions list, AgentDiagnosisPanel,
  WorkModeField, SpecsOverview, AgentStartDialog and TaskWorkspaceDecision; the Sessions list could
  adopt it later.

## C: segments without counts, the selected filter's count beside
Files: `C-1440-en.png`, `C-1440-pl.png`, `C-320-en.png`, `C-320-pl.png`.
- Result: Polish still does not fit, even without counts. The words alone (Otwarte, Rozwiązane,
  Odrzucone, Wszystkie) plus padding come to about 370 px, and the count beside takes room too. At
  320 px the segments shrink and the labels run into each other ("Rozwiązane Odrzucone" in
  `C-320-pl.png`).
- Pros: a quieter control in English.
- Cons:
  - Fails in Polish.
  - Counts of the other filters are lost, against the owner's "filters with counts".
  - A count standing beside the control is ambiguous.
- Design system: no change. Siblings: none.

## Recommendation
**B**, as a design-system variant of SegmentedControl: one row when it fits, a 2-column grid
otherwise. It is the only variant that keeps every filter and its count visible and matches the
Sessions control, and it works in every language and at 320 px. The cost is a proper nevo-ui
change (contract, stories, tests, keyboard check).

If the owner does not want a design-system change in this PR, **A** is the fallback: it fits
everywhere with no design-system change, but the choice and the other counts move behind a click.
**C** is not viable in Polish.
