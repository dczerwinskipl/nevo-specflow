import type { TFunction } from 'i18next';
import { useCallback, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Collapsible, InlineNote, Progress, Typography, cn } from '@nevo/ui';
import type { TelemetrySnapshot } from '@nevo/specflow-contracts/sessions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { StaleMark } from '../../shared/StaleMark';
import {
  LimitResetTime,
  formatResetTime,
  limitFillStyle,
  limitValueClassName,
  limitWindowName,
} from '../../limits/limitPresentation';
import {
  limitToneOfPercentage,
  selectLimitWindows,
  type LimitTone,
} from '../../limits/limitWindows';
import { isLimitsRefreshOffered, isTelemetryVisible } from './sessionTelemetry';
import type { LimitsRefreshControl } from './sessionContextTypes';

type TokenReading = TelemetrySnapshot['usage']['session'];
type MoneyReading = TelemetrySnapshot['cost']['session'];

/**
 * Low-emphasis "Session details" (full-session.md "Context"): token usage, cost,
 * context occupancy and rate limits, placed last in Context — after Related Tasks — and never
 * competing visually with the three Primary-adjacent sections above it. Data comes from the
 * Session telemetry API (reference.api.session-telemetry) through `sessionTelemetryStore.ts`.
 *
 * Every dimension degrades independently: a `Reading` with `status: 'unavailable'` (or with no
 * meaningful sub-values even when `available`/`partial`) simply omits its own line, never a
 * placeholder/zero. When every dimension is unavailable this whole section renders nothing, the
 * same "missing data hides the section" rule the rest of `SessionContext` already follows.
 *
 * Hierarchy:
 * - Cost and token usage are aggregated top-level stat cells (a compact `title-md` tabular value over a muted caption),
 *   not inline label+value sentences — `StatCell`.
 * - The full cache-read/cache-write/reasoning token breakdown is real information but does not
 *   permanently occupy space: it sits behind a collapsed-by-default `Collapsible` ("Pozostałe
 *   statystyki tokenów"), expanded on demand.
 * - Context-window occupancy and provider rate limits are NOT the same kind of percentage (one is
 *   "how full is the model's context window", the other is "how much of a provider quota window
 *   is used") and must not read as one undifferentiated list of bars — they are two separate
 *   `<section>`s ("Zużycie sesji" / "Limity dostawcy"), each with its own heading.
 * - Provider limits follow the agent picker's window rule (`selectLimitWindows`): for each window
 *   length the most used window, shortest first, a model group's window named with its group; the
 *   rest is counted as "+N more". Each renders as a full-width stacked row (label + value header,
 *   then the bar, then its reset time whenever it is known), so at a ~330 px Secondary each bar
 *   keeps the full column width. The value text takes the bar's tier colour, as on the picker.
 *
 * Every percentage shown here is unambiguously a "how much is USED" figure, never "how much is
 * left": `usedShare`/`formatContextOccupancy` both compute the used share (a remaining-only percent
 * window as 100 − remaining), and the visible value text spells that out ("43% zajęte" / "43% used", "47%
 * wykorzystane" / "47% used") instead of a bare, directionless "43%".
 *
 * "Zużycie sesji" is session-scoped by its title: `TelemetrySnapshot.usage`/
 * `.cost` carry an optional sibling `turn` reading next to `session`, but no reviewed UX places
 * it and nothing else in this UI reads it yet.
 * This section still only ever reads `.session` labelled honestly as
 * such rather than inventing a Turn/Session split the data/product has not decided on.
 *
 * Unlike cost/tokens, "Model context window" is
 * NOT a session aggregate — architecturally, a model's context window is scoped to one Turn/model
 * invocation. It still renders inside the "Zużycie sesji" section (there is nowhere better for a
 * single always-visible row), but `LimitRow`'s `scopeCaption` names the actual Turn/model it
 * measures (`formatContextWindowScope`, reading `ContextUsage.turnId`/`.modelId` — already real,
 * already populated data, unlike `usage.turn`/`cost.turn` above) instead of silently inheriting
 * the section's "for the whole session" claim.
 *
 * Provider limits carry the only refresh (full-session.md "Context"): a ghost "Odśwież" in their
 * heading row, offered when the reading is `refreshable` and the user may manage the Session
 * (`limitsRefresh` present). With the control the section stays even without rows, saying why;
 * `NOT_AUTHORIZED` limits render nothing at all. `migration` is not shown (full-session.md
 * "Context").
 */
