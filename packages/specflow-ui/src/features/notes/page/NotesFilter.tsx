import { useTranslation } from 'react-i18next';
import {
  IconButton,
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from '@nevo/ui';
import { TreeSearchBar, TreeSearchField } from '../../../shared/document-tree';
import { FilterChip } from '../../../shared/operational-list';
import { NOTES_VIEWS, type NotesView } from './noteEntries';

/**
 * The list's search and its one filter button, as the Documents tree has them. The search looks
 * through every note, so the chip naming the view hides meanwhile; the default view has none.
 */
export function NotesFilter({
  view,
  counts,
  term,
  onViewChange,
  onTermChange,
}: {
  readonly view: NotesView;
  readonly counts: Readonly<Record<NotesView, number>>;
  readonly term: string;
  readonly onViewChange: (view: NotesView) => void;
  readonly onTermChange: (term: string) => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="grid gap-1 pb-1">
      <TreeSearchBar>
        <TreeSearchField
          className="flex-1"
          label={t('agentNotes.page.search')}
          value={term}
          onChange={onTermChange}
          onClear={() => onTermChange('')}
        />
        <Menu modal={false}>
          <MenuTrigger asChild>
            <IconButton
              icon="filter"
              size="sm"
              variant={view === 'attention' ? 'ghost' : 'secondary'}
              aria-label={t('agentNotes.page.filter', { view: t(`agentNotes.view.${view}`) })}
            />
          </MenuTrigger>
          <MenuContent align="end">
            <MenuRadioGroup
              value={view}
              onValueChange={(value) => {
                onTermChange('');
                onViewChange(value as NotesView);
              }}
            >
              {NOTES_VIEWS.map((value) => (
                <MenuRadioItem key={value} value={value}>
                  {t(`agentNotes.view.${value}`)} · {counts[value]}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
      </TreeSearchBar>
      {view === 'attention' || term ? null : (
        <div className="px-2">
          <FilterChip
            text={t(view === 'all' ? 'agentNotes.preview.all' : `agentNotes.view.${view}`)}
            clearLabel={t('agentNotes.page.showAttention')}
            onClear={() => onViewChange('attention')}
          />
        </div>
      )}
    </div>
  );
}
