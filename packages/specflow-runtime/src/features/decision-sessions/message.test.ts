import { expect, it } from 'vitest';

import { renderApprovals } from '../agent-execution';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { decisionMessage } from './message';

it('says in which form the commands it asks for run without the owner', () => {
  const note = { id: 'note-1', title: 'Which queue?' } as AgentNoteEntry['note'];
  const message = decisionMessage('spec-1', note, { eventId: 'decision-1', instruction: 'Use A.' });

  expect(message).toContain('--content-file');
  // A relative path of a file asks the owner without this `cd`, which would stop automation.
  expect(message).toContain('optionally after `cd <absolute path of this worktree');
  expect(message).toContain(renderApprovals().join('\n'));
});
