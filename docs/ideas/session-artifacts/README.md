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
  conversation, answers from inside a proposal, and pins an accepted version to the Specification,
  where later Sessions of any provider read it. Records what was verified and what is open.
related:
  - architecture.ai.session-storage-and-lifecycle
  - architecture.ai.session-association-and-list
  - architecture.runtime.agent-step-execution
  - product.specflow.ui.full-session
  - adr.0031-agent-notes
---

# Session artifacts

> **Status: direction accepted by the owner on 2026-12-25; the detailed technical contract is not
> accepted yet.** Owner decisions are marked **[owner]**, the rest is a recommendation. New visual
> surfaces still need a reviewed mock accepted by the owner before they are implemented.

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
   component. No card, header or frame of ours around each one. Controls (full preview, versions,
   pin) stay out of the way of the content; their exact form is decided on the mock.
2. **Full preview.** The same version in the same renderer, on the whole screen: phone and desktop
   width, light and dark, versions, address, download, pin.
3. **Variants** are separate artifacts in one answer, each with its own sentence. There is no A/B card.
4. **A change** ("remove the header, move the button right") publishes the next version of the same
   artifact. The older message keeps showing the version it was written about.
5. **Answering inside a proposal.** See [Answers](#answers-from-an-artifact).
6. **Artifacts in the Session panel** is an index of what the agent published, never the main place
   to look. It appears only when there is something in it. The four announced empty tabs (Handovers,
   Artifacts, Instructions, Environment) are removed.

## Artifact model

An artifact is independent of HTML and of the message that shows it [owner].

| Field      | Meaning                                                                        |
| ---------- | ------------------------------------------------------------------------------ |
| `id`       | Stable identity, created by the Runtime                                        |
| `type`     | `html`, `image`, `mermaid`, `markdown`; fixed for the life of the artifact     |
| `title`    | One line; may change with a version                                            |
| `versions` | Immutable, numbered from 1; content, size, digest, time, theme it was made for |
| `author`   | Provider and model of the Turn                                                 |
| `context`  | Session and Turn, and the Session's Specification and Tasks when it has them   |

- The Runtime fills `author` and `context` from the Turn it admitted. A request that names them is
  refused, as for agent notes.
- A message refers to an exact version, on a line of its own:
  `![Title](artifact:<id>@<version>)`. A reference to something missing reads as a plain sentence.
- Ordinary Markdown and Mermaid in an answer stay part of the message. They become artifacts only
  when the agent publishes them, because they should be versioned, pinned or opened on their own.

### Lifecycle

| Level         | How it gets there                         | How long it lives                                         |
| ------------- | ----------------------------------------- | --------------------------------------------------------- |
| Session       | The agent publishes it                    | As long as the Session; archiving keeps it                |
| Task          | The owner pins a version, naming the Task | As the Specification                                      |
| Specification | The owner pins a version                  | In Git with the Specification, independent of the Session |

Pinning [owner]:

- It is an explicit action of the owner. An agent can only propose it in words.
- It copies one exact, immutable version into the Specification, in Git. A later version published in
  a Session never changes the pinned one; pinning that version is a new action.
- It keeps the origin: artifact, version, title, author, source Session, Task, who pinned it and when.
- It uses the **existing documents of a Specification**, extended with the formats it lacks, not a
  second documentation mechanism: the same registry, commit policy, history and reader.
- An agent of any provider reads it as an ordinary file, in Plan too, without the source Session or
  the Runtime. The brief of a step lists the pinned artifacts of its Specification and Task.

Deleting [owner]: an artifact is removed when **nothing refers to it any more**, not because its
Session is deleted.

- A reference is a Session that published one of its versions, or a Session whose message shows it.
  The Runtime records it when it accepts the message or publication, after checking that the Session
  may read the artifact. An identifier typed into a message grants nothing.
- Deleting a Session removes its references, then the artifacts left with none. The confirmation says
  how many will go. An artifact that another Session shows stays, so its link keeps working.
- A pinned copy is a file of its own and needs no reference.
- A later Session of the same Specification can list and read the artifacts of the earlier ones.

## Publishing

One contract for every provider and **one application service** behind it [owner]. Validation, limits,
versions, references and storage live in that service. A provider adapter only carries the call:

| Operation          | Input                                                       | Result                                     |
| ------------------ | ----------------------------------------------------------- | ------------------------------------------ |
| `publish_artifact` | `title`, `type`, `content` or `path`, optional `artifactId` | The reference to paste                     |
| `list_artifacts`   | none                                                        | Those of the Session and its Specification |
| `read_artifact`    | `id`, optional `version`                                    | The content                                |

- `content` goes directly to the Runtime; nothing is written to the repository first [owner].
- `path` is for files that already exist in the checkout, mostly screenshots. The existing workspace
  file rules decide what may be read; the Runtime copies the bytes at once.
- `artifactId` publishes the next version. It must be an artifact of the same Session or Specification.
- Limits: 1 MiB for HTML, Mermaid and Markdown, 10 MiB for an image (the limits of workspace files
  today), 20 publications in one Turn. A refusal names the limit.
- **Allowed in every work mode, Plan included [owner].** Publishing changes no file of the project.
  A Plan Turn gets these three operations and no other write: today a read-only Turn has no
  capability at all, so it needs a narrow one of its own.

### Transport per provider

The contract is one; only the way the tool reaches the agent differs. A CLI command cannot be the
common way, because a Plan Turn of Claude and Codex has no shell.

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
- Antigravity: the CLI warns `--mode plan has no effect while slash command expansion is disabled`,
  and the adapter launches it with exactly these two flags. This is a separate question about the
  existing product [owner]; publishing works with and without the flag.

### What the agent is told

The tool description is part of the contract; in the probes it decided whether Plan worked. One
model refused to publish until the text said it is allowed. It says:

- use it when seeing beats reading; it changes no project file and works in every mode;
- publish the smallest thing that answers the question, without a page header, title or navigation;
- each alternative is its own artifact, placed next to the sentence about it;
- it must work at 390 px and in light and dark, using the listed variables;
- the frame follows the content: reserve no empty space, let an opened menu take part in the layout;
- use the real names and data of the project, not invented ones;
- no network: everything is inside the content.

## Look of the designed application

The agent designs for the application in the project, which need not look like SpecFlow [owner].

- The project names a CSS file of variables: `artifacts.themes.<name>: <path>` in
  `.nevo/config.yaml`, with one default. Several products in one repository have several themes.
- The file defines colours, typography, spacing, borders, radii and interaction states, for light and
  dark. The Runtime injects it into the frame and switches the scheme; the artifact is one file.
- The agent receives the names and values of the variables with the tool. Components are not provided.
- A version records the content of the theme it was made for, so an accepted design does not change
  when the tokens do. A new version uses the current theme.
- Without a configured theme a neutral set with the same names is used.
- For this repository the file is generated from the Nevo UI tokens, with the literal value of each
  token per scheme.

## Isolation

HTML from an agent is untrusted, whatever the provider and mode [owner].

| Way of showing          | Protection                                                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Inline and full preview | `<iframe sandbox="allow-scripts">`, and the content is served with `CSP: sandbox allow-scripts; default-src 'none'; …` |
| Its own address         | A page of the application that embeds the same frame. The raw content is refused outside a frame                       |
| Downloaded file         | A wrapper page with its own CSP that holds the content in a sandboxed `srcdoc` frame                                   |

Never `allow-same-origin`. No second domain or port is needed.

**Verified in Chromium.** Network, images, cookies, storage, the parent page, popups and top
navigation are blocked. Two holes were found, and both have a verified fix:

- a frame can still **navigate itself** and carry data in the address. The application has no CSP
  today; `frame-src 'self'` on it stops this. That header is a condition of showing any HTML;
- raw content opened directly as a page can navigate too, also with the sandbox header. So the raw
  address answers only requests of a frame (`Sec-Fetch-Dest: iframe`).

The wrapped download let nothing out in the same attacks, and its scripts still run.

Other rules: SVG is shown as an image, never as markup. An image at a foreign address in a message is
a link, not an automatic request. Access to an artifact is the access to a Session that
refers to it; a pinned copy follows the access to its Specification.

### Messages between the frame and the application

The frame gets **no access to SpecFlow operations** [owner]. A closed list, checked by source window,
shape and size:

| Direction      | Message  | Meaning                                                        |
| -------------- | -------- | -------------------------------------------------------------- |
| From the frame | `size`   | Height of the content; the application limits it               |
| From the frame | `answer` | A proposed answer: plain text up to 4 KiB, optional short data |
| From the frame | `error`  | A script error, shown as "This preview has an error"           |
| To the frame   | `theme`  | Light or dark                                                  |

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
- It is sent as an ordinary message of the owner that names the artifact and version it answers, with
  the same rules as the Composer (busy Session, archived Session, permissions).
- Answers work inline and in the full preview opened from a Session. A pinned artifact opened from
  the Specification has no Session to answer, so it offers none.
- It does not replace the provider's own question tool.

## Markdown, Mermaid and images in messages

- One Markdown renderer for documents and messages. Today messages show Mermaid as code.
- A diagram is drawn when its block is complete, not while the text is still arriving.
- Phone, measured at 390 × 844 with touch: pinch, panning in full screen and page scroll work. To fix:
  turning the phone closes the full screen, and a wide diagram shows a fifth of itself with no hint
  that it can be opened. A tap on it opens the full screen.
- Charts: Mermaid for simple ones, HTML for the rest. No chart library is added.

## Pull requests

Each is useful alone. The order is fixed by dependencies.

| PR                             | Contents                                                                                                                       | Done when                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| **1. Messages**                | Mermaid in messages, phone fixes, foreign images as links, the four empty tabs removed                                         | A diagram in an answer is readable and can be opened on a phone, also after turning it               |
| **2. Artifacts**               | Model, storage, versions, the three operations on three providers in every mode, images and Mermaid inline, index in the panel | An agent in Plan publishes a screenshot and a diagram on each provider; no project file changes      |
| **3. Interactive HTML**        | Isolated renderer, application CSP, themes, full preview, own address, download                                                | The attacks listed above fail in all three ways of showing; one file works in light, dark and 390 px |
| **4. Working with a proposal** | Answers, pinning to the Specification and Task, pinned artifacts in the brief, reading from later Sessions                     | Claude makes three versions, the owner accepts the second, Codex implements exactly that one         |

They are stages of one feature, not four projects [owner]. Before PR 2 and PR 3 the owner accepts
**one coherent mock of the whole experience**, after an independent UX review. It shows, each also on a
phone:

1. one component inside a message;
2. several variants of a solution;
3. a larger prototype in full screen;
4. the next version after the owner's remarks;
5. the artifact index and pinning to the Specification;
6. a form that hands its answer to the agent.

An architecture decision record covers the model, the read-only capability and the isolation. It is
written with PR 2 and extended in PR 3.

## Ownership

| Part                                    | Owner                                                       |
| --------------------------------------- | ----------------------------------------------------------- |
| Model, storage, limits, content serving | A new `artifacts` feature in the Runtime, beside `sessions` |
| Metadata                                | Session database, sidecar tables like the associations      |
| Content                                 | Files under `.nevo/local/state/`, named by digest           |
| Transport                               | Each provider adapter, thin, calling the same operations    |
| Pinned copies and their commits         | The Engine, through the existing document commit path       |
| Frame, full preview, index              | `specflow-ui`; the diagram viewer stays in Nevo UI          |

## Verification status

| Area                         | Status                                                                           |
| ---------------------------- | -------------------------------------------------------------------------------- |
| Claude in Plan               | Confirmed in a trial                                                             |
| Antigravity in Plan          | Confirmed in a trial; what its Plan prevents is checked apart from this work     |
| Codex in Plan                | Transport only. A Turn with the model is needed before its transport is accepted |
| Isolation in Chromium        | Confirmed in a trial                                                             |
| Isolation in Safari, Firefox | To check. The iPhone is a condition of accepting PR 3                            |
| Export of HTML               | Trial passed in Chromium; needs a security review in PR 3                        |
