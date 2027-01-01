---
id: adr.0048-what-the-git-host-merges
type: adr
title: 'The Git host decides whether a pull request can be merged, and Update branch takes into account what it merged'
status: current
date: 2026-12-27
scope: specflow
areas: [runtime, workflow, security, ui]
tags: [git, github, pull-request, merge, squash, branch-update, bridge-commit]
summary: >
  SpecFlow repeats the Git host's own answer about a merge and adds no rule: CI that is unfinished or
  failed is a warning where the host allows the merge, and a refusal of the host is given with its
  reasons. The merged pull requests of a branch are an input of Update branch, so work the
  integration branch has under other commits is not merged twice. When that branch took some of the
  work back, the user decides whether the Specification's branch keeps it. SpecFlow creates and merges
  a pull request only as the user confirmed it, asks once, and says when the result is unknown.
  A squash commit gets the title and the description of its pull request, with the co-authors, as the
  user saw them. Whether the integration branch has the work of a branch is decided by content, with a
  simulated merge, and never by counting commits.
related:
  - adr.0038-specification-branch-update
  - adr.0044-git-remote
  - adr.0046-pull-requests-of-the-git-host
  - adr.0051-repository-of-the-project
  - reference.api.change-requests
---

# 0048 — The Git host decides whether a pull request can be merged, and Update branch takes into account what it merged

## Status

Current. The owner accepted the direction for issue #477 on 2026-12-27. All decisions
are implemented for GitHub. Decisions 17 to 20 were added for issue #569, where the owner decided that
SpecFlow sends the text of a squash commit, shows it before the merge and does not rewrite the branch.
Decisions 21 and 22 were added on 2026-12-30 for the Branch page.

It **extends** [ADR 0046](0046-pull-requests-of-the-git-host.md), which left creating and merging
undecided, and changes its decision 10: Update branch now uses what the host says was merged. It
**amends** [ADR 0038](0038-specification-branch-update.md): the start point is no longer the only
recorded fact about squashed work, and a Specification's own records do not block an update when they
come from its own pull request. It **amends** [ADR 0044](0044-git-remote.md): the commits of a merged
pull request do not count as something to push. It is **amended by**
[ADR 0050](0050-close-through-a-pull-request.md): SpecFlow merges the archive of a Specification
without a person who confirms that merge. It is **extended by**
[ADR 0051](0051-repository-of-the-project.md): the pull requests of a branch by its name, closing one whose work is
in the integration branch, and a cheaper answer to what was merged, for the list of all branches.

## Context

A repository with squash merges gets the work of a branch as one new commit. Git sees no relation
between that commit and the branch. The next update of the branch then merged the same work a second
time, with conflicts in every file that changed since, and stopped at the records of the
Specification, which looked like somebody else's change. After the host deleted the branch, all its
commits looked unpushed.

The start point of ADR 0038 helps only a branch that began on squashed work. The host knows the exact
facts: the last commit it merged (H) and the commit that brought it to the base branch (M).

## Decision

1. **The host decides about a merge.** SpecFlow gives the host's answer and adds no rule of its own.
   One function turns the facts of any provider into it, `mergeStateOf`, so each screen shows the same.
2. **CI that has not passed is one of three cases.** Checks that have not ended and do not block the
   merge, checks that failed and do not block it, and a merge the host refuses. In the first two the
   merge is allowed with a warning that names the case. In the third there is no merge, only the
   reasons. SpecFlow never asks the host to bypass a rule. When the base branch requires checks and all
   of them passed, one that only waits for a person or another service is not named: the project has
   said which checks count. Without required checks it is unfinished CI, because it can be a build that
   still runs.
3. **A reason is one the host has.** "Behind" and "unresolved conversations" are named only where the
   rules of the base branch require them. A refusal that nothing explains is `other`, without a guess.
   When required CI is the only reason, the result of CI says it and nothing repeats it.
