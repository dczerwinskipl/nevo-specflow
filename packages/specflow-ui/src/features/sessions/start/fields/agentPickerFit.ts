export interface AgentPickerLayout {
  /** The cards stand side by side, one column each. */
  beside: boolean;
  row: boolean;
  identityWidth: number;
  columns: 1 | 2;
  metadataBelow: boolean;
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
      Math.max(0, ...measure.statusLabelWidths) +
      measure.statusGlyphWidth +
      measure.statusGlyphGap,
  );
}

/** Identity/settings tracks depend on the host and identity, never on a telemetry result. */
export function agentPickerFit(measure: {
  /** The picker's width. */
  width: number;
  /** The card's own horizontal padding. */
  inset: number;
  cardCount: number;
  cardGap: number;
  identityWidth: number;
  identityGap: number;
  barMeasure: number;
  quotaCount: number;
  quotaGap: number;
  captionWidth: number;
  metadataWidth: number;
  captionGap: number;
}): AgentPickerLayout {
  const {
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
  // A wide host: a full-width row would stretch a few short facts across it, so the cards share it
  // instead, as soon as each keeps a readable measure. A long status goes under the name, so the
  // choice depends on the host and the number of agents alone.
  const besideAvailable = (width - (cardCount - 1) * cardGap) / Math.max(cardCount, 1) - inset;
  const beside = cardCount > 1 && besideAvailable >= barMeasure * 1.35;
  const available = beside ? besideAvailable : width - inset;
  const row =
    !beside && available >= identityWidth + identityGap + barMeasure * 2 + barMeasure / 10;
  const quotaWidth = available - (row ? identityWidth + identityGap : 0);
  const minimum = Math.max(barMeasure, captionWidth + metadataWidth + captionGap);
  const columns: 1 | 2 = quotaCount > 1 && quotaWidth >= minimum * 2 + quotaGap ? 2 : 1;

  return {
    beside,
    row,
    identityWidth,
    columns,
    metadataBelow:
      captionWidth + metadataWidth + captionGap > (quotaWidth - (columns - 1) * quotaGap) / columns,
  };
}
