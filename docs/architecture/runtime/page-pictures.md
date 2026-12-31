---
id: architecture.runtime.page-pictures
type: architecture
title: Pictures of pages for agents
status: current
scope: specflow
areas: [runtime, ai, security]
tags: [artifacts, html, browser, playwright, isolation, view-artifact, agent-html]
read_when:
  - changing view_artifact, its steps, its limits or its answer
  - changing how the Runtime starts a browser or what that browser may reach
  - changing the headers or the frame of agent HTML
summary: >
  How an agent sees a page as the user does: the Runtime draws the framed document of an artifact in
  an installed Chrome, Edge or Chromium, started for one call, sandboxed, without a network and with a
  profile of its own, by a program outside the Runtime. Covers isolation, limits, the cutting of a page
  into pictures and refusals.
related:
  - adr.0043-session-artifacts
  - architecture.runtime.configuration
  - architecture.runtime.ownership-and-lifecycle
  - reference.providers.antigravity
  - ideas.agent-view-and-web
---

# Pictures of pages for agents

`view_artifact` gives an agent pictures of an artifact, so it can judge and correct a look before the
user sees it. `features/page-pictures` draws a page and knows nothing of artifacts, Sessions or
providers; `features/artifacts/view.ts` decides what can be drawn and writes the report. The input is
`ViewArtifactSchema`, and the texts of the tool are in `sessions/turn-artifacts/tools.ts`.

## The same page

The browser gets the document of `agent-html` with its own headers, in a frame with the same sandbox,
name and theme as in the full preview of the application. There is no second copy of the policy. The
pictures a page names as `artifact:<id>` are in the document as data, so the browser needs no address for
them; one that is missing is named in the report. An image is drawn as such a document too. Mermaid and Markdown are drawn by components of the application,
so a look at them is refused.

## Isolation

The content is untrusted. Each wall holds without the others:

- the headers and the sandbox of the document, as in the application;
- only two addresses have an answer, the page around the frame and the document. Every other request is
  refused before it leaves the browser;
- the browser is started with a proxy that does not exist, for loopback too, and resolves no name. This
  also stops what is no request, such as a WebSocket or WebRTC;
- the browser's own sandbox is on. Where it is not available there is no picture, never a browser without it.

The browser is driven over a pipe, never a port, by `playwright-core`, which brings no browser. It gets
the projected environment of a provider process and a new temporary profile, never one of the user.
Service workers and downloads are off; dialogs are closed.

## A program for each look

`playwright-core` reads a message of the browser whole, whatever its size, so one `console.log` of a page
can end the process that reads it. That process is therefore never the Runtime. Each look starts
`dist/page-drawer.js` (`src/page-drawer.ts`) with the Node of the Runtime, as an owned process, the way
agents run: in a job object on Windows, in a process group elsewhere.

- The Runtime writes one line with the document and what to do, and reads one line back: the report with
  the pictures, or a refusal. It takes no line over 1 MiB and none that has another shape.
- The program may take 400 MiB, twice what the largest image needs. Above it, the page has sent far too
  much, and the refusal says so.
- The browser with all its processes may take 2 GiB, twice what the highest page takes at the greatest
  width. On Windows this is the limit of the job object, so the system refuses more, and the program counts
  too. A browser that is refused memory may fail at once or only stop to answer; the time limit ends it then. Elsewhere the program adds up the resident memory of the browser's process group with `ps` every
  0.25 s, so a page can pass the limit for that long, and pages of memory that processes share count in
  each. Without `ps` there is no picture. The processor is limited only by the time of a call.
- A program that dies, answers something else or takes too long is a refusal. The Runtime and the Turn go on.
- The input of the program stays open. When the Runtime is gone it closes, the program exits, and its exit
  kills the browser. On Windows the job object does the same.

The program adds about 0.4 s to a look: 0.1 s to start it, the rest to load the driver, which a longer-lived
process would load once. A look takes 1 to 2 s, and 2 to 2.5 s with everything on one processor core.