4. **The fact is an input of the Engine.** The Runtime reads the merged pull requests of a branch and
   passes H, M and the base branch to the Engine, which sends no request (ADR 0046). A client cannot
   send them. The Engine uses one only when its base is the integration branch and M is in that branch
   and not in the Specification's. The host can have merged commits that were never pulled. K is then
   the last commit up to H that the Specification's branch has, and otherwise it is H. K must not have
   been in the integration branch before M, so an older branch of the same name says nothing. A rebase
   or an amended commit can replace every commit up to H. K is then the commit whose files are exactly
   the merged work on the commit of the integration branch where the branch now starts. When there is
   none, for example after a conflict, and a commit of the branch changed a file of that work, it is not
   known what the branch has. A new pull request then needs an update first, and the update works from Git's own
   history, says so (`mergedUnknown`) and leaves the records out. When K is known for another merged
   pull request, the update still uses that one and says both. H can be missing here: somebody added
   a commit on the host, or used its own "Update branch", and the branch was deleted. That is "not
   known", never "nothing merged". Update branch then fetches H by the ref the provider names
   (`refs/pull/82/head`), as an object only, without a ref here. The Engine takes only the full name of
   one ref, without characters that mean something else to Git. When the remote does not answer or
   refuses the credentials, it is not asked for the commits of other pull requests either. With Git
   older than 2.43 an update works as before.
5. **A decision rests on a fresh answer.** The update asks the host anew, so a merge since the preview
   makes the preview stale. The preview can use an answer of the last 15 seconds, which ends early when
   a fetch moved the integration branch. Both wait at most 3 seconds and then use what the host said
   last. The state of the branch on the remote only shows something, so it uses that at once and asks
   again behind it. After a fetch that moved the integration branch, a push of the Runtime or a write to
   the host, it waits as well: the old answer would count commits that were just merged as something to
   push. An open update asks nothing.
6. **The update compares with K.** After a squash or a rebase the Engine merges a bridge commit with
   the integration branch and K as parents, the mechanism of ADR 0038. What the host merged beyond K
   comes in as a change of the integration branch. After an ordinary merge Git has the right base
   already. The preview and the refusal of a stale one work as for any update. The start point is not
   offered at the same time. The journal and the trailers of the commit record K, and the journal also
   records M.
7. **Work that was taken back is the user's decision.** The Engine applies the merged work of the
   branch again to the integration branch, in Git's object store only. The pull requests count as one
   change, from where the first began to the last H, so what a later one removed is not missed. K would
   not do: what a commit on the host changed in the work of the branch would look taken back. If
   applying them changes something, the integration branch no longer has all of the work, for example
   after a revert, and the preview names the pull requests and the files. The update then needs `keep`
   or `remove`. After an ordinary merge `keep` applies the work again before the merge, because Git
   would otherwise remove it without a word. So it does when H is not K, because the branch alone would
   bring back what the commits after K changed. When that conflicts, `keep` is not offered and the user
   merges with Git.
8. **Where somebody wrote over the work, SpecFlow asks when a part of it is gone.** In a file where
   applying the work again conflicts, it counts as taken back when one place lost a line of the work and
   got nothing for it, when a line that the work had removed is there again, or when either was so in an
   earlier commit of the integration branch since the merge. Other conflicts are ordinary edits of the
   merged lines. The preview names their files (`rewritten`) and asks nothing.
9. **A Specification's records are never merged.** The branch keeps its own version, and one that the
   integration branch got from it does not block the update. The Engine takes the newest commit up to H
   that the log of the branch knows, else K. A record that differs between that commit and the
   integration branch was changed by somebody else and still blocks (ADR 0038, decision 2), also when
   they did it in the pull request itself, deleted the record or put an earlier version of the branch
   back. Leaving that change out without a word would be worse: the next merge would overwrite it. A
   record that went back to its version from before a pull request together with the work of decision 7
   does not block. The same rule holds when the branch is merged with its counterpart on the remote
   (ADR 0044, decision 8), which after a rebase still has the replaced commits with their records. When
   the log knows none of the commits, as in another clone, every changed record blocks. A record that
   both sides have alike, or both deleted, never blocks.
10. **A new pull request is offered when it makes sense.** The branch has code that the integration
    branch of the remote does not have, no pull request of it is open, and a push can send it. After a
    squash or a rebase the branch has to be updated before new work can be proposed, or the new pull
    request would show the merged changes again. The same holds while H is not here. Commits of the
    remote's branch are pulled first, also when only they have code to propose. After a merge commit
    the host itself sees what is new. When the branch replaced commits that merge brought, and changes
    the same files, it has to be updated first too.
