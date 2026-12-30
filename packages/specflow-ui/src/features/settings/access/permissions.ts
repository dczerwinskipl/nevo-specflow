import type { ParseKeys } from 'i18next';
import type { UserRole } from '@nevo/specflow-contracts/settings';

interface Permission {
  readonly label: ParseKeys;
  /** The capabilities it stands for; a role has it when it has one of them. */
  readonly capabilities: readonly string[];
}

/** What the capabilities of the Runtime mean to a person, by the area of the product. */
const groups: readonly { readonly label: ParseKeys; readonly items: readonly Permission[] }[] = [
  {
    label: 'settings.permissions.specifications',
    items: [
      { label: 'settings.permissions.view', capabilities: ['spec.view'] },
      { label: 'settings.permissions.createAndEdit', capabilities: ['spec.create', 'spec.manage'] },
      { label: 'settings.permissions.updateBranch', capabilities: ['spec.update-branch'] },
      { label: 'settings.permissions.pushBranch', capabilities: ['spec.push-branch'] },
      {
        label: 'settings.permissions.mergePullRequest',
        capabilities: ['spec.merge-change-request'],
      },
      {
        label: 'settings.permissions.close',
        capabilities: ['spec.close-specification', 'spec.close-worktree'],
      },
      { label: 'settings.permissions.merge', capabilities: ['project-git.integrate'] },
    ],
  },
  {
    label: 'settings.permissions.sessions',
    items: [
      { label: 'settings.permissions.view', capabilities: ['session.view'] },
      {
        label: 'settings.permissions.startAndSteer',
        capabilities: ['session.create', 'session.manage', 'spec.start-session'],
      },
      { label: 'settings.permissions.changeFiles', capabilities: ['session.execute-write'] },
      { label: 'settings.permissions.delete', capabilities: ['session.delete'] },
      { label: 'settings.permissions.limits', capabilities: ['session.view-provider-limits'] },
    ],
  },
  {
    label: 'settings.permissions.project',
    items: [
      { label: 'settings.permissions.documentation', capabilities: ['docs.view'] },
      { label: 'settings.permissions.workspaces', capabilities: ['workspace.view'] },
      { label: 'settings.permissions.repository', capabilities: ['repository.view'] },
      { label: 'settings.permissions.worktree', capabilities: ['repository.view-worktree'] },
      { label: 'settings.permissions.fetch', capabilities: ['repository.fetch'] },
      {
        label: 'settings.permissions.closeWorkspaces',
        capabilities: ['project-git.close-workspace'],
      },
      {
        label: 'settings.permissions.settings',
        capabilities: ['settings.view', 'settings.manage'],
      },
    ],
  },
];

const known = new Set(groups.flatMap((group) => group.items.flatMap((item) => item.capabilities)));

export interface RolePermissions {
  readonly id: string;
  /** The role before it, when this one has everything that one has: only the rest is listed. */
  readonly extends?: string;
  readonly groups: readonly { readonly label: ParseKeys; readonly items: readonly ParseKeys[] }[];
  /** Capabilities this version of the screen has no words for, by their id. */
  readonly other: readonly string[];
}

/** Each role with what it adds to the one before it, so nobody compares columns of ticks. */
export function rolePermissions(roles: readonly UserRole[]): readonly RolePermissions[] {
  return roles.map((role, index) => {
    const before = roles[index - 1];
    const base =
      before?.capabilities.every((capability) => role.capabilities.includes(capability)) === true
        ? before
        : undefined;
    const has = (of: UserRole | undefined, permission: Permission) =>
      permission.capabilities.some((capability) => of?.capabilities.includes(capability));

    return {
      id: role.id,
      ...(base ? { extends: base.id } : {}),
      groups: groups.flatMap((group) => {
        const items = group.items
          .filter((permission) => has(role, permission) && !has(base, permission))
          .map((permission) => permission.label);

        return items.length > 0 ? [{ label: group.label, items }] : [];
      }),
      other: role.capabilities.filter(
        (capability) => !known.has(capability) && !base?.capabilities.includes(capability),
      ),
    };
  });
}
