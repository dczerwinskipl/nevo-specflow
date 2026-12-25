import type { ReactNode } from 'react';
import type { AgentSkillPart, AgentSkillSection } from '@nevo/specflow-contracts/settings';
import { Trans, useTranslation } from 'react-i18next';
import { Button, cn } from '@nevo/ui';
import { formatList } from '../../../../i18n/formatList';
import { FileLink } from '../../files/FileLink';
import { Section } from '../../parts/Section';
import { inlineCode } from './inlineCode';
import { partColumnsClassName, SkillPartRow } from './SkillPartRow';
import { useOpenParts } from './useOpenParts';

type OpenParts = ReturnType<typeof useOpenParts>;

function ToggleAll({ parts: { allOpen, toggleAll } }: { parts: OpenParts }) {
  const { t } = useTranslation();

  return (
    <Button variant="ghost" size="sm" className="-my-1 -mr-2" onClick={toggleAll}>
      {t(allOpen ? 'settings.roles.parts.closeAll' : 'settings.roles.parts.openAll')}
    </Button>
  );
}

/** When an instruction applies, and what is unusual about it. */
function Condition({ part }: { part: AgentSkillPart }) {
  const { t } = useTranslation();
  const note = (text: string) => <span className="block text-body-sm">{text}</span>;

  return (
    <>
      <span className="block first-letter:uppercase">
        {part.appliesWhen ?? t('settings.roles.parts.always')}
      </span>
      {part.required ? null : note(t('settings.roles.parts.optional'))}
      {part.delivery === 'link' ? note(t('settings.roles.parts.onlyLink')) : null}
    </>
  );
}

/** The file to edit, and the others a change in it reaches. */
function PartSource({ part: { file, text, usedBy } }: { part: AgentSkillPart }) {
  const { t, i18n } = useTranslation();

  return (
    <div className="grid gap-1 text-body-sm text-content-secondary [overflow-wrap:anywhere]">
      <span className="font-mono">{text === undefined ? file : <FileLink path={file} />}</span>
      {usedBy.length > 0 ? (
        <span>
          {t('settings.roles.parts.usedBy', {
            count: usedBy.length,
            users: formatList(
              usedBy.map(({ title }) => title),
              i18n.resolvedLanguage,
            ),
          })}
        </span>
      ) : null}
    </div>
  );
}

/** What an agent does with the instructions, and how a change in them reaches the skill. */
function InstructionsText({
  parts,
  edited,
}: {
  parts: readonly AgentSkillPart[];
  edited: boolean;
}) {
  const { t } = useTranslation();
  // A link or an optional instruction can be left unread, and a file changed by hand can lack any.
  const allRead =
    !edited && parts.every(({ delivery, required }) => delivery === 'text' && required);
  const conditional = parts.some(({ appliesWhen }) => appliesWhen !== undefined);

  return (
    <>
      {allRead ? <>{t('settings.roles.parts.readAll')} </> : null}
      {conditional ? (
        <>{t(`settings.roles.parts.${allRead ? 'conditional' : 'conditionalOnly'}`)} </>
      ) : null}
      {/* The build leaves a file changed by hand as it is; the notice above says what to do. */}
      {edited ? null : <Trans i18nKey="settings.roles.parts.rebuild" components={inlineCode} />}
    </>
  );
}

/** The instructions a generated skill is made of: those that always apply, then the others. */
export function InstructionParts({
  parts,
  edited,
}: {
  parts: readonly AgentSkillPart[];
  /** The skill was changed by hand after it was generated. */
  edited: boolean;
}) {
  const { t } = useTranslation();
  const open = useOpenParts(parts.map(({ id }) => id));
  const inOrder = [
    ...parts.filter(({ appliesWhen }) => appliesWhen === undefined),
    ...parts.filter(({ appliesWhen }) => appliesWhen !== undefined),
  ];

  return (
    <Section
      title={t('settings.roles.parts.title')}
      aside={<ToggleAll parts={open} />}
      text={<InstructionsText parts={parts} edited={edited} />}
      as="div"
    >
      <div
        aria-hidden="true"
        className={cn('hidden py-2 text-body-sm text-content-muted', partColumnsClassName)}
      >
        <span>{t('settings.roles.parts.instruction')}</span>
        <span>{t('settings.roles.parts.when')}</span>
      </div>
      {inOrder.map((part) => (
        <SkillPartRow
          key={part.id}
          title={part.title}
          when={<Condition part={part} />}
          source={<PartSource part={part} />}
          text={part.text}
          file={part.file}
          isOpen={open.isOpen(part.id)}
          onOpenChange={(isOpen) => open.toggle(part.id, isOpen)}
        />
      ))}
    </Section>
  );
}

/** A heading is shown as text, so the marks of code in it say nothing. */
const plainHeading = (title: string) => title.replaceAll('`', '');

/** The chapters of a skill that no definition of the project describes. */
export function SkillChapters({
  path,
  sections,
  text,
}: {
  path: string;
  sections: readonly AgentSkillSection[];
  /** Who writes it. */
  text: string;
}) {
  const { t } = useTranslation();
  // Two chapters can have one title.
  const chapters = sections.map((section, index) => ({
    id: String(index),
    title:
      section.title === undefined
        ? t('settings.roles.parts.introduction')
        : plainHeading(section.title),
    text: section.text,
  }));
  const open = useOpenParts(chapters.map(({ id }) => id));
  const rows: ReactNode = chapters.map(({ id, ...chapter }) => (
    <SkillPartRow
      key={id}
      {...chapter}
      file={path}
      isOpen={open.isOpen(id)}
      onOpenChange={(isOpen) => open.toggle(id, isOpen)}
    />
  ));

  return (
    <Section
      title={t('settings.roles.parts.chapters')}
      aside={chapters.length > 0 ? <ToggleAll parts={open} /> : undefined}
      text={chapters.length > 0 ? text : t('settings.roles.parts.emptySkill')}
      as="div"
    >
      {chapters.length > 0 ? rows : null}
    </Section>
  );
}
