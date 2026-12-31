import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { TextAction } from '../../../shared/actions';
import type { ClosingTone, NextAction } from '../next-action/action';
import { useOpenOverview } from '../next-action/useOpenOverview';
import { StatusLine, type StatusTone } from './merge/StatusLine';

const TONES = {
  'going-on': 'busy',
  waits: 'attention',
  failed: 'danger',
} as const satisfies Record<ClosingTone, StatusTone>;

/**
 * That the Specification is being closed, and under it what that waits for, as Now and the Branch page
 * say it. What to do about it is on the Overview.
 */
export function ClosingLine({
  specId,
  next: { line, tone = 'going-on' },
}: {
  readonly specId: string;
  /** Of `closingAction`. */
  readonly next: NextAction;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const openOverview = useOpenOverview(specId);

  return line ? (
    <div data-closing-line={tone}>
      <StatusLine
        tone={TONES[tone]}
        title={t('git.next.closing.title')}
        detail={say(line.text)}
        link={<TextAction onClick={openOverview}>{t('git.page.openOverview')}</TextAction>}
      />
    </div>
  ) : null;
}
