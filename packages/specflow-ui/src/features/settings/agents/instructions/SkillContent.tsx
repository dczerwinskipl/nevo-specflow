import type { JSX, ReactNode } from 'react';
import type { AgentRoleSkill } from '@nevo/specflow-contracts/settings';
import { Trans, useTranslation } from 'react-i18next';
import { Alert } from '@nevo/ui';
import { Section } from '../../parts/Section';
import { inlineCode } from './inlineCode';
import { isSkillFileBroken } from './SkillFile';
import { InstructionParts, SkillChapters } from './SkillParts';

/** In place of the instructions: what is wrong with the definition they are named in. */
function DefinitionNotice({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation();

  return (
    <Section
      title={t('settings.roles.parts.title')}
      notice={
        <Alert tone="attention" title={title}>
          {children}
        </Alert>
      }
    />
  );
}

/** What the skill says, by what it is made of; nothing for a file nobody can read. */
export function SkillContent({ skill }: { skill: AgentRoleSkill }): JSX.Element | null {
  const { t } = useTranslation();
  const broken = isSkillFileBroken(skill);
  if (skill.kind === 'manual') {
    return (
      <SkillChapters
        path={skill.path}
        sections={skill.sections}
        text={t('settings.roles.parts.manualText')}
      />
    );
  }

  if (skill.kind === 'unknown') {
    return null;
  }

  const { definition } = skill;
  switch (definition.status) {
    case 'available':
      return broken ? null : (
        <InstructionParts parts={definition.parts} edited={skill.state === 'edited'} />
      );
    case 'invalid':
      return (
        <DefinitionNotice title={t('settings.roles.definition.invalid')}>
          <div className="grid gap-2 [overflow-wrap:anywhere]">
            <p className="m-0">
              {broken ? null : <>{t('settings.roles.definition.builtBefore')} </>}
              <Trans i18nKey="settings.roles.definition.correct" components={inlineCode} />
            </p>
            {/* The Runtime's own account of the file, in English like the file. */}
            <div className="grid gap-0.5">
              {definition.message.startsWith(definition.file) ? null : (
                <span className="font-mono text-content-primary">{definition.file}</span>
              )}
              <span>{definition.message}</span>
            </div>
          </div>
        </DefinitionNotice>
      );
    case 'built-in':
      return broken ? null : (
        <SkillChapters
          path={skill.path}
          sections={definition.sections}
          text={t('settings.roles.parts.builtInText')}
        />
      );
    case 'missing':
      return broken ? null : (
        <DefinitionNotice title={t('settings.roles.definition.missing')}>
          <Trans
            i18nKey={`settings.roles.definition.${skill.state === 'edited' ? 'missingEdited' : 'missingText'}`}
            components={inlineCode}
          />
        </DefinitionNotice>
      );
  }
}
