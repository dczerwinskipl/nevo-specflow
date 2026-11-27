# UX

The reader's search UI (`product.specflow.ui.documentation-reader-search`) keeps its design. The
built-in floor and prefix matching change what the server answers. That makes existing states
reachable and changes two statements of the product documentation. There are no new components,
copy keys, layouts or interactions.

## Flows

### Nonsense query with the default setup

The workstation runs `qwen3-embedding:0.6b` with the Qwen3 query instruction and no
`minSimilarity`.

1. The reader types `zzzqqq`.
2. The Runtime answers `mode: hybrid` with no results and `proposalsLeftOut: 0`.
3. The tree pane shows the shared empty search result: "No matching documents" and "Try other
   words, or browse the tree.", with Clear search.
   - No count is shown.
   - The proposals checkbox is hidden.
   - The "No word matches…" line is not shown, because there are no results.

Before this change, this flow listed 10 unrelated documents under "No word matches. Below are
results of search by meaning."

### Only proposals pass

1. The reader searches a query that only proposals answer above the floor or by words.
2. The pane shows "Nothing in the current documentation matches. N proposals do." with the
   checkbox on the status row, as specified today.

### Typing a word

1. The reader types `commi` on the way to `commit`.
2. Results matched by a completion count as word matches. They show the count, and the excerpt
   marks the completed word (`commit`, `commits`).
3. The "No word matches" line does not show for them.
4. Typing on to `commit` ranks exactly as before this change.

### Another model, or no instruction

No floor applies. The reader behaves as today: nonsense lists documents under the "No word
matches" line. Nothing in the UI tells this case apart. `semantic status` (CLI) names it.

## Screens and states

No new screen or state. Reachability of the existing ones:

| State | Before | After |
| --- | --- | --- |
| No match (hybrid) | Only with a configured `minSimilarity` | Also with the built-in default; for nonsense with the measured model |
| Only proposals match (hybrid) | Only with a configured floor | Also with the built-in default |
| "No word matches…" line | Every hybrid answer without a word match, nonsense included | Hybrid answers with results, none matching words: no floor, or vector matches above it |
| Excerpt marks for a cut-short last word | None (`wordMatch: false`) | The completed word is marked |
| Word-only (`lexical`) answers | As today | Prefix matching also applies; an empty answer shows "No matching documents" as today |

Reader tests (`packages/specflow-ui`) cover:

- `searchStatusModel.test.ts`: a `hybrid` answer with `results: []` and `proposalsLeftOut: 0`
  gives the no-match state (no count, no checkbox, no "No word matches" line). With
  `proposalsLeftOut > 0` it gives the only-proposals state. These may already exist; if so,
  confirm they cover the hybrid branch.
- A `DocsReader` story for the hybrid empty answer (`zzzqqq`) next to the existing ones, so the
  state is reviewable without a model.

Manual check (`overview.md`, Acceptance 8): with the default setup and a running Runtime, `zzzqqq`
in the reader shows "No matching documents".

## Copy

No new or changed UI strings (EN and PL unchanged). These product documentation changes follow:

- **`documentation-reader-search.md`, Semantic-only matches:** "hybrid search always returns its
  best candidates, so a query that matches nothing (`zzzqqq`) still lists documents" becomes:
  > Hybrid search returns its best candidates above the relevance floor (configured, or built in
  > for the measured model). With a floor, a query that matches nothing, such as a random string,
  > shows the empty state. Without one (another model or instruction), it still lists documents.

  The line's rules (only in `hybrid`, only when no result has `wordMatch`) stay.
- **No literal nonsense example under `docs/`:** the current text quotes `zzzqqq`, which makes it
  a corpus word that BM25 matches. The new text, and every other page under `docs/`, describes
  the case without quoting a nonsense string (`decisions.md`, D9).
- **Same document, Empty states:** "a configured relevance cutoff" becomes "a relevance cutoff,
  configured or built in".
- **Same document, the excerpt marks rule:** "No `wordMatch` means no marks, even for prefix-like
  forms (ranking requires exact words)" stays. A note follows: "A cut-short last query word
  matches the words it starts (`commi` → `commit`), so those are word matches and are marked."
  The excerpt rule itself is unchanged, so a `commi` excerpt can also mark `command`, as a typed
  `commit` does today (`decisions.md`, D10).

## Responsive behaviour

Unchanged. The empty states and the status row keep their current responsive rules.

## Accessibility

Unchanged. The empty search result keeps its current semantics and focus order: Clear search is
reachable by keyboard, and focus stays in the field while typing. Marks for completed words use
the existing `snippetMatches` rendering (medium weight, no colour-only cue).
