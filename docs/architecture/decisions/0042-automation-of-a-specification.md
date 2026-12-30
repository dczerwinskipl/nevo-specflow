---
id: adr.0042-automation-of-a-specification
type: adr
title: 'Automation starts the recommended agents of a Specification through the ordinary start'
status: current
date: 2026-12-24
scope: specflow
areas: [workflow, runtime]
tags: [automation, orchestration, attention, decision-request, agent-launch]
summary: >
  The owner switches automation on for chosen Tasks of a Specification. The Runtime then starts the
  recommended agent for their next steps, one at a time, with the current rights of the person who
  switched it on. The Engine decides from the workflow what is next and what holds it. What concerns
  the Specification or its checkout holds everything; what concerns one Task holds that Task and those
  that depend on it.
related:
  - adr.0019-workflow-kernel-and-automatic-continuation
  - adr.0026-agent-step-execution
  - adr.0030-session-policy-and-session-groups
  - adr.0034-decision-requests-are-escalated-agent-notes
  - adr.0040-findings-of-a-workflow-run
  - architecture.runtime.automation
---

# 0042 — Automation starts the recommended agents of a Specification through the ordinary start

## Status

Current. Owner decisions of 2026-12-23, and of 2026-12-25 for points 5, 9, 14 and 15. It implements the continuation that
[ADR 0019](0019-workflow-kernel-and-automatic-continuation.md) (decision 7) allows and the run of
selected Tasks its consequences describe, and answers what
[ADR 0034](0034-decision-requests-are-escalated-agent-notes.md) left to a future scheduler.

## Context

Every start of an agent was made by a person: after each finished step somebody had to open the
Specification, accept the recommended agent and start it, also when the workflow declared the
transition automatic. The definitions already say which transitions need the owner, and the start
already recommends an agent and a Session. What was missing is something that makes these starts and
stops where the owner is needed.

## Decision

1. **One loop for the whole Specification.** Automation belongs to a Specification, and one
   function decides the next start of any of its subjects. Tasks and steps of the Specification have the
   same rules. The first version lets the owner choose Tasks only; the decision and the stored choice
   have a place for Specification steps, so adding them needs no second orchestrator.
2. **It decides nothing the workflow does not declare.** After a finished step it goes on only where the
   transition is automatic. The rules know verdicts, dependencies and transitions, never the name of a
   step, a result, a workflow or a provider.
3. **It uses the one start and the one recommendation.** A start is an ordinary start with the default of
   the start dialog, accepted as recommended ([ADR 0030](0030-session-policy-and-session-groups.md)).
   Claims, repository trust, the limit of agents, the state of the provider, the entry gates and the
   baseline are judged there. Automation has no choice of its own and no way around a refusal.
4. **One agent at a time in a Specification.** Its Tasks share a checkout. The next step of a started Task
   comes before the first start of another one, and first starts follow the order of the Tasks page.
5. **What holds what.**
   - Everything waits for what concerns the Specification or its checkout: an open agent attempt, whether
     its agent works, asks (also for a change of its Task, [ADR 0026](0026-agent-step-execution.md), D24), ended
     without a result or cannot be read; the commit of an attempt; a held
     suspension; a result of the Specification that awaits confirmation; notes that do not read back; a
     decision request without a Task.
   - A decision request of a Task holds that Task and those that depend on it. It holds everything when it
     recommends a return of the Specification.
   - A request the owner decided in place holds nothing while a step carries it out: a decided question goes
     on by itself. That step may itself wait for the Tasks, and the completion guard
     ([ADR 0034](0034-decision-requests-are-escalated-agent-notes.md)) keeps the Specification open until
     then. When no step does it, an agent of its own carries it out first (point 15); when that agent did
     not, the request holds what it held before the decision. One decided with a return holds until it is
     settled.
   - What concerns one Task (a transition left to the owner, work sent back too often, a missing agent, an
     unmet gate) holds that Task and those that depend on it. The others go on.
   - An agent that cannot start now, because of its usage limit or its provider, holds only the Task it is
     recommended for and those that depend on it. A Task with another agent may start meanwhile. An open
     attempt a limit cut short still holds everything.
6. **The origin of a request is the attempt that escalated it.** The newest `escalate` event of the note
   names it. A request without a readable origin holds everything.
7. **Returns have a limit, and so do starts.** The signal `returned-repeatedly`
   ([ADR 0040](0040-findings-of-a-workflow-run.md), point 9) leaves the Task to the owner once one step
   sent the work back as often as the workflow allows. Rounds no judged result sends back have no such
   count, so automation stops a step it started that often itself since the last return or the last action
   of somebody else.
8. **Starts run with a person's current rights.** Automation stores who switched it on last and checks
   `Manage` of that person before every start. Without it nothing starts, and somebody who has it may
   continue. A stored trusted local identity counts only while nobody signs in: it
   has the rights of the configured local user, or every right without one.
9. **A start is written down before it is made.** The entry holds the request id, the step, the newest
   history entry of the run and the accepted default. What became of it is read from the run: a newer
   attempt whose Turn belongs to that request means that the start happened, and it is never made again. An
   attempt somebody else started meanwhile, or whose journal is gone, never counts as automation's. The same
   request is sent again only for its own recorded attempt whose Turn was never sent. The Engine compares the history entry
   too, so a return the owner made meanwhile refuses the start. The start of an agent for a decision is
   written down in the same way, by the decision it belongs to.
