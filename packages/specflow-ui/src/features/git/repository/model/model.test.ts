import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../../i18n';
import { translateMessage } from '../../../../i18n/message';
import { filesOf, gitOf, previewOf, readsOf, remoteOf, statusOf } from '../reads.stories-support';
import { pageActions } from './actions';
import { modelOf, type RepositoryReads } from './model';

const pl = createSpecFlowI18n('pl');
const FILES = filesOf('src/a.ts');
/** The merge of an update, as the checkout's own state says it. */
const OWN = gitOf({
  files: FILES,
  operation: { kind: 'merge', startedBy: 'specflow' },
  waits: { commit: 'git-operation-in-progress' },
});
const IN_GIT = {
  kind: 'git-operation-in-progress',
  summary: 'A merge is in progress.',
  reason: '-',
  remedy: '-',
} as const;

function seen(overrides: Partial<RepositoryReads>) {
  const reads = readsOf(overrides);
  const model = modelOf(reads);
  const { cause } = pageActions(model, reads);

  return {
    files: model.files.length,
    held: model.held.length,
    cause: cause && translateMessage(pl.t, cause.text, 'pl'),
  };
}

/* The checkout, the update and the remote are three reads, and any of them can answer last. */
describe('an update whose reads answer one after the other', () => {
  it('does not ask for a commit of what the update merged before its own read says so', () => {
    expect(seen({ git: OWN })).toEqual({
      files: 0,
      held: 1,
      cause: 'Trwa inna operacja SpecFlow.',
    });
  });

  it('does not send a merge of SpecFlow to Git when a read of before still names one there', () => {
    const { cause } = seen({
      git: OWN,
      remote: remoteOf({ blockers: [IN_GIT] }),
      status: statusOf(previewOf({ behind: 3, blockers: [IN_GIT] })),
    });

    expect(cause).toContain('Trwa inna operacja SpecFlow.');
    expect(cause).not.toContain('w Gicie');
  });

  it('sends a merge that somebody started in Git there', () => {
    const git = gitOf({ ...OWN, operation: { kind: 'merge', startedBy: 'git' } });

    expect(seen({ git })).toMatchObject({ files: 1, held: 0 });
    expect(seen({ git }).cause).toContain('w Gicie');
  });
});

it('names the branch the checkout is on, not the one a read of before was about', () => {
  expect(modelOf(readsOf({ git: gitOf({ branch: 'feature/other' }) })).branch).toBe(
    'feature/other',
  );
});
