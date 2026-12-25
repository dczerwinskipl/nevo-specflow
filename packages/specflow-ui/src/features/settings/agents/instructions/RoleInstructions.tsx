import type { AgentRoleSettings, Settings } from '@nevo/specflow-contracts/settings';
import { Trans, useTranslation } from 'react-i18next';
import { Alert, Button } from '@nevo/ui';
import { Section } from '../../parts/Section';
import { useRoleInstructions } from '../../read-model';
import { inlineCode } from './inlineCode';
import { ReadFiles } from './ReadFiles';
import { SkeletonRow } from './SkeletonRow';
import { SkillContent } from './SkillContent';

/** What is written in the file of the role itself: short, so it is shown at once. */
function OwnInstructions({ role, settings }: { role: AgentRoleSettings; settings: Settings }) {
  const { t } = useTranslation();
  const { instructions, profile, file } = role;
  if (instructions === undefined) {
    return profile === undefined ? (
      <Section
        title={t('settings.roles.instructions')}
        text={t(
          settings.execution.agentInstructions.value === undefined
            ? 'settings.roles.onlyStep'
            : 'settings.roles.onlyShared',
        )}
      />
    ) : null;
  }

  return (
    <Section
      title={t('settings.roles.instructions')}
      text={
        <Trans
          i18nKey="settings.roles.instructionsText"
          values={{ file }}
          components={inlineCode}
        />
      }
      as="div"
    >
      <p className="m-0 max-w-[44rem] py-3 text-body-md whitespace-pre-line text-content-primary [overflow-wrap:anywhere]">
        {instructions}
      </p>
    </Section>
  );
}

/** What an agent in the role is told to follow: the files it reads, and what they say. */
export function RoleInstructions({
  role,
  settings,
}: {
  role: AgentRoleSettings;
  settings: Settings;
}) {
  const { t } = useTranslation();
  const { data, isFetching, isLoading, refetch } = useRoleInstructions(
    role.id,
    role.profile !== undefined,
  );
  const skill = data?.skill;

  return (
    <>
      <ReadFiles role={role} settings={settings} skill={skill} waiting={isLoading} />
      <OwnInstructions role={role} settings={settings} />
      {skill ? (
        <SkillContent skill={skill} />
      ) : isLoading ? (
        <Section title={t('settings.roles.parts.title')} as="div">
          <div role="status" aria-label={t('settings.roles.parts.loading')}>
            <div className="divide-y divide-divider">
              {['8rem', '20rem', '11rem', '10rem', '9rem', '12rem'].map((width) => (
                <SkeletonRow key={width} width={width} />
              ))}
            </div>
          </div>
        </Section>
      ) : role.profile === undefined || data ? null : (
        <Section
          title={t('settings.roles.parts.title')}
          notice={
            <Alert
              role="alert"
              tone="danger"
              title={t('settings.roles.parts.failed')}
              actions={
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void refetch()}
                  disabled={isFetching}
                >
                  {t(isFetching ? 'common.retrying' : 'common.retry')}
                </Button>
              }
            />
          }
        />
      )}
    </>
  );
}
