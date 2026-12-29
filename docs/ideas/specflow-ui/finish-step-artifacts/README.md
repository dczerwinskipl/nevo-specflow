---
id: ideas.specflow-ui.finish-step-artifacts.mockups
type: engineering
title: Finish step artifacts & mobile ergonomics (#317) — Mockups
status: draft
scope: specflow
areas: [ui, workflow]
tags: [finish-step, artifacts, mobile, mockups]
read_when:
  - reviewing the #317 Finish step artifact import, oversized feedback recovery and mobile layout mockups
summary: >
  Mockups for #317 scope C and required D improvements in PL/EN and light/dark across desktop and
  mobile (including simulated software keyboard viewport).
---

# Finish step artifacts & mobile ergonomics (#317) — Mockups

Mockups for #317 scope **C** (finish with artifacts) and the required **D** surface improvements, built with `@nevo/ui` components post-#577 (`Dialog`, `Combobox` / `PickerSheet`, `RadioGroup`, `Field`, `TextArea`, `Button`, `Badge`, `InlineNote`).

## Self-verification summary

- **Hierarchy & spacing:** Status/refusal `InlineNote` first in `DialogBody` → Result `RadioGroup` → Feedback `Field` (with live character counter & over-limit recovery) → Artifacts list & controls (`Combobox` + `Import file…` button) → pinned `DialogFooter`.
- **Control heights & alignment:** `Combobox` trigger, `Import file…` button (`leadingIcon="upload"`), and footer buttons all measure `36 px` on desktop and mobile.
- **Long text & overflow:** `bodyScrollOverflowX: 0` across all 11 scenes; long paths wrap via `break-all` without overlapping the remove `IconButton`.
- **Mobile & keyboard (`390×844` and `390×480`):** Full-viewport dialog sheet below `sm` (`max-sm:h-dvh`), scrollable `DialogBody`, and pinned `DialogFooter` with `Finish step` / `Zakończ krok` visible in viewport.

## Screens (EN / PL · Light / Dark)

| State                               | Theme / Locale | Viewport | Screenshot                                                                                     |
| ----------------------------------- | -------------- | -------- | ---------------------------------------------------------------------------------------------- |
| Default                             | Dark · EN      | 1280×800 | ![Default EN Dark](screenshots/01-default-en-dark-desktop.png)                                 |
| Default                             | Light · PL     | 1280×800 | ![Default PL Light](screenshots/02-default-pl-light-desktop.png)                               |
| Attached + Imported + Long path     | Light · EN     | 1280×800 | ![Attached Long EN Light](screenshots/03-attached-long-en-light-desktop.png)                   |
| Attached + Imported + Long path     | Dark · PL      | 1280×800 | ![Attached Long PL Dark](screenshots/04-attached-long-pl-dark-desktop.png)                     |
| Feedback over limit                 | Dark · EN      | 1280×800 | ![Over limit EN Dark](screenshots/05-feedback-over-limit-en-dark-desktop.png)                  |
| Feedback over limit                 | Light · PL     | 1280×800 | ![Over limit PL Light](screenshots/06-feedback-over-limit-pl-light-desktop.png)                |
| Feedback saved as artifact          | Light · EN     | 1280×800 | ![Saved as artifact EN Light](screenshots/07-feedback-saved-en-light-desktop.png)              |
| Finish & import errors (draft kept) | Dark · PL      | 1280×800 | ![Errors preserved PL Dark](screenshots/08-errors-preserved-pl-dark-desktop.png)               |
| Mobile portrait                     | Dark · PL      | 390×844  | ![Mobile portrait PL Dark](screenshots/09-mobile-portrait-pl-dark.png)                         |
| Mobile keyboard open                | Dark · PL      | 390×480  | ![Mobile keyboard PL Dark](screenshots/10-mobile-keyboard-pl-dark.png)                         |
| Mobile keyboard + over limit        | Light · EN     | 390×480  | ![Mobile keyboard over limit EN Light](screenshots/11-mobile-keyboard-over-limit-en-light.png) |
