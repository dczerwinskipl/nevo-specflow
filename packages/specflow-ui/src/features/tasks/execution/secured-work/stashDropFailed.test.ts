import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../../i18n';
import { StashDropFailed, stashDropFailedText } from './stashDropFailed';

describe('stashDropFailedText', () => {
  it('says the delete failed, why, and where the stash still is', () => {
    const { t } = createSpecFlowI18n('en');

    expect(stashDropFailedText(t, new StashDropFailed(new Error('offline')))).toBe(
      "Couldn't delete the stashed changes: The workflow did not change. Try again. They are still listed under Stashed changes.",
    );
  });
});