11. **Writing to the host.** The Runtime sends it, as it sends the reads. Creating needs the capability
    to push. Merging needs one of its own, `spec.merge-change-request`, because it changes the
    integration branch for everybody, and agents get neither. For a branch by its name, which belongs to
    no Specification, both are needed at the project (extended 2026-12-31). When such a branch is left to
    the page of its Specification is in [ADR 0051](0051-repository-of-the-project.md), decisions 8 and 9.
12. **A request names what the user saw.** To create: the branch, its commit, the base and the push that
    was shown. To merge: the commit, the base, the way and, where CI has not passed, its state. SpecFlow
    reads the host once more and compares. When one of them is different, nothing is sent and the user
    decides again. A new pull request brings what the branch has on the host, so none is created when
    that is another commit than the one shown. When SpecFlow had to push first, it reads the host again
    after the push. The host may then still name the commit from before the push, and any other than that
    and the pushed one is refused. Of all this, GitHub itself compares only the commit of a merge, so a
    commit pushed after the last read is never merged. Another change in the moment before the request
    arrives is not seen by SpecFlow (Known limitations). The host still applies its own rules, so a
    required check that fails then stops the merge (on Enterprise Server perhaps not for an
    administrator, see Known limitations); one that is not required does not.
13. **A write is asked for once.** SpecFlow does not repeat it. After a lost answer it reads the host to
    see what happened, and says "unknown" when that does not tell. GitHub merges in the background, so
    SpecFlow watches the merge for two minutes and says "merged" only when the host does. The user can
    send the same request again: an open pull request, or a merge that still runs, is found first. A
    redirect of a renamed repository is not followed: it is a failure that names the cause.
14. **After a merge** SpecFlow fetches the remote. It deletes no branch, closes no Specification and does
    not update the branch. The one pull request that SpecFlow merges without a person who confirms this
    merge is the archive of a Specification that a person closes. For that one CI has to pass also where
    the host does not ask for it ([ADR 0050](0050-close-through-a-pull-request.md)).
15. **The texts of a pull request** come from the Specification, the titles of its finished Tasks and the
    repository's own template. The user can change them before anything is sent. Nothing of a Session
    goes in.
16. **An unfinished Git operation in the checkout does not stop them.** A push sends an existing commit
    and does not touch the checkout, and the end of a draft and a merge change only the host. So the
    rule of ADR 0047 does not apply here, as it does not to an ordinary push. A rebase detaches HEAD, so
    the pull requests are the ones of the branch it works on. None is created meanwhile, because the
    commits of that branch are being replaced. Its commits behind are counted from the branch too, here
    and in Update branch.
17. **A squash commit has the text the user saw.** SpecFlow sends its title and its body. The text a host
    makes by itself is the list of all commits of the pull request. On a branch with several squash merges
    it names the work of the earlier ones again, because Git still counts their commits as new. The title
    is the one of the pull request with its number. The body is its description without the HTML comments
    that begin a line, which are hints of a template. Everything else stays, also `Closes #12`, unticked
    lists and a `<!--` in code. A pull request without a description gives a commit with only a title, for
    which GitHub needs an empty text and not a missing one.
18. **Nobody's authorship is lost without a word.** GitHub adds no co-authors to a text it is given, so
    SpecFlow writes `Co-authored-by` lines at the end of the body: the authors and co-authors of the
    commits, agents included, each address once. Commits up to the last merged pull request of the branch
    into the same base do not count, because their authors are on the base branch already. Left out are who
    opened the pull request, because GitHub makes them the author of the commit, and the address the Engine
    commits with. When not all commits could be read, the text has the authors of the others and says that
    somebody can be missing. That does not stop the squash, because GitHub allows it too. A failed read
    always says it. The one exception is GitHub's own limit: when it gave the 250 commits it gives and one
    of them was merged before, the others are taken for older and merged. Co-authors that would make the
    commit longer than GitHub keeps are left out from the end, whole lines only, and the text says it too.
19. **The text is read when the user is about to merge, and SpecFlow writes that.** It has a read of its
    own, because the commits it needs would make every other read of the pull request slower. The text is
    not compared with the pull request at the merge, as decision 12 does with the commit: a description
    that somebody or a bot edited meanwhile changes nothing in what the user confirmed. A text that GitHub
    would cut is refused.
20. **Other ways to merge keep the host's text.** The one of a merge commit names the pull request and
    its title and repeats nothing, and a rebase writes no commit of its own. A merge queue and
    auto-merge take no text from SpecFlow.
