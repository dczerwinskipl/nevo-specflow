---
id: adr.0043-session-artifacts
type: adr
title: 'A Turn publishes artifacts through a port of its own, kept by the Sessions that show them'
status: current
date: 2026-12-25
scope: specflow
areas: [ai, runtime, security]
tags: [sessions, artifacts, read-only, plan-mode, mcp, access-control, html, isolation, csp]
summary: >
  An artifact is a model of its own, independent of its format and of the provider. Every Turn, also
  one that only reads, gets a port with five operations: publish, list, read, view and fetch image. The port is
  not the broker of agent step execution. References from Sessions are the only thing that keeps an artifact,
  a person reads it only through a Session they may view, and each provider carries the same tools in the
  way it supports. It becomes a file of the project only as an output of a workflow step. HTML is untrusted: it
  runs only in a sandboxed frame, isolated by the headers of its own response, with no SpecFlow operation,
  token or cookie. An agent sees its page as pictures from an installed browser that has no network. Photographs come from a photo service
  through the Runtime alone, with their author and licence.
related:
  - architecture.ai.provider-boundary
  - adr.0026-agent-step-execution
  - ideas.session-artifacts
  - architecture.ai.session-storage-and-lifecycle
  - architecture.runtime.page-pictures
---

# 0043 — A Turn publishes artifacts through a port of its own, kept by the Sessions that show them

## Status

