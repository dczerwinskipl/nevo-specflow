---
id: spec.converge-demo-and-project-http-apis
type: change
title: "Converge demo and project HTTP APIs"
status: draft
change: converge-demo-and-project-http-apis
---

# Converge demo and project HTTP APIs

## Context

## Goal

<!-- Initial goal captured when this specification was created; refine or rewrite it freely. -->

Remove the duplicate `/api/demo/**` product transport (GitHub issue #202): project and in-memory demo modes use the same public Runtime HTTP routes, TypeBox schemas, response codes and UI clients; mode-specific storage, provider and Git capabilities stay behind Runtime adapters. Retire docs/reference/api/specification-creation-demo.md once migrated.

## Non-goals

## Constraints

## Affected Areas

## Acceptance Criteria & Verification
