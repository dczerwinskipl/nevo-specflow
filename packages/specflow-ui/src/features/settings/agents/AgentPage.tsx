import type { AgentSettings, Settings } from '@nevo/specflow-contracts/settings';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { useTranslation } from 'react-i18next';
import { Badge, Button } from '@nevo/ui';
import { useMessage } from '../../../i18n/message';
import { SessionProviderIcon } from '../../sessions';
import { rolesInOrderOfWork } from '../definitions/definitions';
import { Lines } from '../parts/Chips';
import { PageIntro } from '../parts/PageIntro';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
import { TargetLinks } from '../parts/TargetLink';
import { ConfigurationFiles } from '../parts/TechnicalDetails';
import { ValueRow } from '../parts/ValueRow';
import { AgentLimits } from './AgentLimits';
import { AgentStateLabel } from './AgentStateLabel';
import { agentModels, startMode, type AgentPrograms } from './agentPrograms';

/** What the mode SpecFlow takes by itself means; the other modes are named only. */
const modeHelp = {
  'claude/auto': 'settings.agents.mode.claudeAuto',
  'codex/default': 'settings.agents.mode.codexDefault',
  'antigravity/accept-edits': 'settings.agents.mode.antigravityAcceptEdits',
} as const;

function Availability({
  name,
  provider,
  programs,
}: {
  name: string;
  provider: ProviderDescriptor | undefined;
  programs: AgentPrograms;
}) {
  const { t } = useTranslation();
  const text = useMessage();
  if (!provider) {
    return (
      <SettingRow
        label={t('settings.agents.installation')}
        muted
        value={
          programs.status === 'pending'
            ? t('settings.agents.state.checking')
            : t('settings.agents.notChecked')
        }
        help={
          programs.status === 'failed' ? (
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {t('settings.agents.checkFailed')}
              <Button variant="secondary" size="sm" onClick={programs.retry}>
                {t('common.retry')}
              </Button>
            </span>
          ) : programs.status === 'sessions-off' ? (
            t('settings.agents.sessionsOffHelp')
          ) : undefined
        }
      />
    );
  }

  const state = programs.state(provider.providerId);
  const signIn = provider.readiness === 'authenticationRequired';
  const ready = provider.readiness === 'ready';
  const found = ready || signIn || provider.executable !== undefined;
  const missing = provider.reasonCode === 'EXECUTABLE_NOT_FOUND';
  const problem = state.tone === 'error' || state.tone === 'warning' ? state.tone : undefined;
  const off = provider.reasonCode === 'NOT_ENABLED_ON_WORKSTATION';

  return (
    <>
      <SettingRow
        label={t('settings.agents.installation')}
        value={
          missing
            ? t('settings.agents.notFound')
            : found
              ? t('settings.agents.found')
              : t('settings.agents.notChecked')
        }
        muted={!missing && !found}
        problem={missing ? problem : undefined}
        help={missing ? t('settings.agents.notFoundHelp', { agent: name }) : undefined}
      />
      <SettingRow
        label={t('settings.agents.signIn')}
        value={
          ready
            ? t('settings.agents.signedIn')
            : signIn
              ? t('settings.agents.signInNeeded')
              : t('settings.agents.notChecked')
        }
        muted={!ready && !signIn}
        problem={signIn ? problem : undefined}
        help={
          signIn && provider.signInCommand ? (
            <>
              {t('settings.agents.signInCommand')}{' '}
              <span className="font-mono">{provider.signInCommand}</span>
            </>
          ) : undefined
        }
      />
      {ready || signIn || missing || off ? null : (
        <SettingRow
          label={t('settings.agents.problem')}
          value={text(state.text)}
          problem={problem}
          help={provider.reason}
        />
      )}
    </>
  );
}

