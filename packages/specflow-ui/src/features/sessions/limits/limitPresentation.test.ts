import { describe, expect, it } from 'vitest';
import { formatResetTime } from './limitPresentation';

// Saturday, 5 December 2026, 12:00 local time.
const now = new Date(2026, 11, 5, 12, 0).getTime();
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();

describe('formatResetTime', () => {
  it('says only the time today and the weekday later this week', () => {
    expect(formatResetTime(at(5, 14, 30), 'pl', now)).toBe('14:30');
    expect(formatResetTime(at(7, 9), 'pl', now)).toBe('Pon. 09:00');
  });

  it("names the date six or more days ahead or on today's weekday", () => {
    expect(formatResetTime(at(11, 9), 'pl', now)).toMatch(/^Pt\.?,? 11\.12(\.)? 09:00$/);
    expect(formatResetTime(at(12, 9), 'pl', now)).toMatch(/^Sob\.?,? 12\.12(\.)? 09:00$/);
  });
});
