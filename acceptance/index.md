# PR #169 "Run with agent": acceptance screenshots

Real = dogfood Runtime http://100.117.54.81:4320 (#169 at bfef77626, read-only: every non-GET request was blocked). Story = Storybook built from `ask-agent` b21dbcaa0. Desktop 1440x900, phone 390x844, deviceScaleFactor 2. Some stories render in Polish, which is the story locale.

| File | Caption |
|---|---|
| 01-specifications-list-desktop-light.png | Real: the Specifications list with Requires attention (nevo-3), In progress (8), and Not started (nevo-5) groups, plus segmented step and task bars |
| 01-specifications-list-desktop-dark.png | Same list, dark theme |
| 01-specifications-list-phone-light.png | Same list on the phone, full scroll height |
| 01-specifications-list-phone-dark.png | Same list on the phone, dark theme |
| 02-specification-overview-desktop-light.png | Real nevo-3 Overview: NOW (Waiting for Tasks, step 6 of 7, 0 of 8 tasks, 1 active work interrupted), Repository with 2 uncommitted files, Requires attention, Tasks, Sessions, Documents and Activity history |
| 02-specification-overview-desktop-dark.png | Same Overview, dark theme |
| 02-specification-overview-phone-light.png | Same Overview on the phone, full scroll height |
| 02-specification-overview-phone-dark.png | Same Overview on the phone, dark theme |
| 03-commit-panel-desktop-light.png | Real nevo-3 Commit changes panel as an overlay (2 files, nothing committed) |
| 03-commit-panel-desktop-dark.png | Same commit panel, dark theme |
| 03-commit-panel-phone-light.png | Same commit panel full screen on the phone |
| 03-commit-panel-phone-dark.png | Same commit panel full screen on the phone, dark theme |
| 04a-run-with-agent-continues-desktop-light.png | Real nevo-4 Run with agent: Write the Specification, continuing the Gather requirements session (not submitted) |
| 04a-run-with-agent-continues-desktop-dark.png | Same dialog, dark theme |
| 04a-run-with-agent-continues-phone-light.png | Same dialog on the phone |
| 04a-run-with-agent-continues-phone-dark.png | Same dialog on the phone, dark theme |
| 04b-run-with-agent-new-session-desktop-light.png | Real nevo-1 task "Owner decisions in the step context" Run with agent: Implement in a new session; agent picker shows Claude Code available, Codex and Antigravity turned off; model Sonnet 5.5 |
| 04b-run-with-agent-new-session-desktop-dark.png | Same dialog, dark theme |
| 04b-run-with-agent-new-session-phone-light.png | Same dialog on the phone |
| 04b-run-with-agent-new-session-phone-dark.png | Same dialog on the phone, dark theme |
| 04c-run-with-agent-blocked-agent-limit-story-desktop-light.png | Story: blocked at the agent limit ("As many agents as the project allows are working"), Run with agent disabled, Check again |
| 04c-run-with-agent-blocked-agent-limit-story-desktop-dark.png | Same story, dark theme |
| 04c-run-with-agent-blocked-agent-limit-story-phone-light.png | Same story on the phone |
| 04c-run-with-agent-blocked-agent-limit-story-phone-dark.png | Same story on the phone, dark theme |
| 04d-run-with-agent-blocked-checkout-busy-story-desktop-light.png | Story: blocked because the checkout is busy ("Another agent works in this checkout"), with a link to the session that holds it |
| 04d-run-with-agent-blocked-checkout-busy-story-desktop-dark.png | Same story, dark theme |
| 04d-run-with-agent-blocked-checkout-busy-story-phone-light.png | Same story on the phone |
| 04d-run-with-agent-blocked-checkout-busy-story-phone-dark.png | Same story on the phone, dark theme |
| 05a-session-transcript-desktop-light.png | Real managed session "Implement · Engine: optional last-word prefix matching": transcript, composer, and the Context panel with the Work history entry |
| 05a-session-transcript-desktop-dark.png | Same session, dark theme |
| 05a-session-transcript-phone-light.png | Same transcript on the phone |
| 05a-session-transcript-phone-dark.png | Same transcript on the phone, dark theme |
| 05b-session-work-history-desktop-light.png | Real: the same session with the Work history (turn 2) tab open: 19 tool actions and a failed command |
| 05b-session-work-history-desktop-dark.png | Same Work history, dark theme |
| 05b-session-work-history-phone-light.png | Work history full screen on the phone |
| 05b-session-work-history-phone-dark.png | Work history full screen on the phone, dark theme |
| 05c-session-message-delivered-real-desktop-light.png | Real: an owner message marked Delivered in the "Implement · Docs: effective relevance floor" session (the transcript holds MSG-L test tokens from dogfooding) |
| 05c-session-message-delivered-real-desktop-dark.png | Same session, dark theme |
| 05c-session-message-delivered-real-phone-light.png | Same session on the phone |
| 05c-session-message-delivered-real-phone-dark.png | Same session on the phone, dark theme |
| 05d-composer-delivered-story-desktop-light.png | Story (Polish): a message sent while the agent works, marked Dostarczono (Delivered); the composer shows Stop |
| 05d-composer-delivered-story-desktop-dark.png | Same story, dark theme |
| 05d-composer-delivered-story-phone-light.png | Same story on the phone |
| 05d-composer-delivered-story-phone-dark.png | Same story on the phone, dark theme |
| 05e-composer-queued-story-desktop-light.png | Story (Polish): a message W kolejce (Queued) after the conversation |
| 05e-composer-queued-story-desktop-dark.png | Same story, dark theme |
| 05e-composer-queued-story-phone-light.png | Same story on the phone |
| 05e-composer-queued-story-phone-dark.png | Same story on the phone, dark theme |
| 05f-composer-not-delivered-story-desktop-light.png | Story (Polish): the attempt ended (Turn interrupted) and the message reads Nie dostarczono (Not delivered) |
| 05f-composer-not-delivered-story-desktop-dark.png | Same story, dark theme |
| 05f-composer-not-delivered-story-phone-light.png | Same story on the phone |
| 05f-composer-not-delivered-story-phone-dark.png | Same story on the phone, dark theme |
| 06-interrupted-attempt-now-desktop-light.png | Real nevo-3 task extend-holdout-questions: NOW shows the Review attempt "stopped without a result", what was kept so far, Continue and Take over |
| 06-interrupted-attempt-now-desktop-dark.png | Same task, dark theme |
| 06-interrupted-attempt-now-phone-light.png | Same task on the phone, full scroll height |
| 06-interrupted-attempt-now-phone-dark.png | Same task on the phone, dark theme |
| 07-outcome-unknown-story-desktop-light.png | Story: NOW with "the agent's outcome is unknown", the explanation, and Check outcome |
| 07-outcome-unknown-story-desktop-dark.png | Same story, dark theme |
| 07-outcome-unknown-story-phone-light.png | Same story on the phone |
| 07-outcome-unknown-story-phone-dark.png | Same story on the phone, dark theme |
| 08-new-spec-agent-at-limit-story-desktop-light.png | Story (Polish) CreateStartFlow AgentFormAtTheAgentLimit: New specification with an agent at the agent limit; the create button is disabled, with the reason in the footer |
| 08-new-spec-agent-at-limit-story-desktop-dark.png | Same story, dark theme |
| 08-new-spec-agent-at-limit-story-phone-light.png | Same story on the phone, full form height |
| 08-new-spec-agent-at-limit-story-phone-dark.png | Same story on the phone, dark theme |
| 09-glass-floating-controls-phone-light.png | Glass floating controls (menu, more, jump to latest) over code blocks and a table, light theme, from glass/light-code-block-nav.png |
| 09-glass-floating-controls-phone-dark.png | Glass floating controls over plain text with the jump-to-latest button, dark theme, from glass/dark-plain-text-jump-latest.png |
