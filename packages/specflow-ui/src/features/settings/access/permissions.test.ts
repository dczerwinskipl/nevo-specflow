import { describe, expect, it } from 'vitest';
import { repositorySettings } from '../settings.stories-support';
import { rolePermissions } from './permissions';

describe('permissions of the roles', () => {
  it('says of each role only what it adds to the one before it', () => {
    const [viewer, developer, admin] = rolePermissions(repositorySettings.roles);

    expect(viewer?.extends).toBeUndefined();
    expect(developer?.extends).toBe('viewer');
    expect(admin?.extends).toBe('developer');
    expect(admin?.groups.flatMap(({ items }) => items)).toEqual([
      'settings.permissions.merge',
      'settings.permissions.limits',
      'settings.permissions.closeWorkspaces',
      'settings.permissions.settings',
    ]);
  });

  it('has words for every capability of the shipped roles, and shows a new one by its id', () => {
    const roles = rolePermissions(repositorySettings.roles);
    expect(roles.flatMap(({ other }) => other)).toEqual([]);

    const [role] = rolePermissions([{ id: 'auditor', capabilities: ['audit.view'] }]);
    expect(role).toMatchObject({ groups: [], other: ['audit.view'] });
  });

  it('lists everything of a role that lacks something the one before it has', () => {
    const [, second] = rolePermissions([
      { id: 'a', capabilities: ['docs.view', 'spec.view'] },
      { id: 'b', capabilities: ['spec.view'] },
    ]);
    expect(second?.extends).toBeUndefined();
    expect(second?.groups).toHaveLength(1);
  });
});
