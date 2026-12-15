---
id: engineering.repository.documentation-maintenance
type: engineering
title: Maintaining documentation
status: current
read_when:
  - substantially changing, extending or restructuring a current document
  - reviewing a pull request that changes current documentation
  - deciding whether a long document should be shortened or split
summary: >
  Documentation is maintained continuously, in the pull request that changes it: a substantial
  change to a current document includes a keep/shorten/split judgement, a check that the contract
  still matches the code, resolvable links, retrieval metadata that still fits, and no duplicated
  rules. Reviewers do not audit untouched documents, but flag ones the change makes inconsistent.
  There is no separate periodic audit.
related:
  - adr.0007-documentation-architecture-and-taxonomy
  - architecture.principles.normative-language
  - engineering.repository.pull-requests
---

# Maintaining documentation

Current documents are maintained in the pull request that changes them. There is no separate,
repository-wide audit to catch up on; a document's quality is judged when someone changes it.

## When a pull request substantially changes a current document

A substantial change adds, removes or rewrites a rule, a contract, a section or a large part of a
document. Typo fixes, link updates and renames are not substantial. For a substantial change, the
author checks the changed document and records the outcome under **Documentation impact** in the
pull request:

1. **Keep, shorten or split.** Decide whether the document still has one responsibility and can be
   read for the questions in its `read_when`. Size alone is not a defect. Split when a reader looking
   for one rule has to read unrelated rules, and shorten when the document repeats history, review
   chronology or rules that live elsewhere. Keep the stable ID for the concept that stays; do not
   leave empty redirect documents.
2. **Contract still current.** The changed rules match the code, tests and generated references they
   describe. Do not restate TypeBox schemas or the generated OpenAPI. Do not drop a safety invariant,
   refusal, crash window or precondition while moving text; move it to its owner instead.
3. **Links.** Links, heading fragments and `related` IDs resolve. `pnpm docs:check` verifies this.
4. **Retrieval.** `summary` and `read_when` still describe what the document now answers, so
   `docs:find` and `docs:search` route readers to it.
5. **No duplication.** Each rule has one authoritative home
   ([ADR 0007](../../architecture/decisions/0007-documentation-architecture-and-taxonomy.md)).
   Link to the owner instead of copying a requirement, and keep history out of current documents.

A reviewer checks the same points for the documents the pull request changes. The reviewer does not
audit documentation the pull request leaves untouched. An exception is a document that the changes
in this pull request make inconsistent, for example one that still states a rule this pull request
changed. That inconsistency is a finding of this pull request, and is fixed in it.

## Defects in documents nobody is changing

A concrete documentation defect found along the way that affects work (a wrong contract, a missing
rule agents rely on, a document retrieval keeps missing) is recorded with its evidence. Add it to
the existing issue that owns the affected area. Open a separate issue only when no such issue
exists and the defect justifies one. Size or style alone is not a defect.
