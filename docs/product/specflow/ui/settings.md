---
id: product.specflow.ui.settings
type: product
title: Settings
status: current
scope: specflow
areas: [ui, configuration]
tags: [settings, configuration, workflows, agents, roles, navigation, read-only]
read_when:
  - changing the Settings pages, their menu or what they show of the configuration
  - adding a configuration key or a definition field that Settings should show
  - changing how the navigation keeps the open Specification in Settings and Documentation
summary: >
  Settings shows how a project is set up, read only and for administrators: its pages and menu,
  how it tells a set value from a default and from nothing, whom a setting applies to, the steps of
  a workflow with their agent roles, and how the open Specification stays in the navigation.
related:
  - product.specflow.ui.interaction-model
  - product.specflow.ui.data-loading-and-integration
  - architecture.runtime.configuration
  - reference.api.settings
---

# Settings

Settings answers "how is this project set up?" for an administrator without opening a YAML file. It
is read only: it has no edit controls, not even disabled ones, and does not repeat that it cannot be
edited. The General page says once that settings are changed in files. Values, names and errors come
from one read, `GET /api/settings` ([reference](../../../reference/api/settings.md)); the state of
the agent programs comes from the provider catalogue and the account limits that starting a Session
already uses.

## Pages

Settings is the last entry of the global navigation, a section that expands in place. It is shown
only to a caller with `settings.view`.

| Group       | Pages                                                      |
| ----------- | ---------------------------------------------------------- |
| Project     | General, Git, Documentation                                |
| Definitions | Workflows, Specification types, Task types, Document types |
| Agents      | Available agents, Agent roles, Execution rules             |
| Access      | Sign-in, Users, Roles and permissions                      |
| Host        | Server                                                     |

Workflows, the three kinds of types, agents and agent roles are a list with details, built on the
list pane Documents and Notes use: side by side on a desktop, the list and then the entry on a
phone. The other pages are one column of bounded width. Every page has an address
(`/settings/:page`, `/settings/:page/:item`).

"Specification type" is the interface's word for a Specification archetype. The YAML keys and the
contracts keep `archetype`.

## Values

- **A value is shown in words**, with a short explanation only where the value needs one. Keys, file
  names and YAML are in **Technical details**, closed by default, with the full name of every setting.
- **Set, default and nothing are different.** A value from a file is shown as it is. What is in use
  because no file sets anything is marked **Default**: a default of the product, or behaviour such as
  a program found automatically and the program's own work mode. A setting with neither says
  **Not set**, without the mark, and says what happens then when something does. A role's model
  without an effort shows **Default** in the effort's place: the agent program's own. The model of a
  role that names none is chosen when a step starts.
- **A value of the host that wins over the project's** is shown as the value in use, with the
  project's own value under it. For a value made of two settings (an address, the request limit)
  that is only the part the project sets, never a part of the host's.
- **Every setting the product supports has a place**, also when this project does not use it. A
  setting nobody set that only matters to a feature that is off may be left out until the feature is
  on; with Git off, that includes the whole commits section.
- **Secrets never reach the browser.** The Runtime replaces them, in the YAML as well. Settings says
  whether a client secret or an API key variable is there, never what it holds. A value the Runtime
  hid because it may hold a secret (an address with credentials) says **Hidden**, why, and that it is
  in the file; what is left of it is never shown as an address.
- When the files changed after the Runtime started, the pages whose values wait for a restart say so.
  Technical details name for each file whether a change applies at once or after a restart.
- **The files are edited elsewhere**, so Settings reads them again whenever the reader comes back to
  the application. Nothing polls. Someone who was refused is not asked again on return.
- **A value that was refused** says so in its place and what to correct, for example a worktrees
  folder inside the repository. It is never shown as if it were not set.

## Whom a setting applies to

A page or a section names its scope once; a row names it only where it differs.

| Scope             | Meaning                                                                                                                           |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Project**       | The whole team. Kept in the repository.                                                                                           |
| **SpecFlow host** | The computer SpecFlow runs on, not the one the browser is open on. Kept outside the repository; it wins over the project's value. |
| **Server**        | Everyone who opens this SpecFlow.                                                                                                 |

General explains the three and names the host computer, because over a remote connection "this
computer" would be read as the reader's own.

## Workflows

