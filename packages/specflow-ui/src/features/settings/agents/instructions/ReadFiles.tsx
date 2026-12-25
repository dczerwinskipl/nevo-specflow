import type {
  AgentRoleSettings,
  AgentRoleSkill,
  Settings,
} from '@nevo/specflow-contracts/settings';
import { Trans, useTranslation } from 'react-i18next';
import { Alert } from '@nevo/ui';
import { FileLink } from '../../files/FileLink';
import { Section } from '../../parts/Section';
import { SettingRow } from '../../parts/SettingRow';
import { LinkLines } from '../../parts/TargetLink';
import { ValueRow } from '../../parts/ValueRow';
import { inlineCode } from './inlineCode';
import { SkeletonRow } from './SkeletonRow';
import { SkillFileRow } from './SkillFile';

/** What the difference between a generated skill and its instructions means to the agent. */
function StateNotice({ skill }: { skill: AgentRoleSkill }) {
  const { t } = useTranslation();
  if (
    skill.kind !== 'generated' ||
    skill.definition.status !== 'available' ||
    skill.state === undefined ||
    skill.state === 'current'
  ) {
    return null;
  }

  return (
    <Alert tone="attention" title={t(`settings.roles.skillState.${skill.state}.title`)}>
      <Trans i18nKey={`settings.roles.skillState.${skill.state}.text`} components={inlineCode} />
    </Alert>
  );
}

/** The files an agent in the role is told to read before a step, each as a link. */
export function ReadFiles({
  role,
  settings,
  skill,
  waiting,
}: {
  role: AgentRoleSettings;
  settings: Settings;
  skill?: AgentRoleSkill;
  waiting: boolean;
}) {
  const { t } = useTranslation();
  const { agentInstructions } = settings.execution;
  const documents =
    skill?.kind === 'generated' && skill.definition.status === 'available'
      ? skill.definition.documents
      : [];
  if (role.profile === undefined && agentInstructions.value === undefined) {
    return null;
  }

  return (
    <Section
      title={t('settings.roles.reads')}
      text={t('settings.roles.readsText')}
      notice={skill ? <StateNotice skill={skill} /> : undefined}
    >
      {role.profile === undefined ? null : (
        <SkillFileRow role={role} path={role.profile} skill={skill} />
      )}
      {agentInstructions.value === undefined ? null : (
        <ValueRow
          label={t('settings.execution.instructions')}
          setting={agentInstructions}
          link={(path) => <FileLink path={path} />}
          code
        />
      )}
      {documents.length > 0 ? (
        <SettingRow
          label={t('settings.roles.documents')}
          value={
            <LinkLines
              links={documents.map(({ id, title, file }) => ({
                key: id,
                link: <FileLink path={file}>{title}</FileLink>,
              }))}
            />
          }
        />
      ) : null}
      {waiting ? <SkeletonRow width="22rem" /> : null}
    </Section>
  );
}
