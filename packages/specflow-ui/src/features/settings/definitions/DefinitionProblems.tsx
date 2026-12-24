import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Icon } from '@nevo/ui';
import {
  definitionPages,
  needsAttention,
  problemsOf,
  problemsOfFile,
  problemsWithoutEntry,
  type DefinitionPageId,
  type DefinitionProblem,
  type Definitions,
} from './definitions';

const problemKey = ({ source, location, code, message }: DefinitionProblem) =>
  [source, location, code, message].join('|');

/** The Runtime's own account of the file, in English like the file. */
function Messages({ problems, name }: { problems: readonly DefinitionProblem[]; name?: boolean }) {
  return (
    <ul className="m-0 grid list-none gap-2 p-0">
      {problems.map((problem) => (
        <li key={problemKey(problem)} className="grid gap-0.5 [overflow-wrap:anywhere]">
          {name ? (
            <span className="font-mono text-content-primary">
              {['.nevo/definitions', problem.source].filter(Boolean).join('/')}
            </span>
          ) : null}
          <span>{problem.message}</span>
        </li>
      ))}
    </ul>
  );
}

/** Said beside the name of an entry whose details say what to correct. */
export function ProblemMark() {
  const { t } = useTranslation();

  return (
    <Icon
      name="triangle-alert"
      size="sm"
      decorative={false}
      role="img"
      aria-label={t('settings.definitions.marked')}
      className="text-status-attention"
    />
  );
}

/**
 * What is wrong with the files of a page, said at its list: the files that are not in the list with
 * their reasons, and where to read about an entry with the mark.
 */
export function PageProblems({
  page,
  definitions,
}: {
  page: DefinitionPageId;
  definitions: Definitions;
}) {
  const { t } = useTranslation();
  const problems = problemsOf(definitions, page);
  if (problems.length === 0) {
    return null;
  }

  const unlisted = problemsWithoutEntry(definitions, page);
  const marked = definitions[definitionPages[page].list].some((entry) =>
    needsAttention(definitions, entry),
  );
  const line = (text: ReactNode) => <p className="m-0">{text}</p>;

  return (
    <Alert
      tone="attention"
      title={
        problems.some((problem) => problem.severity === 'error')
          ? t(`settings.definitions.errors.${page}`)
          : t(`settings.definitions.warnings.${page}`)
      }
    >
      <div className="grid gap-2">
        {unlisted.length > 0 ? <Messages problems={unlisted} name /> : null}
        {marked ? line(t('settings.definitions.markedHelp')) : null}
        {definitions.problemsTruncated
          ? line(t('settings.definitions.moreProblems'))
          : unlisted.some((problem) => problem.location)
            ? line(t('settings.definitions.exactPlaces'))
            : null}
      </div>
    </Alert>
  );
}

/** The problems of the open entry's own file, under its title. */
export function EntryProblems({ definitions, file }: { definitions: Definitions; file: string }) {
  const { t } = useTranslation();
  const problems = problemsOfFile(definitions, file);

  return problems.length > 0 ? (
    <Alert tone="attention" title={t('settings.definitions.fileProblems')}>
      <Messages problems={problems} />
    </Alert>
  ) : null;
}
