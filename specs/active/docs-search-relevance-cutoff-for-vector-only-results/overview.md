---
id: spec.docs-search-relevance-cutoff-for-vector-only-results
type: change
title: "Docs search relevance cutoff for vector-only results"
status: draft
change: docs-search-relevance-cutoff-for-vector-only-results
---

# Docs search relevance cutoff for vector-only results

## Context

## Goal

<!-- Initial goal captured when this specification was created; refine or rewrite it freely. -->

GitHub issue #156: hybrid documentation search has no relevance cutoff, so the vector side always fills the top 10 and a nonsense query such as `zzzqqq` returns 10 unrelated documents. Add a calibrated cutoff for vector-only hits so nonsense queries return no results in hybrid mode, real queries keep their useful results (compare the top 10 before and after on a fixed query set), proposalsLeftOut and counts follow the cutoff, and the #155 UI empty states become reachable. Calibrate on this repository's corpus; tests use small fixtures with fake embeddings.

## Non-goals

## Constraints

## Affected Areas

## Acceptance Criteria & Verification