export function AgentPage({
  agent,
  settings,
  programs,
}: {
  agent: AgentSettings;
  settings: Settings;
  programs: AgentPrograms;
}) {
  const { t } = useTranslation();
  const { providerId } = agent;
  const name = programs.name(providerId);
  const on = agent.enabled.value === true;
  const provider = on
    ? programs.providers?.find((entry) => entry.providerId === providerId)
    : undefined;
  const ready = provider?.readiness === 'ready';
  const executable = provider?.executable;
  const mode = startMode(agent, provider);
  const modeName = (id: string) =>
    provider?.providerModes?.find((entry) => entry.modeId === id)?.title ?? id;
  const modeKey = `${providerId}/${mode?.modeId ?? ''}`;
  const help = Object.hasOwn(modeHelp, modeKey)
    ? t(modeHelp[modeKey as keyof typeof modeHelp])
    : undefined;
  const unrestricted = mode?.mode === 'unrestricted';
  const models = provider && ready ? agentModels(provider, mode) : [];
  const { definitions } = settings;
  const preferredIn =
    definitions.status === 'available'
      ? rolesInOrderOfWork(definitions).filter((role) => role.preferredProvider === providerId)
      : [];

  return (
    <>
      <PageIntro
        title={name}
        icon={<SessionProviderIcon providerId={providerId} />}
        aside={
          <span className="text-body-md text-content-primary">
            <AgentStateLabel state={programs.state(providerId)} />
          </span>
        }
        intro={
          executable
            ? [
                executable.version
                  ? t('settings.agents.version', { version: executable.version })
                  : undefined,
                executable.source === 'configured'
                  ? t('settings.agents.configuredPath')
                  : t('settings.agents.detected'),
              ]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
      />
      {on ? (
        <Section title={t('settings.agents.availability')}>
          <Availability name={name} provider={provider} programs={programs} />
        </Section>
      ) : null}
      {ready ? (
        <AgentLimits
          providerId={providerId}
          name={name}
          limits={programs.limits}
          source={programs.limitsSource}
          held={provider?.startHeld?.cause === 'provider-limit'}
        />
      ) : null}
      <Section title={t('settings.agents.settings')}>
        <ValueRow
          label={t('settings.agents.use')}
          setting={agent.enabled}
          show={(value) => t(value ? 'settings.value.onMasculine' : 'settings.value.offMasculine')}
        />
        <ValueRow
          label={t('settings.agents.workMode')}
          setting={agent.defaultModeId}
          show={modeName}
          problem={unrestricted ? 'warning' : undefined}
          help={unrestricted ? t('settings.agents.mode.unrestricted') : help}
          // Once a file sets the mode, the catalogue no longer says which one SpecFlow takes itself.
          byDefault={
            (agent.defaultModeId.value === undefined ? mode?.title : undefined) ??
            t('settings.agents.defaultMode', { agent: name })
          }
        />
        <ValueRow
          label={t('settings.agents.path')}
          setting={agent.executable}
          code
          byDefault={t('settings.agents.detectedPath')}
        />
        {agent.ignoreUnknownFrames?.value?.length ? (
          <ValueRow
            label={t('settings.agents.ignored')}
            setting={agent.ignoreUnknownFrames}
            show={(items) => <Lines items={items} />}
            code
            byDefault={t('settings.value.none')}
            help={t('settings.agents.ignoredHelp')}
          />
        ) : null}
        {agent.logErrorOutput ? (
          <ValueRow
            label={t('settings.agents.errorLog')}
            setting={agent.logErrorOutput}
            show={(value) => t(value ? 'settings.value.on' : 'settings.value.off')}
            help={t('settings.agents.errorLogHelp', { agent: name })}
          />
        ) : null}
      </Section>
      <Section
        title={t('settings.agents.models')}
        text={
          ready
            ? models.length > 0
              ? t('settings.agents.modelsText', { agent: name })
              : t('settings.agents.noModels', { agent: name })
            : on
              ? t('settings.agents.modelsLater')
              : t('settings.agents.modelsWhenOn')
        }
      >
        {models.length > 0
          ? models.map((model) => (
              <SettingRow
                key={model.id}
                compact
                label={<span className="text-content-primary">{model.title}</span>}
                value={
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-content-secondary">
                      {model.efforts.length > 0
                        ? t('settings.agents.efforts', {
                            range: [...new Set([model.efforts[0], model.efforts.at(-1)])].join(
                              ' – ',
                            ),
                          })
                        : t('settings.agents.noEffort')}
                    </span>
                    {model.isDefault ? <Badge>{t('settings.agents.defaultModel')}</Badge> : null}
                  </span>
                }
                help={
                  model.runsInStartMode || !mode
                    ? undefined
                    : t('settings.agents.notInMode', { mode: mode.title })
                }
              />
            ))
          : null}
      </Section>
      <Section title={t('settings.agents.roles')}>
        <SettingRow
          label={t('settings.agents.preferredIn')}
          value={
            preferredIn.length > 0 ? (
              <TargetLinks
                places={preferredIn.map(({ id, title }) => ({
                  place: { page: 'agent-roles', item: id },
                  title,
                }))}
              />
            ) : (
              t('settings.agents.preferredInNone')
            )
          }
        />
      </Section>
      <ConfigurationFiles
        files={settings.files}
        yaml={agent.yaml}
        keys={[
          `sessions.providers.${providerId}.enabled`,
          `sessions.providers.${providerId}.defaultModeId`,
          `sessions.providers.${providerId}.executable`,
          ...(agent.ignoreUnknownFrames
            ? [`sessions.providers.${providerId}.compatibility.ignoreUnknownFrames`]
            : []),
          ...(agent.logErrorOutput ? [`sessions.providers.${providerId}.logErrorOutput`] : []),
        ]}
        limits={t(
          agent.logErrorOutput
            ? 'settings.agents.limitsOfFilesWithErrorLog'
            : agent.ignoreUnknownFrames
              ? 'settings.agents.limitsOfFilesWithIgnored'
              : 'settings.agents.limitsOfFiles',
        )}
      >
        {executable ? (
          <p className="m-0 text-body-sm text-content-secondary [overflow-wrap:anywhere]">
            {t('settings.agents.runs')} <span className="font-mono">{executable.path}</span>
          </p>
        ) : null}
      </ConfigurationFiles>
    </>
  );
}
