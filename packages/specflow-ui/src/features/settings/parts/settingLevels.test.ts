import { describe, expect, it } from 'vitest';
import { settingLevels } from './settingLevels';

const states = (setting: Parameters<typeof settingLevels<number>>[0]) =>
  settingLevels(setting).map(({ state, value }) => (value === undefined ? state : [state, value]));

describe('the levels of a setting', () => {
  it('has all three, whichever is in use', () => {
    expect(states({ value: 3, source: 'local', projectValue: 2, defaultValue: 1 })).toEqual([
      ['used', 3],
      ['overridden', 2],
      ['overridden', 1],
    ]);
    expect(states({ value: 2, source: 'project', defaultValue: 1 })).toEqual([
      'none',
      ['used', 2],
      ['overridden', 1],
    ]);
    expect(states({ value: 1, source: 'default' })).toEqual(['none', 'none', ['used', 1]]);
  });

  it('keeps a replaced value that equals the one in use', () => {
    expect(states({ value: 2, source: 'local', projectValue: 2 })).toEqual([
      ['used', 2],
      ['overridden', 2],
      'none',
    ]);
  });

  it('tells a refused project value from none', () => {
    expect(states({ value: 3, source: 'local', projectRefused: true })).toEqual([
      ['used', 3],
      'refused',
      'none',
    ]);
  });

  it('has nothing in use while nothing is set', () => {
    expect(states({ source: 'unset' })).toEqual(['none', 'none', 'none']);
  });
});
