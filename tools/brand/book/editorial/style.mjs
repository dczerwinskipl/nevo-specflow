// The editorial book stylesheet: fixed 1440 × 900 pages on a 12-column grid, Inter throughout,
// grounds and text colours from the brand palette. Pages position their own blocks on the grid;
// this sheet only holds the shared type styles and page furniture.
import { page } from './kit.mjs';

export function editorialCss({ kit, fontFaces }) {
  const { hex } = kit;

  return `${fontFaces}
:root{--paper:${hex('paper')};--mist:${hex('mist')};--ink:${hex('ink')};--night:${hex('night')};--night-surface:${hex('night-surface')};--snow:${hex('snow')};--slate:${hex('text-secondary-light')};--fog:${hex('text-secondary-dark')};--line:${hex('line-light')};--line-dark:${hex('line-dark')};--blue:${hex('nevo-blue')};--azure:${hex('azure')};--cyan:${hex('cyan')};--azure-aa:${hex('azure-on-light-aa')};--deep-blue:${hex('deep-blue')}}
*{box-sizing:border-box}
html,body{margin:0;background:#c9ccd0}
body{font-family:Inter,sans-serif;color:var(--ink);-webkit-font-smoothing:antialiased;font-feature-settings:'cv11' 1,'ss03' 1;text-rendering:geometricPrecision}
.book{display:flex;flex-direction:column;align-items:center;gap:40px;padding:40px 0}
.pg{width:${page.width}px;height:${page.height}px;position:relative;overflow:hidden;background:var(--paper);flex:none}
.pg.night{background:var(--night);color:var(--snow)}
.pg.mist{background:var(--mist)}
.pgx{width:${page.width}px;height:${page.height}px;position:relative;overflow:hidden;background:var(--paper)}
.pgx.night{background:var(--night);color:var(--snow)}
.pgx.mist{background:var(--mist)}
.abs{position:absolute}
.logo,.icon{display:block;flex:none}
p{margin:0}
h1,h2,h3{margin:0;font-weight:600}
.folio{position:absolute;left:${page.margin}px;right:${page.margin}px;top:${page.inset}px;display:flex;justify-content:space-between;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.02em;color:var(--slate)}
.folio b{font-weight:600;color:var(--ink)}
.night .folio{color:var(--fog)}.night .folio b{color:var(--snow)}
.pageno{position:absolute;left:${page.margin}px;bottom:${page.inset}px;font-size:12px;line-height:16px;font-weight:500;color:var(--slate);font-variant-numeric:tabular-nums}
.night .pageno{color:var(--fog)}
.kicker{font-size:13px;line-height:20px;font-weight:600;letter-spacing:.02em;color:var(--slate)}
.night .kicker{color:var(--fog)}
.title{font-size:72px;line-height:72px;font-weight:600;letter-spacing:-.035em}
.lead{font-size:20px;line-height:30px;font-weight:400;letter-spacing:-.005em}
.h{font-size:15px;line-height:22px;font-weight:600;letter-spacing:-.005em}
.body{font-size:14px;line-height:21px;color:var(--slate)}
.night .body{color:var(--fog)}
.small{font-size:12px;line-height:17px;color:var(--slate)}
.night .small{color:var(--fog)}
.num{font-variant-numeric:tabular-nums}
.rule{height:1px;background:var(--line)}
.night .rule{background:var(--line-dark)}
.list{list-style:none;margin:0;padding:0}
.list li{font-size:14px;line-height:21px;color:var(--slate);padding:10px 0 11px;border-top:1px solid var(--line)}
.list li b{color:var(--ink);font-weight:600}
.terms .list li{font-size:13px;line-height:19px;padding:8px 0 9px}
.night .list li{border-color:var(--line-dark);color:var(--fog)}.night .list li b{color:var(--snow)}
@media print{
  html,body{background:none}
  .book{gap:0;padding:0}
  .pg{break-after:page}
  @page{size:${page.width}px ${page.height}px;margin:0}
}`;
}

/** Page furniture: the chapter line at the top and the page number at the bottom. */
export const folio = ({ number, title }) =>
  `<div class="folio"><span><b>${String(number).padStart(2, '0')}</b>&ensp;${title}</span></div>`;

export const pageNumber = (value) => `<div class="pageno">${value}</div>`;