21. **History and content are two answers.** After a squash the commits of the branch stay out of the
    history of the integration branch for good. Their number, and which pull requests brought how many of
    them, is shown as history and never as work that waits. Whether work is missing is decided by a merge of
    the branch that is only simulated, with the base of decision 6: the files that differ from the
    integration branch after it, or conflict, are not integrated. The records of the Specification do not
    count. When nothing differs, the same merge is made once more by the lines alone, without attributes:
    with `merge=union` Git keeps a line that the branch removed, and nothing would seem to be missing.

    A merge that brings nothing is not proof enough. Git sees no change where merged work was reverted and
    the branch has the merge, or got it with an update. So the Engine also follows the lines of the work
    of every merge through the commits of the integration branch since, under each name a file had there.
    The merges are those of the merged pull requests and the merge commits Git shows on the branch's own
    line. For each file there are three results:

    - The work is completely gone: at some time after the merge none of the lines it added was left, no
      other line stood in their place, and the lines it removed were back. It stays gone when something
      else is written there later, until the work itself comes back. The file is not integrated
      (`takenBack`).
    - A part of the work was changed or removed later. That is what happens to code. The file is
      integrated, and the number of such files for each merge is a separate fact (`changedLater`) that
      does not call it a revert.
    - The work is there.

    Where the work only removed lines, the file is taken back when all of them are in it again, at any
    place. A change beside a removed line takes nothing back.

    Single lines cannot show all work: one equal line more or less, lines in another order, or another
    indentation. Where the file has no line that only the work added or removed, or an added one came
    back after a revert, the lines that stand next to each other decide, with their indentation: two of
    them, or three where the pairs are the same as before. They are counted, so an equal line that others
    wrote elsewhere does not stand for the work. A commit that only changed the lines around the work
    does not take it back. One that does has fewer of its lines, more of the ones it removed, or puts old
    neighbours together again. The same comparison counts a part of the work in `changedLater` when only
    its order, indentation or repeated line was undone.

    Where the work removed one of several equal blocks that follow each other, there are no new neighbours
    either. The number of the lines decides then: the work is taken back when as many as it removed were
    added again since the merge, at any place. When that number is the same as before the work, too,
    any later change of the file counts as taking the work back.

    A file that cannot be read as text, or is larger than 1 MiB, counts as gone when it is exactly as
    before the work. Whether the branch was updated in between makes no difference to any of this.

    SpecFlow says `integrated` only when no merged work is gone and the branch has no other work of its
    own that is missing. For the second, the lines its commits wrote in files that no known merge brought
    are looked up in the integration branch, at their place among the lines around them. In every other
    case it says `unknown` with the reason: the host was not read, or is one SpecFlow does not read; the
    merged commits are not here or were replaced on the branch; or work is missing that no known pull
    request brought. When the host is unknown and a merge would bring something, it is `unknown` too,
    because that can be work that was squashed. Only a project without a remote has no merged pull
    requests for certain.

    Update branch asks another question, whether something of the work would get lost, and keeps the rules
    of decisions 7 and 8.

22. **Conflicts are predicted by the same merge.** The files Update branch would stop at come from Git's own
    merge of the same two sides, not from the files both sides changed. A read does it and may be
    abandoned, so its objects go to a temporary folder that has the repository as its alternate, and the
    folder is removed when the read ends. The merge itself writes no object, ref or file of the repository
    and takes no lock. Before it, commits of a merged pull request that are missing here can be fetched, as
    for the branch update status, and Git may renew the time of an object it would have written again. A
    merge driver from the Git configuration is a program that could write to the checkout, so a read does
    not start it and answers `unknown`. The filters that `merge.renormalize` would start are off.

    The prediction is for the update that follows the integration branch. It is the merge that decides
    decision 21 as well, so an integrated branch has no conflicts, apart from the records of the
    Specification. An update that keeps work that was taken back can conflict. Its dialog asks about that
    work first and shows its own preview.

    An answer is kept in memory for the two commits, the facts of the merged pull requests, which of their
    commits are here, the merge settings and the attributes files outside the commits. A failed one is kept
    for a minute. An update never uses any of them. Several clients share one comparison, and it stops when
    the last of them has left.

## Consequences

- A Specification can have several pull requests one after another on the same branch.
- Everyone with `spec.view` sees in the preview the numbers of the merged pull requests and the paths
  of files that were taken back. It already named the paths that both sides changed. Titles and checks still need `repository.view`.
