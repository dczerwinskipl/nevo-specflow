import { EmptyState } from '@nevo/ui';
import type { HostingProvider } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { productIcons } from '../../../shared/product-icons';
import { useSpecificationWorkspace } from '../../specs/read-model';
import { NextStepButton } from '../next-action/NextStepButton';
import { useIsWorkFinished, useNextAction } from '../next-action/useNextAction';
import { useOpenOverview } from '../next-action/useOpenOverview';
import { CiLoading } from './CiLoading';
import { ClosingLine } from './ClosingLine';

/** There is nothing to show yet: what is next for the branch, in the words and with the button of Now. */
export function NoPullRequest({
  specId,
  provider: known,
}: {
  readonly specId: string;
  /** Whose word to say it with, when it is known. */
  readonly provider: HostingProvider | undefined;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const title = useSpecificationWorkspace(specId).data?.title ?? specId;
  const isFinished = useIsWorkFinished(specId);
  const openOverview = useOpenOverview(specId);
  const { next, isHeld, provider = known } = useNextAction(specId);
  if (next.kind === 'reading') {
    return <CiLoading />;
  }

  if (next.tone) {
    return <ClosingLine specId={specId} next={next} />;
  }

  // Close is a step only of work that is finished.
  const isStep = isFinished || next.action?.do !== 'close';

  return (
    <EmptyState
      variant="pane"
      icon={productIcons.ci}
      title={t(`git.changeRequests.none.${provider?.term ?? 'pull-request'}`)}
      description={isStep && next.line ? say(next.line.text) : undefined}
      actions={
        isStep && next.action ? (
          <NextStepButton
            specId={specId}
            step={next.action}
            title={title}
            provider={provider}
            variant="secondary"
            isHeld={isHeld}
            onClose={openOverview}
          />
        ) : undefined
      }
    />
  );
}