10. **It resumes nothing.** An interrupted, failed or uncertain attempt, a reached limit and a stopped agent
    are left to the owner. After the owner resumed the agent and its step ended, automation goes on.
11. **Pause stops the next start, never a working agent.** A return of the Specification to an earlier step
    pauses automation, since the chosen Tasks may no longer fit. When every chosen Task is closed it
    switches itself off.
12. **The state is local, the decision is not stored.** The choice and the last start are one file per
    Specification in the local state of the Runtime. Every decision is made again from the workflow, so a
    lost or unreadable file stops automation and changes nothing else. A file that cannot be read is no
    choice of the owner: every reader says `unreadable`, never `off`. The owner replaces a damaged one by
    switching automation on again. Its last content is kept beside it for diagnosis and never read. One that could not be opened may be good, so nothing replaces it.
13. **The standing is one stored value with a number.** It says whether automation runs, waits, stopped,
    finished or cannot go on, why, and about which note, attempt or Task. The number rises only when that
    changes, so a later notification can be sent once for each number and needs no analysis of its own.
14. **Events first, a slow timer for the rest.** Automation reacts to the events of Sessions: a Turn starts,
    asks or ends. It also looks after a change over HTTP, and once a minute as a backstop. The CLI, Git in a terminal and a provider signed in again announce nothing,
    so while something holds it, or its last look failed, it looks again about once a minute. Not while an
    agent works, and not while it is paused or off.
15. **It has a decision carried out, once.** A decision in place that no step carries out gets an agent of its
    own in a new Session of the Specification, before anything else starts: what starts next may build on it.
    It is the agent that asked, in the mode a new Session of a step gets. Automation tries once per decision.
    When no agent can be started, or it ended without settling the request, the owner is asked, and starts the
    same kind of Session. An agent that is only busy or at its limit is waited for; that is no try. Neither is a
    start whose Turn provably never reached an agent: automation starts again, three times at most. Anything
    else counts, so no second agent does what a first one may have done. What that agent changed through
    SpecFlow is committed when its Turn ends ([ADR 0026](0026-agent-step-execution.md), D15), so it does not
    stop the next start. When that commit is refused, or the agent changed other files, automation stops with
    the uncommitted changes and names them.
16. **It never answers for the owner.** It does not allow or deny the change an agent asks for its Task (D24).
    What the owner decided while an agent worked is committed after that Turn, before the next start
    ([ADR 0034](0034-decision-requests-are-escalated-agent-notes.md)).

## Alternatives considered

- **Start from the finish of a step in the Engine.** The Engine has no Sessions, providers or rights, and a
  finish would have to survive the failure of a start it caused.
- **An orchestrator for Tasks and another one for the Specification.** They would compete for one checkout
  and need the same rules twice.
- **A decision request always holds everything.** One question about one Task would stop work it does not
  concern. The agent recommends a return only when the Tasks that start next would have to be redone.
- **Automation in Git with the Specification.** Two clones would start the same steps. A choice of one
  person on one computer is not part of the Specification.
- **Resume after a usage limit is reset.** Left for a later version. It needs a rule for work that was cut
  short, and the first version should stop where a person can see it.
- **Hand the decision to the next step that starts.** An agent of a Task may not change what the decision is
  about, and the step of the Specification that may comes after all Tasks.
- **Only events, no timer.** Automation would stand still after a commit in a terminal or a command of the
  CLI until something else happened.

## Known limitations

- **One Runtime.** Another clone neither sees nor continues the automation.
- **A usage limit that refuses a start before an attempt exists passes by itself**: the timer finds the
  provider free after the reset. A limit reached during a step waits for the owner.
- **An open attempt of a person does not hold the other Tasks.** The start refuses their uncommitted work;
  with a clean checkout an agent may start on another Task.
- **A request says who asked, not what it is about.** An agent recommends a return only when the Tasks that
  start next would have to be redone. Without one it holds only its Task, also when its question concerns others.
- **A decision that changes an existing Task goes back to the owner.** The agent of point 15 creates drafts only.
- **The owner's operations do not queue.** An operation that needs the checkout free of agents is refused
  while one works. Pause first, then make it after the agent ended.
- **Mixed rounds have no common limit.** A step's count of returns ends when it passes the work, and the
  count of automation's own starts ends with a return. A loop that mixes the two can go round without an
  end: several judging steps of which none returns often enough in a row, or one judging step together with
  an automatic loop without a verdict.
- **A missing Specification folder switches automation off**, for example after another branch was checked
  out in a checkout that is not bound to the Specification. The owner switches it on again.
- **A damaged file takes the counts with it**: the starts automation made (point 7) and the number of the
  standing (point 13) begin again. What was started is read from the run, so nothing is started twice.

## Consequences

- The definitions decide how far a Task goes alone. A workflow whose transitions are all `owner-action`
  stops after each step.
- Agents settle small formalities themselves and name them. Only for what the owner decides, the brief tells
  an agent to ask, or to end with the escalating result, instead of finishing on an assumption, because
  nobody may read the result before the next step starts.
- How it is built is described in [Automation](../runtime/automation.md).
