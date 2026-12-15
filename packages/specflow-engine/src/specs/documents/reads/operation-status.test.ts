import { describe, expect, it } from 'vitest';

import { buildJournal } from '../changes/test-support';
import { actionsOf } from './operation-status';

const NO = { available: false };
const TAKEOVER = { available: false, reason: 'operator-takeover' };

describe('the actions of an operation status', () => {
  it('offers retry and abandon for a failed commit, and no recover', () => {
    expect(actionsOf(buildJournal('commit-failed'), undefined)).toEqual({
      retry: { available: true },
      abandon: { available: true },
      recover: NO,
    });
  });

  it('offers recover only for a commit that needs recovery in the commit phase', () => {
    expect(actionsOf(buildJournal('recovery-required'), undefined)).toEqual({
      retry: NO,
      abandon: NO,
      recover: { available: true },
    });
  });

  it('names the operator takeover for an interrupted write, which recover refuses', () => {
    const writePhase = buildJournal('recovery-required', { recoveryPhase: 'write' });
    expect(actionsOf(writePhase, undefined).recover).toEqual(TAKEOVER);
    expect(actionsOf(buildJournal('files-writing'), { state: 'dead' }).recover).toEqual(TAKEOVER);
  });

  it('offers nothing while the writer runs or the commit waits', () => {
    expect(actionsOf(buildJournal('files-writing'), { state: 'alive' }).recover).toEqual(NO);
    expect(actionsOf(buildJournal('queued'), undefined).recover).toEqual(NO);
  });
});
