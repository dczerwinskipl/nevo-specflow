// `GET /api/workspaces/:workspaceId/docs/search`: the search result of `nevo-specflow docs search
// --json` in the workspace envelope, with paths relative to `docs.root`.

import { Type, type Static } from 'typebox';

import { WorkspaceIdSchema } from '../../identifiers';
import { DocsSearchHitSchema, DocsSearchReasonSchema } from '../search-result';
import { CorpusRevisionSchema, WorkspaceDocsSkippedSchema } from './shared';

/** A search hit; its `file` is relative to `docs.root` (the CLI's is relative to the checkout). */
export const WorkspaceDocsSearchHitSchema = Type.Object(
  {
    ...DocsSearchHitSchema.properties,
    file: Type.String({
      minLength: 1,
      description:
        'Workspace search hit file path relative to docs.root, not to the checkout as in the CLI.',
    }),
  },
  { additionalProperties: false },
);
export type WorkspaceDocsSearchHit = Static<typeof WorkspaceDocsSearchHitSchema>;

/** The Runtime's background refresh of this workspace's index, once it embeds. */
export const WorkspaceDocsIndexProgressSchema = Type.Object(
  {
    embedded: Type.Integer({ minimum: 0 }),
    total: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type WorkspaceDocsIndexProgress = Static<typeof WorkspaceDocsIndexProgressSchema>;

const envelope = {
  workspaceId: WorkspaceIdSchema,
  corpusRevision: CorpusRevisionSchema,
  results: Type.Array(WorkspaceDocsSearchHitSchema),
  /**
   * Proposals the same query would have returned with
   * `includeProposals=true` and the same `limit` (and the same effective relevance
   * floor, configured or built-in); `0` when they were included.
   */
  proposalsLeftOut: Type.Integer({
    minimum: 0,
    description:
      'Number of proposal results left out under the same limit and relevance cutoff; zero when includeProposals=true.',
  }),
  indexProgress: Type.Optional(WorkspaceDocsIndexProgressSchema),
  skipped: WorkspaceDocsSkippedSchema,
};

/**
 * Ranked documents, best first, with the mode that produced them and, when lexical, why; fewer than
 * `limit`, or none, when nothing else matches (or passes a configured relevance cutoff). Search
 * `line`s count in the file (frontmatter included), unlike an article's section lines.
 */
export const WorkspaceDocsSearchSchema = Type.Union([
  Type.Object({ mode: Type.Literal('hybrid'), ...envelope }, { additionalProperties: false }),
  Type.Object(
    { mode: Type.Literal('lexical'), reason: DocsSearchReasonSchema, ...envelope },
    { additionalProperties: false },
  ),
]);
export type WorkspaceDocsSearch = Static<typeof WorkspaceDocsSearchSchema>;

/**
 * The longest the Runtime takes to answer a search, in milliseconds, once it runs: a read-time
 * refresh that would take longer is aborted and the search answers lexically with `index-building`
 * while a background refresh embeds the rest. A client waits longer than this (with a margin for
 * the corpus load, the transport and a busy event loop) before it treats the search as failed.
 */
export const DOCS_SEARCH_ANSWER_BUDGET_MS = 7_000;
