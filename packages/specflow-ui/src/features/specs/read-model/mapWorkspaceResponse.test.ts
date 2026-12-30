import { describe, expect, it } from 'vitest';
import { appI18n } from '../../../i18n';
import { createWorkspaceIntegrationApi } from '../../../../test-support/specs/workspace/api';
import { mapWorkspaceResponse } from './mapWorkspaceResponse';
import { taskStatusLabel } from '../../tasks/status';

describe('Workspace response mapping', () => {
  it('stores semantic statuses independently of locale and translates on rendering', async () => {
    const dto = await createWorkspaceIntegrationApi().getSpecificationWorkspace('api-integration');
    const mapped = mapWorkspaceResponse(dto);
    const task = mapped.taskGroups[0]?.tasks[0];
    if (!task) {
      throw new Error('Expected integration task');
    }

    expect(task.statusCode).toBe('in_progress');

    await appI18n.changeLanguage('en');
    expect(taskStatusLabel(task, appI18n.t)).toBe('In progress');
    await appI18n.changeLanguage('pl');
    expect(taskStatusLabel(task, appI18n.t)).toBe('W trakcie');
    // Locale changes must not mutate a cached presentation projection.
    expect(mapped.taskGroups[0]?.tasks[0]).toBe(task);
    expect(mapped.id).toBe('api-integration');
  });

  it('carries the startSession action, the section bound and the untitled label', async () => {
    const dto = await createWorkspaceIntegrationApi().getSpecificationWorkspace('api-integration');
    await appI18n.changeLanguage('pl');
    const mapped = mapWorkspaceResponse({
      ...dto,
      sections: {
        ...dto.sections,
        sessions: {
          state: 'available',
          data: {
            items: [
              {
                id: 's1',
                taskIds: [],
                status: 'quiet',
                providerId: 'claude',
                updatedAt: '2026-11-08T10:00:00.000Z',
                lastActivityAt: '2026-11-08T10:00:00.000Z',
              },
              {
                id: 's2',
                title: 'Plan',
                taskIds: ['T1', 'T2'],
                status: 'authenticationRequired',
                providerId: 'claude',
                providerTitle: 'Claude',
                modelId: 'claude-opus-4-1',
                modelTitle: 'Opus 4.1',
                // Renamed after its last Turn: the update is newer than the activity.
                updatedAt: '2026-11-08T11:00:00.000Z',
                lastActivityAt: '2026-11-08T10:30:00.000Z',
              },
            ],
            hasMore: true,
            attention: [],
          },
        },
      },
      actions: {
        ...dto.actions,
        startSession: { available: true, path: '/api/demo/specs/api-integration/sessions' },
      },
    });

    expect(mapped.startSession).toEqual({
      available: true,
      path: '/api/demo/specs/api-integration/sessions',
    });
    expect(mapped.sessionsHasMore).toBe(true);
    expect(mapped.sessions[0]?.title).toBe('Sesja bez nazwy');
    // The agent, the update and the activity time (the row's age) reach Continue session; a
    // sign-in is no activity.
    expect(mapped.sessions[1]).toMatchObject({
      navigationStatus: 'authenticationRequired',
      taskCount: 2,
      updatedAt: '2026-11-08T11:00:00.000Z',
      lastActivityAt: '2026-11-08T10:30:00.000Z',
      providerId: 'claude',
      providerTitle: 'Claude',
      modelId: 'claude-opus-4-1',
      modelTitle: 'Opus 4.1',
    });
    expect(mapped.sessions[1]?.activityCode).toBeUndefined();
  });

  it('keeps when it was closed, and the pull request with its archive', async () => {
    const dto = await createWorkspaceIntegrationApi().getSpecificationWorkspace('api-integration');
    const closed = {
      closedAt: '2026-12-30T21:14:00.000Z',
      archiveChangeRequest: { number: 83, url: 'https://example.test/pull/83' },
    };

    expect(mapWorkspaceResponse({ ...dto, ...closed })).toMatchObject(closed);
    expect(mapWorkspaceResponse(dto)).not.toHaveProperty('closedAt');
  });

  it('does not infer Git absence or zero documents when projections are temporarily unavailable', async () => {
    const dto = await createWorkspaceIntegrationApi().getSpecificationWorkspace('api-integration');
    const mapped = mapWorkspaceResponse({
      ...dto,
      sections: {
        ...dto.sections,
        repository: { state: 'unavailable', reason: 'source_unavailable' },
        documents: { state: 'unavailable', reason: 'source_unavailable' },
      },
    });
    expect(mapped.hasCheckout).toBeUndefined();
    expect(mapped.sectionAvailability?.repository).toBe('unavailable');
    expect(mapped.sectionAvailability?.documents).toBe('unavailable');
    expect(mapped.documents).toEqual([]);
  });

  it('hides Git navigation only when capability is explicitly unsupported, not on transient errors', async () => {
    const dto = await createWorkspaceIntegrationApi().getSpecificationWorkspace('api-integration');
    expect(mapWorkspaceResponse(dto).hasCheckout).toBe(false);

    const unavailable = mapWorkspaceResponse({
      ...dto,
      sections: {
        ...dto.sections,
        repository: { state: 'unavailable', reason: 'source_unavailable' },
      },
    });
    expect(unavailable.hasCheckout).toBeUndefined();
  });

  it('makes the Repository a destination from a registered checkout while the repository section is not implemented', async () => {
    const dto = await createWorkspaceIntegrationApi().getSpecificationWorkspace('api-integration');
    const notProjected = {
      ...dto,
      sections: {
        ...dto.sections,
        repository: { state: 'unavailable' as const, reason: 'not_implemented' as const },
      },
    };
    const checkout = {
      kind: 'linked' as const,
      createdBranch: 'spec/nevo-2',
      integrationBranch: { branch: 'develop', source: 'configured' as const },
    };
    const mapped = mapWorkspaceResponse({ ...notProjected, checkout });
    expect(mapped.hasCheckout).toBe(true);
    expect(mapped.checkout).toEqual(checkout);
    // Not a repository projection: nothing claims the current branch.
    expect(mapped.repoContext).toBeUndefined();

    // Git off: no checkout, no Repository.
    const off = mapWorkspaceResponse(notProjected);
    expect(off.hasCheckout).toBe(false);
    expect(off).not.toHaveProperty('checkout');
  });

  it('retains explicit forbidden availability instead of treating it as an unknown Git state', async () => {
    const dto = await createWorkspaceIntegrationApi().getSpecificationWorkspace('api-integration');
    const mapped = mapWorkspaceResponse({
      ...dto,
      sections: {
        ...dto.sections,
        repository: { state: 'forbidden' },
      },
    });
    expect(mapped.hasCheckout).toBe(false);
    expect(mapped.sectionAvailability?.repository).toBe('forbidden');
  });
});
