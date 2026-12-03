---
id: ideas.specflow-ui.document-authoring-state
type: product
title: Explicit document authoring state — UX proposal (#232)
status: draft
scope: specflow
areas: [ui, workflow]
tags: [authoring, ready, draft, documents, ux]
read_when:
  - preparing explicit authoring state for Specification documents
  - reviewing Draft and Ready semantics before implementing issue 232
summary: >-
  Proposed advisory authoring state, owner decisions, tree and opened-document UX,
  recovery, responsive mock and remaining approval gates for issue 232.
related:
  - product.specflow.ui.documents-tree
  - product.specflow.ui.documents-editor-mode
  - product.specflow.ui.document-editor-client-behavior
  - design-system.principles.information-hierarchy
  - design-system.implementation.react.component-tree-and-scrolling
---

# Explicit document authoring state

Design-only proposal for [#232](https://github.com/dczerwinskipl/nevo-specflow/issues/232).
The five owner decisions below are accepted. The complete composition, defaults and
migration proposal still require owner approval before production implementation.
An independent Narrow/Wide mock review is recorded below; it does not certify real components
or the future backend. This draft does not change current product or
architecture contracts, deliver the backend capability, or close #232.

This document alone owns the proposed product semantics and UX. The separate
[persistence proposal](persistence.md) owns technical preparation; it does not duplicate
these decisions. Current registry architecture explicitly has no ready/approved fields;
this proposal needs an accepted extension, not a UI-only state cache.

## Accepted owner decisions

1. **Ready is an explicit author declaration for saved content.** It is not a review,
   approval, completeness check or workflow result. Save alone never sets Ready.
   Draft/Ready is advisory: no new Save, workflow, admission or Specification Close gate.
2. **Content changes preserve the authoring state** until an authorized actor changes it
   explicitly. This includes later local saves, external edits and reverting to baseline
   bytes. No automatic Draft transition and no separate stale-Ready state.
3. **Humans and agents authorized to change the document can explicitly change its state.**
   An agent's content write alone is not such a declaration.
4. **Initial scope is registered textual Specification documents**, including the protected
   main document and text formats such as JSON/YAML. Task documents, unclassified files,
   images and binaries are outside this scope. Metadata authorization must not be inferred
   from whether the current format has a content editor.
5. **Allow an explicit change while the editor has unsaved changes**, applying it to the
   saved version. Say **„Dotyczy zapisanej treści”** before the action. Never save
   automatically, discard the editor draft or silently mark that draft as saved.

Ready is a sticky document declaration, not a certificate permanently tied to an
unchanging content hash. A coherent saved version is needed when declaring it; later
changes do not invalidate the declaration. An agent uses the same authoritative mutation
semantics, authorization and conflict handling as the human UI.

## User task and first scan

Entry: Documents tree → identify a file and its declared authoring state → open the file
→ inspect saved content and any separate workflow requirement → explicitly declare or
retract readiness → receive confirmed feedback → continue editing or leave.

Tree hierarchy remains owned by [Documents tree](../../../product/specflow/ui/documents-tree.md).
This addition answers **“Is this still in progress, or has its author declared it ready?”**
beside file identity. It does not outrank a missing file, an actual workflow blocker or a
read-only reason. States never reorder files or introduce a second row line.

For the opened document the first questions are: **Which document am I reading? What
has its author declared? Can I change that declaration, and which content does it refer
to?** The existing filename/tab and content heading remain identity anchors. A compact
**Stan autora: Draft / Ready / Nie określono** line belongs beside the existing type and
initial-content lead because it explains this particular document, including on touch
when its tree is not visible. The small secondary **Zmień** control belongs on that line;
Save keeps its existing primary header position when dirty. No new status card, dashboard,
header action cluster, tree mutation shortcut or global navigation is proposed.

## Proposed state vocabulary and defaults — owner approval pending

| State         | Meaning and presentation                                                                                                |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Draft         | The document remains in progress. Neutral text; not an error or workflow blocker.                                       |
| Ready         | Its author explicitly considers saved content ready. Neutral text; no review/approval badge or automatic success claim. |
| Nie określono | No saved declaration is known for this existing document. This is a read fallback, not a third author-selectable state. |

**Recommendation:** newly created, imported or newly registered in-scope text starts
Draft. Existing records without a declaration remain **Nie określono** until an actor
explicitly selects Draft or Ready. Do not infer either from contentState, age, filename,
Git history, external frontmatter, workflow state or the fact that the file exists.
This recommendation avoids falsely attributing a declaration to the original author;
bulk migration and retrospective readiness are out of scope. An unreadable state source
is **unavailable**, not this honest legacy-absence fallback.

## Proposed interaction and composition — owner approval pending

**Tree.** Preserve type/format glyph and the existing neutral baseline dot. Propose a
short, neutral trailing authoring label; full **Nie określono** remains readable while
the filename truncates. One state inspection entry groups the distinct facts under
their names: authoring declaration, initial content if present, and workflow relation.
An actual blocker keeps its warning icon and attention tone; the authoring text itself
does not acquire warning/success meaning. No additional content-state glyph is invented.
The file ellipsis remains for file operations. Tree inspection offers explanation only;
the actual change is in the opened document where saved-content context is available.
The full filename/path remains selectable through the existing explicit path route.

This permanent short textual authoring label is a **proposed product-owned extension**
to the existing adaptive state composition, which currently reduces workflow controls to
a glyph below a 28rem row container. A learned new Draft/Ready glyph would hide the new
distinction; two separate trailing state controls would consume the filename budget.
Retain one inspection control and one file menu. Accepting this extension and its narrow
file-name budget is part of the pending composition approval; do not silently change the
shared default or the Overview/Task rows. The mock makes this proposal visible.

**Opened document.** Zmień opens a bounded state-choice dialog naming the full file,
current state and saved-content scope. It offers **Draft — w opracowaniu** and
**Ready — autor uznaje treść za gotową**; current value is identified and cannot issue
a redundant change. Choosing explicitly submits that target state. Closing/Escape
cancels without mutation and returns focus to Zmień. Recommend no extra confirmation:
this is an explicit, reversible declaration rather than an irreversible action.

When dirty, retain the draft and visible dirty marker throughout the interaction. The
choice dialog says: **„Masz niezapisane zmiany. Dotyczy zapisanej treści. Twoje zmiany
pozostaną w edytorze.”** The content header still offers Save independently. After
success: **„Stan autora: Ready.”** or **„Stan autora: Draft.”** in a polite live region;
do not announce “Saved” for a metadata-only change. The tree and opened document show
the same confirmed declaration. An unrelated later Save says Saved and preserves it.

No authoring-state filter, bulk action, history view, author/time badge, automatic agent
completion policy or reminder is proposed in this first delivery. Existing path, type
and initial-content filters remain independent. Existing type-count requirements and
workflow section requirements keep their owners and wording.

## Meaningful states and recovery

| Situation                           | Required user-visible behavior in the proposed design                                                                                                                                                                                                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading                             | State is loading, never assumed Draft/Ready; declaration unavailable until coherent current information is read. Content remains usable where its own read permits.                                                                                                                                                 |
| State read unavailable              | “Nie można odczytać stanu autora” with retry; no fabricated default and no claim that absence means Draft. A previously confirmed value is explicitly last known.                                                                                                                                                   |
| Declaring                           | Immediate “Zmiana stanu autora…” feedback, one request in progress; block competing declaration clicks, not content editing. Retain the previous confirmed value until confirmation.                                                                                                                                |
| Confirmed                           | Update all applicable surfaces from the authoritative outcome; announce once, retain focus at the action, draft, content mode and scroll. Reload reconstructs the same persisted state.                                                                                                                             |
| Refused authorization/policy        | Do not optimistically change state. Show the authoritative reason and remedy at the state action; preserve content and draft. Keep read access where allowed.                                                                                                                                                       |
| Content or metadata conflict        | Nothing is silently overwritten. Preserve draft, refresh current state/saved-content facts and explain the change; the actor inspects and explicitly chooses again. Do not automatically replay the original intention against a different version.                                                                 |
| Unknown mutation outcome            | “Nie wiadomo, czy stan autora został zmieniony”; identify last confirmed value. Offer Check state/reconcile the same operation before another declaration. A fresh read alone is insufficient to start a competing mutation while that operation can still finish.                                                  |
| Read-only Specification             | Authoring state remains visible; action unavailable with a readable reason. Archive, branch/policy or active-attempt restrictions are authoritative capabilities, not locally inferred permissions.                                                                                                                 |
| Read-only text format               | JSON/YAML and other registered text without an editor may still expose Zmień when metadata capability allows; no invented Edit/Save action.                                                                                                                                                                         |
| Missing file / no longer registered | Existing missing/unclassified UI remains and no new declaration is available. A missing file does not erase previously stored metadata; its file problem has priority over the authoring cue. Removing the registration removes that entry's metadata. Preserve any editor draft using its existing recovery rules. |

Technical work must support coherent current reads, explicit target mutations, truthful
availability/reasons, concurrency refusal and reconciliation of uncertain operations.
Exact schemas, revision tokens, journal mechanics and transports belong to
[persistence.md](persistence.md) and later authoritative API work, not to this UX file.

## Distinct facts and coexistence

| Fact                           | Owner and meaning                                                                                                                                   |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Draft / Ready                  | This proposal: explicit sticky author declaration.                                                                                                  |
| Unsaved editor changes         | Existing editor: local draft differs from last saved content; not an authoring state.                                                               |
| baseline / authored            | Existing content-state policy: current bytes compared with baselineRevision; never readiness. baseline plus Ready is valid and explains both facts. |
| Git pending/failed/uncommitted | Existing Engine commit policy and editor feedback; authoring declaration is no evidence of a commit.                                                |
| Required type presence         | Archetype completeness; authoring state does not create/remove files or satisfy type requirements.                                                  |
| Workflow sections / gates      | Workflow projection: a Ready document may still lack required sections and block a step.                                                            |
| Frontmatter draft/current etc. | Documentation taxonomy; not this authoring declaration.                                                                                             |

## Responsive, keyboard and touch contract

Keep the existing shell's split threshold at 840px and maximum tree width 360px. Wide
(mock at 1280px) shows tree and document; Compact keeps the 1/3 tree. Narrow (390px)
stacks tree → document; the document header Back returns to Documents with tabs/draft
preserved and no adjacent Close. Long names truncate on the row, not inside the full-path
disclosure; long dialog text wraps. Ultra-wide does not expand the tree or state budget.

Reuse existing tree keyboard navigation and independent sibling controls, never nested
buttons. State inspection and Zmień work by keyboard and touch without hover. Enter/Space
activate controls; Escape closes disclosure/dialog; modal focus is trapped and returns
to its trigger. Controls keep DS compact visual geometry and existing 44px coarse-pointer
hit areas; do not increase row height just to make room for this addition. Current state
and refusal reasons must remain readable even when a mutation is unavailable. Use text
in addition to any semantic icon/colour. Do not move focus into a refusal or auto-open
state inspection on external changes; announce important changes without stealing context.

## Component ownership and mock boundary

| Region                                    | Existing owner and proposed use                                                                                                                |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Split/stack, Back, filename/tabs, Save    | Existing AppWorkspace/ItemTabs and Documents composition unchanged.                                                                            |
| Tree row, glyph, baseline dot, file menu  | Existing shared document-tree composition; no new DS primitive.                                                                                |
| Authoring summary + combined state detail | Product-owned extension to shared document-state policy/TreeStateControl; pending textual-label decision above. No second parallel classifier. |
| Opened state line                         | Product-owned lead composition using Typography and secondary Button.                                                                          |
| Choice and recovery                       | Existing Dialog, Button, InlineNote/Alert and live-region conventions; product owns semantics/copy/capabilities.                               |

Inspected source: TreeRows, TreeStateControl, DocumentTreeLevel, useDocumentStateRow,
DocumentEditor, DocumentPane, DocumentNodeMenu, DS Button/Badge and generated dark tokens.
The [HTML mock](mock.html) is standalone **synthetic design evidence**, not a component
implementation or backend proof. Native dialog/buttons and simplified shell/typography
approximate the owners above; it does not use or redefine production DS components.
No production model, API, store, persistence, route, workflow or Overview was changed.
Real DS Storybook and composed-application review remain prerequisites during implementation.

## Review entry and acceptance scenarios

Open [mock.html](mock.html), choose scenarios in its explicitly non-product toolbar, and
inspect both tree and opened document at 390px and 1280px. The mock stores choices only
in page memory. It deliberately omits real network/concurrency mechanics. Its recovery
buttons simulate a **settled reconciliation**, not proof that a read resolves an in-flight
operation. The separate technical proposal must resolve that contract.

Review: edited unfinished Draft; explicit Ready; Ready plus unsaved draft and Save without
state change; baseline plus Ready plus an actual missing-section blocker; legacy absence;
archive and permission refusal; read-only text format with metadata action; unknown outcome;
concurrent declaration; external content changes preserving Ready; reload from authoritative
state; extreme filename with selectable full path; keyboard and touch reachability.

Mock self-review evidence and limitations are recorded in [review-evidence.json](review-evidence.json).
On 2026-12-03 a second agent first inspected the Wide document, Narrow tree and dirty-state choice
screens before reading this contract, then independently exercised the mock at 1280 and 390px.
Saved-only declaration preserved the unsaved buffer; Save preserved Ready and did not promote Draft;
Escape returned focus; a text preview allowed metadata changes; baseline/workflow cues coexisted;
there was no page overflow or JavaScript error. No blocker was found for these proposed interactions.
This verifies the synthetic design only, not production components, persistence or concurrency.
**Full owner approval remains pending.** Accepted core decisions are not blanket approval of the
composition/defaults below.

Direct review images: [Wide document](wide-1280-draft.png), [Narrow tree](narrow-390-tree.png),
[Narrow document](narrow-390-draft.png), [saved-only choice with an unsaved draft](narrow-390-ready-dirty-choice.png).

## Dependencies and handoff

- **Decided:** five owner decisions above; preserve them through later technical preparation.
- **Open:** approve defaults/legacy fallback, permanent textual tree summary and choice placement.
  Independent Narrow/Wide mock review is complete; product owner approval remains outstanding.
- **Technical unblock:** accepted persistence/API capability with authorization, coherent reads,
  conflict and unknown-outcome behavior; architecture/Docs capability owner resolves it.
- **Integration:** use the merged #169 baseline (`00100e030`), including its document-state
  presentation and active-attempt read-only policy. The technical proposal records the inspected
  registry/attempt-commit boundary. No Overview or workflow implementation is changed here.
- **Continue now:** review this design and prepare the separate persistence proposal. Production
  implementation waits for owner-approved design, independent responsive UX review and exact
  authoritative technical contracts. Task execution, Sessions, Overview, #254 and postponed #250
  remain outside this proposal; unrelated #238/#240 delivery remains independent.
