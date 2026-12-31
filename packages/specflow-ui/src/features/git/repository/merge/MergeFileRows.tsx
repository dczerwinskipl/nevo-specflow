import { CheckboxField } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { FileRow } from '../../changes/list/FileRow';
import type { ConflictFile } from '../../branch-update/statusView';
import { keepsWhat, whatHappened } from '../model/merge';
import type { OutsideFile, PageFile } from '../model/model';
import { markOf, type ReviewState } from '../model/review';
import type { RowEntry } from '../sections/Row';
import { Note } from '../sections/Section';
import { FileState } from './FileState';

/**
 * The answer in the row of a file, for somebody who may not see its diff: everybody else gives it there,
 * with the file before their eyes.
 */
export interface RowChoice {
  readonly isChosen: boolean;
  /** Absent for somebody who may only look. */
  readonly onChange: ((path: string, isChosen: boolean) => void) | undefined;
  /** The merge is being ended with the answers it has. */
  readonly isFinal: boolean;
}

interface FileProps extends RowEntry {
  readonly status: PageFile['status'];
  readonly state: ReviewState;
  readonly choice?: RowChoice | undefined;
}

/** A choice of the section: on touch the whole line, 44 px high. */
export function Choice({
  path,
  label,
  checked,
  disabled = false,
  onChange,
}: {
  /** The file it is about, for a reader who does not see the row above. */
  readonly path?: string;
  readonly label: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex min-h-7 items-center pointer-coarse:min-h-11">
      <CheckboxField
        fieldClassName="pointer-coarse:text-body-md"
        label={label}
        {...(path === undefined ? {} : { 'aria-label': `${label}: ${path}` })}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true)}
      />
    </div>
  );
}

/** A file in conflict, with its state. */
export function ConflictRow({
  file,
  status,
  state,
  choice,
  ...entry
}: FileProps & { readonly file: ConflictFile }) {
  const say = useMessage();
  const { path } = file;
  const happened = choice && whatHappened(file);
  const row = (
    <FileRow opensScreen file={{ path, status }} {...entry}>
      <FileState mark={markOf(state, file.state === 'resolved')} />
    </FileRow>
  );
  if (!happened) {
    return row;
  }

  const { isChosen, onChange, isFinal } = choice;
  // Kept at an earlier Continue that was refused after it: it holds while the file is the same.
  const isKept = file.state === 'accepted';

  return (
    <div className="pb-3">
      {row}
      <div className="px-2">
        <Note>{say(happened)}</Note>
        {onChange ? (
          <Choice
            path={path}
            label={say(keepsWhat(file))}
            checked={isChosen || isKept}
            disabled={isFinal || (isKept && !isChosen)}
            onChange={(next) => onChange(path, next)}
          />
        ) : null}
      </div>
    </div>
  );
}

/** A file changed after the merge stopped: it opens as every other, and is taken in or not. */
export function OutsideRow({
  file: { path },
  status,
  state,
  choice,
  ...entry
}: FileProps & { readonly file: OutsideFile }) {
  const { t } = useTranslation();
  const isStaged = state === 'staged';
  const row = (
    <FileRow opensScreen file={{ path, status }} {...entry}>
      {isStaged ? (
        <span className="shrink-0 text-body-sm text-content-secondary">
          {t('git.page.merge.state.staged')}
        </span>
      ) : !choice || state === 'reviewed' ? (
        <FileState mark={markOf(state, false)} />
      ) : null}
    </FileRow>
  );
  if (!choice) {
    return row;
  }

  const { isChosen, onChange, isFinal } = choice;

  return (
    <div className="pb-2">
      {row}
      {isStaged || !onChange ? null : (
        <div className="px-2">
          <Choice
            path={path}
            label={t('git.page.merge.include')}
            checked={isChosen}
            disabled={isFinal}
            onChange={(next) => onChange(path, next)}
          />
        </div>
      )}
    </div>
  );
}
