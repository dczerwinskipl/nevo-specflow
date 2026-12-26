---
id: ideas.agent-view-and-web
type: engineering
title: Agent view and web — agents that see their work, use photographs and design a look
status: draft
scope: specflow
areas: [ai, runtime, security, workflow]
tags:
  [
    artifacts,
    view-artifact,
    browser,
    photographs,
    web,
    design-director,
    visual-identity,
    definitions,
  ]
read_when:
  - planning or implementing how an agent looks at its own artifacts
  - planning photographs, web search or web reading for agents
  - planning default roles and flows for visual design
summary: >
  One specification, three pull requests that lead to a repeatable process for a professional look of
  very different products: an agent sees its artifact as a picture; it uses photographs and the web; the
  default definitions bring roles and flows for design. SpecFlow delivers capabilities, the roles and
  flows belong to the project. Records the owner decisions and what is open.
related:
  - architecture.runtime.page-pictures
  - adr.0043-session-artifacts
  - ideas.session-artifacts
---

# Agent view and web

> **Status: accepted by the owner on 2026-12-26. PR 1 and PR 2 are built.** Owner decisions are marked
> **[owner]**.

## Goal

A repeatable process that leads to a professional look for very different products. SpecFlow delivers
capabilities. Roles and flows are the project's, and the default installation may bring some, as it does
with the basic flows today.

## Owner decisions

1. The new tools are on for every agent, in a step and in a plain conversation, in every mode, also in a
   Turn that only reads. A project and a role can switch web access off. **[owner]**
2. Design roles and flows come with the default definitions. No package command. **[owner]**
3. A visual identity belongs to one implementation, so to its Specification, and not to the rules of the
   repository. It can be a step of a large flow or a flow of its own. **[owner]**
4. Presentation (B2C) and work with much data (an admin panel) are different kinds of screen with
   different criteria. **[owner]**
5. Photographs come from a free source with a key named in configuration and kept in an ignored file. **[owner]**

## PR 1: an agent sees its artifact

Built. `view_artifact` is the fourth tool of `specflow-artifacts` and the fourth operation of the port of
a Turn ([ADR 0043](../../architecture/decisions/0043-session-artifacts.md)). It writes nothing and is allowed
in every mode.

| Input               | Meaning                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------ |
| `id`, `version`     | An `html` or `image` artifact, the latest version without `version`                                          |
| `width`, `theme`    | 320 to 1920 px, 1440 without it; `light` or `dark`                                                           |
| `height`            | The window, 320 to 1600 px; 900 without it, 844 for a phone                                                  |
| `area`, `part`      | `page`, in parts, or `screen`: one window                                                                    |
| `steps`, at most 10 | `{click: "<name of the control>"}` or `{fill: "<label>", value: "…"}`, with `nth` when several have the name |

How it draws, what the browser may reach and every limit are in
[pictures of pages for agents](../../architecture/runtime/page-pictures.md).

Measured with one real Turn per provider on 2026-12-26: Claude Code in Plan and Codex in Plan hand the
picture to the model. Antigravity stores it in its private home and tells the model the path, so its hook
allows reading exactly the pictures of the Turn's own conversation. This also repaired `read_artifact`
for images there.

The texts of the tools say when to look: after publishing something visual and before the answer that
shows it, wide and at 390 px, and again after a correction. An agent that could not look says so.

Open:

- the browser setting has no row on the Settings page; only the preview of the file shows it.

## PR 2: photographs and the web

### Photographs

