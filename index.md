# README refresh — candidate assets

All assets show real SpecFlow screens rendered from the repository Storybook (branch `docs/readme-refresh`, light theme), using the single sign-on fixtures. No dogfood Runtime data. Stills were captured at deviceScaleFactor 2 (the hero phone at 3), then exported as WebP q90 at 2× their README display width. Capture scripts are in `../scripts/`.

| Asset | Size | README placement | Caption |
| --- | --- | --- | --- |
| `specflow-hero.webp` (1920×1390) | 116 KB | Hero, under the tagline (width 960) | The single sign-on Specification Overview on desktop and phone: Now waits for Tasks with three active works (one waiting for an answer, one ready for confirmation, one with an agent working), then the Repository block (all changes committed), Requires attention, and the Tasks list. |
| `workflow-specification-waiting.webp` (1720×1075) | 53 KB | "The example in the workbench" (replaces `workflow-concept-specification*.png`) | The Specification waits for its linked Tasks; the session cookie Task is under Needs approval. |
| `workflow-review-changes-requested.webp` (1720×1075) | 42 KB | Details block, "Review" (replaces `workflow-concept-review*.png`) | The reviewer finishes Review with Changes requested and writes the required feedback about the lost return URL. |
| `workflow-implementation-attempt-2.webp` (1720×1075) | 63 KB | Details block, "Implementation" (replaces `workflow-concept-rework*.png`) | The Task is back in Implementation, attempt 2, with the review feedback open beside it. |
| `agent-task-working.webp` (1720×1075) | 54 KB | New "Run with agent" section, first image | The session cookie Task, attempt 2: Agent working, with Open session and Stop agent. |
| `agent-message-delivered.webp` (1720×1322) | 72 KB | "Run with agent", second image (still, not a GIF) | A message the owner sent while the agent works, marked Delivered; Claude replies and keeps editing. |
| `agent-commit-repository.webp` (1720×1075) | 44 KB | "Run with agent", third image | The Commit changes panel opened from the Repository block: seven files on the feature branch and a commit message. |
| `agent-session-repository-read.gif` (960×738, 5.8 s) | 246 KB | "Agent sessions in Specification context", desktop (replaces `agent-repository-read.gif`) | Claude reads `src/auth/callback.ts` for the Specification, explains where the return URL is lost; Work history opens with two reads and a search. |
| `agent-session-mobile.gif` (620×1342, 9.2 s, shown at 310) | 583 KB | Same section, phone (replaces `mobile-agent-session.gif`) | The same session on a phone: conversation → Context (Single sign-on, two related Tasks) → Work history with the files read. |

Removed from `assets/readme/`: `workflow-showcase-placeholder.webp`, `workflow-concept-*.png` (6 files), `agent-repository-read.gif`, `mobile-agent-session.gif`. Kept: `workflow-prototype-review.yaml` (still linked).
