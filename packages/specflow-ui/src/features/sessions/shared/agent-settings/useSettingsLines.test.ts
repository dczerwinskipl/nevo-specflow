import { describe, expect, it } from 'vitest';
import { settingsLines } from './useSettingsLines';

const settings = [
  { label: 50, value: 130, menu: true },
  { label: 50, value: 50, menu: true },
  { label: 80, value: 30, menu: false },
];
// 390 of words, two arrows (44) and two gaps (40).
const needed = 474;

describe('settingsLines', () => {
  it('keeps every setting on one line while all of them fit', () => {
    expect(settingsLines(needed, settings).stacked).toBe(false);
  });

  it('gives each setting its own line, values at one edge, as soon as one does not fit', () => {
    expect(settingsLines(needed - 1, settings)).toEqual({ stacked: true, labelWidth: 80 });
  });
});
