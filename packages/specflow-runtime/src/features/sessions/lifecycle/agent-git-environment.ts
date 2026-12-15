/**
 * The Git configuration every Git process of a write Turn's agent inherits, as environment
 * (`GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>`, `GIT_CONFIG_VALUE_<n>`, Git 2.31+): for that process
 * tree only, never written to a repository's config. Agents of different Specifications share one
 * repository (ADR 0028); without it the automatic housekeeping their `git commit` triggers
 * (`gc --auto`: `pack-refs`, prune) and background maintenance would rewrite the shared
 * `packed-refs` and object store under another checkout's Engine operation.
 */
export const AGENT_GIT_ENVIRONMENT: Readonly<Record<string, string>> = Object.freeze({
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'gc.auto',
  GIT_CONFIG_VALUE_0: '0',
  GIT_CONFIG_KEY_1: 'maintenance.auto',
  GIT_CONFIG_VALUE_1: 'false',
});
