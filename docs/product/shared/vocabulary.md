---
id: product.shared.vocabulary
type: product
title: Product vocabulary
status: current
read_when:
  - naming a product, surface, package, command, or domain concept
  - writing user-facing copy or documentation
  - reviewing whether CLI and UI terminology are consistent
summary: >
  Canonical names and product nouns for Nevo SpecFlow. Defines the product, CLI,
  Runtime, UI, Nevo UI design system, package naming, and shared workflow vocabulary.
related:
  - adr.0008-product-naming-and-surfaces
  - product.specflow.overview
  - product.shared.localization
  - architecture.principles.normative-language
---

# Product vocabulary

ADR 0008 owns the product-naming decision. This document is the canonical vocabulary for
applying that decision and for shared domain nouns. When a term has a defined meaning here,
product copy, code, packages, and documentation MUST NOT introduce a competing synonym.

## Product family

| Canonical term               | Meaning                                                                                                     | Use                                          |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| **Nevo SpecFlow**            | The product as a whole.                                                                                     | Product name in prose and branding.          |
| **Nevo SpecFlow CLI**        | The command-line surface of Nevo SpecFlow.                                                                  | Human-facing name of the CLI surface.        |
| **`nevo-specflow`**          | The installed executable.                                                                                   | Commands, examples, CI, scripts.             |
| **Nevo SpecFlow Runtime**    | The long-lived local application runtime. Owns lifecycle, resources, providers, persistence and transports. | Architecture and implementation terminology. |
| **Nevo SpecFlow UI**         | The interactive product UI served/connected by the Runtime.                                                 | Product/UI documentation.                    |
| **Nevo UI**                  | The reusable design system and UI component platform. It is not the SpecFlow product UI.                    | Reusable design-system documentation.        |
| **`@nevo/specflow`**         | The distributable product package and CLI composition root.                                                 | Package/API references.                      |
| **`@nevo/specflow-runtime`** | Runtime capability package.                                                                                 | Internal package/API references.             |
| **`@nevo/specflow-ui`**      | SpecFlow product UI capability package.                                                                     | Internal package/API references.             |

## Naming rules

- Product prose and branding MUST use **Nevo SpecFlow** as the formal product name. They MUST NOT
  use pre-rebrand naming or "dashboard" as the product name.
- The whole interactive application MUST be called **Nevo SpecFlow UI** (or **UI** when the product
  context is unambiguous). **Dashboard** MAY name an individual screen/view, not the surface itself.
- The long-lived application backend MUST be called **Nevo SpecFlow Runtime** (or **Runtime** in
  context). **Server** MAY describe a concrete server/transport adapter and MUST NOT be used as a
  competing name for the whole backend.
- The executable MUST be `nevo-specflow`. `nevo-spec` MUST NOT be introduced in new commands,
  examples, scripts, or documentation.
- Product lifecycle commands MUST operate on SpecFlow itself at the executable root:
  `nevo-specflow start`, and eventually `stop` / `status` when implemented.
- Resource-oriented commands SHOULD use `<noun> <verb>` where a resource has multiple operations,
  for example `nevo-specflow specs create` or `nevo-specflow documents list`. A deviation requires a
  clearer product-level command model.
- The repository MUST be named `nevo-specflow`; published product packages MUST use the
  `@nevo/specflow*` family.

## Workflow vocabulary

| Term                     | Meaning                                                                                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Specification** (spec) | The anchoring unit of a change: its documents (goal, decisions, constraints) and its Task breakdown.                                                             |
| **Archetype**            | The named shape of work chosen at Create: which document types a Specification requires and which documents it suggests. The UI calls it **Specification type**. |
| **Document type**        | What a Specification document is for (`behaviour`, `ux`, `backend`, ...), recorded per document.                                                                 |
| **Task**                 | A reviewable unit of work inside a Specification. Its lifecycle is defined by the workflow model, not by this vocabulary.                                        |
| **Review**               | A structured assessment of a specification, task, or implementation.                                                                                             |
| **Approval / gate**      | A deterministic condition and, where required, explicit human decision that permits progression.                                                                 |
| **Session**              | A provider-neutral AI working session associated with product context.                                                                                           |
| **Turn**                 | One request/execution cycle within a session.                                                                                                                    |
| **Work**                 | Structured activity performed within a turn, such as tool actions or file operations.                                                                            |
| **Commentary**           | Human-readable agent narration separate from structured Work.                                                                                                    |
| **Finalize**             | A product operation that completes a workflow according to its configured gates and outcomes.                                                                    |
| **Forward-port**         | Applying a fix from a maintained release line to another maintained line, normally including `main`.                                                             |

