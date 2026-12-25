import type { AgentRoleSettings, AgentRoleSkill } from '@nevo/specflow-contracts/settings';
import { Trans, useTranslation } from 'react-i18next';
import { isSkillUnusable } from '../../definitions/definitions';
import { FileLink } from '../../files/FileLink';
import { ValueRow } from '../../parts/ValueRow';
import { inlineCode } from './inlineCode';

type FileProblem = Extract<AgentRoleSkill['file'], { status: 'unusable' }>['reason'];

/** The reasons that are about Settings alone: an agent reads such a file. */
const onlyNotShown: ReadonlySet<FileProblem> = new Set(['excluded', 'not-markdown', 'too-large']);

/** No agent can work by the file, so none starts a step in the role. */
export const isSkillFileBroken = ({ file }: AgentRoleSkill): boolean =>
  file.status === 'missing' || (file.status === 'unusable' && !onlyNotShown.has(file.reason));

/** Why the file does not open, what that means and what to do. */
function FileHelp({ role, skill }: { role: AgentRoleSettings; skill: AgentRoleSkill }) {
  const { file } = skill;
  const built = skill.kind === 'generated' && skill.definition.status === 'available';
  if (file.status === 'available') {
    return null;
  }

  return (
    <Trans
      i18nKey={
        file.status === 'unusable'
          ? `settings.roles.skillFile.${file.reason}`
          : built
            ? 'settings.roles.skillFile.missingGenerated'
            : 'settings.roles.skillFile.missing'
      }
      values={{ file: role.file }}
      components={inlineCode}
    />
  );
}

/** The skill of a role as a link to its file, or why there is nothing to open. */
export function SkillFileRow({
  role,
  path,
  skill,
}: {
  role: AgentRoleSettings;
  path: string;
  /** Absent while it is read, and when it could not be. */
  skill?: AgentRoleSkill;
}) {
  const { t } = useTranslation();
  const broken = skill ? isSkillFileBroken(skill) : isSkillUnusable(role.skillProblem);
  const opens = skill ? skill.file.status === 'available' : !broken;

  return (
    <ValueRow
      label={t('settings.roles.profile')}
      setting={{ value: skill?.path ?? path, source: 'project' }}
      link={opens ? (value) => <FileLink path={value} /> : undefined}
      code
      problem={broken ? 'error' : undefined}
      help={
        skill && skill.file.status !== 'available' ? (
          <FileHelp role={role} skill={skill} />
        ) : undefined
      }
      file={role.file}
    />
  );
}
