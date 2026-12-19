import { describe, expect, it } from 'vitest';

import { workModeFor } from './work-mode';

describe('the work mode of a fresh agent Session', () => {
  const mode = (modeId: string, extra: object = {}) => ({
    modeId,
    title: modeId === 'auto' ? 'Auto' : 'Accept edits',
    nativeMode: modeId,
    mode: 'workspace-write' as const,
    readiness: 'ready' as const,
    ...extra,
  });

  it('prefers the provider default, then auto when supported, then accept edits', () => {
    const provider = {
      providerModes: [mode('acceptEdits'), mode('auto', { modelIds: ['opus', 'sonnet'] })],
    };
    expect(workModeFor(provider, 'opus')).toEqual({
      providerModeId: 'auto',
      title: 'Auto',
      mode: 'workspace-write',
    });
    expect(workModeFor(provider, 'haiku')).toEqual({
      providerModeId: 'acceptEdits',
      title: 'Accept edits',
      mode: 'workspace-write',
    });
  });

  it('uses Claude Auto as the product default when compatible and falls back otherwise', () => {
    const provider = {
      defaultModeId: 'auto',
      providerModes: [mode('auto', { modelIds: ['opus'] }), mode('acceptEdits')],
    };
    expect(workModeFor(provider, 'opus')?.providerModeId).toBe('auto');
    expect(workModeFor(provider, 'haiku')?.providerModeId).toBe('acceptEdits');
  });

  it('respects an explicitly configured unrestricted provider default', () => {
    expect(
      workModeFor(
        {
          defaultModeId: 'unrestricted',
          providerModes: [{ ...mode('unrestricted'), mode: 'unrestricted' }, mode('acceptEdits')],
        },
        'opus',
      ),
    ).toEqual({ providerModeId: 'unrestricted', title: 'Accept edits', mode: 'unrestricted' });
  });

  it('never picks an auto mode that is not ready or not authorized', () => {
    for (const extra of [{ readiness: 'unavailable' }, { authorized: false }]) {
      expect(
        workModeFor({ providerModes: [mode('auto', extra), mode('acceptEdits')] }, 'opus'),
      ).toMatchObject({ providerModeId: 'acceptEdits' });
    }

    expect(workModeFor({}, 'opus')).toBeUndefined();
  });
});
