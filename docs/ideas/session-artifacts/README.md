---
id: ideas.session-artifacts
type: engineering
title: Session artifacts — interactive proposals, images and diagrams in the conversation
status: draft
scope: specflow
areas: [ai, runtime, ui, security, workflow]
tags: [sessions, artifacts, html, mermaid, images, plan-mode, isolation, design-tokens]
read_when:
  - planning or implementing artifacts published by an agent in a Session
  - changing how a message renders diagrams, images or interactive content
  - changing what an agent may do in a Plan Turn
  - serving agent-generated HTML
summary: >
  One specification, four pull requests: an agent publishes HTML, images, diagrams and Markdown into
  its answer in every work mode, on every provider; the owner judges and iterates in the
  conversation, answers from inside a proposal, and at the end of a step the agent hands accepted versions over as
  documents of the Specification, which any provider reads. Records what was verified and what is open.
related:
  - architecture.ai.session-storage-and-lifecycle
  - architecture.ai.session-association-and-list
  - architecture.runtime.agent-step-execution
  - product.specflow.ui.full-session
  - adr.0031-agent-notes
  - adr.0043-session-artifacts
  - ideas.agent-view-and-web
---

# Session artifacts

> **Status: direction, the mock of the whole experience, the [contract of PR 2](#contract-of-pr-2) and
> the [contract of PR 3](#contract-of-pr-3) accepted by the owner on 2026-12-25. PR 1 to PR 3
> are merged; PR 4 is built.** Owner decisions are marked **[owner]**, the rest is a recommendation.

The four conditions of the architecture [owner]: publishing also in Plan; a model independent of
format and provider; artifacts that can be kept independently of the Session; isolation of untrusted
content, also in the separate preview and the export.

## Goal

The owner designs UX with an agent inside SpecFlow: the agent shows a proposal in its answer, the
owner tries it, says what to change, and accepts a version that a later agent implements.

**Success measure [owner]:** designing UX while working in SpecFlow no longer needs ChatGPT beside it.

UX is the main use, not a limit. The same mechanism carries architecture comparisons, dependency
diagrams, workflow visualisations, test and review results and before/after views.

### Not included [owner]

An own UI language or component catalogue, a graphical editor, Figma integration, comments pinned to
coordinates of a mock, MCP Apps, a separate file manager. Publishing is never a required workflow step.

## What the owner sees

1. **Inline.** A proposal is part of the answer: a sentence, a component, a sentence, the next
   component. No card, header or frame of ours around each one. Controls (full preview, versions)
   stay out of the way of the content; their exact form is decided on the mock.
2. **Full preview.** The same version in the same renderer, on the whole screen: phone and desktop
   width, light and dark, versions, address, download.
3. **Variants** are separate artifacts in one answer, each with its own sentence. There is no A/B card.
4. **A change** ("remove the header, move the button right") publishes the next version of the same
   artifact. The older message keeps showing the version it was written about.
5. **Answering inside a proposal.** See [Answers](#answers-from-an-artifact).
6. **Artifacts in the Session panel** is an index of what the agent published, never the main place
   to look. In PR 2 it takes the place of the announced area Artifacts, and it appears only when
   there is something in it. The other announced areas (Handovers, Instructions, Environment) stay
   until each has a real screen; only what the product already shows elsewhere is removed [owner].

## Artifact model

An artifact is independent of HTML and of the message that shows it [owner].

| Field      | Meaning                                                                      |
| ---------- | ---------------------------------------------------------------------------- |
| `id`       | Stable identity, created by the Runtime                                      |
| `type`     | `html`, `image`, `mermaid`, `markdown`; fixed for the life of the artifact   |
| `title`    | One line; belongs to the artifact and never changes                          |
| `versions` | Immutable, numbered from 1; content, size, digest, time, style file used     |
| `author`   | Provider and model of the Turn                                               |
| `context`  | Session and Turn, and the Session's Specification and Tasks when it has them |

- The Runtime fills `author` and `context` from the Turn it admitted. A request that names them is
  refused, as for agent notes.
- A message refers to an exact version, on a line of its own:
  `![Title](artifact:<id>@<version>)`. A reference to something missing reads as a plain sentence.
- Ordinary Markdown and Mermaid in an answer stay part of the message. They become artifacts only
  when the agent publishes them, because they should be versioned, handed over or opened on their own.

### Lifecycle

There are two separate things [owner, 2026-12-25]. The owner pins nothing by hand.

|                | Artifact                                   | Document of the Specification                          |
| -------------- | ------------------------------------------ | ------------------------------------------------------ |
| How it arises  | The agent publishes it in the conversation | The agent finishes a step with a version as its output |
| Where it lives | Locally in SpecFlow, with the Session      | In Git with the Specification, independent of Session  |
| What is kept   | Every version                              | The versions the agent chose, under paths it named     |

Names: a correction of the same proposal keeps its name and gets the next version; a different
proposal gets its own name from the agent.

Until then an artifact is local, like all data of a Session: nothing of it is in Git. It gets there
only **as an output of a step, when the step is finished** [owner, 2026-12-25]:

- `workflow finish` already takes `--artifact <ref>`. Such references are recorded in the result of the
  step and given to the next step in its brief; today each is plain text. It is extended with a version
  of a published artifact and the path the agent chooses, for example
  `--artifact <id>@2=mocks/reschedule.html`.
- The finish writes exactly that content as a registered document of the Specification or Task, with
  its origin (artifact, version, Session), in the same change as the result of the step. The result
  names the path. A refused finish writes nothing.
- A step that needs mocks requires them with the existing `document` exit gate and a document type.
  The gate is judged on the state the finish leaves, as for a step that produces Tasks. Which steps
  need mocks is a choice of the project's workflow; the capability itself never makes a step
  obligatory.
- Where the owner should confirm the outputs, the workflow says so with the confirmation of a
  transition it already has. There is no confirmation specific to artifacts.
- A version published later never changes the document. A later step replaces it by handing over
  another version under the same path.
- A Plan Turn can publish, but not hand over, because finishing a step writes to the project.
- Any agent reads the document as an ordinary file, in Plan too, without the source Session. A
  document in HTML opens in the same isolated renderer as an artifact.

Deleting [owner]: an artifact is removed when **nothing refers to it any more**, not because its
Session is deleted.

- A reference is a Session that published one of its versions, or a Session whose message shows it.
  The Runtime records it when it accepts the message or publication, after checking that the Session
  may read the artifact. An identifier typed into a message grants nothing.
- Deleting a Session removes its references, then the artifacts left with none. The confirmation says
  how many will go. An artifact that another Session shows stays, so its link keeps working.
- A document of the Specification is a file of its own and needs no reference.
- A later Session of the same Specification can list and read the artifacts of the earlier ones.

## Publishing

One contract for every provider and **one application service** behind it [owner]. Validation, limits,
versions, references and storage live in that service. A provider adapter only carries the call:

| Operation          | Input                                                                    | Result                                                              |
| ------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| `publish_artifact` | `title`, `type`, `content` or `path`, optional `styles` and `artifactId` | The reference to paste                                              |
| `list_artifacts`   | none                                                                     | Those of the Session and its Specification, each with its reference |
| `read_artifact`    | `id`, optional `version` and `offset`                                    | The content and the reference; a long text in parts                 |

A fourth operation, `view_artifact`, came later with
[agent view and web](../agent-view-and-web/README.md).

- `content` goes directly to the Runtime; nothing is written to the repository first [owner].
- `path` is for files that already exist in the checkout, mostly screenshots. The existing workspace
  file rules decide what may be read; the Runtime copies the bytes at once.
- `artifactId` publishes the next version. It must be an artifact of the same Session or Specification.
- Limits: 256 KiB for text, 10 MiB for an image, 20 publications in one Turn. A refusal names the
  limit.
- **Allowed in every work mode, Plan included [owner].** Publishing changes no file of the project.
  A Plan Turn gets these three operations and no other write. Today a read-only Turn (Plan of Claude
  and Codex) has no capability at all, so it needs a narrow one of its own. Plan of Antigravity runs
  with the workspace open for writing (#515) and gets the same operations.

### Transport per provider

The contract is one; only the way the tool reaches the agent differs. A CLI command cannot be the
common way, because a Plan Turn of Claude has no shell, and that of
Codex runs its commands in a sandbox without network or writes.

| Provider    | Channel                                                    | Verified in Plan (2026-12-25)                                                 |
| ----------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Claude Code | Tool offered over the existing control protocol of the CLI | **Works end to end**: two variants published and placed in the answer, twice  |
| Antigravity | The private local MCP bridge that already serves questions | **Works end to end**: two variants, three runs                                |
| Codex       | Private local MCP server in the launch configuration       | **Channel works** (2 KB to 1 MB, read-only sandbox); a model Turn not run yet |

- Claude: `--safe-mode` disables MCP servers from configuration, and the adapter's start check
  refuses any server or tool it does not expect. The check is extended to accept exactly this server
  and these tools, nothing else.
- Codex: the last check is one Turn in which the model itself chooses the tool. It
  is a condition of accepting the Codex transport in PR 2, not of starting the work.
- Antigravity: its Plan mode does not plan in SpecFlow today (#515). That is a separate defect [owner];
  publishing works with and without it.

### What the agent is told

Only the technical use of the capability, the same for every role and provider [owner]. It is the tool
description, and it is part of the contract: in the probes one model refused to publish in Plan until
the text said it is allowed. It says:

- use it when seeing beats reading; it changes no project file and works in every mode;
- publish the smallest thing that answers the question, without a page header, title or navigation;
- each alternative is its own artifact, placed next to the sentence about it;
- an artifact that exists is shown by its reference, and published again only when it changes;
- it must work at 390 px and in light and dark; how to pass the project's style file;
- the frame follows the content: reserve no empty space, let an opened menu take part in the layout;
- without a style file keep a neutral look; use the real names and data of the project;
- no network: everything is inside the content.

It says nothing about UX or a design system. That belongs to the role.

## Who knows what

Artifacts are a **capability of an agent**, not a role, a workflow step or a process [owner]. The same
agent analyses the problem, designs, publishes a proposal, takes the remarks and publishes the next
version. An architect uses the capability for a diagram, a reviewer for results.

| Part                         | Responsibility                                                                |
| ---------------------------- | ----------------------------------------------------------------------------- |
| SpecFlow Runtime             | The publishing operations and the technical instructions for them             |
| Role, e.g. UX Designer       | How to design, which design system applies, how to prepare and iterate a mock |
| Design system of the project | The existing source on components, tokens, look and conventions               |
| Provider                     | Does the work with the instructions it received                               |

There is **no configuration, instruction layer or guidance file specific to artifacts** [owner]. What a
role lacks is added to its instructions or to the documentation of the design system, and referenced
from the role.

**Measured.** The same dialog was requested in Plan twice with the technical instructions alone and
twice with the UX Designer profile, the design system documents and its full list of variables. Alone,
the result had boxes inside boxes and its own red. With them, it matched the existing dialog of the
product in colours, spacing and buttons. It is a small sample, of one model and one task.

### How the role reaches an ordinary conversation

The UX Designer is already a skill of this project (`.agents/skills/nevo-agents-ux-designer`) [owner].
An ordinary conversation can use it, so no choice of a role on the start screen is proposed. Checked on 2026-12-25:

| Provider    | Project skills in a conversation started by SpecFlow                                |
| ----------- | ----------------------------------------------------------------------------------- |
| Codex       | Listed by its app server with nearly the same settings; not yet tried in a Turn     |
| Antigravity | Listed by the model with the flags of SpecFlow                                      |
| Claude      | None: `--safe-mode`, `--restricted`, no setting sources, `--disable-slash-commands` |

How skills reach an agent is a **separate topic, to be settled on its own** [owner, 2026-12-25]. It
concerns every skill, not artifacts, and no PR of this feature waits for it. The direction of the
owner: outside the SpecFlow process an agent uses what is in the repository; in the controlled
environment the engine passes it; no agent gets the same skill twice.

Material for that discussion. Claude is launched without the project's settings on purpose, to keep
out its permissions ([ADR 0026](../../architecture/decisions/0026-agent-step-execution.md)). As a trial
it was given a list of the skills with their paths, to read as ordinary files.

In a trial with this list Claude read the skill in both runs that said "act as a UX designer", and in
neither of the two that only asked for a design. Without the list it never did. The native skills of
Claude were not picked up in three runs either. With a description that
mentions screens and mocks, Claude picked the skill by itself in two of four design questions, and not
for a question about code. So naming the role in the message is the sure way, and a better description
helps. It was one model at low effort and few runs.

### Styles of the designed application

The designed application need not look like SpecFlow [owner]. No setting names its styles:

- `publish_artifact` takes an optional `styles`: a CSS file in the checkout, usually the tokens of the
  design system. The role or the documentation of the design system names the file; several products in
  one repository simply have several files.
- The Runtime copies the file into the version, under the same file rules as `path`, and puts it in the
  frame before the content. An accepted design therefore does not change when the tokens do. The next
  version keeps it until the agent passes another file.
- The frame sets light or dark on the document as `color-scheme` and `data-theme`. A file that switches
  by another attribute is adapted in the content; for Nevo UI that is `data-nevo-theme`.
- The file may be a build output that Git ignores: for Nevo UI only the compiled
  `packages/nevo-ui/dist/styles.css` (about 119 KB) holds all tokens for plain HTML. The file rules
  allow it, for they do not look at `.gitignore`. When it is missing, the refusal says to build it first
  or to publish without `styles`.
- Only the text of the file is copied. A font it imports is not loaded, and the system font is used.
- Nothing is provided beyond the file: no components and no library.

## Isolation

HTML from an agent is untrusted, whatever the provider and mode [owner].

| Way of showing          | Protection                                                                                                                                                 |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inline and full preview | `<iframe sandbox="allow-scripts allow-forms">`; the content comes with its own `CSP: sandbox …; default-src 'none'; …` and with `Connection-Allowlist: ()` |
| Its own address         | A page of the application that embeds the same frame. The raw content is refused outside a frame                                                           |
| Downloaded file         | A wrapper page with its own CSP that holds the content in a sandboxed `srcdoc` frame. It protects less, for a file has no headers                          |

Never `allow-same-origin`, popups, modals, downloads or top navigation. No second domain or port is
needed. The exact headers are in the [contract of PR 3](#contract-of-pr-3).

**Measured in Chromium 161 and Firefox 159**, with 42 ways to reach another server. In the final design
none arrived in either browser; without protection 37 and 33 did. Requests, images, forms, cookies,
storage, the parent page, popups and top navigation are blocked by the sandbox and the CSP. The trials
corrected four assumptions of this specification:

- `frame-src 'self'` on the application stops the request of a frame that navigates itself, but Chromium
  resolves the host name and opens a connection first, so data could leave inside a name;
- CSP covers neither WebRTC nor `preconnect`. `Connection-Allowlist: ()` closes both, and the host name,
  in Chrome and Edge from version 152. Firefox and Safari do not have it;
- `Sec-Fetch-Dest` is not sent on plain HTTP to another host. Its absence therefore cannot mean a refusal,
  and the first line of the Runtime's own script stops a page without a parent instead;
- the exported file lets the same connections out, in every browser.

**Accepted gap [owner, 2026-12-25].** Interactive proposals work in every browser. In Firefox and Safari a
hostile script could send out by WebRTC what is in the proposal or typed into it; it cannot reach SpecFlow,
the account or other files. The gap is recorded in #524.

Other rules: SVG is shown as an image, never as markup. An image at a foreign address in a message is
a link, not an automatic request. Who may read a Session that refers to an artifact, or another
Session of the same Specification, may read the artifact; see [Access](#access) for the exact rule.
A document follows the access to its Specification.

### Messages between the frame and the application

The frame gets **no access to SpecFlow operations** [owner]. A closed list, checked by source window,
shape and size:

| Direction      | Message  | Meaning                                                            |
| -------------- | -------- | ------------------------------------------------------------------ |
| From the frame | `size`   | Height and width of the content; the application limits them       |
| From the frame | `error`  | The first script error, or a script the policy blocked             |
| From the frame | `escape` | Escape the content did not use; closes the full preview            |
| From the frame | `answer` | What the person chose, as plain text; empty when nothing is chosen |
| To the frame   | `theme`  | Light or dark                                                      |

## Answers from an artifact

An artifact may hold a form or a choice whose result returns to the Session as the owner's explicit
answer [owner].

| Interaction                                  | Where it happens                                         |
| -------------------------------------------- | -------------------------------------------------------- |
| Opening menus and tabs, changing values      | Inside the frame only                                    |
| Handing a choice to the agent                | An explicit press on a control of the application        |
| Changing the project or running an operation | Outside artifacts, with the existing SpecFlow mechanisms |

- The send control may look like a part of the proposal, but it **belongs to the application**, not to
  the frame [owner]. The frame reports the current choice as it changes; the control beside it shows
  the full text that will be sent. So a choice takes one press, and a script cannot speak for the owner.
- The content says the choice with `window.artifact.answer(text)` on every change, as a full sentence of the
  owner; `''` withdraws it. There is no data beside the text and nothing goes back into the frame: the
  message is all the agent gets, and it is what the owner saw.
- A press sends the text the button was drawn with, and only when that text stood still, and the button stood
  in one place of the window, for the 600 ms before the press. So content that swaps the text or brings the
  button under the pointer, by its height or by a scroll, gets nothing sent. A text that has to be scrolled
  can be sent only after its end was on screen.
- It is sent as an ordinary message of the owner that names the artifact and version it answers, with
  the same rules as the Composer (busy Session, archived Session, permissions).
- Answers work inline and in the full preview opened from a Session. A document opened from
  the Specification has no Session to answer, so it offers none.
- It does not replace the provider's own question tool.

## Markdown, Mermaid and images in messages

- One Markdown renderer for documents and messages: both draw Mermaid (PR 1).
- A diagram is drawn when its block is complete, not while the text is still arriving.
- Phone, measured at 390 × 844 with touch: pinch, panning in full screen and page scroll work. A wide
  diagram shows a fifth of itself, so a tap on it opens the full screen, and turning the phone keeps
  the full screen open (PR 1).
- Charts: Mermaid for simple ones, HTML for the rest. No chart library is added.

## Contract of PR 2

Accepted by the owner on 2026-12-25. The decisions behind it are in
[ADR 0043](../../architecture/decisions/0043-session-artifacts.md).

### Storage

| Table                 | Holds                                                                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| `artifacts`           | id, type, title, the Specification copied from the publishing Session (may be empty), time                  |
| `artifact_versions`   | artifact, version, digest, size, media type, Session, Turn, provider, model, time; never changed afterwards |
| `artifact_references` | Session and artifact; the only thing that keeps an artifact alive                                           |

- Content is a file named by its digest under `.nevo/local/state/sessions/artifacts/`, beside the
  Session database. The file is written first (temporary file, then rename), the rows after it, so a
  crash can leave an unused file but never a version without content.
- One function removes files that no version names. It runs when the Runtime starts and after a Session
  is deleted, in one queue with publishing.
- Deleting a Session removes, in one transaction, its references, the artifacts left with none and
  their versions.

### Types

| Type                          | Given as                                    | Limit   |
| ----------------------------- | ------------------------------------------- | ------- |
| `mermaid`, `markdown`         | `content` or `path`                         | 256 KiB |
| `image`: PNG, JPEG, GIF, WebP | `path`, checked by its first bytes          | 10 MiB  |
| `image`: SVG                  | `content` or `path`, shown only as an image | 256 KiB |

HTML and `styles` came with the [contract of PR 3](#contract-of-pr-3). Larger text does not fit the
message limits of the provider adapters today, and a message over the limit ends the Turn.

### Names and versions

- A name already used in the Session or its Specification is refused without `artifactId` (compared
  without case and outer spaces). The refusal gives the existing id and version and says: pass
  `artifactId` to correct it, or choose another name.
- With `artifactId` the name is left out or equal, and the type stays.
- Publishing the content of the latest version again returns that version, so a lost answer can be
  repeated.

### Access

| Case                                                | Agent        | Person, through a Session they may view      |
| --------------------------------------------------- | ------------ | -------------------------------------------- |
| An artifact this Session published or shows         | Yes          | Yes                                          |
| An artifact of another Session of the Specification | Yes          | Only in a Session that published or shows it |
| A Session without a Specification                   | Only its own | Only its own                                 |

- Showing an artifact in a Session shares it with everyone who may view that Session. The title of the
  source Session appears only to those who may view that one too.
- An artifact that is missing and one that is not allowed get the same answer.
- The reference of a message is recorded with the answer of the agent, in the same transaction, and
  only for a version that exists and that the agent may read.
- The list says how many other Sessions show an artifact. The number includes those the caller may not
  view; their titles never appear.

### Capability of a Turn

The Turn gets a port with exactly the three operations, bound to its Session, Turn, invocation and
checkout; it ends with the Turn. It is not the broker of [ADR 0026](../../architecture/decisions/0026-agent-step-execution.md):
no environment values, no Engine operation, no command. No input names a destination, and an adapter
allows the three exact tool names, never a whole server. So a Turn that only reads still has no write
to the project.

### Reading in the application

- `GET /api/sessions/:sessionId/artifacts`, `…/:artifactId/versions/:version` and `…/content` need the
  right to view the Session.
- Content is served with a type from a fixed list, `nosniff`, its own restrictive CSP with `sandbox`,
  and the digest as `ETag`.
- A Session event says that its artifacts changed and the screen reads the list again. Nothing polls.
  A version published from another Session sends no event to the Sessions that only show the artifact.
- Only an answer renders artifacts; the text between the agent's operations stays plain.
- An artifact that cannot be read shows "Artefakt „…” nie jest dostępny."

## Contract of PR 3

Accepted by the owner on 2026-12-25, with the decisions about the gap of Firefox and Safari above and:

- HTML can be downloaded as a file that works, although it protects less than SpecFlow [owner];
- a proposal that froze the page is remembered, and then not started by itself, only if the application
  can detect that reliably [owner].

### HTML and `styles`

| What     | Given as              | Limit                                         |
| -------- | --------------------- | --------------------------------------------- |
| `html`   | `content` or `path`   | 256 KiB, images and fonts as `data:` included |
| `styles` | path of a `.css` file | 256 KiB; only with `html`; without `</style`  |

- A publication that loads a script or a style sheet by address (`<script src>`,
  `<link rel="stylesheet">`) is refused with the reason. It is a text check that helps the agent; the
  headers protect.
- `styles` is stored once by its digest, beside the digest of the content. The sweep knows both.
- The next version keeps the styles of the previous one unless a new file is given. "The same content
  again" compares both.
- `read_artifact` returns at most 48 KiB of text at once and takes an `offset` in bytes, so an agent that
  corrects a larger proposal can read all of it.
- The read of a version has no `text` for HTML: a person sees it only in the frame.

### The document in the frame

`GET …/versions/:version/content` answers with one document: doctype, charset, viewport, one short script
of the Runtime, a small base style, `styles`, then the content as the agent wrote it. There is no HTML
parser; browsers merge a complete document after this prefix.

```text
Content-Type: text/html; charset=utf-8
Content-Security-Policy: sandbox allow-scripts allow-forms; default-src 'none';
  script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:;
  media-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'
Connection-Allowlist: ()
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Cross-Origin-Resource-Policy: same-origin
Cache-Control: private, no-cache
ETag: digest of the document as sent
Vary: Accept-Encoding, Sec-Fetch-Dest
```

- **Opened directly** it is refused: with `Sec-Fetch-Dest` present and not `iframe`, `403` and the plain
  text "Open this preview in SpecFlow."; without that header the script stops a page that has no parent
  before the content is parsed.
- The base style: no margin, transparent inline, 4 px of padding inline for focus rings, and `[data-page]`,
  which marks a whole screen that fills the window in the full preview. Anything else gets there a centred
  column of the width of the conversation, with padding, and a single narrower element stands in its middle.
- The script sets the theme (`data-theme` and `color-scheme` on the root), offers
  `window.artifact.answer(text)`, reports size, the first error and an unused Escape, keeps links and submitted forms from leaving the page (Chromium would replace it with
  an error page), and lets `focus()` and `scrollIntoView()` act only while the frame has the focus. A
  dialog or popover that a script opens before that opens without taking the focus, and a dialog it closes
  does not take the focus back. Content sized by `100vh` would grow with its frame without end, so the
  script stops reporting after a few such steps. The script is a
  convenience: whatever a frame sends is untrusted.
- **Known limit, Firefox:** a script that runs while the person types elsewhere can still take the focus
  with `select()` on a field, `window.focus()`, or a scripted click on a label or on a button that opens a
  dialog or popover (`commandfor`, `popovertarget`). Chromium does not let a frame do this.

### The page of the application

Every response with `index.html` carries
`Content-Security-Policy: frame-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'`. So
SpecFlow cannot be embedded in another page. The development server of the UI sends the same.

### The frame and its messages

```html
<iframe
  sandbox="allow-scripts allow-forms"
  allow=""
  referrerpolicy="no-referrer"
  name='{"theme":"dark","view":"inline"}'
  src="/api/sessions/…/versions/2/content"
></iframe>
```

The first theme and the view (`inline` or `window`) travel in `name`; without a theme the content follows
the system. A message counts only when `event.source` is the window of this frame and `event.origin` is
`'null'`. Everything else is ignored silently.

| Direction | Shape                                                  | The application                                                       |
| --------- | ------------------------------------------------------ | --------------------------------------------------------------------- |
| From      | `{type:'size', height, width}`                         | Finite numbers, a height from 1; both are cut to 8 000 px             |
| From      | `{type:'error', reason:'script' or 'blocked', detail}` | Keeps the first, cut to 300 characters, shown as text                 |
| From      | `{type:'escape'}`                                      | Closes the full preview while the frame has the focus; ignored inline |
| From      | `{type:'answer', text}`                                | At most 3 600 characters, a longer one counts as empty; see below     |
| To        | `{type:'theme', theme:'light' or 'dark'}`              | Sent when the theme changes, to `'*'`: an opaque origin has no name   |

The text of an answer is made visible before it counts: line ends become one kind, control and invisible
characters go, blank signs become spaces, and at most one empty line stays between paragraphs. The shapes, the limits and the check are
in `@nevo/specflow-contracts/sessions`.

### Download

`GET …/versions/:version/export` answers with the wrapper as an attachment, for HTML only: a page without
scripts of its own, with the same policy in `<meta>` and `frame-src 'none'`, that holds the document in a
sandboxed `srcdoc` frame. The response has the CSP `sandbox` too, in case it is opened in place.

## Pull requests

Each is useful alone. The order is fixed by dependencies.

| PR                             | Contents                                                                                                                       | Done when                                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| **1. Messages**                | Mermaid in messages, phone fixes, foreign images as links                                                                      | A diagram in an answer is readable and can be opened on a phone, also after turning it              |
| **2. Artifacts**               | Model, storage, versions, the three operations on three providers in every mode, images and Mermaid inline, index in the panel | An agent in Plan publishes a screenshot and a diagram on each provider; no project file changes     |
| **3. Interactive HTML**        | Isolated renderer, application CSP, `styles`, full preview, own address, download                                              | The attacks fail inside SpecFlow, except the accepted gap; one file works in light, dark and 390 px |
| **4. Working with a proposal** | Answers, versions as outputs of a step (`workflow finish --artifact`), reading from later Sessions                             | Claude makes three versions, the owner accepts the second, Codex implements exactly that one        |

They are stages of one feature, not four projects [owner]. Before PR 2 and PR 3 the owner accepts
**one coherent mock of the whole experience**, after an independent UX review. It shows, each also on a
phone:

1. one component inside a message;
2. several variants of a solution;
3. a larger prototype in full screen;
4. the next version after the owner's remarks;
5. the artifacts of a Session (the three newest in the panel, the full list, an artifact beside the
   conversation or in a new window) and the documents handed over at the end of a step;
6. a form that hands its answer to the agent.

An architecture decision record covers the model, the read-only capability and the isolation. It is
written with PR 2 and extended in PR 3.

## Ownership

| Part                                    | Owner                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------ |
| Model, storage, limits, content serving | A new `artifacts` feature in the Runtime, beside `sessions`                    |
| Metadata                                | Session database, sidecar tables like the associations                         |
| Content                                 | Files under `.nevo/local/state/`, named by digest                              |
| Transport                               | Each provider adapter, thin, calling the same operations                       |
| Documents and their commits             | The Engine, through the finish of a step and the existing document commit path |
| Frame, full preview, index              | `specflow-ui`; the diagram viewer stays in Nevo UI                             |

## Verification status

| Area                        | Status                                                                           |
| --------------------------- | -------------------------------------------------------------------------------- |
| Claude in Plan              | Confirmed in a trial                                                             |
| Antigravity in Plan         | Confirmed in a trial; its Plan mode is a separate defect (#515)                  |
| Codex in Plan               | Transport only. A Turn with the model is needed before its transport is accepted |
| Isolation in Chromium, Edge | Confirmed in a trial, WebRTC and host names included                             |
| Isolation in Firefox        | Confirmed in a trial, except WebRTC, which counts as open (#524)                 |
| Isolation in Safari         | To check                                                                         |
| Answers                     | Confirmed with Claude in a trial, inline on a phone and from the full preview    |
| Hand-over of a version      | Confirmed with Claude in a trial, a second time after a return too               |
| Hand-over by Codex          | To check; Antigravity too                                                        |
| Export of HTML              | Works in Chromium and Firefox; lets WebRTC and host names out (accepted)         |
