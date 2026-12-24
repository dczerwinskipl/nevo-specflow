import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  treeBranchClassName,
  treeHintClassName,
  treeItemClassName,
  treeItemLabelClassName,
  treeItemLabelTruncateClassName,
  treeLeafItemClassName,
  treeLinkItemClassName,
  treeNodeClassName,
  treeRequiredLabelClassName,
  treeRequiredMarkerClassName,
  treeRootClassName,
  treeRowActionClassName,
  treeRowClassName,
  treeSectionHeaderClassName,
  treeAttentionGlyphClassName,
  treeAttentionStateLabelClassName,
  treeStateLabelClassName,
  treeSecondaryStateLabelClassName,
  treeStaticItemClassName,
} from './treeRecipes';

describe('compact tree geometry', () => {
  it('derives the row, indent, gap and offsets from control and icon tokens', async () => {
    const css = (await readFile('src/design-system/foundations.css', 'utf8')).replace(/\s+/g, ' ');
    // One compact control height; touch grows the hit area, never the row.
    expect(css).toContain('--spacing-tree-row-height: var(--spacing-control-height-compact);');
    expect(css).not.toMatch(/--spacing-tree-row-height:[^;]*target-size/);
    expect(css).toContain('--spacing-tree-gap: calc(var(--spacing) * 1.5);');
    // One small indent step per level: a single glyph slot.
    expect(css).toContain('--spacing-tree-indent: var(--spacing-icon-md);');
    expect(css).toContain(
      '--spacing-tree-leaf-offset: calc(var(--spacing-icon-md) + var(--spacing-tree-gap));',
    );
    expect(css).toMatch(
      /--spacing-tree-name-offset: calc\( 1px \+ var\(--spacing-control-padding-inline\) \+ var\(--spacing-icon-md\) \* 2 \+ var\(--spacing-tree-gap\) \* 2 \);/,
    );
  });

  it('uses only tokens for geometry and draws no guide lines', () => {
    const all = [
      treeBranchClassName,
      treeNodeClassName,
      treeRowClassName,
      treeItemClassName,
      treeLeafItemClassName,
      treeHintClassName,
    ].join(' ');
    expect(all).not.toMatch(/\d(?:\.\d+)?(?:px|rem)/);
    expect(all).not.toMatch(/before:|after:bg-|border-default/);
    expect(treeBranchClassName).toContain('pl-tree-indent');
    expect(treeRootClassName).not.toMatch(/pl-/);
    expect(treeItemClassName).toContain('min-h-tree-row-height');
    expect(treeItemClassName).toContain('gap-tree-gap');
    expect(treeLeafItemClassName).toContain('ml-tree-leaf-offset');
    expect(treeHintClassName).toContain('pl-tree-name-offset');
  });

  it('marks the current place of a link tree with a whole-row tint, not a block or a bar', () => {
    expect(treeLinkItemClassName).toContain('min-h-tree-row-height');
    expect(treeLinkItemClassName).toContain('after:h-[max(100%,var(--target-size))]');
    expect(treeLinkItemClassName).not.toMatch(/font-(semibold|medium|bold)/);
    expect(treeLinkItemClassName).not.toContain('bg-surface-selected');
    expect(treeLinkItemClassName).toContain(
      '[&[aria-current]:not([aria-current=false])]:bg-surface-hover',
    );
    expect(treeLinkItemClassName).not.toContain('before:');
  });

  it('puts the root section header text on the items content edge, one row high', () => {
    expect(treeSectionHeaderClassName).not.toMatch(/\d(?:\.\d+)?(?:px|rem)/);
    expect(treeSectionHeaderClassName).toContain('min-h-tree-row-height');
    // Same border box and inline padding as an item, so the title starts where item content does.
    expect(treeSectionHeaderClassName).toContain('border border-solid border-transparent');
    expect(treeSectionHeaderClassName).toContain('px-control-padding-inline');
    expect(treeItemClassName).toContain('border border-solid border-transparent');
    expect(treeItemClassName).toContain('px-control-padding-inline');
  });

  it('keeps the DS hit area on the item instead of tall padding', () => {
    expect(treeItemClassName).toContain('after:h-[max(100%,var(--target-size))]');
    // The only block padding is the first-line inset, derived from the row and icon tokens.
    expect(treeItemClassName.match(/(^|\s)py-\S+/g)?.map((match) => match.trim())).toEqual([
      'py-tree-line-inset',
    ]);
  });

  it('puts the glyph, the icon and the first line of a wrapping name on one centre', async () => {
    const css = (await readFile('src/design-system/foundations.css', 'utf8')).replace(/\s+/g, ' ');
    expect(css).toMatch(
      /--spacing-tree-line-inset: calc\( \(var\(--spacing-tree-row-height\) - var\(--spacing-icon-md\)\) \/ 2 - 1px \);/,
    );
    expect(treeItemClassName).toContain('items-start');
    expect(treeItemClassName).not.toContain('items-center');
    expect(treeItemLabelClassName).toContain('leading-(--spacing-icon-md)');
  });
});

