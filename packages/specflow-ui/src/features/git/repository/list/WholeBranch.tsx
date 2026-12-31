import { Skeleton } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { productIcons } from '../../../../shared/product-icons';
import { TAKEN_BACK, type Selection } from '../address';
import { branchState } from '../model/integration';
import type { BranchModel } from '../model/model';
import { LabelRow, Said, type RowEntry } from '../sections/Row';

/**
 * Before the commits of the branch: what all of them change, and how much of it the target has. Two
 * answers, never mixed: after a squash merge the commits stay and their changes are in.
 */
export function WholeBranch({
  model,
  isComparing,
  entryOf,
}: {
  readonly model: BranchModel;
  readonly isComparing: boolean;
  readonly entryOf: (to: Selection) => RowEntry;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const state = branchState(model, { isRead: !isComparing });
  const { merged, said, changes, takenBack, whole } = state ?? {};

  return (
    <div className="grid gap-1 pb-3 pointer-coarse:gap-0">
      {isComparing && !state ? (
        <div className="py-1.5" role="status" aria-label={t('git.page.loading')}>
          <Skeleton className="h-4 w-48" />
        </div>
      ) : null}
      {changes ? (
        <LabelRow
          icon={productIcons.changes}
          label={changes.label ? say(changes.label) : t('git.page.allChanges')}
          detail={changes.label ? undefined : t('git.page.files', { count: changes.total })}
          {...entryOf({ show: 'branch' })}
        />
      ) : null}
      {takenBack ? (
        <LabelRow
          icon={productIcons.changes}
          label={say(takenBack.label)}
          {...entryOf({ show: 'branch', item: TAKEN_BACK })}
        />
      ) : null}
      {whole ? (
        <LabelRow
          icon={productIcons.changes}
          label={t('git.page.branch.whole')}
          {...entryOf({ show: 'branch' })}
        />
      ) : null}
      {model.history.total > 0 ? (
        <LabelRow
          icon={productIcons.history}
          label={t(
            typeof model.ref === 'string' ? 'git.page.branch.byTask' : 'git.page.branch.byDay',
          )}
          {...entryOf({ show: 'history' })}
        />
      ) : null}
      {said ? (
        <div className="py-1 pointer-coarse:py-2" data-branch-said={said.kind}>
          <Said isInSection icon={said.kind === 'integrated' ? 'check' : 'info'}>
            {say(said.text)}
          </Said>
        </div>
      ) : null}
      {merged ? (
        <div className="py-1 pointer-coarse:py-2">
          <Said isInSection icon={productIcons.commit}>
            {say(merged)}
          </Said>
        </div>
      ) : null}
    </div>
  );
}
