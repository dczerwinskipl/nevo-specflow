import type { GitSettings, Setting, Settings } from '@nevo/specflow-contracts/settings';
import { Trans, useTranslation } from 'react-i18next';
import { Alert } from '@nevo/ui';
import { Lines } from '../parts/Chips';
import { PageIntro } from '../parts/PageIntro';
import { Section } from '../parts/Section';
import { ConfigurationFiles } from '../parts/TechnicalDetails';
import { ValueRow } from '../parts/ValueRow';
import { GitHosting } from './GitHosting';

type AvailableGit = Extract<GitSettings, { status: 'available' }>;

/** A branch the pattern gives; none when it has a part this page does not know. */
function exampleBranch(pattern: string | undefined): string | undefined {
  const example = pattern?.replaceAll('{key}', 'nevo-12').replaceAll('{slug}', 'settings');

  return example === undefined || example.includes('{') ? undefined : example;
}

/** With Git off, a setting that nobody set says nothing about the work. */
const applies = ({ enabled }: AvailableGit, { source }: Pick<Setting<unknown>, 'source'>) =>
  enabled.value === true || source === 'project' || source === 'local';

function Work({ git, files }: { git: AvailableGit; files: Settings['files'] }) {
  const { t } = useTranslation();
  const {
    enabled,
    branchPattern,
    baseRef,
    buildOutput,
    integrationTargetBranch,
    integration,
    worktreesRoot,
  } = git;
  // Only a project without a remote has another default than a pull request.
  const noRemote = integration.value === 'pull-request' && integration.defaultValue === 'local';
  const on = enabled.value === true;
  const shown = (setting: Setting<unknown>) => applies(git, setting);
  const example = exampleBranch(branchPattern.value);

  return (
    <Section title={t('settings.git.work')}>
      <ValueRow
        label={t('settings.git.place')}
        setting={enabled}
        show={(value) => t(value ? 'settings.git.ownWorktree' : 'settings.git.projectFolder')}
        help={t(on ? 'settings.git.ownWorktreeHelp' : 'settings.git.projectFolderHelp')}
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
          // The value in use alone: among the levels the default is already called one.
          {...(baseRef.source === 'default' && baseRef.value !== 'HEAD'
            ? {
                link: (ref: string) => (
                  <Trans
                    i18nKey="settings.git.startsFromDefault"
                    values={{ ref }}
                    components={{ code: <span className="font-mono text-body-sm" /> }}
                  />
                ),
              }
            : {})}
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
      {shown(integration) ? (
        <ValueRow
          label={t('settings.git.closing')}
          setting={integration}
          show={(way) =>
            t(way === 'local' ? 'settings.git.closingLocal' : 'settings.git.closingPullRequest')
          }
          problem={noRemote ? 'error' : undefined}
          help={
            noRemote
              ? t('settings.git.closingNoRemote')
              : integration.value === 'local'
                ? t('settings.git.closingLocalHelp')
                : undefined
          }
        />
      ) : null}
      {shown(worktreesRoot) ? (
        <ValueRow
          label={t('settings.git.worktreesFolder')}
          setting={worktreesRoot}
          // With Git on, no worktree is created until the folder is corrected.
          problem={worktreesRoot.value === undefined ? (on ? 'error' : 'warning') : undefined}
          notSet={t('settings.git.worktreesNotUsed')}
          unsetHelp={
            files.local
              ? t('settings.git.worktreesRefusedIn', { file: files.local })
              : t('settings.git.worktreesRefused')
          }
          code
        />
      ) : null}
      {shown(buildOutput) ? (
        <ValueRow
          label={t('settings.git.buildOutput')}
          setting={buildOutput}
          show={(names) =>
            names.length > 0 ? (
              <span className="font-mono text-body-sm">{names.join(', ')}</span>
            ) : (
              t('settings.git.buildOutputNone')
            )
          }
          help={t(
            buildOutput.value?.length
              ? 'settings.git.buildOutputHelp'
              : 'settings.git.buildOutputNoneHelp',
          )}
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
      t('settings.git.noBranch')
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
          byDefault={t('settings.git.allowedAny')}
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
  git: { reason, problem },
  files,
}: {
  git: Extract<GitSettings, { status: 'unavailable' }>;
  files: Settings['files'];
}) {
  const { t } = useTranslation();

  return reason === 'invalid' ? (
    <Alert tone="danger" title={t('settings.git.invalid')}>
      {t('settings.git.invalidHelp', {
        files: [files.project, files.local].filter(Boolean).join(', '),
      })}
      {problem ? (
        <p lang="en" className="mt-2 font-mono text-body-sm [overflow-wrap:anywhere]">
          {problem}
        </p>
      ) : null}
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
        notices={git.status === 'unavailable' ? <NoGitSettings git={git} files={files} /> : null}
      />
      {git.status === 'available' ? (
        <>
          <Work git={git} files={files} />
          <Commits git={git} />
          <GitHosting hosting={git.hosting} files={files} />
          <ConfigurationFiles
            files={files}
            yaml={git.yaml}
            keys={[
              'git.enabled',
              'git.integrationTargetBranch',
              'git.integration',
              'git.worktreesRoot',
              'git.worktrees.branchPattern',
              'git.worktrees.baseRef',
              'git.worktrees.buildOutput',
              'git.commits.protectedBranches',
              'git.commits.allowedBranches',
              'git.commits.auto.documents',
              'git.hosting.provider',
              'git.hosting.host',
              'git.hosting.tokenEnv',
            ]}
            limits={t('settings.git.limits')}
            restart={null}
          />
        </>
      ) : null}
    </>
  );
}