describe('tree selection and focus', () => {
  it('styles selection through aria-current and avoids local focus outlines', () => {
    expect(treeItemClassName).toContain(
      '[&[aria-current]:not([aria-current=false])]:bg-surface-selected',
    );
    expect(treeItemClassName).not.toMatch(/outline/);
    expect(treeItemClassName).not.toContain('aria-pressed');
  });

  it('keeps hover a lighter state than the selected tint', () => {
    expect(treeItemClassName).toContain('hover:bg-surface-hover');
    expect(treeItemClassName).toContain('bg-surface-selected');
  });
});

describe('tree row actions and labels', () => {
  it('reveals the action slot on fine pointers only and keeps it in layout', () => {
    expect(treeRowActionClassName).toContain('shrink-0');
    expect(treeRowActionClassName).toContain('pointer-fine:opacity-0');
    for (const reveal of [
      'pointer-fine:group-hover/tree-row:opacity-100',
      'pointer-fine:group-focus-within/tree-row:opacity-100',
      'pointer-fine:group-has-[[aria-current]:not([aria-current=false])]/tree-row:opacity-100',
      'pointer-fine:data-[state=open]:opacity-100',
      'pointer-fine:focus-visible:opacity-100',
    ]) {
      expect(treeRowActionClassName).toContain(reveal);
    }

    expect(treeRowActionClassName).not.toMatch(/(^|\s)(opacity-0|hidden|invisible|sr-only)/);
    expect(treeRowActionClassName).not.toMatch(/(^|\s)pointer-fine:(hidden|invisible)/);
    // The action is a control-height IconButton: no row-pitch margin hack.
    expect(treeRowActionClassName).not.toMatch(/(^|\s)-?m[tby]-/);
  });

  it('names the row group and the row container', () => {
    expect(treeRowClassName).toContain('group/tree-row');
    expect(treeRowClassName).toContain('@container/tree-row');
    expect(treeRowClassName).toContain('items-center');
  });

  it('gives a static item the row geometry without interaction', () => {
    for (const part of ['min-h-tree-row-height', 'gap-tree-gap', 'px-control-padding-inline']) {
      expect(treeStaticItemClassName).toContain(part);
    }

    expect(treeStaticItemClassName).not.toMatch(/hover:|disabled:|cursor/);
  });

  it('truncates labels', () => {
    expect(treeItemLabelTruncateClassName).toContain('truncate');
    expect(treeItemLabelTruncateClassName).toContain('min-w-0');
    expect(treeItemLabelClassName).not.toContain('truncate');
  });

  it('never hides a state label', () => {
    for (const label of [
      treeStateLabelClassName,
      treeSecondaryStateLabelClassName,
      treeAttentionStateLabelClassName,
    ]) {
      expect(label).toContain('shrink-0');
      expect(label).toContain('whitespace-nowrap');
      expect(label).not.toMatch(/sr-only|hidden|rounded|bg-/);
    }

    expect(treeStateLabelClassName).toContain('text-content-muted');
    expect(treeSecondaryStateLabelClassName).toContain('text-content-secondary');
    expect(treeAttentionStateLabelClassName).toContain('text-status-attention');
    // Important: the selected row recolours its first icon; the warning glyph keeps its tone.
    expect(treeAttentionGlyphClassName).toContain('text-status-attention');
  });

  it('puts trailing labels and markers on the first line, as the icon', () => {
    for (const label of [
      treeStateLabelClassName,
      treeAttentionStateLabelClassName,
      treeRequiredLabelClassName,
      treeRequiredMarkerClassName,
    ]) {
      expect(label).toContain('self-start');
      expect(label).toContain('h-icon-md');
      expect(label).toContain('items-center');
      expect(label).not.toContain('self-center');
    }
  });

  it('renders the required marker as quiet muted text that swaps with an icon on narrow rows', () => {
    expect(treeRequiredLabelClassName).toContain('text-content-muted');
    expect(treeRequiredLabelClassName).toContain('@max-3xs/tree-row:sr-only');
    expect(treeRequiredLabelClassName).not.toMatch(/rounded|bg-/);
    expect(treeRequiredMarkerClassName).toContain('@3xs/tree-row:hidden');
    expect(`${treeRequiredLabelClassName} ${treeRequiredMarkerClassName}`).not.toMatch(
      /\d(?:\.\d+)?(?:px|rem)|-m[yt]-/,
    );
  });

  it('keeps the empty-folder hint quiet: muted, no guide, aligned by token', () => {
    expect(treeHintClassName).toContain('text-content-muted');
    expect(treeHintClassName).not.toMatch(/before:|after:|min-h-/);
  });
});
