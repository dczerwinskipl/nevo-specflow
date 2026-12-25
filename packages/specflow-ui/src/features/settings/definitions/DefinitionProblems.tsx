import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '@nevo/ui';
import {
  definitionPages,
  problemLevel,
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
    problemLevel(definitions, entry),
  );
  // Only a file that gave no definition has an error.
  const failed = problems.some((problem) => problem.severity === 'error');
  const line = (text: ReactNode) => <p className="m-0">{text}</p>;

  return (
    <Alert
      tone={failed ? 'danger' : 'attention'}
      title={t(`settings.definitions.${failed ? 'errors' : 'warnings'}.${page}`)}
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
