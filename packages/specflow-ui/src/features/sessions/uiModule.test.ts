import { describe, expect, it } from 'vitest';
import { createSpecificationWorkspaceFixture } from '../../../test-support/specs/workspace/fixtures';
import { OVERVIEW_SESSIONS, overviewSessions } from './uiModule';

describe('Overview Sessions', () => {
  it('lists the newest four in the read order and never a Session that waits for the person', () => {
    const data = createSpecificationWorkspaceFixture('working');
    // The fixture's `review` Session waits for the person: it is a Needs you item.
    const ids = overviewSessions(data).map((session) => session.id);
    const expected = data.sessions
      .map((session) => session.id)
      .filter((id) => id !== 'review')
      .slice(0, OVERVIEW_SESSIONS);

    expect(OVERVIEW_SESSIONS).toBe(4);
    expect(ids).toEqual(expected);
    expect(ids).not.toContain('review');
  });
});