A workflow shows its steps in the order of its file. A step names the agent role that does it, as a
link to the role, and says that it can also be done by hand; a step only a person does says so, and so
does a step that waits for Tasks. A role that cannot be used is an error the step shows. The role page
links back to its workflows. On a phone the number and the name of a step are one line, with the role
and the description under them in full width. Transitions, gates, a graph and an editor are not part of
this page.

## Agents and roles

A role says who does the work and how: its preferred agent and, for each of its agents, the model and
the effort, in the order of its file. The preference is where the recommendation of a start begins,
not a rule: the page says that another agent of the role may be recommended and that the person who
starts can choose ([ADR 0030](../../../architecture/decisions/0030-session-policy-and-session-groups.md)).

An agent program offers what it can do. So models of a role are on the role's page only; an agent's
page has its state (installation, sign-in, limits, models) apart from its settings (use, work mode,
program path) and links to the roles that prefer it. Its models are the list the program reports, and
the page says that SpecFlow does not check whether the account may use each of them. A setting that
has no effect for a program is not on its page.

An agent whose account limit holds a start is not called ready. Its page, the list and the roles say
that the start is held by the limit, in the words of the start dialog, and when the limit resets when
that is known.

Roles are listed in the order of the work: by the first step that names them in the workflows, and
the unused ones by name.

## The open Specification

Opening Settings or Documentation does not close the Specification one works in. When either is
opened from a Specification, or from a Session of one, the navigation keeps the Specification's card
and shows **Back to <page>** in place of its pages. Back opens the same address, where that screen
restores what it restores after the browser's Back: a document and the Overview return to the reading
position, the Tasks list and a Task open at the top. Settings then sits below the Specification,
collapsed until it is opened.

The context belongs to the browser tab and survives a reload. It ends with:

- the Specifications list and Create;
- the New session page (`/sessions/new`);
- a Session without a Specification, and a Session whose Specification is not known yet or cannot be
  read, so that one Specification is never shown for a Session of another;
- signing out and a change of user.

Another Specification replaces it. An address opened in a new tab has none. Nothing else reads it: it
is not a "last opened Specification".

## States

Every notice of a page stands in one place, under its title.

- **Loading:** the page's own layout as a skeleton, one for the whole read, under the page's title
  when the address already tells it.
- **Error:** the shared alert with Retry. When a refresh fails the values stay, and the alert says
  that they are of the last successful read.
- **Forbidden:** without `settings.view` there is no entry, and an address opened directly says that
  Settings needs an administrator.
- **Empty:** a kind with no definitions says so and names the folder they belong in.
- **Faulty definition files:** a notice at the list names the kind and lists the files that could not
  become an entry, with their problem. An entry whose details say what to correct carries a mark: a
  note about its own file, under the title, or a role, a workflow or a task type it names that cannot
  be used, in that row. The row tells a file with an error, which it names, from a file that is not
  there.
- **Nothing at this address:** an unknown page, or anything after a page without a list, is the
  application's "not found"; an unknown entry says so in the details, beside the list.
- **Part of the read missing** (invalid Git settings, unreadable definitions): that page says it; the
  other pages work.
- **Documentation that does not work** says which of three things is wrong and what to do: its
  settings are invalid, its folder does not exist, or `docs.yaml` cannot be read. A project without
  a `docs.yaml` is not a problem: the defaults apply. Search by meaning that is on but has no API key
  for the model that checks the results says that documents are found by words only.
- **Agent programs not checked** (the catalogue is loading or failed): the settings of an agent stay
  visible and its state says that it is not known, never that the agent is unavailable.

Opening a link inside a page moves the focus to the title of the page it opens. The list beside the
details keeps the focus and moves with the arrow keys, as the other list panes do.

### Error or warning

One question decides the mark of a problem, on every page: does something the user turned on not work
because of it?

| Mark        | Meaning                                                                | Examples                                                                                                                                                                                  |
| ----------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Error**   | It does not work until somebody corrects it. The danger tone and icon. | A step whose role cannot be used, a file that was not loaded, search by meaning that is on without a server, an agent that was turned on and is not found                                 |
| **Warning** | It works, or nobody turned it on, but it deserves attention.           | A note about a file that is used, an unfinished company sign-in while sign-in is off, an agent that is on only by default and is not installed, a missing documentation folder nobody set |

An entry with both shows the error. The marks differ in shape and in their accessible name, not only
in colour. A state that passes by itself, such as an account limit, has neither.