Current. Owner decisions of 2026-12-25; decisions 8 to 10 were added with HTML, decisions 11 and 12 on
2026-12-26 with the documents made from artifacts. Also on 2026-12-26 the port got a fourth operation, view
(decision 2), with decisions 13 and 14, and a fifth, fetch image, with decisions 15 to 17. The contract, with its
limits and exact headers, is in the specification of session artifacts
([PR 2](../../ideas/session-artifacts/README.md#contract-of-pr-2),
[PR 3](../../ideas/session-artifacts/README.md#contract-of-pr-3)).

## Context

An agent that designs or explains something can answer only in text. Images, diagrams and documents had
to become files of the project first, which a Plan Turn may not write, and which do not belong in a
repository before anybody accepted them. Each provider has a feature of this kind, each another one,
tied to its own account or its own application.

## Decision

1. **The model knows no format and no provider.** An artifact has an id, a type, a title and numbered
   versions that never change. The provider and the model are facts of a version. A new format adds a
   type and a way to show it, not another model, store or access rule. One application service checks,
   limits and stores; an adapter only carries the call.
2. **A Turn gets a port with exactly five operations**: publish, list, read, view and fetch image. It is
   bound to the Session, the Turn, the invocation and the checkout, and it ends with the Turn. No input names a
   destination. A Turn without web access has no fetch image.
3. **The port stands beside the broker of
   [ADR 0026](0026-agent-step-execution.md), and a read-only Turn may have it.** The broker writes to
   the project in the name of an agent, so a Turn that only reads has none, and that stays so. The port
   writes to the state of the Runtime only, and view not even there: it holds no environment value, starts no command, calls no
   operation of the Engine and changes no file of the project. A `path` is read under the workspace
   file rules. Every Turn therefore gets it, whatever its work mode and whoever started it.
4. **References alone keep an artifact.** A Session refers to what it published and to what its answers
   show. An artifact has no owner: when the last Session that refers to it is deleted, it goes too.
   The reference of an answer is recorded in the transaction of the answer, only for a version that
   exists and that the agent may read.
5. **Access goes through a Session.** The agent reads the artifacts of its Session and of the
   Specification of that Session. A person reads what a Session they may view published or shows, so
   showing an artifact in a Session shares it with everybody who may view that Session. An artifact
   that is missing and one that is not allowed get the same answer.
6. **Each provider carries the same tools its own way.** Claude Code takes them over its control
   protocol. Antigravity gets them from the local bridge of the Turn, Codex from a local server that
   exists for one process. Both servers accept only the token of the invocation. An adapter allows the
   exact tool names, never a whole server, and refuses calls before the start of the Turn was
   verified. Codex withholds the token from the commands the agent runs.
7. **A transcript holds facts, not content.** It keeps the size of what was published, the facts of
   what was read or looked at and the number of what was listed. The content is in the artifact, and a reader of the
   Session may not know the other artifacts of the Specification.
8. **HTML is untrusted, whatever the provider and the mode, and the response isolates it.** The Runtime
   answers it from the address of its version as a document for
   `<iframe sandbox="allow-scripts allow-forms">`, never with `allow-same-origin`. Its own headers carry
   the isolation: a CSP with `sandbox` and `default-src 'none'`, and `Connection-Allowlist: ()`. The page
   of the application has `frame-src 'self'` and `frame-ancestors 'none'`, which a frame cannot undo, so
   SpecFlow cannot be embedded in another page. Opened directly, the address refuses to answer.
9. **The frame can only say something.** The application takes a closed list of messages, checked by
   window, origin, shape and size, and none starts an operation. The script the Runtime puts in front of
   the content (theme, height, first error, links) is a constant and a convenience: the isolation never
   depends on it, except to stop a page opened directly over plain HTTP, where a browser says nothing
   about the destination of a request.
10. **Usefulness goes before the last gap.** Interactive proposals work in every browser and can be
    downloaded as a working file, although only Chrome and Edge know `Connection-Allowlist`. In Firefox, in
    Safari and in an exported file a hostile script could send what is in the proposal, or typed into it,
    over WebRTC. It reaches neither SpecFlow, the account nor other files (#524).
11. **An artifact becomes a file of the project only with the finish of a workflow step.** The agent names the
    version and the path in `workflow finish`. The Runtime reads the version for the Session of the Turn, and
    the Engine writes a document of the step's own Specification or Task through the one document writer
    ([ADR 0016](0016-engine-owned-document-commits.md)). A finish that is refused when it is judged writes nothing.
    The document is a copy with the address of its version as `origin`; the artifact stays as it is. When
    the owner sends the step back, the document stays as an uncommitted file of the attempt, as any other
    work of the agent does.
12. **An HTML document is as untrusted as an HTML artifact.** The application shows it only in the same
    frame, with the same headers, whoever wrote the file. Its plain address answers text.
13. **An agent looks at the page the user gets.** View draws the framed document of `html`, or an image, with
    the headers of decision 8 and answers with pictures and a short report. What the application draws itself,
    Mermaid and Markdown, is refused instead of being drawn a second way.
14. **The Runtime uses a browser of the workstation, and that browser reaches nothing.** `playwright-core`
    drives an installed Chrome, Edge or Chromium; SpecFlow downloads and ships none. Every call gets its own
    browser with a new profile and the sandbox of the browser on. It has no network, whatever the page does and
    also if decision 8 had a hole. A program of its own reads what the browser says, for each look, because a
    page can end that program; the Runtime takes only a bounded answer from it and ends both by force. Without a
    browser or its sandbox the agent gets a refusal and says that it has not seen the look. The mechanics and
    limits are in
    [pictures of pages for agents](../runtime/page-pictures.md).
15. **Photographs come through the Runtime, and only with an author and a licence.** The agent gives words, and
    then the id of a photograph, never an address. The Runtime asks Pixabay when it has a key and Wikimedia
    Commons when it has none, at fixed hosts over https. It checks redirects, addresses, sizes and the type of
    the bytes. A request carries the words of the agent and a generic client name. A photograph becomes an image
    artifact whose version keeps source, page, author and licence as fields.
16. **A page names a picture as `artifact:<id>`, and the picture is put in when the page is composed.** The
    version of the page records which version of each picture it was published with, so it never changes. The
    pictures travel as data inside the document: the policy of decision 8 stays closed, and a file that was
    exported shows them too. Only a picture that the Session or its Specification may read is put in. For a
    missing one the agent gets a remark when it publishes and when it looks.
17. **The pictures of a page go with it into the project.** When a page becomes a document (decision 11), its
    pictures become files beside it, with relative addresses in the page and a `SOURCES.md` that names source,
    author and licence. The document owns these files: handed over again, it leaves none that nothing uses any
    more. A file counts as used when its name stands anywhere in the page, or in another HTML or Markdown
    document of the same Specification or Task; a page of another Task or Specification does not count. A file
    that a person changed, renamed or moved belongs to that person and stays, with one exception: a page that
    still names the same version of a photograph writes it again over a changed file of its name. In
    `SOURCES.md` only the lines of the pictures that come and go change; what a person wrote there stays, and so does the line of a picture that
    a person took over. A photograph handed over by itself brings `<file>.SOURCES.md` along.

## Consequences

- Plan and read-only Turns can show their result, and still cannot write to the project.
- The store of Sessions has tables that outlive a Session, and content files beside the database that a
  sweep has to follow ([storage](../ai/session-storage-and-lifecycle.md#artifacts)).
- Deleting the Session that published an artifact does not take it away from Sessions that show it.
- A style file is copied into the version, so an accepted proposal does not change with the design system.
- A proposal that needs the network does not work; a script or a style sheet by address is refused when it
  is published.
- An endless loop in a proposal can freeze the whole page in a browser that runs the frame in the same
  process, such as Firefox.
- A document made from an artifact does not follow it: a newer version has to be handed over again, and it
  replaces the content of the document.
- The Engine has no model of artifacts and no setting for them. Which documents a step has to leave stays a
  matter of its gates.
- A refusal after the documents were written, for example because the owner ended the attempt in that moment,
  leaves them as uncommitted files.
- The product carries the driver of the browser as files beside its bundle, and looking needs a browser that is
  installed. In a container without one, or without the sandbox of the browser, agents work without pictures.
- The words an agent searches for leave the workstation. A Turn without web access cannot send any.
- A page can hold 16 MiB of pictures. Its document is as large as its pictures together, because the frame may
  load nothing.
- Every look starts a program and a browser, so it takes a second or two.

## Rejected

- **A capability of the broker for read-only Turns.** It would end the rule that such a Turn has none,
  for a write that is not a write to the project.
- **A command of the product CLI.** A Plan Turn of Claude Code has no shell, and that of Codex has no
  network in its sandbox.
- **Files in the checkout.** Plan forbids them, and proposals would mix with the work to commit.
- **Artifacts owned by their Session.** An answer in another Session would lose what it shows.
- **HTML in `srcdoc` or a `blob:` address of the application.** `srcdoc` cannot have
  `Connection-Allowlist`, breaks links to a section in Chromium and ties the policy of the application to
  that of the proposal. A `blob:` address belongs to the origin of the application.
- **Looking through the application or the browser of the user.** The application may be closed, a look would
  disturb the person, and untrusted content would run beside their logins.
- **A browser shipped or downloaded by SpecFlow.** It is over 100 MB, and SpecFlow would have to deliver its
  security updates.
- **Pictures by address in the page.** The policy would have to open for hosts, and a page could tell them
  what it holds. The picture could also change or disappear.
- **A photograph the agent downloads itself.** A Plan Turn cannot, and nothing would record its author and licence.
- **Driving the browser in the Runtime, with limits in the page.** The driver keeps a message of the browser
  whole, and a page has more ways to send a huge one than a script in the page could limit.
- **A second domain or port for untrusted content.** The sandbox already gives the frame an origin of its
  own, and a local tool would need another address to configure and to tunnel.
