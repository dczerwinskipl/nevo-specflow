import { useCallback, useId, useState, type Ref } from 'react';
import { Field, RadioGroup, RadioGroupOption, cn } from '@nevo/ui';
import type { BranchUpdatePreview, TakenBackChoice } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { formatList } from '../../../i18n/formatList';
import { Row, Rows, StatusFact } from '../../../shared/dialog-status';
import { PathList } from './paths';

type Merged = NonNullable<BranchUpdatePreview['merged']>;
type TakenBack = NonNullable<Merged['takenBack']>;

/** Up to this many files a list shows whole; a longer one scrolls in itself. */
const WHOLE_LIST = 10;

/**
 * Files of merged work. A long list scrolls in itself, so that the choice under it stays in sight:
 * its lower edge shows while there is more, as that of a dialog's body, and how many files there
 * are is said above it. So it is of a list the preview shortened.
 */
function MergedFiles({
  label,
  count,
  paths,
}: {
  readonly label: string;
  readonly count: number;
  readonly paths: readonly string[];
}) {
  const { t } = useTranslation();
  const [more, setMore] = useState(false);
  const watch = useCallback((box: HTMLDivElement) => {
    const measure = () => setMore(box.scrollHeight - box.scrollTop - box.clientHeight > 1);
    measure();
    box.addEventListener('scroll', measure, { passive: true });
    // The paths wrap by the width of the dialog.
    const size = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    size?.observe(box);

    return () => {
      box.removeEventListener('scroll', measure);
      size?.disconnect();
    };
  }, []);

  const long = paths.length > WHOLE_LIST;
  const unlisted = count - paths.length;
  const list = (
    <div className="grid gap-0.5">
      <PathList paths={paths} />
      {unlisted > 0 ? <p>{t('git.branchUpdate.merged.more', { count: unlisted })}</p> : null}
    </div>
  );

  return (
    <div className="grid min-w-0 gap-1">
      {long || unlisted > 0 ? <p>{t('git.branchUpdate.merged.files', { count })}</p> : null}
      {long ? (
        // Focusable, so it scrolls from the keyboard too.
        <div
          ref={watch}
          className={cn(
            'scrollbar-subtle max-h-64 min-w-0 overflow-y-auto border-b',
            more ? 'border-b-border-subtle' : 'border-b-transparent',
          )}
          role="region"
          aria-label={label}
          tabIndex={0}
          data-more={more || undefined}
        >
          {list}
        </div>
      ) : (
        list
      )}
    </div>
  );
}

/** Merged work the integration branch has other text for by now. It asks nothing. */
export function RewrittenRow({
  rewritten: { count, paths },
  references,
  integration,
}: {
  readonly rewritten: NonNullable<Merged['rewritten']>;
  readonly references: readonly string[];
  readonly integration: string;
}) {
  const { t, i18n } = useTranslation();
  const changes = formatList(references, i18n.language);
  const name = t('git.branchUpdate.merged.rewritten', { count, integration, changes });

  return (
    <Rows>
      <Row quiet name={name} show={t('git.branchUpdate.merged.show')}>
        <MergedFiles label={name} count={count} paths={paths} />
      </Row>
    </Rows>
  );
}

/**
 * The integration branch no longer has work of the branch's merged pull requests: which, and what the
 * update does with it here, which the person has to choose. Without `canKeep` removing it is the only
 * way SpecFlow has.
 */
export function TakenBackQuestion({
  takenBack: { references, count, paths, canKeep },
  integration,
  plain,
  choice,
  missing,
  options,
  disabled,
  onChoice,
}: {
  readonly takenBack: TakenBack;
  readonly integration: string;
  /** Another status has the icon. */
  readonly plain: boolean;
  readonly choice: TakenBackChoice | undefined;
  /** The update was asked for without a choice. */
  readonly missing: boolean;
  readonly options: Ref<HTMLDivElement>;
  readonly disabled: boolean;
  readonly onChoice: (choice: TakenBackChoice) => void;
}) {
  const { t, i18n } = useTranslation();
  const changes = formatList(references, i18n.language);
  const about = t('git.branchUpdate.takenBack.choice', { changes });
  const errorId = useId();

  return (
    <>
      <StatusFact
        tone={plain ? 'plain' : 'attention'}
        title={t('git.branchUpdate.takenBack.title', { integration, changes })}
        detail={
          canKeep
            ? t('git.branchUpdate.takenBack.body')
            : t('git.branchUpdate.takenBack.onlyRemove', { integration })
        }
        show={t('git.branchUpdate.merged.show')}
        behind={<MergedFiles label={about} count={count} paths={paths} />}
      />
      {canKeep ? (
        <div className="grid gap-2">
          <RadioGroup
            ref={options}
            aria-label={about}
            aria-invalid={missing || undefined}
            aria-describedby={missing ? errorId : undefined}
            required
            // Controlled from the start, also while nothing is chosen.
            value={choice ?? ''}
            disabled={disabled}
            onValueChange={(value) => onChoice(value === 'remove' ? 'remove' : 'keep')}
          >
            <RadioGroupOption value="keep" label={t('git.branchUpdate.takenBack.keep')} />
            <RadioGroupOption value="remove" label={t('git.branchUpdate.takenBack.remove')} />
          </RadioGroup>
          {missing ? (
            <Field.Error id={errorId} role="alert">
              {t('git.branchUpdate.takenBack.chooseFirst')}
            </Field.Error>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
