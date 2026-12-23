import { describe, expect, it } from 'vitest';
import { agentIdentityBudget, agentPickerFit } from './agentPickerFit';
const host = {
  sideBySide: false,
  width: 660,
  inset: 0,
  cardCount: 3,
  cardGap: 12,
  identityWidth: 210,
  statusWidth: 100,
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
    expect(agentPickerFit({ ...host, width: 590, identityWidth })).toMatchObject({
      row: false,
      identityWidth: 262,
    });
    expect(agentPickerFit({ ...host, width: 660, identityWidth })).toMatchObject({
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
    expect(agentPickerFit({ ...host, width: 430 })).toMatchObject({
      row: false,
      columns: 2,
      metadataBelow: false,
    });
    expect(agentPickerFit({ ...host, width: 270 })).toMatchObject({
      row: false,
      columns: 1,
      metadataBelow: false,
    });
  });
  it('keeps two limits on one line on a phone inside a dialog, unless their words need more', () => {
    const phone = { ...host, width: 314, inset: 28, dense: true };
    expect(agentPickerFit({ ...phone, dense: false }).columns).toBe(1);
    expect(agentPickerFit({ ...phone, captionWidth: 15, metadataWidth: 30 }).columns).toBe(2);
    expect(agentPickerFit({ ...phone, captionWidth: 15, metadataWidth: 130 }).columns).toBe(1);
  });
  it('uses actual window count, preserving a single window and wrapping three without fake slots', () => {
    expect(agentPickerFit({ ...host, quotaCount: 1 }).columns).toBe(1);
    expect(agentPickerFit({ ...host, quotaCount: 3 }).columns).toBe(2);
  });
  it('puts the cards of a wide form side by side once each keeps a readable measure, whatever the limits say', () => {
    const wide = { ...host, sideBySide: true, width: 1129, inset: 28 };
    expect(agentPickerFit(wide)).toMatchObject({ beside: true, row: false, columns: 2 });
    // Late or long limits never change that choice, only their own columns.
    expect(agentPickerFit({ ...wide, quotaCount: 0 }).beside).toBe(true);
    expect(agentPickerFit({ ...wide, metadataWidth: 200 })).toMatchObject({
      beside: true,
      columns: 1,
    });
    expect(agentPickerFit({ ...wide, width: 900 })).toMatchObject({ beside: true, columns: 1 });
    // A tablet keeps rows: three narrow cards there would be tall and mostly empty.
    expect(agentPickerFit({ ...wide, width: 790 })).toMatchObject({ beside: false, row: true });
    // New Session keeps rows at every width, with two agents too.
    for (const width of [1060, 800, 700]) {
      expect(agentPickerFit({ ...wide, sideBySide: false, cardCount: 2, width })).toMatchObject({
        beside: false,
        row: true,
        columns: 2,
      });
    }

    // A single agent has nothing to stand beside.
    expect(agentPickerFit({ ...wide, cardCount: 1 }).beside).toBe(false);
  });
});