Built. `fetch_image` is the fifth tool of `specflow-artifacts`, in every mode, for a Turn
that may use the web (rules under [the web](#the-web); [ADR 0043](../../architecture/decisions/0043-session-artifacts.md), decisions 15 to 17).

| Input                                   | Answer                                                                                                            |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `query`, `orientation`, `color`, `page` | One contact sheet of up to 12 numbered photographs, with id, size, author, licence                                |
| `photo`, `width` (320 to 1920)          | An image artifact, 1600 px wide without `width` or as wide as the service has it, with source, author and licence |

- Pixabay with a key, Wikimedia Commons without one. How to add the key is in
  [configuration](../../architecture/runtime/configuration.md#keys-of-outside-services). Pexels was planned, but it gives out no new keys
  (2026-12-26), and Unsplash wants its pictures loaded from its own servers, which a page here cannot do.
- Pixabay gives photographs up to 1280 px on the longer side; the 1920 px version only to an account it approved for full access. Its
  terms ask that an answer is kept for 24 hours, so the Runtime remembers it. Pictures it marks as made by AI are left out. It searches by 14 named colours.
- From Wikimedia Commons only public domain, CC0, CC BY and CC BY-SA, and only with a known author. It has
  no search by colour.
- A page uses the photograph as `artifact:<id>@<version>` wherever an address of a picture stands; another width
  is another version. Text of the page, `alt`, `title` and `download` stay as they are. 40 pictures and
  16 MiB in one page; 30 searches and 30 photographs in a Turn.
- Handed over with a finish, the photographs are files beside the page, with a `SOURCES.md`. A page edited in the
  project keeps those it still names, or another page of the same Specification or Task shows. In a Task they count towards its 50 files and are not part of the context.

Measured on 2026-12-26: a page with 15 photographs of 1600 px, up to 16 MiB together, is drawn by
`view_artifact` in 2.4 to 4 s within the memory limits.

Open:

- a page published from a `path` does not bring along the pictures it names by a relative address;
- a document that is moved or deleted later leaves its photographs where they are;
- the name of the key has no row on the Settings page;
- Wikimedia allows 10 requests in a minute without contact data in the `User-Agent` and 200 with it
  ([limits](https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits)). SpecFlow sends a generic name, so a page
  with many photographs needs Pixabay. The address of a product page there is a decision of the owner.

### The web

Built. Every agent may use the search and page tools its provider already has, in every mode and without a
question for each call. The rules are in
[execution authorities](../../architecture/ai/provider-boundary.md#execution-authorities).

| Provider    | Search             | Pages                                                        |
| ----------- | ------------------ | ------------------------------------------------------------ |
| Claude Code | Anthropic's server | From this computer; the Runtime refuses all but public pages |
| Codex       | OpenAI's server    | OpenAI's server                                              |
| Antigravity | Google's server    | None: its tool would open them from this computer            |

`sessions.web.enabled` switches the web off for the project or a workstation, `webAccess: false` in an
agent archetype for a role. Both take the photographs away too. With the web off, Antigravity still offers its search to the agent, and the
call is denied.

Open:

- neither switch has a row on the Settings page; only the preview of the file shows them;
- a conversation that began before the rule for untrusted pages gets the web without the rule when it is
  resumed (accepted);
- a host name that changes its address between the check and Claude's request is not caught
  ([details](../../reference/providers/claude-provider.md#the-web)).

## PR 3: default roles and flows

Trials on three products (a B2C site, a work tool with its own look, the same tool in the language of an
existing design system) were accepted by the owner on 2026-12-26. The default definitions get, next to the
basic flows of today:

- the role `design-director`, with inline instructions as the other shipped roles have them. It names no
  product, library or repository;
- the document types `mockup` and `visual-identity` (the direction in one sentence, rules, patterns of
  screens, reference screens, rejected directions with the reason);
- a Specification type and workflow for a visual identity alone: brief and references, directions of which
  the owner chooses one, representative screens and the identity document with an independent review and
  the acceptance of the owner;
- a Specification type and a large workflow of a new product: the same design steps first, then its
  screens, solution, breakdown, Tasks and acceptance. A project can copy the design step into a flow of
  its own;
- the review of the look as a part of the instructions of the review step: the first impression from the
  pictures alone, then the quality by the kind of screen, then the task and the states. The shipped
  `reviewer` stays general.

The identity belongs to its Specification, and nothing is written into the documentation of the
repository; a project that wants a lasting one says so in its own definitions. The Engine does not change.
Existing projects do not change either; they get the new definitions with `definitions install`.
