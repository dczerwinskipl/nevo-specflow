export interface AgentPickerLayout {
  /** The cards stand side by side, one column each. */
  beside: boolean;
  row: boolean;
  identityWidth: number;
  /** The status column of a row: every status starts at one edge. */
  statusWidth: number;
  columns: 1 | 2;
  metadataBelow: boolean;
  /** A dialog: less space, and the limits share a line on a phone too. */
  dense: boolean;
}

/** The widest status this catalogue can show, with its glyph. */
export function agentStatusBudget(measure: {
  statusLabelWidths: readonly number[];
  statusGlyphWidth: number;
  statusGlyphGap: number;
}): number {
  return Math.ceil(
    Math.max(0, ...measure.statusLabelWidths) + measure.statusGlyphWidth + measure.statusGlyphGap,
  );
}

/** Use the complete known vocabulary/glyph measure, rather than the live availability state. */
export function agentIdentityBudget(measure: {
  logoWidth: number;
  logoGap: number;
  nameWidth: number;
  nameStatusGap: number;
  statusLabelWidths: readonly number[];
  statusGlyphWidth: number;
  statusGlyphGap: number;
}): number {
  return Math.ceil(
    measure.logoWidth +
      measure.logoGap +
      measure.nameWidth +
      measure.nameStatusGap +
      agentStatusBudget(measure),
  );
}

/** Identity/settings tracks depend on the host and identity, never on a telemetry result. */
export function agentPickerFit(measure: {
  /** The host is a wide form that may put the cards side by side; others keep full-width rows. */
  sideBySide: boolean;
  /** The host is a dialog: a shorter bar is enough for two limits on one line. */
  dense?: boolean;
  /** The picker's width. */
  width: number;
  /** The card's own horizontal padding. */
  inset: number;
  cardCount: number;
  cardGap: number;
  identityWidth: number;
  statusWidth: number;
  identityGap: number;
  barMeasure: number;
  quotaCount: number;
  quotaGap: number;
  captionWidth: number;
  metadataWidth: number;
  captionGap: number;
}): AgentPickerLayout {
  const {
    sideBySide,
    dense = false,
    width,
    inset,
    cardCount,
    cardGap,
    identityGap,
    barMeasure,
    quotaCount,
    quotaGap,
    captionWidth,
    metadataWidth,
    captionGap,
  } = measure;
  const identityWidth = Math.ceil(measure.identityWidth);
  // The host says whether its cards may share one row (Create); New Session keeps rows, where cards
  // would be tall, narrow and mostly empty. Then only the width and the number of agents decide, as
  // soon as each card keeps a readable measure: a long status goes under the name.
  const besideAvailable = (width - (cardCount - 1) * cardGap) / Math.max(cardCount, 1) - inset;
  const beside = sideBySide && cardCount > 1 && besideAvailable >= barMeasure * 1.6;
  const available = beside ? besideAvailable : width - inset;
  const row =
    !beside && available >= identityWidth + identityGap + barMeasure * 2 + barMeasure / 10;
  const quotaWidth = available - (row ? identityWidth + identityGap : 0);
  const minimum = Math.max(
    dense ? barMeasure * 0.7 : barMeasure,
    captionWidth + metadataWidth + captionGap,
  );
  const columns: 1 | 2 = quotaCount > 1 && quotaWidth >= minimum * 2 + quotaGap ? 2 : 1;

  return {
    beside,
    row,
    identityWidth,
    statusWidth: measure.statusWidth,
    columns,
    dense,
    metadataBelow:
      captionWidth + metadataWidth + captionGap > (quotaWidth - (columns - 1) * quotaGap) / columns,
  };
}