- The first read of a branch after a start of the Runtime can wait for the host. Later ones show what
  was known, so a merge that was not fetched yet can appear one read later.
- The simulated merge takes about 0.1 to 1 second in repositories of up to 6,000 files, and about 4
  seconds with 60,000 files and 2,350 changed ones (measured on Windows). One comparison runs
  two or three of them, more when merged commits were rewritten. On this repository it took 1 to 4.5 seconds for 16
  squashed branches of 11 to 306 changed files, updated after the squash or not. The answer is kept for
  the pair of commits. The comparison does not ask the question of decision 7, which takes up to 30
  seconds for the same branches in the preview of an update.
- The comparison "incoming changes" still starts at Git's own merge base, so after a squash it also
  shows work the branch already has.

### Known limitations

- A record of the Specification that somebody else changed in the pull request, for example in a
  suggestion committed on the host, blocks Update branch after the merge. The way out is to undo that
  change on the integration branch, or to merge the integration branch with Git and choose the version.
- When the branch does not know of the first of two merges, and the host brought the integration branch
  into the second pull request, changes others made there meanwhile count as work of the pull requests.
  If the integration branch takes one of these back, the preview asks about it, and keeping the work
  then also brings those changes of others back.
- When somebody takes a part of the work back and, apart from that, also returns a record to its version
  from before one of the pull requests, the preview asks about the work and does not name the record.
- After a rebase, a clone whose log does not know the commits on the remote cannot tell the user's own
  older record there from somebody else's. When the branch has a newer version of it, the record blocks.
- A file the pull request added and the integration branch renamed since counts as taken back. `keep`
  then leaves both files.
- A line of the work that one commit replaced with another line looks the same whether it was edited or
  taken back and written anew. The update follows the integration branch, and the preview names the file.
- When more than 30 commits touched such a file since the merge, SpecFlow does not look through them and
  asks.
- When the branch was rewritten so that no commit is only the merged work, the update can have conflicts
  in lines both sides have, and it does not see what the integration branch took back.
- While the host still has a branch whose commits were replaced here, both have commits the other does
  not, and SpecFlow never pushes with force. A new pull request then waits until that branch is merged
  here or deleted there. Merging it is Git's own merge: the replaced commits are in the branch again, can
  conflict with the new ones, and can bring back work that the rebase left out. The preview says when the
  remote has only such commits (`replacedHere`).
- Push is offered while the branch is deleted on the host, also when all its work is merged: it brings
  the branch back.
- A file with the attribute `merge=union` never conflicts and can be asked about although nothing is lost.
- When the host does not answer and was never read since the Runtime started, the update works from Git's
  own history. The preview says it (`mergedUnknown`), and the update is not blocked. The preview says the
  same when H could not be fetched. The records of the Specification then look like somebody else's and
  do block it, until H is fetched.
- GitHub Enterprise Server has no merge in the background, so SpecFlow uses the merge that answers when it
  is done and cannot add to a merge queue there. That request has no counterpart of `bypass_rules`, and
  its documentation does not say what happens for an account that may bypass rules. GitHub documents that
  by default the restrictions of a branch protection rule do not apply to administrators of the
  repository. SpecFlow refuses a merge that was blocked at its last read, but a rule that starts to
  block after it may not stop the merge when the account is an administrator's.
- GitHub takes no expected base branch or base commit with a merge. When the base of the pull request is
  changed between the last read of SpecFlow and the merge, it goes into the new one.
- GitHub takes no commit with a new pull request. When somebody pushes to the branch between the last
  look and the request, their commits are in it. The same happens when they push right after SpecFlow and
  the host still names the commit from before both at that look, or does not name their commit yet.
- A merged pull request can have been merged by somebody else with another commit than the user
  confirmed. The answer names that commit when it is known.
- Only merged pull requests of the same branch tell which commits are on the base already. After a rebase
  or a rewrite of the branch, or when it began on another branch that was squashed, the co-authors of the
  merged work are named again.
- GitHub names the author of a commit only when it knows the address. Somebody who commits with another
  one gets a `Co-authored-by` line for that address, also in their own pull request.
