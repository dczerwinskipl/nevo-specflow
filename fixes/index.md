# PR #169 final-shot fixes: before / after

Storybook from `ask-agent-final-shots` (before = the same stories with the fix reverted locally; for 03 the old drawer fill injected). deviceScaleFactor 2, desktop 1440x900, phone 390x844, light and dark.

| Files | Item | What to look at |
|---|---|---|
| 05d-composer-live-tool-desktop-*-{before,after}.png | 1 | Running tool line under "1 edycja": "Edit" (before) -> "Edytuje plik…" (after). "Accept edits" stays: provider-owned mode name. |
| 08-new-spec-agent-at-limit-desktop-*-{before,after}.png | 1, 2 | Agent-limit body: English Runtime sentence (before) -> Polish catalogue body (after); hint without the config key; setting on its own line (below the fold in the screenshot). |
| 04c-run-with-agent-agent-limit-desktop-*-{before,after}.png | 2 | Plain-word hint; "Setting: sessions.maxConcurrentAgents in .nevo/config.yaml" as a secondary line. |
| 04d-run-with-agent-checkout-busy-desktop-*-{before,after}.png | 6 | Dialog now names the page's Task; the holding Task is another Task (Rate-limit session refresh) with its own Session. |
| 03-commit-panel-{phone,desktop}-*-{before,after}.png | 3 | Blurred page and blue Commit patch through the drawer (before) -> near-opaque drawer (after). |
| 06-kept-so-far-desktop-*-{before,after}.png | 4 | "…and 3 changed files See the attempt" (before) -> "… · See the attempt" (after). |
