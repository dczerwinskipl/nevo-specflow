import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  CheckboxField,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Separator,
  Spinner,
  hitAreaClassName,
} from '@nevo/ui';
import { TreeSearchBar, TreeSearchField } from '../../../../shared/document-tree';
import { NO_TYPE, type TreeFilter } from './treeFilter';

/** A choice row: at least 40 px high where the pointer is coarse (touch). */
const choiceRow = 'pointer-coarse:min-h-10 pointer-coarse:items-center';

/**
 * Narrows the tree: a search by file name or path and a multiple choice of types ("No type" for
 * unclassified files). The shared fixed `TreeSearchBar` keeps the search and type choice available,
 * the type choice is one small button with the number of chosen types, and the scrolling tree shows Clear filters only while a filter is on.
 */
export function TreeFilterBar({
  filter,
  types,
  typeTitle,
  working = false,
  initialContentMatches,
  onChange,
}: {
  filter: TreeFilter;
  /** An operation has been running long enough to show its activity indicator. */
  working?: boolean;
  initialContentMatches: number;
  /** The type ids present in the tree (`NO_TYPE` for unclassified files). */
  types: readonly string[];
  typeTitle: (typeId: string) => string;
  onChange: (filter: TreeFilter) => void;
}) {
  const { t } = useTranslation();
  const groupId = useId();
  const contentGroupId = useId();
  const choices = filter.types.length + (filter.initialContentOnly ? 1 : 0);
  const toggle = (type: string, on: boolean) =>
    onChange({
      ...filter,
      types: on ? [...filter.types, type] : filter.types.filter((value) => value !== type),
    });

  return (
    <TreeSearchBar>
      <TreeSearchField
        className="flex-1"
        label={t('documents.tree.filter.search')}
        value={filter.term}
        onChange={(term) => onChange({ ...filter, term })}
        onClear={() => onChange({ ...filter, term: '' })}
      />
      {working && <Spinner size="sm" data-testid="documents-tree-busy" />}
      <Popover>
        <PopoverTrigger asChild>
          {choices ? (
            <Button
              data-tree-filter-trigger
              className={hitAreaClassName}
              variant="secondary"
              size="sm"
              leadingIcon="filter"
              aria-label={t('documents.tree.filter.active', {
                count: choices,
              })}
            >
              {String(choices)}
            </Button>
          ) : (
            <IconButton
              data-tree-filter-trigger
              aria-label={t('documents.tree.filter.title')}
              icon="filter"
              size="sm"
              variant="ghost"
            />
          )}
        </PopoverTrigger>
        <PopoverContent align="end" className="w-60 p-3">
          <p className="mb-3 text-title-sm text-content-primary">
            {t('documents.tree.filter.title')}
          </p>
          {types.length > 1 && (
            <>
              <fieldset className="m-0 grid gap-2 border-0 p-0" aria-labelledby={groupId}>
                <legend id={groupId} className="mb-1 p-0 text-label-sm text-content-primary">
                  {t('documents.tree.filter.types')}
                </legend>
                {types
                  .filter((type) => type !== NO_TYPE)
                  .map((type) => (
                    <CheckboxField
                      key={type}
                      fieldClassName={choiceRow}
                      label={typeTitle(type)}
                      checked={filter.types.includes(type)}
                      onCheckedChange={(checked) => toggle(type, checked === true)}
                    />
                  ))}
                {types.includes(NO_TYPE) && (
                  <>
                    <Separator />
                    <CheckboxField
                      fieldClassName={choiceRow}
                      label={t('documents.tree.filter.noType')}
                      checked={filter.types.includes(NO_TYPE)}
                      onCheckedChange={(checked) => toggle(NO_TYPE, checked === true)}
                    />
                  </>
                )}
              </fieldset>
              <Separator className="my-3" />
            </>
          )}
          <fieldset className="m-0 grid gap-2 border-0 p-0" aria-labelledby={contentGroupId}>
            <legend id={contentGroupId} className="mb-1 p-0 text-label-sm text-content-primary">
              {t('documents.tree.filter.content')}
            </legend>
            <CheckboxField
              fieldClassName={choiceRow}
              label={t('documents.tree.filter.initialContent', { count: initialContentMatches })}
              checked={filter.initialContentOnly === true}
              onCheckedChange={(checked) =>
                onChange({ ...filter, initialContentOnly: checked === true })
              }
            />
          </fieldset>
        </PopoverContent>
      </Popover>
    </TreeSearchBar>
  );
}
