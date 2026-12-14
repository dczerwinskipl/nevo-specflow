export interface AgentPickerLayout {
  row: boolean;
  identityWidth: number;
  columns: 1 | 2;
  metadataBelow: boolean;
}

/** Identity/settings tracks depend on the host and identity, never on a telemetry result. */
export function agentPickerFit(measure: {
  available: number;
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
    available,
    identityGap,
    barMeasure,
    quotaCount,
    quotaGap,
    captionWidth,
    metadataWidth,
    captionGap,
  } = measure;
  const identityWidth = Math.ceil(measure.identityWidth);
  const row = available >= identityWidth + identityGap + barMeasure * 2 + barMeasure / 10;
  const quotaWidth = available - (row ? identityWidth + identityGap : 0);
  const minimum = Math.max(barMeasure, captionWidth + metadataWidth + captionGap);
  const columns: 1 | 2 = quotaCount > 1 && quotaWidth >= minimum * 2 + quotaGap ? 2 : 1;

  return {
    row,
    identityWidth,
    columns,
    metadataBelow:
      captionWidth + metadataWidth + captionGap > (quotaWidth - (columns - 1) * quotaGap) / columns,
  };
}
