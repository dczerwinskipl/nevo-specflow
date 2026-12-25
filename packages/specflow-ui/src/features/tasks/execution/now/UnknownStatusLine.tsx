import { useTranslation } from 'react-i18next';

/**
 * The one line of an agent whose status is unknown: what to do next. After a check that proved
 * nothing its text changes in place, which a screen reader announces.
 */
export function UnknownStatusLine({
  unrecorded = false,
  checked = false,
}: {
  /** This Project has no record of the attempt: there is nothing to check here. */
  readonly unrecorded?: boolean | undefined;
  /** The last check could not tell whether the agent finished. */
  readonly checked?: boolean;
}) {
  const { t } = useTranslation();

  return (
    <span role="status" data-unknown-status="">
      {t(
        unrecorded
          ? 'workflowExecution.nowGrammar.unrecordedLine'
          : checked
            ? 'workflowExecution.refusal.outcomeStillUnknown'
            : 'workflowExecution.nowGrammar.unknownLine',
      )}
    </span>
  );
}
