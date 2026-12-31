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
  - changing what Settings shows of agent instructions, skills or project files
  - changing how the navigation keeps the open Specification in Settings, Documentation and the project's Repository
summary: >
  Settings shows how a project is set up, read only and for administrators: its pages and menu,
  how it tells a set value from a default and from nothing, where a value comes from, the steps of
  a workflow with their agent roles, the instructions an agent in a role reads, the project files it
  opens, and how the open Specification stays in the navigation.
related:
  - product.specflow.ui.interaction-model
  - product.specflow.ui.data-loading-and-integration
  - architecture.runtime.configuration
  - reference.api.settings
  - reference.configuration.git-hosting
---

# Settings

Settings answers "how is this project set up?" for an administrator without opening a YAML file. It
is read only: it has no edit controls, not even disabled ones, and does not say so either. A page
has no text that only describes the page. Values, names and errors come from one read, `GET /api/settings` ([reference](../../../reference/api/settings.md)); the skill of a
role and an opened file have reads of their own, made when they are shown. The state of
the agent programs comes from the provider catalogue and the account limits that starting a Session
already uses.

## Pages

Settings is the last entry of the global navigation, a section that expands in place. It is shown
only to a caller with `settings.view`.

| Group       | Pages                                                      |
| ----------- | ---------------------------------------------------------- |
| Project     | General, Git, Documentation                                |
| Definitions | Workflows, Specification types, Task types, Document types |
| Agents      | Available agents, Agent roles, Shared settings             |
| Access      | Sign-in, Users, Roles and permissions                      |
| Host        | Server                                                     |

