import { describe, expect, it } from 'vitest';
import { placeAddress, placeOfAddress, settingsPageOf } from './settingsPages';

describe('the place a file of Settings was opened from', () => {
  it.each([{ page: 'execution-rules' }, { page: 'agent-roles', item: 'reviewer' }] as const)(
    'is read back from the address: %o',
    (place) => {
      expect(placeOfAddress(placeAddress(place))).toEqual(place);
    },
  );

  it.each([undefined, 7, '', 'billing', 'general/item', '/agent-roles', 'agent-roles/'])(
    'is not %s',
    (address) => {
      expect(placeOfAddress(address)).toBeUndefined();
    },
  );

  it('keeps its page selected while the file is open', () => {
    const pageOf = (pathname: string, search = {}) => settingsPageOf({ pathname, search });

    expect(pageOf('/settings/files/docs/git/a.md', { from: 'agent-roles/reviewer' })).toBe(
      'agent-roles',
    );
    expect(pageOf('/settings/files/docs/git/a.md')).toBeUndefined();
    expect(pageOf('/settings/agent-roles/reviewer')).toBe('agent-roles');
  });
});