Archetypes and document types are defined in
[Specification documents](../specflow/specification-documents.md). "Change" is not a product object:
a Specification has no separate Change record and there is no change-weight classification ("change
class") in the product today; the archetype is the shipped classification of a Specification's
shape. In the UI, **Changes** names the Git diff view of a Specification (its changed files), not a
unit of work.

## Screen names

User-facing copy names a screen by what the UI shows; documentation uses the same name, with the
code identifier in parentheses only where it helps to find the code.

| Screen (UI copy)           | Route                  | Code / API name                                                |
| -------------------------- | ---------------------- | -------------------------------------------------------------- |
| **Specifications**         | `/`                    | Specs Overview (`SpecsOverview`, `/api/specs/overview`)        |
| **Specification overview** | `/specs/:specId`       | Specification Workspace (`SpecificationWorkspace`, `WorkView`) |
| **Session** (its title)    | `/sessions/:sessionId` | Full Session (`ManagedSession`)                                |
| **New specification**      | `/specs/new`           | Create (`CreateSpecificationScreen`)                           |

## Git and workspace vocabulary

English is the source of truth. The Polish column is the only accepted rendering in the product UI
(`pl.json`). Git terms stay in English in Polish texts and are declined the way Polish developers
decline them; "gałąź", "scalanie" or "drzewo robocze" are not used. Do not mix the renderings of one
concept inside a catalogue.

**Workspace** has several meanings; this table owns all of them. In product copy and product
documentation an unqualified "workspace" means a checkout. Every other meaning carries its
qualifier (workspace area, Workspace layout or screen mode, `AppWorkspace`); other documents
defer to these definitions instead of redefining the word.

| Term                   | Meaning                                                                                                                                         | Polish rendering                                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Workspace**          | A checkout of the project (the primary folder or a linked worktree) in which specifications are created and worked on.                          | **środowisko pracy**. Not "workspace" and not "obszar roboczy" for a checkout; a bare "środowisko" only repeats it.   |
| **Worktree**           | The Git mechanism and folder behind a linked workspace (technical detail such as "worktree folder").                                            | **worktree** (masculine, not declined: "dedykowany worktree", "w worktree"). Not "drzewo robocze" or "kopia robocza". |
| **Workspace area**     | The application page or region of the UI in which a specification or task is worked on (not a checkout).                                        | **obszar roboczy**                                                                                                    |
| **Workspace** (layout) | Nevo UI layout terms only: `AppWorkspace`, Primary/Secondary, the local workspace stack, and the Workspace screen mode. Never user-facing copy. | not translated (code and design-system terms)                                                                         |
| **Environment**        | The deployment of the product (for example the demo Runtime); unrelated to a workspace.                                                         | **środowisko** with a qualifier ("środowisko demo"), never alone for a checkout.                                      |
| **Branch**             | A Git branch.                                                                                                                                   | **branch** (masculine: "brancha", "na branchu", "branche", "branchy"). Not "gałąź".                                   |
| **Commit** (noun)      | A Git commit, including the scaffold commit Nevo makes when Git is enabled.                                                                     | **commit** (declined: "commita", "w commicie"). Not "zatwierdzenie".                                                  |
| **Commit** (verb)      | Record changes in a commit.                                                                                                                     | **zacommitować** or **zrobić commit**. Not "zatwierdzić", which means approving work.                                 |
| **Uncommitted**        | Changes not recorded in any commit yet.                                                                                                         | **niezacommitowane** (short form: "bez commita"). Not "niezatwierdzone". "Niezapisane" is only for unsaved edits.     |
| **Protected branch**   | A branch on which the Engine never commits (committed project configuration).                                                                   | **chroniony branch**; the effect reads "Nevo nie tworzy tam commitów".                                                |
| **Merge target**       | The workspace (and its branch) the changes return to later.                                                                                     | **cel merge'a** / "merge do środowiska".                                                                              |
| **Merge**              | Joining another branch into the current one.                                                                                                    | **merge** ("merge'a", "trwa merge"), verb **zmergować** ("zmerguj"). Not "scalanie" or "scal".                        |
| **Rebase**             | Replaying the commits of a branch on another base.                                                                                              | **rebase** ("trwa rebase").                                                                                           |
| **Push**               | Sending local commits to a remote.                                                                                                              | **push** ("zrób push", "do pusha"). The adjective is allowed: "niewypchnięte commity". Not "wypchnij".                |
| **Pull**               | Bringing the commits of a remote branch into the local one.                                                                                     | **pull** ("zrób pull", "do pulla"). Not "pobierz", which is for downloading a file or loading data.                   |
| **Fetch**              | Reading the current state of a remote without changing the branch.                                                                              | **fetch** ("zrób fetch", "ostatni fetch"). Not "pobierz".                                                             |
| **Remote**             | A Git remote.                                                                                                                                   | **remote** ("remote'a", "na remote"). Not "repozytorium zdalne".                                                      |
| **Stash**              | Changes put aside with Git stash.                                                                                                               | **stash** ("zrób stash", "stashe", "stashy"). Not "odłóż" or "odłożone zmiany".                                       |
| **Staged**             | Changes added to the Git index for the next commit.                                                                                             | **staged** ("pliki staged"), verbs "zrób stage", "zrób unstage". Not "w indeksie" or "usuń z indeksu".                |
| **Checkout**           | The folder with a checked-out state of the repository, whether the primary folder or a linked worktree.                                         | **checkout** ("w checkoucie"), only in this Git meaning; a linked one is a worktree.                                  |

## Documentation vocabulary

| Term         | Meaning                                                                                                                           | Polish rendering                                                     |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| **Proposal** | A document under a `proposals` path prefix of `docs.yaml` (for example `ideas/`): an idea or plan, not a current rule (ADR 0022). | **propozycja** (plural **propozycje**); never "nieobowiązujący" etc. |
