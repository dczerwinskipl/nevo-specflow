import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSessionCursors } from './cursors';

afterEach(() => {
  vi.useRealTimers();
});

const filter = { specId: 'S', archived: 'exclude' } as const;

describe('Session list cursors', () => {
  it('continue after the signed row of the same filter only', () => {
    const cursors = createSessionCursors('generation', 'project', randomBytes(32));
    const token = cursors.listCursor(filter, 'created', { createdSeq: 42 });
    expect(cursors.listBoundary(token, filter, 'created')).toEqual({ createdSeq: 42 });
    // Filter keys in another order are the same selection.
    expect(cursors.listBoundary(token, { archived: 'exclude', specId: 'S' }, 'created')).toEqual({
      createdSeq: 42,
    });
    expect(() =>
      cursors.listBoundary(token, { ...filter, archived: 'include' }, 'created'),
    ).toThrow(expect.objectContaining({ code: 'SESSION_CURSOR_INVALID' }));
    expect(() =>
      createSessionCursors('other-generation', 'project', randomBytes(32)).listBoundary(
        token,
        filter,
        'created',
      ),
    ).toThrow(expect.objectContaining({ code: 'SESSION_CURSOR_INVALID' }));
  });

  it('bind the order and carry the activity position of the activity order', () => {
    const cursors = createSessionCursors('generation', 'project', randomBytes(32));
    const position = { createdSeq: 5, activityAt: '2026-12-11T10:00:00.000Z' };
    const activity = cursors.listCursor(filter, 'activity', position);
    expect(cursors.listBoundary(activity, filter, 'activity')).toEqual(position);
    // A cursor of one order never continues the other.
    expect(() => cursors.listBoundary(activity, filter, 'created')).toThrow(
      expect.objectContaining({ code: 'SESSION_CURSOR_INVALID' }),
    );
    const created = cursors.listCursor(filter, 'created', position);
    expect(() => cursors.listBoundary(created, filter, 'activity')).toThrow(
      expect.objectContaining({ code: 'SESSION_CURSOR_INVALID' }),
    );
  });

  it('expire after a day', () => {
    vi.useFakeTimers();
    const cursors = createSessionCursors('generation', 'project', randomBytes(32));
    const token = cursors.listCursor(filter, 'created', { createdSeq: 7 });
    vi.advanceTimersByTime(86400001);
    expect(() => cursors.listBoundary(token, filter, 'created')).toThrow(
      expect.objectContaining({ code: 'SESSION_CURSOR_EXPIRED' }),
    );
  });

  it('never read a history token as a list cursor or the reverse', () => {
    const cursors = createSessionCursors('generation', 'project', randomBytes(32));
    const history = cursors.cursor('session', 'actor', 'history', 3);
    expect(cursors.boundary(history, 'session', 'actor', 'history')).toBe(3);
    expect(() => cursors.listBoundary(history, filter, 'created')).toThrow(
      expect.objectContaining({ code: 'SESSION_CURSOR_INVALID' }),
    );
    expect(() =>
      cursors.boundary(cursors.listCursor(filter, 'created', { createdSeq: 3 }), '', '', 'history'),
    ).toThrow(expect.objectContaining({ code: 'SESSION_CURSOR_INVALID' }));
  });
});
