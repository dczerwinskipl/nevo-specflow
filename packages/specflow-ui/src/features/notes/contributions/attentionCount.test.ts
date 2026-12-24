import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../i18n';
import { attentionCount } from './attentionCount';

describe('attentionCount', () => {
  it.each([
    [1, 2, '1 of 2 needs attention', '1 z 2 wymaga uwagi'],
    [2, 5, '2 of 5 need attention', '2 z 5 wymagają uwagi'],
    [5, 8, '5 of 8 need attention', '5 z 8 wymaga uwagi'],
    [22, 30, '22 of 30 need attention', '22 z 30 wymagają uwagi'],
    [2, 2, '2 need attention', '2 wymagają uwagi'],
    [0, 3, '3', '3'],
  ])('counts %i of %i', (needed, total, en, pl) => {
    expect(attentionCount(createSpecFlowI18n('en').t, needed, total)).toBe(en);
    expect(attentionCount(createSpecFlowI18n('pl').t, needed, total)).toBe(pl);
  });
});