export function SessionTelemetrySection({
  telemetry,
  runningTurnId,
  limitsRefresh,
}: {
  telemetry?: TelemetrySnapshot;
  /** The Turn in flight right now, if any (`SessionContextViewModel.runningTurnId`). Decides
   * whether the context-window measurement is captioned as the current or the last Turn. */
  runningTurnId?: string;
  /** The limits refresh command; absent when the user may not manage the Session. */
  limitsRefresh?: LimitsRefreshControl;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const usageTitleId = useId();
  const limitsTitleId = useId();
  const limitsHeading = useRef<HTMLHeadingElement | null>(null);
  // Focus on the heading (after a refusal) must not fall to the document when the section goes.
  const attachLimitsHeading = useCallback((node: HTMLHeadingElement | null) => {
    limitsHeading.current = node;
    if (!node) {
      return;
    }

    return () => {
      limitsHeading.current = null;
      if (node.ownerDocument.activeElement === node) {
        node.closest<HTMLElement>('[data-context-focus-fallback]')?.focus();
      }
    };
  }, []);
  const canRefresh = !!limitsRefresh && !limitsRefresh.refused;
  // The first Turn is running and no usage was observed yet: its tokens are on the way.
  const awaitingFirstUsage =
    !!runningTurnId &&
    telemetry?.usage.session.status === 'unavailable' &&
    telemetry.usage.session.reason === 'NOT_OBSERVED';

  if (
    !telemetry ||
    (!isTelemetryVisible(telemetry, canRefresh) &&
      !awaitingFirstUsage &&
      !limitsRefresh?.refusedNote)
  ) {
    return null;
  }

  const snapshot = telemetry;
  const costStat = formatCostStat(snapshot.cost.session, t, i18n.language);
  const tokensStat = awaitingFirstUsage
    ? {
        text: '— / —',
        note: t('sessions.context.sessionDetails.updatingNote'),
        stale: false,
      }
    : formatTokensStat(snapshot.usage.session, t, i18n.language);
  const tokenBreakdown = formatTokenBreakdown(snapshot.usage.session, t, i18n.language);
  const contextStat = formatContextOccupancy(snapshot.context);
  const limits = formatLimitWindows(snapshot.limits, t, i18n.language, now);
  const limitsMasked =
    snapshot.limits.status === 'unavailable' && snapshot.limits.reason === 'NOT_AUTHORIZED';
  const refreshOffered = isLimitsRefreshOffered(snapshot, canRefresh);
  const showLimits = !limitsMasked && (!!limits || refreshOffered || !!limitsRefresh?.refusedNote);
  // One indicator for a refresh in flight: the control's own label (full-session.md "Context").
  const refreshPending =
    !!limitsRefresh?.sending ||
    (snapshot.refresh.state !== 'idle' && snapshot.refresh.groups.includes('limits'));
  const refreshBlocked = refreshPending || !!limitsRefresh?.coolingDown;
  const notes = [
    limitsReadingNote(snapshot.limits, !!limits, refreshOffered),
    limitsCommandNote(limitsRefresh),
  ].filter((note) => note !== undefined);
  const politeNotes = notes.filter((note) => note.tone !== 'danger');
  const alertNotes = notes.filter((note) => note.tone === 'danger');

  const hasUsageSection = !!costStat || !!tokensStat || !!contextStat || !!tokenBreakdown;
  if (!hasUsageSection && !showLimits) {
    return null;
  }

  // `aria-disabled` keeps focus on the control while it waits; the handler ignores presses.
  const pressRefresh = async () => {
    if (!limitsRefresh || refreshBlocked) {
      return;
    }

    if ((await limitsRefresh.refresh()) === 'refused') {
      // The control is gone for this mount: focus lands on its section instead of the document.
      limitsHeading.current?.focus();
    }
  };

  return (
    <div className="grid gap-6">
      {hasUsageSection && (
        <section className="grid gap-3" aria-labelledby={usageTitleId}>
          {/* The title alone says it is session-wide ("Zużycie sesji"); a "w całej sesji" caption
              next to it only repeated it. */}
          <Typography as="h3" id={usageTitleId} variant="section-label">
            {t('sessions.context.sessionDetails.usageTitle')}
          </Typography>
          {(costStat ?? tokensStat) && (
            <div className="grid gap-2">
              {/* Cost sizes to its (short) value; tokens take the rest, so neither column wraps. */}
              <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-8">
                {costStat && (
                  <StatCell
                    value={costStat.text}
                    caption={costStat.caption}
                    note={costStat.note}
                    stale={costStat.stale}
                  />
                )}
                {tokensStat && (
                  <StatCell
                    value={tokensStat.text}
                    caption={t('sessions.context.sessionDetails.tokensStatLabel')}
                    note={tokensStat.note}
                    stale={tokensStat.stale}
                  />
                )}
              </div>
              {costStat?.helpText && (
                <Typography variant="body-sm" className="text-content-muted">
                  {costStat.helpText}
                </Typography>
              )}
              {(Boolean(costStat?.incomplete) || Boolean(tokensStat?.incomplete)) && (
                <Typography variant="body-sm" className="text-content-muted">
                  {t('sessions.context.sessionDetails.incompleteDataHelp')}
                </Typography>
              )}
            </div>
          )}
          {contextStat && (
            <LimitRow
              label={t('sessions.context.sessionDetails.contextWindowTitle')}
              percentage={contextStat.percentage}
              tone={limitToneOfPercentage(contextStat.percentage)}
              // Occupancy is not a quota: only its bar steps by tier, its value stays plain.
              valueTone={false}
              valueText={t('sessions.context.sessionDetails.contextOccupancyValue', {
                value: new Intl.NumberFormat(i18n.language).format(contextStat.percentage),
              })}
              stale={contextStat.stale}
              scopeCaption={formatContextWindowScope(
                contextStat.turnId,
                contextStat.modelId,
                runningTurnId,
                t,
              )}
            />
          )}
          {tokenBreakdown && (
            // The trigger owns `px-control-padding-compact`; bleeding the whole disclosure by the
            // same token puts its chevron on the content edge shared by the rows above, while the
            // hover surface extends into the host padding (no local padding override).
            <Collapsible className="-mx-control-padding-compact">
              <Collapsible.Trigger className="text-body-sm">
                {t('sessions.context.sessionDetails.tokenBreakdownLabel')}
              </Collapsible.Trigger>
              <Collapsible.Content>
                <div className="grid gap-1.5">
                  <dl className="grid gap-1.5">
                    {tokenBreakdown.rows.map((row) => (
                      <div
                        key={row.label}
                        className="flex min-w-0 items-baseline justify-between gap-4"
                      >
                        <dt className="text-body-sm text-content-secondary">{row.label}</dt>
                        <dd className="text-body-sm tabular-nums text-content-primary">
                          {row.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {tokenBreakdown.stale && <StaleMark />}
                </div>
              </Collapsible.Content>
            </Collapsible>
          )}
        </section>
      )}
      {showLimits && (
        // Spacing by margins, not `gap`: the two live regions below stay mounted while empty.
        <section className="grid" aria-labelledby={limitsTitleId}>
          <div className="flex flex-wrap items-baseline gap-2">
            <Typography
              ref={attachLimitsHeading}
              as="h3"
              id={limitsTitleId}
              tabIndex={-1}
              variant="section-label"
              className="outline-none"
            >
              {t('sessions.context.sessionDetails.limitsTitle')}
            </Typography>
            {refreshOffered && (
              <Button
                variant="ghost"
                size="sm"
                leadingIcon="refresh"
                className="ml-auto"
                aria-disabled={refreshBlocked || undefined}
                // The visible "Odśwież" relies on the heading; the name says what it refreshes.
                aria-label={
                  refreshPending
                    ? undefined
                    : t('sessions.context.sessionDetails.refreshLimitsLabel')
                }
                onClick={() => void pressRefresh()}
              >
                {refreshPending
                  ? t('sessions.context.sessionDetails.refreshingLimits')
                  : t('sessions.context.sessionDetails.refreshLimits')}
              </Button>
            )}
          </div>
          {limits && (
            // One full-width row per window (label + value header, then the bar), never two
            // cramped columns: at ~330 px the side-by-side split left each bar a few dozen px.
            <div className="mt-3 grid gap-4">
              {limits.windows.map((window) => (
                <LimitRow
                  key={window.id}
                  label={window.label}
                  percentage={window.percentage}
                  tone={window.tone}
                  valueText={window.valueText}
                  stale={window.stale}
                  reset={window.reset}
                />
              ))}
            </div>
          )}
          {limits && limits.extra > 0 && (
            <Typography variant="body-sm" className="mt-3 text-content-muted tabular-nums">
              {t('sessions.context.sessionDetails.moreLimitWindows', { value: limits.extra })}
            </Typography>
          )}
          {/* One persistent region per politeness; only the text inside changes. */}
          <div role="status">
            {politeNotes.map((note) => (
              <LimitsNoteLine key={note.key} note={note} />
            ))}
          </div>
          <div role="alert">
            {alertNotes.map((note) => (
              <LimitsNoteLine key={note.key} note={note} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

type LimitsNoteKey =
  | 'limitsNotRead'
  | 'refreshFailed'
  | 'limitsReadFailed'
  | 'refreshCooldown'
  | 'refreshUnavailable'
  | 'refreshRejected'
  | 'refreshUnconfirmed';
interface LimitsNote {
  key: LimitsNoteKey;
  tone: 'info' | 'attention' | 'danger';
}

/** What the limits reading itself says when it has no rows or its last refresh failed. */
function limitsReadingNote(
  reading: TelemetrySnapshot['limits'],
  hasRows: boolean,
  refreshOffered: boolean,
): LimitsNote | undefined {
  if (reading.reason === 'REFRESH_FAILED') {
    if (hasRows) {
      return { key: 'refreshFailed', tone: 'attention' };
    }

    if (reading.status === 'unavailable' && refreshOffered) {
      return { key: 'limitsReadFailed', tone: 'attention' };
    }
  }

  return !hasRows && refreshOffered ? { key: 'limitsNotRead', tone: 'info' } : undefined;
}

/** What the last refresh command left for the user to know (refusal, unconfirmed, cooldown). */
function limitsCommandNote(refresh: LimitsRefreshControl | undefined): LimitsNote | undefined {
  if (refresh?.refusedNote) {
    return { key: 'refreshUnavailable', tone: 'info' };
  }

  if (refresh?.unconfirmed) {
    return { key: 'refreshUnconfirmed', tone: 'danger' };
  }

  if (refresh?.rejected) {
    return { key: 'refreshRejected', tone: 'attention' };
  }

  return refresh?.coolingDown ? { key: 'refreshCooldown', tone: 'info' } : undefined;
}

/** `InlineNote` has no live region of its own: info and attention notes go to the section's polite
 * status region, only an unconfirmed request to its alert region (full-session.md "Context"). */
function LimitsNoteLine({ note }: { note: LimitsNote }) {
  const { t } = useTranslation();

  return (
    <InlineNote tone={note.tone} className="mt-3">
      {t(`sessions.context.sessionDetails.${note.key}`)}
    </InlineNote>
  );
}

/** A top-level aggregate stat (cost, token usage): a compact inspector-sized number over a muted
 * caption, never inline label+value text, so telemetry does not read as one
 * undifferentiated font. `note` is a second, smaller muted line for a caveat that
 * belongs with the number itself (cost basis/meaning), not a separate sentence. */
function StatCell({
  value,
  caption,
  note,
  stale,
}: {
  value: string;
  caption: string;
  note?: string;
  stale: boolean;
}) {
  return (
    <div className="grid min-w-0 content-start gap-0.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
        <Typography variant="title-md" className="tabular-nums">
          {value}
        </Typography>
        {stale && <StaleMark />}
      </div>
      <Typography variant="body-sm" className="text-content-muted">
        {caption}
      </Typography>
      {note && (
        <Typography variant="body-sm" className="text-content-muted">
          {note}
        </Typography>
      )}
    </div>
  );
}

/**
 * A limit-type value (context-window occupancy, a rate-limit window): the canonical DS `Progress`
 * composition (label + bar + value), the same grammar `Progress.stories.tsx`'s `WithMetadata`
 * story already establishes for this component, with the fill and the value's colour stepped by
 * usage tier (`LimitTone`, shared with the agent picker). A window without a used share is not
 * shown at all (`selectLimitWindows`), never as a fake or zero bar.
 *
 * `scopeCaption` (context-window occupancy only, see `formatContextWindowScope`): this row sits
 * inside a section titled "Zużycie sesji" (session-wide), which is
 * accurate for the cost/token stat cells next to it but NOT for context-window occupancy — a
 * model's context window is architecturally scoped to one Turn/model invocation, never summed
 * across a Session. Rather than inventing a Session-wide number that doesn't exist, this small
 * sub-caption names the actual Turn/model the percentage is for, so the row doesn't silently
 * inherit the ambient "whole session" claim it sits under.
 */
function LimitRow({
  label,
  percentage,
  tone,
  valueTone = true,
  valueText,
  stale,
  scopeCaption,
  reset,
}: {
  label: string;
  percentage: number;
  /** The usage tier: the bar's fill and, with `valueTone`, the value's colour. */
  tone: LimitTone;
  /** The value takes the tier colour (a provider limit, as on the agent picker). */
  valueTone?: boolean;
  valueText: string;
  stale: boolean;
  scopeCaption?: string;
  /** When the window resets (a provider limit), shown whenever it is known. */
  reset?: string;
}) {
  const labelId = useId();

  return (
    <div className="grid min-w-0 gap-1.5">
      {/* Header: label left, value right on one line; the bar below spans the whole column. */}
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <Typography id={labelId} variant="body-sm" className="text-content-secondary">
            {label}
          </Typography>
          {stale && <StaleMark />}
        </span>
        <Typography
          variant="body-sm"
          className={cn(
            'ml-auto tabular-nums',
            valueTone ? limitValueClassName[tone] : 'text-content-primary',
          )}
        >
          {valueText}
        </Typography>
      </div>
      <Progress
        value={percentage}
        max={100}
        aria-labelledby={labelId}
        style={limitFillStyle(tone)}
      />
      {reset && <LimitResetTime time={reset} />}
      {scopeCaption && (
        <Typography variant="body-sm" className="text-content-muted">
          {scopeCaption}
        </Typography>
      )}
    </div>
  );
}

interface FormattedLine {
  text: string;
  stale: boolean;
}

/** A `StatCell` value with its optional qualifying note. */
interface StatLine extends FormattedLine {
  note?: string;
  incomplete?: boolean;
}

interface CostStatLine extends StatLine {
  caption: string;
  helpText?: string;
}

interface TokenBreakdownRow {
  readonly label: string;
  readonly value: string;
}

interface TokenBreakdown {
  readonly rows: readonly TokenBreakdownRow[];
  readonly stale: boolean;
}

/** Big-number stat cell for input/output tokens — locale-compact notation (`12.4K`/`12,4 tys.`),
 * never the full joined breakdown sentence (that moved to `formatTokenBreakdown`, behind the
 * collapsed disclosure). `undefined` when neither figure was observed at all. */
function formatTokensStat(
  reading: TokenReading,
  t: TFunction,
  locale: string,
): StatLine | undefined {
  if (reading.status === 'unavailable' || !reading.value) {
    return undefined;
  }

  const { inputTokens, outputTokens } = reading.value;
  if (inputTokens === undefined && outputTokens === undefined) {
    return undefined;
  }

  const format = (amount: number | undefined) =>
    amount === undefined
      ? '—'
      : new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(
          amount,
        );

  return {
    text: `${format(inputTokens)} / ${format(outputTokens)}`,
    note: coverageNote(reading, t),
    incomplete: reading.status === 'partial',
    stale: reading.freshness === 'stale',
  };
}

/** The Runtime decides both states for tokens and cost alike: a partial reading is a lower
 * bound (some Turns or counters are missing), which wins over Turns still running. */
function coverageNote(
  reading: Exclude<TokenReading | MoneyReading, { status: 'unavailable' }>,
  t: TFunction,
): string | undefined {
  if (reading.status === 'partial') {
    return t('sessions.context.sessionDetails.incompleteDataNote');
  }

  return reading.value.coverage.pendingTurns > 0
    ? t('sessions.context.sessionDetails.updatingNote')
    : undefined;
}

/** The detailed token breakdown (cache reads/writes, reasoning) that now lives behind the
 * collapsed "Pozostałe statystyki tokenów" disclosure instead of permanently occupying space next
 * to the input/output stat cell. `undefined` when none of these three dimensions were observed —
 * the disclosure itself then does not render at all, same "missing data hides the row" rule as
 * every other dimension here. */
function formatTokenBreakdown(
  reading: TokenReading,
  t: TFunction,
  locale: string,
): TokenBreakdown | undefined {
  if (reading.status === 'unavailable' || !reading.value) {
    return undefined;
  }

  const value = reading.value;
  const rows: TokenBreakdownRow[] = [];
  // All callers below use catalogue keys; i18next's typed overloads cannot prove this
  // for a variable key and reject a direct cast in v27. Keep the assertion local.
  const translateDynamic = t as unknown as (key: string) => string;
  const push = (amount: number | undefined, key: string) => {
    if (amount !== undefined) {
      rows.push({
        label: translateDynamic(key),
        value: new Intl.NumberFormat(locale).format(amount),
      });
    }
  };

  push(value.uncachedInputTokens, 'sessions.context.sessionDetails.uncachedInputTokens');
  push(value.cacheReadTokens, 'sessions.context.sessionDetails.cacheReadTokens');
  push(value.cacheWriteTokens, 'sessions.context.sessionDetails.cacheWriteTokens');
  push(value.reasoningTokens, 'sessions.context.sessionDetails.reasoningTokens');

  if (rows.length === 0) {
    return undefined;
  }

  return { rows, stale: reading.freshness === 'stale' };
}

function formatCostStat(
  reading: MoneyReading,
  t: TFunction,
  locale: string,
): CostStatLine | undefined {
  if (reading.status === 'unavailable' || !reading.value) {
    return undefined;
  }

  const { amount, currency, basis, meaning } = reading.value;
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) {
    return undefined;
  }

  const formattedAmount = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(numericAmount);

  const caption =
    meaning === 'api-equivalent'
      ? t('sessions.context.sessionDetails.costEstimatedApiLabel')
      : meaning === 'billed'
        ? basis === 'estimated'
          ? t('sessions.context.sessionDetails.costEstimatedChargeLabel')
          : t('sessions.context.sessionDetails.costBilledLabel')
        : basis === 'estimated'
          ? t('sessions.context.sessionDetails.costEstimatedUnconfirmedLabel')
          : t('sessions.context.sessionDetails.costUnconfirmedLabel');

  return {
    text: formattedAmount,
    caption,
    note: coverageNote(reading, t),
    helpText:
      meaning === 'api-equivalent'
        ? t('sessions.context.sessionDetails.costApiEquivalentHelp')
        : undefined,
    incomplete: reading.status === 'partial',
    stale: reading.freshness === 'stale',
  };
}

/** `occupiedTokens / capacityTokens`: unambiguously "how much of the model's context window is
 * USED", never "how much is left" — the value text built from this (`contextOccupancyValue`)
 * spells that out explicitly rather than showing a bare, directionless percentage. Also carries
 * `turnId`/`modelId` straight through from `ContextUsage` (already real, observed data — see
 * `formatContextWindowScope`), so the caller can attribute the percentage to the Turn/model it
 * actually measures instead of leaving that implicit. */
function formatContextOccupancy(
  reading: TelemetrySnapshot['context'],
): { percentage: number; stale: boolean; turnId?: string; modelId?: string } | undefined {
  if (reading.status === 'unavailable' || !reading.value) {
    return undefined;
  }

  const { occupiedTokens, capacityTokens, turnId, modelId } = reading.value;
  if (
    occupiedTokens === undefined ||
    capacityTokens === undefined ||
    capacityTokens <= 0 ||
    occupiedTokens < 0
  ) {
    return undefined;
  }

  const percentage = Math.min(100, Math.round((occupiedTokens / capacityTokens) * 100));

  return { percentage, stale: reading.freshness === 'stale', turnId, modelId };
}

/**
 * "Model context window" sits inside a section
 * titled as session-wide ("Zużycie sesji"), but a model's context window is
 * architecturally scoped to ONE Turn/model invocation, never summed or meaningful across a whole
 * Session — unlike cost/token usage next to it, which genuinely ARE session aggregates. Labelling
 * the row "for the whole session" by ambient proximity would be a real (if implicit) scope claim
 * this data cannot back up.
 *
 * This does NOT require new data: `ContextUsage.turnId`/`.modelId` are already part of the
 * documented contract and already populated by the demo fixtures (unlike `usage.turn`/`cost.turn`,
 * which no fixture populates — that gap is real and stays unfixed). When at least one of
 * `turnId`/`modelId` is present, this names it explicitly instead of leaving the row to silently
 * inherit the section's "whole session" caption. `undefined` when the reading carries neither (the
 * row's own label, "Model context window", makes no explicit Session-wide claim on its own, so
 * omitting the caption here is honest, not misleading — it just can't say MORE than that). */
function formatContextWindowScope(
  turnId: string | undefined,
  modelId: string | undefined,
  runningTurnId: string | undefined,
  t: TFunction,
): string | undefined {
  // "Current Turn" only when the measured Turn is the one in flight right now; a measurement whose
  // Turn has settled (no running Turn, or a newer one running that has not been measured yet) is
  // the last Turn's. Never inferred from the Session's own status: an active Session that is
  // ready for the next message has no running Turn. The technical Turn id stays out of the view.
  if (turnId) {
    const current = turnId === runningTurnId;
    if (modelId) {
      return current
        ? t('sessions.context.sessionDetails.contextWindowScopeTurnAndModel', { model: modelId })
        : t('sessions.context.sessionDetails.contextWindowScopeLastTurnAndModel', {
            model: modelId,
          });
    }

    return current
      ? t('sessions.context.sessionDetails.contextWindowScopeTurnOnly')
      : t('sessions.context.sessionDetails.contextWindowScopeLastTurnOnly');
  }

  if (modelId) {
    return t('sessions.context.sessionDetails.contextWindowScopeModelOnly', { model: modelId });
  }

  return undefined;
}

interface LimitRowData {
  id: string;
  label: string;
  percentage: number;
  tone: LimitTone;
  valueText: string;
  stale: boolean;
  reset?: string;
}

/** The limit rows by the picker's rule (`selectLimitWindows`), with every known reset time. */
function formatLimitWindows(
  reading: TelemetrySnapshot['limits'],
  t: TFunction,
  locale: string,
  now: number,
): { windows: LimitRowData[]; extra: number } | undefined {
  const selection = selectLimitWindows(reading, now);
  if (!selection) {
    return undefined;
  }

  const windows = selection.shown.map((entry): LimitRowData => ({
    id: entry.window.windowId,
    label: limitWindowName(entry.window, 'full', t),
    percentage: entry.percentage,
    tone: entry.tone,
    valueText: t('sessions.context.sessionDetails.rateLimitUsedPercent', {
      value: new Intl.NumberFormat(locale).format(entry.percentage),
    }),
    stale: entry.stale,
    ...(entry.resetsAt ? { reset: formatResetTime(entry.resetsAt, locale, now) } : {}),
  }));

  return { windows, extra: selection.hidden };
}
