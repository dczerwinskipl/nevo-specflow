import type { ReactNode } from 'react';
import { InlineNote } from '@nevo/ui';
import type { BranchUpdateBlocker } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { Details, TextAction } from '../../../shared/actions';
import { gitOperationKey } from '../read-model';
import { blockerText, type HeldUpdate } from './blockerText';
import { PathList, SettingList } from './paths';
import type { CheckoutLinks } from './statusView';

/** Why the update is held: one status, its first reason; the others are lines under its text. */
export function BlockerLines({
  held,
  actions,
  plain = false,
}: {
  readonly held: HeldUpdate;
  /** The status stands above already: every reason is a line under it. */
  readonly plain?: boolean;
  /** Of a branch by its name only what holds the update: it has no Session and no documents. */
  readonly actions: Partial<CheckoutLinks>;
}) {
  const { t } = useTranslation();
  const say = useMessage();

  function textOf(blocker: BranchUpdateBlocker): ReactNode {
    if (blocker.kind === 'git-operation-in-progress') {
      return `${t(gitOperationKey(actions.gitOperation))} · ${t('git.panel.startedInGit')}`;
    }

    const text = blockerText(blocker, held);

    return text ? text.map((part) => say(part)).join(' ') : `${blocker.summary} ${blocker.remedy}`;
  }

  function actionOf({ kind, holder }: BranchUpdateBlocker): ReactNode {
    switch (kind) {
      case 'uncommitted-changes':
        return actions.onViewChanges ? (
          <TextAction onClick={actions.onViewChanges}>
            {t('git.branchUpdate.openChanges')}
          </TextAction>
        ) : null;
      case 'agent-turn':
        return holder?.kind === 'external' && actions.onOpenSession ? (
          <TextAction onClick={() => actions.onOpenSession?.(holder.ownerId)}>
            {t('git.branchUpdate.openSession')}
          </TextAction>
        ) : null;
      case 'document-commits-failed':
        return actions.onOpenDocuments ? (
          <TextAction onClick={actions.onOpenDocuments}>
            {t('git.branchUpdate.openDocuments')}
          </TextAction>
        ) : null;
      default:
        return null;
    }
  }

  return (
    <div className="grid gap-1.5" data-branch-update-blockers="">
      {held.blockers.map((blocker, index) => {
        const paths = blocker.kind === 'spec-records-changed' ? (blocker.paths ?? []) : [];
        const { settings } = blocker;

        return (
          <InlineNote
            key={`${blocker.kind}-${String(index)}`}
            tone="attention"
            {...(plain ? { icon: null } : index > 0 ? { icon: null, className: 'pl-5.5' } : {})}
            details={
              paths.length > 0 ? (
                <Details label={t('git.branchUpdate.blocker.showFiles')}>
                  <div className="max-h-60 overflow-y-auto">
                    <PathList paths={paths} />
                  </div>
                </Details>
              ) : settings ? (
                <Details label={t('git.branchUpdate.blocker.showSettings')}>
                  <SettingList names={settings} />
                </Details>
              ) : undefined
            }
          >
            {textOf(blocker)} {actionOf(blocker)}
          </InlineNote>
        );
      })}
    </div>
  );
}
