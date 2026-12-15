import { fileURLToPath } from 'node:url';

import {
  DEFAULT_DOCS_SETTINGS,
  openDocsIndex,
  openDocsSearch,
  openFileSystemCorpus,
  searchDocumentation,
} from '@nevo/specflow-docs';
import { describe, expect, it } from 'vitest';

// Repository corpus contract: exercise the actual owners split in #220. Product-package tests
// keep using isolated fixtures; this repository-specific check reads no workstation configuration.
const root = fileURLToPath(new URL('../../../', import.meta.url));
const corpus = openFileSystemCorpus(root, DEFAULT_DOCS_SETTINGS);
const search = openDocsSearch({
  corpus,
  index: openDocsIndex(root, corpus, {
    writable: false,
    reason: { code: 'semantic-disabled', message: 'Repository corpus regression is read-only.' },
  }),
  configuration: { docs: DEFAULT_DOCS_SETTINGS, embeddings: undefined },
  env: {},
});

describe('prefix retrieval after the P2 documentation split', () => {
  it.each([
    ['administra', 'engineering.shared.session-recovery', 'Administrative recovery'],
    [
      'blee',
      'design-system.implementation.react.component-feedback-and-content',
      'Accent block bleed',
    ],
  ])('retrieves the current owner of %s lexically', async (query, owner, heading) => {
    const result = await searchDocumentation(search, {
      query,
      limit: 10,
      includeProposals: false,
      snippets: true,
      refresh: false,
    });

    expect(result.mode).toBe('lexical');
    const hit = result.results.find((entry) => entry.id === owner);
    expect(hit).toMatchObject({ status: 'current', wordMatch: true });
    expect(hit!.sections.some((section) => section.headingPath.includes(heading))).toBe(true);
    expect(result.results.every((entry) => !entry.file.startsWith('docs/ideas/'))).toBe(true);
  });
});
