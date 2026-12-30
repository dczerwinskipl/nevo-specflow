import { useTranslation } from 'react-i18next';
import { productIcons } from '../../../../shared/product-icons';
import { FileRow } from '../../changes/list/FileRow';
import { isFolded, SHOWN } from '../model/lists';
import type { Commits, PageFile } from '../model/model';
import { entryOf, type PageNavigation } from './navigation';
import { CommitRow, LabelRow, More } from './Row';

/** The first files of a list, and the way to all of them. */
export function FilesInPlace({
  files,
  list,
  navigation,
}: {
  readonly files: readonly PageFile[];
  readonly list: 'uncommitted' | 'conflict';
  readonly navigation: PageNavigation;
}) {
  const { t } = useTranslation();
  const isLong = isFolded(files.length);

  return (
    <div>
      <div className="-mx-2">
        {(isLong ? files.slice(0, SHOWN) : files).map((file) => (
          <FileRow
            key={file.path}
            opensScreen
            file={file}
            {...entryOf(navigation, { show: list, item: file.path })}
          />
        ))}
      </div>
      {isLong && navigation.beside !== list ? (
        <More list={list} onPress={() => navigation.onShow({ list })}>
          {t('git.page.showAll', { count: files.length })}
        </More>
      ) : null}
    </div>
  );
}

/** The first commits, the way to all of them, and what they change together. */
export function CommitsInPlace({
  commits: { total, first },
  list,
  navigation,
}: {
  readonly commits: Commits;
  readonly list: 'unpushed' | 'origin' | 'incoming';
  readonly navigation: PageNavigation;
}) {
  const { t } = useTranslation();
  const listed = isFolded(total) ? first.slice(0, SHOWN) : first;

  return (
    <div>
      {listed.map((commit) => (
        <CommitRow
          key={commit.sha}
          commit={commit}
          {...entryOf(navigation, { show: 'commit', item: commit.sha })}
        />
      ))}
      {first.length > 0 && listed.length < total && navigation.beside !== list ? (
        <More list={list} onPress={() => navigation.onShow({ list })}>
          {t('git.page.showAll', { count: total })}
        </More>
      ) : null}
      {total > 1 && first.length > 0 && navigation.canOpen({ show: list }) ? (
        <LabelRow
          icon={productIcons.changes}
          label={t('git.page.allChanges')}
          {...entryOf(navigation, { show: list })}
        />
      ) : null}
    </div>
  );
}
