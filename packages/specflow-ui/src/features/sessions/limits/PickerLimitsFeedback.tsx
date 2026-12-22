import { Spinner } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useDelayedFlag } from '../../../shared/state/useDelayedFlag';
import type { ProviderLimitsState } from './useProviderLimits';

/** Local account-reading feedback never blocks the independent provider configuration. */
export function PickerLimitsFeedback({ state }: { state: ProviderLimitsState }) {
  const { t } = useTranslation();
  const loading = useDelayedFlag(state.status === 'pending');
  const message = loading
    ? t('sessionStart.limits.loading')
    : state.status === 'initial-error'
      ? t('sessionStart.limits.failed')
      : state.status === 'refresh-error'
        ? t('sessionStart.limits.refreshFailed')
        : state.status === 'denied'
          ? t('sessionStart.limits.denied')
          : (state.status === 'ready' || state.status === 'refreshing') && state.readings.size === 0
            ? t('sessionStart.limits.empty')
            : undefined;

  return message ? (
    <p
      role="status"
      className="flex min-w-0 items-center gap-2 text-body-sm text-content-secondary"
    >
      {loading ? <Spinner size="sm" /> : null}
      {message}
    </p>
  ) : null;
}
