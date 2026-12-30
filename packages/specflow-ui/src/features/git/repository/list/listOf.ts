import { message, type Message } from '../../../../i18n/message';
import type { ListName } from '../address';
import { isCommitList, isCompared } from '../model/lists';
import type { PageFile, RepositoryModel } from '../model/model';
import { knownPaths, uncommitted } from '../model/selection';

/** What a list is called over its full length. */
export function listTitle(model: RepositoryModel, list: ListName, item?: string): Message {
  const { remote = '', target = '' } = model;
  switch (list) {
    case 'uncommitted':
      return message('git.page.section.uncommitted');
    case 'unpushed':
      return message('git.page.section.unpushed');
    case 'origin':
      return message('git.page.section.origin', { remote });
    case 'incoming':
      return message('git.page.section.incoming', { target });
    case 'conflict':
      return message('git.page.title.conflict', { target: model.merge?.target ?? target });
    case 'outside':
      return message('git.page.merge.outside');
    case 'branch':
      return message('git.page.title.branch', { target });
    case 'history':
      return message('git.page.section.history');
    case 'pull':
      return message('git.page.title.pull', {
        reference:
          model.pulls.find(({ number }) => String(number) === item)?.reference ?? `#${item ?? ''}`,
      });
  }
}

/** The files of a list that the page itself has read, with what happened to each. */
export function filesOf(model: RepositoryModel, list: ListName): readonly PageFile[] {
  if (list === 'uncommitted') {
    return uncommitted(model);
  }

  const status = new Map(uncommitted(model).map((file) => [file.path, file.status]));

  return knownPaths(model, list).map((path) => ({ path, status: status.get(path) ?? 'M' }));
}

/** How many entries a list has, without a search. */
export const listCount = (
  model: RepositoryModel,
  list: ListName,
  compared: readonly PageFile[] | undefined,
): number | undefined =>
  isCommitList(list)
    ? model[list].total
    : isCompared(list)
      ? compared?.length
      : filesOf(model, list).length;
