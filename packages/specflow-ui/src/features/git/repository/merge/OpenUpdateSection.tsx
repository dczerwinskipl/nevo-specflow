import { InlineNote } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { message, type MessageKey } from '../../../../i18n/message';
import { productIcons } from '../../../../shared/product-icons';
import { Refused } from '../../branch-update/Refused';
import type { BranchUpdateView } from '../../branch-update/statusView';
import { UpdateProgress } from '../../branch-update/UpdateProgress';
import type { RepositoryPageState } from '../page/useRepositoryPage';
import { entryOf, type PageNavigation } from '../sections/navigation';
import { LabelRow, Said } from '../sections/Row';
import { Note, Section } from '../sections/Section';
import { MergeSection } from './MergeSection';

/** Why an open update did nothing that was asked of it. */
const Refusal = ({ text }: { readonly text: string | undefined }) =>
  text ? (
    <div role="alert">
      <InlineNote tone="danger">{text}</InlineNote>
    </div>
  ) : null;

/** The branch update that is open, or why there can be none. */
export function OpenUpdateSection({
  page,
  navigation,
  shown,
}: {
  readonly page: RepositoryPageState;
  readonly navigation: PageNavigation;
  /** How many rows of a folded list the page shows. */
  readonly shown: number;
}) {
  const { t } = useTranslation();
  const { model, update } = page;
  const { view, integration, target } = update;
  switch (view?.kind) {
    case undefined:
      return null;

    case 'refused':
      return (
        <Section
          marker="target"
          title={t('git.page.section.target')}
          lead={<Refused view={view} integration={integration} />}
        />
      );

    case 'working':
      return (
        <Section
          marker="merge"
          title={t('git.page.section.merge', { target })}
          lead={<UpdateProgress stage={view.stage} integration={target} />}
        />
      );

    case 'merge':
      return model.merge ? (
        <MergeSection
          merge={model.merge}
          view={view}
          page={page}
          navigation={navigation}
          shown={shown}
          refusal={<Refusal text={update.refusal} />}
        />
      ) : null;

    case 'recovery':
      return <Recovery view={view} target={target} page={page} navigation={navigation} />;
  }
}

type RecoveryView = Extract<BranchUpdateView, { kind: 'recovery' }>;

const recoveryText = ({ observed, stillUnresolved, checking }: RecoveryView): MessageKey =>
  observed === 'concluded-outside'
    ? 'git.page.recovery.concluded'
    : observed === 'aborted-outside'
      ? 'git.page.recovery.aborted'
      : stillUnresolved && !checking
        ? 'git.page.recovery.still'
        : 'git.page.recovery.unknown';

/** SpecFlow lost sight of its merge: ended in Git, or cut off by a restart in the middle of it. */
function Recovery({
  view,
  target,
  page: { model, update },
  navigation,
}: {
  readonly view: RecoveryView;
  readonly target: string;
  readonly page: RepositoryPageState;
  readonly navigation: PageNavigation;
}) {
  const { t } = useTranslation();
  const isKnown = view.observed !== undefined;

  return (
    <Section
      marker="merge"
      title={t('git.page.section.merge', { target })}
      action={
        update.isReadOnly
          ? undefined
          : {
              label: t('git.branchUpdate.checkAgain'),
              state: view.checking
                ? { kind: 'running', label: message('git.branchUpdate.checking') }
                : { kind: 'ready' },
              onPress: update.actions.onCheckAgain,
            }
      }
      lead={
        <>
          <Refusal text={update.refusal} />
          <div role="status">
            <Said
              isInSection
              icon={isKnown ? 'info' : 'triangle-alert'}
              tone={isKnown ? undefined : 'text-status-attention'}
            >
              {t(recoveryText(view))}
            </Said>
          </div>
          {update.isReadOnly ? <Note>{t('git.page.noRight.merge')}</Note> : null}
        </>
      }
    >
      {model.held.length > 0 ? (
        <LabelRow
          icon={productIcons.changes}
          label={t('git.page.section.uncommitted')}
          detail={t('git.page.files', { count: model.held.length })}
          {...entryOf(navigation, { show: 'uncommitted' })}
        />
      ) : null}
    </Section>
  );
}