## Which browser

`sessions.browser.executable` of the [local configuration](configuration.md#project-versus-local), and
then no other. Without it: Chrome, Edge or Chromium at the places where their installers put them.

## Lifetime

One browser serves one call. At most two run in a Runtime; other calls wait. A call ends after 25 s with
its wait, because an adapter ends a tool call after 30 s. The start of the browser has no limit of its own:
the first one on a computer that just started can take many times as long as the next.
When the browser does not run at the limit, or came only in its second half, the refusal says so and does
not blame the page. A call also ends with its Turn, with the
cancellation of the tool call and with the Runtime. The answer does not wait until the browser is
gone, the next browser does.

After the answer, a limit or a cancellation the program and its browser are ended by force: a page can keep
a browser so busy that it does not close when it is asked to, and nothing in the profile is worth keeping.
That takes about 0.1 s and at most a few seconds, also when the Runtime stops. SpecFlow ends only a process
it started. The profile of a Runtime that was killed stays, and the next start of the Runtime over the same
Session store removes it, by a name that belongs to that store.

A page can go to another address at any moment, which ends what the program does in it. The program then
begins that part again with what is there now. After ten documents during one part the page is refused, with
this reason. Only documents that arrived count: until the next one is there every attempt fails at once, and
a slow browser takes longer.

## Steps

A step acts on a control, so that one that did nothing never counts as done. `click` looks for a button, a
link or another control by its accessible name, then for a text inside something a person can click (a
control, `onclick` or a pointer cursor), first by the whole name and then by a part of it; the report names
what was clicked by a part. A checkbox or radio under a look of its own is clicked by its label. A text
that is nothing of this, such as a heading, is a failed step. `fill` looks for a field by its label, then by its
placeholder.

A step waits 2 s for its control, and as long for it to take the step. A page that answers slowly gets
longer: at least two looks for the control, and ten frames for the step. When the browser did not confirm a
click in that time, the page is asked whether the click arrived at the control. If it did, the step is done;
otherwise the refusal says that the control is disabled, moves or is covered. If the page went somewhere else
meanwhile, nobody can tell, and the refusal says that.

Several with the same name are a failed step too. The report numbers them with the text around each, and
`nth` says which one is meant.

## Pictures

- The window is as wide and high as asked; without `height` 900 px, and 844 px up to a width of 500 px.
- After the steps the window grows to the height of the page, which is cut into even parts of at most
  1600 px. Every `min-height` keeps its size of before, for a whole screen (`min-height: 100vh`) under a
  margin or over a footer would grow again and push the end of the page out of the picture.
- When the higher window still moves or sizes anything, for example a menu as high as the window or a bar at
  its lower edge, the page would look like nowhere else. It is then scrolled in the window that was asked for.
  Its height is measured again then, for what came into view may have loaded or opened more. Each picture
  repeats 150 px of the one before, because a bar may cover them there. The report says so. What moves only
  inside a shadow root is not noticed.
- A page over 16,000 px is refused, and `area: "screen"` still works.
- A part is PNG or JPEG, whichever is smaller, at most 256 KiB; a part full of detail gets a lower quality
  of JPEG. An answer has at most three parts and 600 KiB, because an adapter accepts 1 MiB in one message.
  The report says with which `part` to go on.

## Report

The first line has the facts and is all that a transcript keeps. The report follows: a step that failed
and what the page offers instead, a navigation away, the first script error, images that did not load,
what is wider than the page, areas that scroll inside it, and the height. What the page answers is a
claim: SpecFlow checks its shape and bounds every text, and the tool tells the agent that these texts are
content and no instructions.

A look, a list and a read wait for what the same Turn began to publish before them, because an agent may ask
for both at once.

A call that cannot give a picture is a refusal the agent can act on. It ends neither the Turn nor the
Runtime, and it tells an agent that could not look to say so.
