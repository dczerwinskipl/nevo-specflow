import { useEffect, useState } from 'react';
import type { Mermaid, MermaidConfig } from 'mermaid';

/** Diagram types Mermaid draws at their natural size; the viewer scales and pans them itself. */
const naturalWidthDiagrams = [
  'flowchart',
  'sequence',
  'gantt',
  'journey',
  'timeline',
  'class',
  'state',
  'er',
  'pie',
  'quadrantChart',
  'xyChart',
  'requirement',
  'architecture',
  'mindmap',
  'kanban',
  'gitGraph',
  'c4',
  'sankey',
  'packet',
  'block',
  'radar',
] as const;

let mermaidModule: Promise<Mermaid> | undefined;
let diagramCount = 0;

/** A fresh id per drawing: Mermaid removes any element that already carries the id it is given. */
function nextDiagramId(): string {
  diagramCount += 1;

  return `nevo-markdown-diagram-${diagramCount}`;
}

/**
 * The same drawing under a fresh id, for a second copy on the page (full screen). Mermaid derives
 * every id and style selector of a drawing from its root id, so renaming that prefix keeps the copy
 * self-contained without drawing it again (which takes about half a second on a slow phone).
 */
export function withFreshIds(svg: string): string {
  const id = /<svg[^>]*\sid="([^"]+)"/.exec(svg)?.[1];
  if (!id) {
    return svg;
  }

  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // The prefix only: `-1` must not also rename `-12`.
  return svg.replace(new RegExp(`${escaped}(?![0-9])`, 'g'), nextDiagramId());
}

/** Loads Mermaid on first use only, so pages without a diagram never download it. */
function loadMermaid(): Promise<Mermaid> {
  mermaidModule ??= import('mermaid').then((module) => module.default);

  return mermaidModule;
}

/**
 * The Mermaid configuration from the design-system tokens of the document (read when a diagram is
 * drawn, so it follows the active colour scheme). Strict security: no scripts, no click handlers,
 * no HTML labels; a syntax error throws instead of drawing Mermaid's error graphic.
 */
function diagramConfig(): MermaidConfig {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(`--${name}`).trim();
  const canvas = token('color-canvas');
  const raised = token('color-surface-raised');
  const primary = token('color-content-primary');
  const secondary = token('color-content-secondary');
  const muted = token('color-content-muted');
  const border = token('color-border-strong');
  const subtle = token('color-border-default');
  const accent = token('color-action-primary');
  const themeVariables = Object.fromEntries(
    Object.entries({
      background: canvas,
      fontFamily: token('font-sans'),
      fontSize: '14px',
      // Flat shapes: the document's blocks carry no shadows.
      dropShadow: 'none',
      primaryColor: raised,
      primaryTextColor: primary,
      primaryBorderColor: border,
      secondaryColor: raised,
      secondaryTextColor: primary,
      secondaryBorderColor: border,
      tertiaryColor: canvas,
      tertiaryTextColor: secondary,
      tertiaryBorderColor: subtle,
      mainBkg: raised,
      nodeBorder: border,
      nodeTextColor: primary,
      textColor: secondary,
      titleColor: primary,
      lineColor: muted,
      clusterBkg: canvas,
      clusterBorder: subtle,
      edgeLabelBackground: canvas,
      actorBkg: raised,
      actorBorder: border,
      actorTextColor: primary,
      actorLineColor: muted,
      signalColor: muted,
      signalTextColor: secondary,
      labelBoxBkgColor: raised,
      labelBoxBorderColor: border,
      labelTextColor: primary,
      loopTextColor: secondary,
      noteBkgColor: raised,
      noteBorderColor: accent,
      noteTextColor: secondary,
      activationBkgColor: raised,
      activationBorderColor: accent,
    }).filter(([, value]) => value !== ''),
  );

  return {
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: 'base',
    darkMode: style.colorScheme.includes('dark'),
    themeVariables,
    ...Object.fromEntries(naturalWidthDiagrams.map((type) => [type, { useMaxWidth: false }])),
  };
}

/**
 * Draws one diagram to SVG markup (sanitised by Mermaid's strict mode); throws on a syntax error,
 * and on an image in the drawing unless `images`. Mermaid returns text and loads no image itself; the
 * browser would request the image once the markup is on the page. The drawing is checked rather than
 * the parsed source, because it also holds the images of diagrams nested in a node.
 */
async function renderDiagram(source: string, images: boolean): Promise<string> {
  const mermaid = await loadMermaid();
  mermaid.initialize(diagramConfig());
  const { svg } = await mermaid.render(nextDiagramId(), source);
  // Mermaid adds filters in attributes, inline styles and its scoped stylesheet. Remove them at
  // the drawing boundary: diagrams are flat, including in the full-screen copy, without requiring
  // consumers to overpower the generated SVG's ID selectors with important CSS.
  const drawing = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (!images && drawing.querySelector('image')) {
    throw new Error('The diagram contains an image');
  }

  // A link leaves the page as a Markdown link does: in a new tab. An anchor stays on the page.
  for (const link of drawing.querySelectorAll('a')) {
    if (!link.getAttribute('href')?.startsWith('#')) {
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
    }
  }

  // DiagramViewer already wraps the drawing in `role="img"` with `aria-label`; Mermaid 13 adds
  // `role="img"` on the root `<svg>` without an accessible name, which fails `svg-img-alt`.
  if (drawing.documentElement.getAttribute('role') === 'img') {
    drawing.documentElement.removeAttribute('role');
  }

  for (const element of drawing.querySelectorAll('[filter]')) {
    element.removeAttribute('filter');
  }

  for (const element of drawing.querySelectorAll<SVGElement>('[style]')) {
    element.style.removeProperty('filter');
  }

  for (const style of drawing.querySelectorAll('style')) {
    style.textContent = style.textContent?.replace(/(^|[;{])\s*filter\s*:[^;}]+/g, '$1') ?? '';
  }

  return new XMLSerializer().serializeToString(drawing.documentElement);
}

export type DiagramState =
  /** `previous`: the last drawing made for an earlier source, if it succeeded. */
  | { status: 'loading'; previous?: string }
  | { status: 'ready'; svg: string }
  | { status: 'failed' };

/**
 * The drawing of `source`; a result that arrives for an older source is never shown as this
 * source's drawing, but while the new one is drawn the last good one is offered as `previous`.
 */
export function useDiagram(source: string, images: boolean): DiagramState {
  const [result, setResult] = useState<{ source: string; svg: string | null }>();

  useEffect(() => {
    let current = true;
    renderDiagram(source, images).then(
      (svg) => current && setResult({ source, svg }),
      () => current && setResult({ source, svg: null }),
    );

    return () => {
      current = false;
    };
  }, [source, images]);

  if (result?.source !== source) {
    return result?.svg ? { status: 'loading', previous: result.svg } : { status: 'loading' };
  }

  return result.svg === null ? { status: 'failed' } : { status: 'ready', svg: result.svg };
}
