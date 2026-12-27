import type { GitHostingSettings, Setting } from '@nevo/specflow-contracts/settings';

const byDefault = <T>(value: T): Setting<T> => ({ value, source: 'default' });
const project = <T>(value: T, defaultValue?: T): Setting<T> => ({
  value,
  source: 'project',
  ...(defaultValue === undefined ? {} : { defaultValue }),
});
const unset = { source: 'unset' } as const;

const github = {
  status: 'ready',
  provider: byDefault('github'),
  providerName: 'GitHub',
  host: byDefault('github.com'),
} satisfies GitHostingSettings;

const cli = {
  kind: 'program',
  name: 'GitHub CLI',
  command: 'gh auth login --hostname github.com',
} as const;

const ownServer = (present: boolean): GitHostingSettings => ({
  status: 'ready',
  provider: project('github'),
  providerName: 'GitHub',
  host: project('git.example.com', 'ssh.git.example.com'),
  signIn: {
    kind: 'variable',
    variable: { value: 'COMPANY_GITHUB_TOKEN', source: 'local' },
    present,
  },
});

/** The Git host as `GET /api/settings` tells it, in every state it can be in. */
export const hostingStates = {
  'signed-in': { ...github, signIn: { ...cli, signedIn: true } },
  'signed-out': { ...github, signIn: { ...cli, signedIn: false } },
  'variable-set': ownServer(true),
  'variable-missing': ownServer(false),
  unknown: { status: 'unknown-host', provider: unset, host: byDefault('git.example.com') },
  unsupported: {
    status: 'unsupported',
    provider: byDefault('gitlab'),
    providerName: 'GitLab',
    host: byDefault('gitlab.com'),
  },
  off: {
    status: 'switched-off',
    provider: project('none', 'github'),
    host: byDefault('github.com'),
  },
  'no-remote': { status: 'no-remote', provider: unset, host: unset },
} satisfies Record<string, GitHostingSettings>;
export type HostingState = keyof typeof hostingStates;
