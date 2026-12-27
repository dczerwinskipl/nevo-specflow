import { createHash } from 'node:crypto';
import { ARTIFACT_FRAME_SANDBOX } from '@nevo/specflow-contracts/sessions';

import { ARTIFACT_FRAME_SCRIPT } from './frame-script';
import { createEmbedding, type EmbeddedPictures } from './pictures';

/** What agent HTML may load: nothing by address. `eval`, WebAssembly and workers stay off. */
const CONTENT_POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'";

/**
 * `data-page` marks a whole screen. Anything else gets in a window a centred column as wide as that of
 * the conversation, and stands in its middle when it is one narrower element. The 4 px around inline
 * content leave room for focus rings; the application takes them back with the margin of the frame.
 */
const BASE_STYLE =
  ':root{color-scheme:light}body{margin:0;display:flow-root;position:relative}[data-view=inline]{overflow:hidden}[data-view=inline] body{box-sizing:border-box;background:transparent;padding:4px}[data-view=window] [data-page]{min-height:100vh}[data-view=window]:not(:has([data-page])) body{box-sizing:border-box;width:fit-content;min-width:min(1148px,100%);margin:0 auto;padding:32px 24px}[data-view=window]:not(:has([data-page])) body>:nth-child(1 of :not(script,style)):nth-last-child(1 of :not(script,style)){margin-inline:auto}';

const HEAD =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">';

/** The headers of every answer with agent HTML. The policy isolates it, whatever it contains. */
const protectiveHeaders = (policy: string) => ({
  'Content-Security-Policy': `sandbox ${ARTIFACT_FRAME_SANDBOX}; ${CONTENT_POLICY}; ${policy}`,
  // Chrome and Edge only: also closes WebRTC, preconnect and the host name of a navigation (#524).
  'Connection-Allowlist': '()',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'private, no-cache',
});

export interface HtmlContent {
  readonly content: Buffer;
  readonly styles: Buffer | undefined;
  /** What the content and the styles refer to as pictures. */
  readonly pictures?: EmbeddedPictures;
}

export interface HtmlAnswer {
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
}

// A byte order mark would be text of the page, and part of the first selector of a style sheet.
const textOf = (data: Buffer) => data.toString('utf8').replace(/^\uFEFF/u, '');

/** A browser merges a complete document after this prefix, so the content is not parsed here. */
function composed({ content, styles, pictures }: HtmlContent): string {
  const embedded = createEmbedding(pictures);

  return `${HEAD}<script>${ARTIFACT_FRAME_SCRIPT}</script><style>${BASE_STYLE}</style>${styles ? `<style>${embedded('css', textOf(styles))}</style>` : ''}${embedded('html', textOf(content))}`;
}

function answer(body: string, headers: Record<string, string>): HtmlAnswer {
  const digest = createHash('sha256').update(body).digest('hex');

  return { body, headers: { ...headers, ETag: `"${digest}"` } };
}

/** The document of the frame in the application, the one place that may load it. */
export function framedHtml(html: HtmlContent): HtmlAnswer {
  return answer(composed(html), {
    ...protectiveHeaders("frame-ancestors 'self'"),
    Vary: 'Accept-Encoding, Sec-Fetch-Dest',
  });
}

/** One file with the styles in it, as a document of the project: the content itself without styles. */
export function htmlFile({ content, styles }: Omit<HtmlContent, 'pictures'>): Buffer {
  return styles
    ? Buffer.from(
        `<!doctype html><meta charset="utf-8"><style>${textOf(styles)}</style>${textOf(content)}`,
      )
    : content;
}

const attribute = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');

/**
 * The file a person downloads: a page without a script of its own that holds the document in a
 * sandboxed frame, which inherits the policy of the page. A file has no headers, so it protects less
 * than the application. The headers are for a browser that opens the answer in place.
 */
export function exportedHtml(title: string, html: HtmlContent): HtmlAnswer {
  const name = attribute(title).replaceAll('<', '&lt;');
  const policy = "frame-src 'none'";
  const body = `${HEAD}<meta http-equiv="Content-Security-Policy" content="${CONTENT_POLICY}; ${policy}"><title>${name}</title><style>:root{color-scheme:light dark}html,body{margin:0;height:100%}iframe{border:0;display:block;width:100%;height:100%}</style><iframe title="${name}" sandbox="${ARTIFACT_FRAME_SANDBOX}" srcdoc="${attribute(composed(html))}"></iframe>`;
  const filename = title.replace(/[^\p{L}\p{M}\p{N} ._-]+/gu, '-');

  return answer(body, {
    ...protectiveHeaders(`${policy}; frame-ancestors 'none'`),
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}.html`,
    Vary: 'Accept-Encoding',
  });
}
