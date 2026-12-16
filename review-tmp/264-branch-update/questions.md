# #264 Update branch: open decisions

Each question stands alone. The full design is in `design.md`, in the same folder.

## Q0. Which Session runs "Resolve with agent"? (key architectural decision)

Context: An agent resolves merge conflicts in the Specification's checkout. This is a repository operation, not a workflow step, Task or attempt.
The evidence shows that today's Session mechanism already runs Turns that are not tied to a step, Task or attempt. ADR 0026 D11b covers a write Turn of a Specification-associated Session without an attempt (ADR 0026:112-125), and Turn admission treats `attemptId` as optional (`specflow-runtime/src/features/sessions/effects/engine.ts:263-268`).
Admission checks no Git state (`specflow-engine/src/execution/operations.ts:123-185`). The agent can edit files in a mid-merge checkout and run build and tests under the Session's work mode. It needs no broker capability.

Options:

- **A. Reuse a D11b Turn of a Specification-associated Session**, plus four small additions:
  - the update journal records the resolver Session and admits only that Session's Turns while conflicts are open;
  - a SpecFlow-authored brief (origin `specflow-branch-update-brief`);
  - an Engine `concludeMerge` used on the owner's Continue;
  - `specs branch *` refused for agents.
    No new Session kind.
- B. A new "repository operation Session" kind, not associated with a Specification, with its own scope and brief. It is the first repository-level operational Session.
- C. Model resolution as an agent attempt of a synthetic step. The owner rejected this ("must not pretend to be a workflow step").

**Recommendation: A.** The update always belongs to one Specification's checkout, so a Specification-associated Session fits. B would add a Session kind for one case with no second consumer.

## Q1. Squash-merged upstream: offer "Update from start point"?

Context: A Specification that started from work later squash-merged into the integration branch gets hundreds of conflicts from a normal merge (dogfood #245/#246). The one durable recorded fact is the start commit F: the parent of the Specification's Create commit, found by its `Nevo-Kind: specification-create` and `Nevo-Spec` trailers.
SpecFlow cannot prove from its own records that F's work is in the integration branch.

Options:

- **A. Offer it as the owner's assertion.** It applies only when F is not in the integration branch's history and the branch has not merged the integration branch since it started. The preview shows, for each base, how many files changed on both sides, and how many of F's files will take the integration branch's version. The assertion is recorded in history as a bridge commit (`Nevo-Assumes-Integrated: <F>`), followed by the normal merge.
- B. Do not offer it. Refuse, explaining the case and giving the manual Git recipe. The normal update stays available.
- C. Let the owner type any commit as the merge base. More general, but nothing records which commit is right.

**Recommendation: A.** It fixes the dogfood case with one plumbing commit and no heuristic. Other squash cases (for example, the branch's own earlier work squash-merged) are refused as in B.

## Q2. Paths changed outside the conflicts at Continue

Context: While resolving, the owner or the agent may change files that were not in conflict, for example to fix the build after the merge. The Engine must never sweep unknown changes into the merge commit (#259).

Options:

- **A. Refuse by default. The owner includes such paths explicitly, one by one** (UI checkbox per file, CLI `--include <path>`). They are listed in the commit (`Nevo-Included`).
- B. Always refuse. The owner commits those fixes after the merge as a separate commit.
- C. Include every changed path automatically.

**Recommendation: A.** B forces a broken merge commit when the fix is needed for the build. C breaks #259.

## Q3. Capability

Options:

- **A. A new granular capability `spec.update-branch`**, given wherever `spec.manage` is given today.
- B. Reuse `spec.manage`, which the owner's checkout commit already uses.

**Recommendation: A**, following the project preference for granular capabilities. B is acceptable if you prefer fewer capabilities.

## Q4. Stashed (set-aside) or discarded agent work in the checkout

Context: A stash is restored only when nothing has to be merged (ADR 0037 §8, tiers A and B). An update that changes a stash's files makes its later Restore refuse.

Options:

- **A. Allow the update.** The preview names each stash whose Restore the update would break, and the update needs confirmation only then.
- B. Block the update while any stash exists, as Close does.
- C. Ignore stashes.

**Recommendation: A.** B blocks needlessly when the files do not overlap. C hides a consequence.

## Q5. Specification in the primary checkout (main folder) on a feature branch

Context: Updating the main folder's branch also updates Project Home: `.nevo/config.yaml` and the workflow definitions. Runs pinned to a changed workflow then stop with "definition changed". This is the existing fail-closed behaviour, and re-pinning is not supported yet.

Options:

- **A. Allow it.** The preview lists the `.nevo/` changes and the runs that will stop, and the update needs confirmation when there are any.
- B. Refuse updates in the primary checkout. Only Specifications in their own worktree can be updated.
- C. Allow it without a warning.

**Recommendation: A.**

## Q6. Remote-tracking hint

Context: SpecFlow compares with the local integration branch and never fetches.

Options:

- A. Show "`origin/main` is N commits ahead of your local `main` (as of the last fetch); pull `main` first". This is read-only and uses no network.
- **B. Not in this PR.** The Repository line says "Compared with your local `main`".

**Recommendation: B** (no gold-plating). A is a small follow-up only if dogfood shows a need.