- GitHub gives the newest 250 commits of a pull request. When none of them was merged before and there are
  more, the authors of the older ones can be missing in the text (`authorsIncomplete`). When all 250 were
  read and one of them was merged before, nothing is said. The authors of a side branch with older commits,
  merged into the branch after that, can then be missing without a word. To say it always would be a false
  alarm on every long branch with more than 250 commits. A read that failed is not this case and always
  says it.
- A description that makes the commit longer than 65,000 bytes is cut, with "…" at its end. The trailers
  after it stay. When the co-authors leave no room for its first 1,000 bytes, the last ones are left out
  and the text says that somebody is missing (`authorsIncomplete`).
- A request to merge can last two minutes. When the connection of the browser ends before, the merge goes
  on and the pull request shows the result.
- The CLI asks no host, so `specs branch update` works from Git's own history.
- The comparison can say `integrated` although work was reverted in these cases:
  - The merge was a fast-forward and no pull request names it. It leaves no trace of having been a merge.
  - A merge that no pull request names brought work in the same file as a named one. The file then counts
    as work of the named merge. To ask about each line there would make many ordinary branches `unknown`.
  - One commit took the work back and wrote other lines in its place. That looks like an ordinary edit, as
    in decision 8. The file is counted in `changedLater`.
  - After a revert somebody wrote the same lines again between the same neighbours, or most of them. The
    work then looks as if it came back.
  - The work in a file is only an order, an indentation or a repeated line, and before the revert
    somebody changed the lines next to it, or wrote equal ones.
  - One of several equal blocks was removed, put back, and then somebody removed or changed another one
    of them. The text is then the same as with the work.
  - Somebody wrote a line of the work a second time and changed that one before the revert.
  - A file that is no text or larger than 1 MiB was changed by others and then taken back.
  - Files with the same content were renamed at the same time, and Git took one for the other.
- The comparison can say `changes` although nothing waits:
  - All the work in a file was moved within it in two commits: the first writes it at the new place, the
    next removes it from the old one. The second then looks like a revert. That is likely only for a
    small work. Moved in one commit it is integrated.
  - The work in a file is only an order, an indentation or a repeated line, and somebody moved it,
    indented it again in another way, or removed or changed an equal line next to it. The text is then
    the same as after a revert.
  - The work in a file is an order and one added line, and only the added line was removed later.
  - The work in a file only removed a line, or one of several equal blocks, and somebody wrote an equal
    one at another place.
  - Somebody removed the work on purpose later, for example a file a later pull request made unnecessary,
    or moved it to another file. The work is completely gone from its file, and Git does not know the
    intention.
  - A squash was made without a pull request and somebody changed the same lines, or renamed the file,
    after it. While they are unchanged the comparison says `integrated`.
- `changedLater` can miss a file where an order of blocks between equal lines was undone while an added
  line of the work stayed.
- In a project whose host SpecFlow does not read, a branch with any difference is `unknown` until the
  integration branch has all of its content.
- Any merge driver in the Git configuration makes the comparison `unknown`, also when no file uses it. So
  does an attribute outside the commits, such as `merge=union` in `info/attributes`, on a file that both
  sides changed, when nothing else is missing. It is not noticed when the
  integration branch renamed the file and the attribute names only the new path.
- A file with `merge=union` in the commits counts like every other one. When others wrote beside the work and
  the host does not say that it was merged, it is not `integrated`, although Update branch has no conflict.
- The comparison needs Git 2.38 for the conflicts and Git 2.43 for the content. An older Git gives
  `unknown`.

## Rejected

- **Refusing the update until the branch is pulled** when the host merged commits it does not have. The
  host may have deleted the branch, and the part the branch has is enough to compare with.
- **Finding squashes in Git** from messages, numbers or similar content. It can be wrong, and the host
  knows.
- **Calling a branch integrated because its pull request is merged.** New commits can follow, and a revert
  can take the work back.
- **Comparing the files of the branch with the integration branch.** Later work of others in the same files
  makes them differ although nothing of the branch is missing.
- **Always keeping what was taken back, or always removing it.** Neither can tell a mistake
  from a decision: one brings a reverted error back, the other loses work.
- **Refusing a squash whose description changed since the user saw it.** The user confirmed a text and
  gets that text. A bot that edits descriptions would stop merges for nothing.
- **Rewriting the branch after a squash merge** so that its old commits are gone. The history of the
  branch is the user's, and other clones have it.
- **A stricter rule for CI than the host's**, for a merge that a person confirms. The rules of the
  repository already say what a merge needs.
