# Changes viewer cost — #430

The list was measured twice: with the renderer window (2026-12-17, #430) and with
[only the cards near the viewport mounted](#windowed-list-2026-12-30), which replaced the decision
not to virtualize.

Measured on 2026-12-17 on Windows 11 (AMD Ryzen 7 7800X3D, 16 logical CPUs), headless
Chromium 160 driven by Playwright. "Baseline" is a static Storybook built from `b72c6d2ae`
plus the harness commit `100f79512` (the story and fixture only, no viewer change); "after" is
a static Storybook built from `3f1134c68` (renderer window, scroll anchoring across the top, the
headers' path fit in a transition for large lists). Both runs use the same harness. The checked-in
[samples](results.csv) hold every measurement; the 140-file rows have three runs each and the
5 040-file rows one.

## Method and limits

[`measure-changes-viewer.mjs`](../../storybook/scripts/measure-changes-viewer.mjs) opens the
`ChangesViewer` stories `LargeCommit` (140 files) and `HugeCommit` (5 040 files, built lazily
under 36 service roots) at 1440 × 900. The `delayMs` story arg delays every patch response;
0 ms measures rendering alone and 150 ms a realistic Runtime round trip. Each run starts from
"Collapse all" and waits until the page is quiet (one second without a long task or a patch
call) between scenarios.

| Scenario | What it does                                                                               |
| -------- | ------------------------------------------------------------------------------------------ |
| S1       | Click "Expand all"; time until quiet.                                                      |
| S2       | Scroll one viewport per step (two frames each) until the end or the scroll budget (300 s). |
| S3       | Resize 1440 → 1100 at the top (after S1) and again at the end (after S2).                  |
| S4       | Mounted cards, bodies and diff panes right after S1.                                       |
| S0       | From the manifest's answer to the painted file headers; then what the page holds.          |
| S5       | From the press on the files pill to its painted rows.                                      |
| S6       | From a word typed in that list to its painted matches.                                     |

S0, S5 and S6 were added with the windowed list, as were the 1 200-file commit and `--cpu 4`, a
processor four times slower (CDP `Emulation.setCPUThrottlingRate`).

`longest` is the longest task seen by a `longtask` observer; `long total` is the sum of all
long tasks. Heap and DOM nodes come from CDP `Performance.getMetrics`. Storybook's highlight
helper is switched off (`__STORYBOOK_HIGHLIGHT_INITIALIZED`), because its MutationObserver
re-scans the whole DOM with `getComputedStyle` and dominated the first measurements. Buttons
are clicked inside the page instead of through Playwright's accessibility locators for the
same reason.

This is a browser measurement of the UI with mocked patches. Real Runtime latency, Git cost
and network are outside it, and numbers from one Windows machine are indicative only.

## Results of the renderer window (2026-12-17)

The after build sized the render window with percentage margins, which the browser resolves
against the list's width; the window is now its height times 1 and 3 (a narrower window at this
aspect ratio). These numbers were not taken again after that change.

| Files | Delay | Scenario          | Baseline wall | Baseline longest |   After wall | After longest |
| ----: | ----: | ----------------- | ------------: | ---------------: | -----------: | ------------: |
|   140 |     0 | S1 expand all     |        137 ms |                — |       127 ms |             — |
|   140 |     0 | S2 scroll to end  |        2.21 s |                — |       2.30 s |             — |
|   140 |     0 | S3 resize at end  |         27 ms |                — |        19 ms |             — |
|   140 |   150 | S1 expand all     |        1.49 s |                — |       1.52 s |             — |
|   140 |   150 | S2 scroll to end  |        2.30 s |                — |       2.28 s |             — |
|   140 |   150 | S3 resize at end  |         26 ms |                — |        20 ms |             — |
| 5 040 |     0 | S1 expand all     |        11.2 s |           277 ms |       10.1 s |        294 ms |
| 5 040 |     0 | S3 resize at top  |        1.34 s |           642 ms |       1.38 s |        431 ms |
| 5 040 |     0 | S2 scroll (300 s) |  46 % reached |           1.76 s | 63 % reached |        1.81 s |
| 5 040 |     0 | S3 resize at end  |        1.91 s |           767 ms |       1.61 s |        482 ms |
| 5 040 |   150 | S1 expand all     |        54.3 s |           275 ms |       54.6 s |        295 ms |
| 5 040 |   150 | S3 resize at top  |        1.50 s |           697 ms |       1.39 s |        519 ms |
| 5 040 |   150 | S2 scroll (300 s) |  46 % reached |           1.81 s | 63 % reached |        1.85 s |
| 5 040 |   150 | S3 resize at end  |        2.17 s |           991 ms |       1.57 s |        505 ms |

"—" means no long task. 140-file S3 at the top is 15–16 ms in both versions.

State at the end of S2:

| Files | Version  | Diff panes mounted | DOM nodes | JS heap |
| ----: | -------- | -----------------: | --------: | ------: |
|   140 | baseline |                140 |    52 978 |   72 MB |
|   140 | after    |       10 (peak 15) |    53 596 |   79 MB |
| 5 040 | baseline |              2 670 |   796 403 |  676 MB |
| 5 040 | after    |       14 (peak 17) |   217 828 |  239 MB |

## Findings of the renderer window (2026-12-17)

- The renderer window keeps mounted diff panes bounded (about 15 instead of every pane
  scrolled past). At 5 040 files that is 3.7× fewer DOM nodes and 2.8× less heap after the
  scroll budget, and the scroll gets about 37 % further in the same 300 s.
- Resizing after a long scroll stops growing with the distance scrolled: the longest task at
  the end drops from 767–991 ms to about 500 ms.
- S3 misses the 200 ms target at 5 040 files: the longest task is about 0.5 s (431–519 ms
  at the top, 482–505 ms at the end). It is the browser's own style and layout of about 200 000
  nodes for 5 040 headers and placeholders, the same at the top and at the end. Only full
  virtualization of the list would remove it: see the next section.
- S1 at 5 040 files is dominated by mounting 5 040 headers (about 10 s). Long tasks stay
  under 300 ms because progressive mounting renders the cards in batches. At 150 ms it waits for the patch batches.
- S2 at 5 040 files spends its time mounting and highlighting each diff as it enters, plus a
  one-time scan by the design system's scroll-memory hook (`querySelectorAll('*')` with
  `getComputedStyle`) on the first scroll, which costs 1–5 s on a 200 000-node page. That hook
  is shared design-system code and was not changed here.
- 140 files show no regression.

## Windowed list (2026-12-30)

Same machine, one run per row, delay 0. Baseline is `991ec28c0`, after is `5fda43176` (samples
`baseline-windowing` and `windowing`). Each cell is wall time / longest task; S0's wall time is the
first paint and its longest task the work that follows it.

| Files | Processor | Scenario         |        Baseline |           After |
| ----: | --------- | ---------------- | --------------: | --------------: |
|   140 | full      | S0 first view    |  84 ms / 590 ms |  57 ms / 291 ms |
| 1 200 | full      | S0 first view    |  98 ms / 763 ms |  62 ms / 306 ms |
| 5 040 | full      | S0 first view    | 105 ms / 596 ms | 112 ms / 386 ms |
|   140 | 4× slower | S0 first view    | 512 ms / 4.90 s | 409 ms / 1.94 s |
| 1 200 | 4× slower | S0 first view    | 468 ms / 2.94 s | 446 ms / 1.97 s |
| 5 040 | 4× slower | S0 first view    | 678 ms / 3.70 s | 620 ms / 2.20 s |
| 5 040 | 4× slower | S5 open the list | 485 ms / 257 ms | 203 ms / 170 ms |
| 5 040 | 4× slower | S6 search        | 857 ms / 144 ms |      141 ms / — |
| 1 200 | full      | S1 expand all    | 905 ms / 146 ms |      454 ms / — |
| 1 200 | 4× slower | S1 expand all    | 3.61 s / 520 ms | 1.87 s / 113 ms |
| 5 040 | full      | S1 expand all    | 11.3 s / 428 ms |      1.77 s / — |
| 1 200 | full      | S3 resize at top | 335 ms / 158 ms |       24 ms / — |
| 1 200 | 4× slower | S3 resize at top | 2.07 s / 620 ms |  199 ms / 97 ms |
| 5 040 | full      | S3 resize at top | 1.78 s / 583 ms |       16 ms / — |
| 5 040 | full      | S3 resize at end | 1.45 s / 445 ms |       80 ms / — |

What the page holds after the first view:

| Files | Cards mounted, baseline | after | DOM nodes, baseline | after |
| ----: | ----------------------: | ----: | ------------------: | ----: |
|   140 |                     140 |    46 |              17 514 | 8 713 |
| 1 200 |                   1 200 |    46 |              54 614 | 8 717 |
| 5 040 |                   5 040 |    46 |             189 006 | 8 717 |

- The page's size no longer depends on the number of files, and a resize meets the 200 ms target
  at every size, at the end of the list too, also on the slower processor.
- Opening the list and searching it at 1 200 files are too short for one run: single runs on
  2026-12-30 showed 29 ms more for the list on the slower processor and 41 ms more for the search on
  the full one, and neither came back. They are measured on their own in the next table.
- Scrolling 1 200 expanded files to the end (S2) finishes in 18.9 s; before, 20 s reached 91 %.
  5 040 files reach 20 % in 20 s, where 30 s reached 9 %. At the end 13 and 15 cards are mounted, with
  32 728 and 79 099 nodes instead of 139 176 and 228 144.
- The first view's longest task on the slower processor is still about 2 s, at every number of files.

The list of 1 200 files, medians of six alternating runs of the two builds (independent review,
2026-12-30). The first search follows the opening, the second one is the next change of the query:

| Processor | Scenario      | Baseline |  After |
| --------- | ------------- | -------: | -----: |
| full      | open the list |    47 ms |  31 ms |
| full      | first search  |   106 ms |  50 ms |
| full      | second search |    57 ms |  51 ms |
| 4× slower | open the list |   292 ms | 190 ms |
| 4× slower | first search  |   260 ms | 128 ms |
| 4× slower | second search |   173 ms | 116 ms |

`results.csv` keeps the single runs of `baseline-windowing` and `windowing` as they were measured.

## Commit provenance (#429)

[`commit-changes-provenance-benchmark.test.ts`](../../../packages/specflow-engine/test/commit-changes-provenance-benchmark.test.ts)
settles 60 agent attempts (one per Task, 15 files each; one breakdown write holds at most 200
paths, which caps the Tasks) on the real Engine and times `isAttemptCommitOf` against a whole
patches batch of 15 files, median of 10. It ran on the same Windows host, not on Linux (Docker
was unavailable), so the absolute numbers are inflated by Windows file access.

| Commit | Provenance | Batch of 15 | Share |
| ------ | ---------: | ----------: | ----: |
| Newest |   1 208 ms |    3 263 ms |  37 % |
| Oldest |   1 249 ms |    2 692 ms |  46 % |

A second run (2026-12-18, same host and fixture) split the check into its parts, each timed
on its own (median of 10):

| Commit | Provenance | Batch of 15 | Share | Snapshot | 60 journals, in turn | Match at |  Search |
| ------ | ---------: | ----------: | ----: | -------: | -------------------: | -------: | ------: |
| Newest |   1 128 ms |    3 364 ms |  34 % | 1 250 ms |                56 ms |       60 | 0.03 ms |
| Oldest |   1 723 ms |    3 484 ms |  49 % | 1 242 ms |                83 ms |        1 | 0.00 ms |

The workflow snapshot read (`workflow.store.read`) is almost all of the check; reading all 60
journals one after another costs 56–83 ms and the search nothing. Reading the journals at once
would save at most those tens of milliseconds, so the check was not changed: what remains is a
decision about the snapshot read. The search order is each run's attempts newest first, runs in
the snapshot's order, so the first Task's (oldest) commit matches on the first journal and the
last Task's on the last.

## Reproduce

```sh
pnpm --filter nevo-repo-storybook build   # tools/storybook/dist
node tools/storybook/scripts/measure-changes-viewer.mjs --files 140 --runs 3 --label after
node tools/storybook/scripts/measure-changes-viewer.mjs --files 5040 --label after
node tools/storybook/scripts/measure-changes-viewer.mjs --files 140,1200,5040 --delays 0 --cpu 4 --scroll-budget-ms 20000 --label windowing
```

Provenance: `SPECFLOW_COMMIT_CHANGES_BENCH=1 pnpm exec vitest run test/commit-changes-provenance-benchmark.test.ts --silent=false`
in `packages/specflow-engine` (about 25 minutes on Windows).

Use `--storybook <dir>` to measure another static build and `--code <sha>` to record the
revision it was built from. Results are appended to `results.csv`. A 5 040-file run takes
about 15 minutes per delay because of the scroll budget (`--scroll-budget-ms`).
