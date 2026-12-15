import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../i18n';
import { limitResetText } from './limitStop';

// Local times, so the phrases do not depend on the machine's time zone. Monday 14 December 2026.
const now = new Date(2026, 11, 14, 10, 0).getTime();
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();

describe('limitResetText', () => {
  it('says today, tomorrow, a weekday within the week, else the date', () => {
    const en = createSpecFlowI18n('en').t;
    const pl = createSpecFlowI18n('pl').t;

    expect(limitResetText(pl, at(14, 14, 20), 'pl', now)).toBe('Limit odnowi się o 14:20.');
    expect(limitResetText(pl, at(15, 10), 'pl', now)).toBe('Limit odnowi się jutro o 10:00.');
    expect(limitResetText(pl, at(16, 10), 'pl', now)).toBe('Limit odnowi się w środę o 10:00.');
    expect(limitResetText(pl, at(22, 10), 'pl', now)).toBe('Limit odnowi się 22 grudnia o 10:00.');

    expect(limitResetText(en, at(14, 14, 20), 'en', now)).toMatch(/^Limit resets at 2:20\sPM\.$/);
    expect(limitResetText(en, at(15, 10), 'en', now)).toMatch(
      /^Limit resets tomorrow at 10:00\sAM\.$/,
    );
    expect(limitResetText(en, at(16, 10), 'en', now)).toMatch(
      /^Limit resets on Wednesday at 10:00\sAM\.$/,
    );
  });
  it('says nothing for a reset that is not ahead or not known', () => {
    const t = createSpecFlowI18n('en').t;
    expect(limitResetText(t, at(14, 9), 'en', now)).toBeUndefined();
    expect(limitResetText(t, undefined, 'en', now)).toBeUndefined();
  });
});
