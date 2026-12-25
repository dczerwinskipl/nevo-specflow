import type { GitSettings, Setting, Settings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { Alert } from '@nevo/ui';
import { Lines } from '../parts/Chips';
import { PageIntro } from '../parts/PageIntro';
import { ScopeLabel } from '../parts/ScopeLabel';
import { Section } from '../parts/Section';
import { ConfigurationFiles } from '../parts/TechnicalDetails';
import { ValueRow } from '../parts/ValueRow';

type AvailableGit = Extract<GitSettings, { status: 'available' }>;

/** A branch the pattern gives; none when it has a part this page does not know. */
function exampleBranch(pattern: string | undefined): string | undefined {
  const example = pattern?.replaceAll('{key}', 'nevo-12').replaceAll('{slug}', 'settings');

  return example === undefined || example.includes('{') ? undefined : example;
}

/** With Git off, a setting that nobody set says nothing about the work. */
const applies = ({ enabled }: AvailableGit, { source }: Pick<Setting<unknown>, 'source'>) =>
  enabled.value === true || source === 'project' || source === 'local';

function Work({ git }: { git: AvailableGit }) {
  const { t } = useTranslation();
  const { enabled, branchPattern, baseRef, integrationTargetBranch, worktreesRoot } = git;
  const on = enabled.value === true;
  const shown = (setting: Setting<string>) => applies(git, setting);
  const example = exampleBranch(branchPattern.value);

  return (
    <Section title={t('settings.git.work')}>
      <ValueRow
        label={t('settings.git.place')}
        setting={enabled}
        show={(value) => t(value ? 'settings.git.ownWorktree' : 'settings.git.projectFolder')}
        help={t(on ? 'settings.git.ownWorktreeHelp' : 'settings.git.projectFolderHelp')}
        unset={t('settings.git.projectFolder')}
      />
      {shown(branchPattern) ? (
        <ValueRow
          label={t('settings.git.branchName')}
          setting={branchPattern}
          code
          help={example ? t('settings.git.branchExample', { branch: example }) : undefined}
        />
      ) : null}
      {shown(baseRef) ? (
        <ValueRow
          label={t('settings.git.startsFrom')}
          setting={baseRef}
          show={(ref) =>
            ref === 'HEAD' ? (
              t('settings.git.currentCommit')
            ) : (
              <span className="font-mono text-body-sm">{ref}</span>
            )
          }
        />
      ) : null}
      {shown(integrationTargetBranch) ? (
        <ValueRow
          label={t('settings.git.target')}
          setting={integrationTargetBranch}
          code
          unsetHelp={t('settings.git.targetUnset')}
        />
      ) : null}
      {shown(worktreesRoot) ? (
        <ValueRow
          label={t('settings.git.worktreesFolder')}
          setting={worktreesRoot}
          // With Git on, no worktree is created until the folder is corrected.
          problem={worktreesRoot.value === undefined ? (on ? 'error' : 'warning') : undefined}
          refused={t('settings.git.worktreesNotUsed')}
          unsetHelp={t('settings.git.worktreesRefused')}
          code
          scope="host"
        />
      ) : null}
    </Section>
  );
}

function Commits({ git }: { git: AvailableGit }) {
  const { t } = useTranslation();
  const { protectedBranches, allowedBranches, autoCommitDocuments } = git;
  const names = (branches: readonly string[]) =>
    branches.length > 0 ? (
      <span className="font-mono text-body-sm">
        <Lines items={branches} />
      </span>
    ) : (
      t('settings.value.none')
    );

  if (![protectedBranches, allowedBranches, autoCommitDocuments].some((of) => applies(git, of))) {
    return null;
  }

  return (
    <Section title={t('settings.git.commits')}>
      {applies(git, protectedBranches) ? (
        <ValueRow
          label={t('settings.git.protected')}
          setting={protectedBranches}
          show={names}
          unset={t('settings.value.none')}
          help={
            protectedBranches.value?.length
              ? t('settings.git.protectedHelp')
              : t('settings.git.protectedNone')
          }
        />
      ) : null}
      {applies(git, allowedBranches) ? (
        <ValueRow
          label={t('settings.git.allowed')}
          setting={allowedBranches}
          show={(branches) =>
            branches.length > 0 ? names(branches) : t('settings.git.allowedAny')
          }
          unset={t('settings.git.allowedAny')}
          help={allowedBranches.value?.length ? t('settings.git.allowedHelp') : undefined}
        />
      ) : null}
      {applies(git, autoCommitDocuments) ? (
        <ValueRow
          label={t('settings.git.documents')}
          setting={autoCommitDocuments}
          show={(auto) => t(auto ? 'settings.git.documentsAuto' : 'settings.git.documentsByHand')}
          help={t(
            autoCommitDocuments.value
              ? 'settings.git.documentsAutoHelp'
              : 'settings.git.documentsByHandHelp',
          )}
        />
      ) : null}
    </Section>
  );
}

/** Why there are no Git settings to show. */
function NoGitSettings({
  reason,
  files,
}: Pick<Extract<GitSettings, { status: 'unavailable' }>, 'reason'> & Pick<Settings, 'files'>) {
  const { t } = useTranslation();

  return reason === 'invalid' ? (
    <Alert tone="danger" title={t('settings.git.invalid')}>
      {t('settings.git.invalidHelp', {
        files: [files.project, files.local].filter(Boolean).join(', '),
      })}
    </Alert>
  ) : (
    <Alert tone="info" title={t('settings.git.notServed')}>
      {t('settings.git.notServedHelp')}
    </Alert>
  );
}

export function GitPage({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const { git, files } = settings;

  return (
    <>
      <PageIntro
        title={t('settings.menu.pages.git')}
        intro={t('settings.git.intro')}
        aside={<ScopeLabel scope="project" />}
        notices={
          git.status === 'unavailable' ? <NoGitSettings reason={git.reason} files={files} /> : null
        }
      />
      {git.status === 'available' ? (
        <>
          <Work git={git} />
          <Commits git={git} />
          <ConfigurationFiles
            files={files}
            yaml={git.yaml}
            keys={[
              'git.enabled',
              'git.integrationTargetBranch',
              'git.worktreesRoot',
              'git.worktrees.branchPattern',
              'git.worktrees.baseRef',
              'git.commits.protectedBranches',
              'git.commits.allowedBranches',
              'git.commits.auto.documents',
            ]}
            host={t('settings.git.hostRule')}
            restart={null}
          />
        </>
      ) : null}
    </>
  );
}
