import { describe, expect, it } from 'vitest';
import { agentIdentityBudget, agentPickerFit } from './agentPickerFit';
const host = {
  available: 800,
  identityWidth: 210,
  identityGap: 10,
  barMeasure: 160,
  quotaGap: 16,
  quotaCount: 2,
  captionWidth: 40,
  metadataWidth: 80,
  captionGap: 12,
};

describe('content-fit provider composition', () => {
  it('budgets an unavailable status and the larger glyph before availability refresh can change them', () => {
    const identityWidth = agentIdentityBudget({
      logoWidth: 28,
      logoGap: 10,
      nameWidth: 90,
      nameStatusGap: 12,
      statusLabelWidths: [48, 64, 100],
      statusGlyphWidth: 16,
      statusGlyphGap: 6,
    });
    expect(identityWidth).toBe(262);
    // Both sides of the former620px flip use one budget, not available48+dot6 vs unavailable64+icon16.
    expect(agentPickerFit({ ...host, available: 590, identityWidth })).toMatchObject({
      row: false,
      identityWidth: 262,
    });
    expect(agentPickerFit({ ...host, available: 930, identityWidth })).toMatchObject({
      row: true,
      identityWidth: 262,
    });
  });
  it('keeps the known identity/settings track before limits, after arrival and after long stale/reset metadata', () => {
    const pending = agentPickerFit({
      ...host,
      quotaCount: 0,
      quotaGap: 0,
      captionWidth: 0,
      metadataWidth: 0,
    });
    const ready = agentPickerFit(host);
    const stale = agentPickerFit({ ...host, captionWidth: 200, metadataWidth: 400 });
    expect([pending.row, ready.row, stale.row]).toEqual([true, true, true]);
    expect([pending.identityWidth, ready.identityWidth, stale.identityWidth]).toEqual([
      210, 210, 210,
    ]);
    expect(ready.columns).toBe(2);
    expect(stale.columns).toBe(1);
    expect(stale.metadataBelow).toBe(true);
  });
  it('uses narrow cards while independently allowing a readable pair of quota columns', () => {
    expect(agentPickerFit({ ...host, available: 430 })).toMatchObject({
      row: false,
      columns: 2,
      metadataBelow: false,
    });
    expect(agentPickerFit({ ...host, available: 270 })).toMatchObject({
      row: false,
      columns: 1,
      metadataBelow: false,
    });
  });
  it('uses actual window count, preserving a single window and wrapping three without fake slots', () => {
    expect(agentPickerFit({ ...host, quotaCount: 1 }).columns).toBe(1);
    expect(agentPickerFit({ ...host, quotaCount: 3 }).columns).toBe(2);
  });
});
