import { useTranslation } from 'react-i18next';
import { Spinner, cn } from '@nevo/ui';
import { TextAction } from '../actions/TextAction';

/** What could not be read, in one muted line with Retry. It stays until a read succeeds. */
export function ReadFailed({
  text,
  retrying,
  onRetry,
}: {
  text: string;
  retrying?: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();

  return (
    <p className="py-1 text-body-sm text-content-muted">
      {text}{' '}
      {/* The spinner stands on the word: the line keeps its length, and the button its focus. */}
      <span className="relative inline-block">
        <TextAction
          className={cn('text-body-sm', retrying && 'text-transparent hover:text-transparent')}
          onClick={onRetry}
        >
          {t('common.retry')}
        </TextAction>
        {retrying && (
          <Spinner
            size="sm"
            label={t('common.loading')}
            className="pointer-events-none absolute inset-0"
          />
        )}
      </span>
    </p>
  );
}