Workflows, the three kinds of types, agents and agent roles are a list with details, built on the
list pane Documents and Notes use: side by side on a desktop, the list and then the entry on a
phone. The other pages are one column, and so is an [opened file](#project-files)
(`/settings/files/<path>`). A page uses the whole width beside the menu, and only the lines
of text keep a reading width. Every page has an address (`/settings/:page`, `/settings/:page/:item`).

"Specification type" is the interface's word for a Specification archetype. The YAML keys and the
contracts keep `archetype`.

## Values

- **A value is shown in words**, with a short explanation only where it tells the reader something the
  name and the value do not. Keys, file
  names and YAML are in **Technical details**, closed by default, with the full name of every setting.
  The exception is a file the reader can open or has to correct: its path is the value or stands in the
  help.
- **Set, default and nothing are different.** Every value says
  [where it comes from](#where-a-value-comes-from). A setting with neither a value nor a default says
  **Not set** and what happens then, when something does. A role's model without an effort shows
  **Default** in the effort's place: the agent program's own. The model of a role that names none is
  chosen when a step starts.
- **Every setting the product supports has a place**, also when this project does not use it. A
  setting nobody set that only matters to a feature that is off may be left out until the feature is
  on; with Git off, that includes the whole commits section.
- **Starting point**: without a configured one, `origin/main (default)` in a project with a Git remote,
  the current commit of the project folder without one.
- **Secrets never reach the browser.** The Runtime replaces them, in the YAML as well. Settings says
  whether a client secret or an API key variable is there, never what it holds. A value the Runtime
  hid because it may hold a secret (an address with credentials) says **Hidden**, why, and that it is
  in the file; what is left of it is never shown as an address.
- When the files changed after the Runtime started, the pages whose values wait for a restart say so.
  Technical details name both files, say which values only one of them can set, and whether a change
  applies at once or after a restart.
- **The files are edited elsewhere**, so Settings reads them again whenever the reader comes back to
  the application. Nothing polls. Someone who was refused is not asked again on return.
- **A value that was refused** says so in its place and what to correct, for example a worktrees
  folder inside the repository. It is never shown as if it were not set.

## Where a value comes from

A setting has three levels. The strongest one that has a value is in use:

| Level        | Icon       | Meaning                                                                                                                    |
| ------------ | ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Local**    | Laptop     | The computer SpecFlow runs on, not the one the browser is open on. `.nevo/local/config.yaml`, outside the repository.      |
| **Project**  | FolderGit2 | The whole team. `.nevo/config.yaml` in the repository, or the file that holds the value (`docs.yaml`, the file of a role). |
| **SpecFlow** | Nevo mark  | A built-in default, also the work mode SpecFlow takes for an agent program.                                                |

The row names only the level in use, in one column at the right edge: icon, name and a small arrow, on
a narrow row the icon and the arrow beside the value. Levels never differ by colour. A row where
nothing is set and nothing applies has no level.

Every level opens the same popover with all three, in this order, each with its value in the words of
the row, its state (**In use** with a check mark, or **Overridden**) and the file that holds it. The
SpecFlow level says that it is the built-in default. A project value that is not a value of this
setting is **Invalid**, without the value; the YAML has it unless it is hidden. A value the Runtime hid says so there too.

**No value** is not the same as a setting that does something while nobody sets it. When leaving a
setting out has a defined effect, that effect is the value of the SpecFlow level, in words: no
similarity threshold is **No threshold**, and no list of allowed branches is every branch that is not
protected. **No value** is left for what nothing decides, such as the address of a server or a model.
One component shows the level and its popover on every page (`SettingOrigin`, used through `ValueRow`).
For a value made of several settings (an address with its HTTPS setting, the request limit) a part that
a level does not set comes from the next level below; when no level below sets it, the level shows only
its own part.

SpecFlow does not send the project's API key to an address the local file sets, and the answer does not
say that it dropped one. So an API key that is not set for such an address has no origin, and its help
says that the project's key is not sent there.

The Git page ends with **Git hosting**: the provider, the server and the sign-in SpecFlow reads pull
requests with ([configuration](../../../reference/configuration/git-hosting.md)). The host of the remote
stands at the SpecFlow level, without "built-in default", because it is recognised and not built in.
What to do is only in the popover: an own server nobody named has the lines to add under its project
level, a missing sign-in has the command. The section is left out without a remote or with Git off,
unless a file names a provider. It says whether a login or a variable is there, not whether the host
accepts it: opening Settings sends the host nothing.

Only settings have a level. The project's folder, the state of an agent, account limits, the models and
the content of definitions have none, and neither have headings.

## Workflows

A workflow shows its steps in the order of its file. The name of a step is the only thing in the row
that looks like a heading; what the step is for stands under it, then who does it in a smaller line: an
agent role as a link, with "or manually" after it when a person can do the step too, a person alone, or
the wait for Tasks. With room the line is a column at the right, so it can be read down the steps. A
role that cannot be used is an error the line shows. Transitions, gates, a graph and an editor are not
part of this page.

A type of Specification shows its workflow before its documents.

## Agents and roles

A role says who does the work and how: its preferred agent and, for each of its agents, the model, the
effort and the work mode, in the order of its file. The preference is where the recommendation of a
start begins, not a rule: the page says that another agent of the role may be recommended and that the
person who starts can choose
([ADR 0030](../../../architecture/decisions/0030-session-policy-and-session-groups.md)). The work mode
is not the role's own: it is the one the agent starts in with that model, left out while the catalogue
has not answered. The agents are a table where it fits; below that each is two lines beside its icon,
the name with the state, then what it runs with. **Where it is used** lists the workflows of the role
with the names of its steps.

An agent program offers what it can do. So models of a role are on the role's page only; an agent's
page has its state (installation, sign-in, limits, models) apart from its settings (use, work mode,
program path) and links to each role that prefers it. Its models are the list the program reports, and
the page says that the account may not have access to all of them. A setting that
has no effect for a program is not on its page.

An agent whose account limit is used up, or holds a start, is not called ready. Its page, the list and
the roles say so in the attention tone and in the words of the start dialog, with the reset when that is
known. A used-up limit does not block a start, so the text never says that it does. In both states the
limits have one more row, **After buying usage**, with the check of the limit the start screen has
([full session](full-session.md)). Once the owner chose to use the agent anyway, the row says "Used
anyway until 6:04 PM" with **Withdraw** beside it and "For the whole account, not one Session." under it,
as long as that is in force. Withdraw brings the check back. When it fails, the row stays and says
"Couldn't withdraw it. Try again." The row is the way on for automation that waits for a used-up limit. A reader who may not
see the limits sees the state without them. While the limits are being read the state is **Checking…**,
and when they cannot be read the state says that; neither is green.

Roles are listed in the order of the work: by the first step that names them in the workflows, and
the unused ones by name.

### What an agent reads

The page of a role answers two questions: which instructions an agent in it follows, and when each of
them applies. It shows them as the main project folder has them now. An agent works in the folder of
its Specification, whose branch can have another version; the screen does not say so.

**What the agent reads** lists the files the agent is told to read before a step, each a link to the
file: the skill the role names, the shared instructions and the documents the skill requires. The shared
instructions are the value of `sessions.agentInstructions`; `AGENTS.md` is only its default.

What follows depends on the skill:

| Skill                                | Shown                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Built from a definition              | **Instructions in the skill**: its parts, those that always apply first, each with when it applies      |
| Written by hand                      | **Text of the skill**: its chapters; the file does not say when they apply                              |
| Supplied by SpecFlow                 | The same, but it says who supplies it and not that the project can change it                            |
| Its definition cannot be used        | The reason in place of the parts. The skill can still be opened, because the agent reads the built file |
| Its definition is gone               | That the next build can remove the file, or that it leaves a file changed by hand                       |
| No agent can work by the file        | An error at the path, what it means and what to do; the path is no link                                 |
| Only Settings does not show the file | Why, without an error: the agent reads it                                                               |

Everything is closed at first, and **Expand all** opens every part. An open part gives the file to edit,
who else uses it and the text of the file as it is now. A skill that is older than its instructions, or
was changed by hand, says so above the files, because the agent then reads something else than the parts
say. A condition is shown in the words of the definition.

Instructions written in the file of the role itself are short, so they are shown at once. A role with
neither says what the agent gets instead.

The list of roles marks a role whose skill has a problem: an error when no agent can work by it, a
warning when only its definition cannot be used. An outdated skill, or one changed by hand, works and has
no mark there.

What applies to every agent (whether Sessions are on, how many agents work at once, the shared
instructions) is on **Shared settings**.

## Links

A link inside a page looks like a file link in a Session: the link colour, an underline and the product
icon of what it opens. An agent's own icon stands beside its name in place of that. Only the name is the
link, never the whole row, and a row has no arrow to another page.

## Project files

Settings opens the Markdown files its pages name, and those they link to, in the viewer a Session opens
files in. It opens no other type. A link in an opened file leads:

| Target                                                    | Result                                       |
| --------------------------------------------------------- | -------------------------------------------- |
| A Markdown file of the project                            | Opens here, from the folder of the open file |
| `http`, `https`, `mailto`                                 | Leaves the application                       |
| Another type, a heading, a path out of the project folder | Plain text with the address as a hint        |

A file that is not there, or that Settings does not show, says why in the place of its text, and never
that an agent cannot read it.

The address names the page the first file was opened from (`?from=agent-roles/reviewer`), so a refresh
keeps the breadcrumb and the selected page of the menu. The breadcrumb leads to that page from every
further file. Going back to a page finds it as it was left, with its open parts and its scroll position,
as long as the tab was not reloaded. An address opened without that page has no Back.

## The open Specification

Opening Settings, Documentation or the project's Repository does not close the Specification one
works in. When one of them is opened from a Specification, or from a Session of one, the
navigation keeps the Specification's card and shows **Back to <page>** in place of its pages. Back opens the same address, where that screen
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
  be used, or a skill, in that row. The row tells a file with an error, which it names, from a file that is not
  there.
- **Nothing at this address:** an unknown page, or anything after a page without a list, says so in
  the content, with the navigation in place and a way to General; an unknown entry says so in the
  details, beside the list.
- **Part of the read missing** (invalid Git settings, unreadable definitions): that page says it; the
  other pages work. For the Git settings it also gives the reason and what does not work until they
  are corrected: creating a specification and saving a document.
- **Documentation that does not work** says which of three things is wrong and what to do: its
  settings are invalid, its folder does not exist, or `docs.yaml` cannot be read. A project without
  a `docs.yaml` is not a problem: the defaults apply. Search by meaning that is on but has no API key
  for the model that checks the results says that documents are found by words only.
- **Instructions of a role not read:** the rest of its page stays, with the links to the files; the place
  of the instructions has the shared alert with Retry.
- **Agent programs not checked** (the catalogue is loading or failed): the settings of an agent stay
  visible and its state says that it is not known, never that the agent is unavailable.

Opening a link inside a page moves the focus to the title of the page it opens. The list beside the
details keeps the focus and moves with the arrow keys, as the other list panes do.

### Error or warning

One question decides the mark of a problem, on every page: does something the user turned on not work
because of it?

| Mark        | Meaning                                                                | Examples                                                                                                                                                                                                                           |
| ----------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Error**   | It does not work until somebody corrects it. The danger tone and icon. | A step whose role cannot be used, a role whose skill is missing, a file that was not loaded, search by meaning that is on without a server, an agent that was turned on and is not found                                           |
| **Warning** | It works, or nobody turned it on, but it deserves attention.           | A note about a file that is used, a skill whose definition cannot be used, an unfinished company sign-in while sign-in is off, an agent that is on only by default and is not installed, a missing documentation folder nobody set |

An entry with both shows the error. The marks differ in shape and in their accessible name, not only
in colour. A state that passes by itself, such as an account limit, has neither.
