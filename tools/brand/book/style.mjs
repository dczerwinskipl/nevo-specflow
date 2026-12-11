// The book stylesheet: light paper spreads on the gallery ground, chrome, badges and tables.
// Colours come from the light communication theme roles; sizes from the spread format.
export function bookCss({ c, gallery, mono, spread: [width, height], fontFaces, imageVars }) {
  return `${fontFaces}
:root{--paper:${c.ground};--mist:${c.surface};--ink:${c.text};--slate:${c.textSecondary};--line:${c.line};--line-strong:${c.lineStrong};--accent:${c.highlight};--accent-text:${c.highlightText};--on-accent:${c.onHighlight};--gallery:${gallery};--mono:${mono};${imageVars}}
*{box-sizing:border-box}
html,body{margin:0;background:var(--gallery)}
body{font-family:Inter,'Segoe UI',sans-serif;color:var(--ink);-webkit-font-smoothing:antialiased;font-feature-settings:'cv11' 1}
.book{display:flex;flex-direction:column;align-items:center;gap:32px;padding:32px 0;zoom:var(--fit,1)}
.spread{width:${width}px;height:${height}px;flex:none;background:var(--paper);display:flex;flex-direction:column;overflow:hidden;position:relative;outline:1px solid var(--line)}
.rh{display:flex;justify-content:space-between;align-items:center;padding:24px 56px;border-bottom:1px solid var(--line);flex:none}
.rh-left{display:flex;gap:12px;align-items:center}
.ft{display:flex;justify-content:space-between;align-items:center;padding:18px 56px;border-top:1px solid var(--line);flex:none}
.label{font-size:11px;line-height:16px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--slate)}
.ink{color:var(--ink)}
.content{flex:1;min-height:0;display:flex;gap:48px;padding:44px 56px}
.content:has(>.plate){padding:18px 56px 16px}
.plate{flex:1;display:flex;flex-direction:column;gap:12px;min-width:0}
.plate-strip{display:flex;flex-direction:column;gap:2px}
.plate h2{font-size:22px;line-height:30px}.plate .title-row{align-items:center}.plate .title-row .diamond{margin-top:0}.plate .status{margin:0 0 0 8px}
.plate .art-box{position:relative;outline:none}.plate.framed .art-box::after{content:'';position:absolute;inset:0;border:1px solid var(--line-strong);border-radius:inherit;pointer-events:none}
.plate-art{flex:1;display:flex;gap:20px;justify-content:center;align-items:center}
.side{width:360px;flex:none;display:flex;flex-direction:column;min-height:0}
.main{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0}
.stack{display:flex;flex-direction:column}
.row{display:flex;gap:24px}
.grow{flex:1;min-width:0}
.end{margin-top:auto}
.title-row{display:flex;align-items:flex-start;gap:14px}.title-row .diamond{margin-top:15px}
.diamond{width:9px;height:9px;background:var(--accent);transform:rotate(45deg);flex:none}
h2{font-size:32px;line-height:40px;font-weight:600;letter-spacing:-.02em;margin:0}
.lead{font-size:16px;line-height:24px;color:var(--slate);margin:14px 0 0}
h3{font-size:11px;line-height:16px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--slate);margin:28px 0 12px}
h3:first-child{margin-top:0}
p{margin:0}
.body{font-size:14px;line-height:21px}
.small{font-size:13px;line-height:19px}
.dim{color:var(--slate)}
.mono{font-family:var(--mono);font-size:12px;line-height:17px}
.big{font-size:28px;line-height:36px;font-weight:600;letter-spacing:-.01em}
.status{display:inline-flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px}
.badge{display:inline-flex;gap:6px;align-items:center;font-size:11px;line-height:16px;font-weight:600;padding:1px 8px 1px 7px;border-radius:999px;border:1px solid var(--line-strong);color:var(--ink);white-space:nowrap;background:var(--paper)}
.badge i{width:7px;height:7px;display:block;flex:none}
.badge-existing i{background:var(--ink);border-radius:50%}
.badge-proposal i{border:1.5px solid var(--ink);border-radius:50%}
.badge-owner-decision i{background:var(--ink);transform:rotate(45deg);width:6px;height:6px}
.badge-pending-decision i{border:1.5px solid var(--ink);transform:rotate(45deg);width:6px;height:6px}
.src{font-family:var(--mono);font-size:11px;line-height:16px;color:var(--slate);overflow-wrap:anywhere}
.rules{list-style:none;margin:0;padding:0}
.rule{padding:9px 0 10px;border-top:1px solid var(--line);font-size:13px;line-height:19px}
.rule>span:first-child{display:block}
.card{background:var(--mist);border-radius:16px;padding:20px 22px}
.card.line{background:var(--paper);border:1px solid var(--line)}
.tile{border-radius:16px;display:flex;align-items:center;justify-content:center;position:relative}
.tile-label{position:absolute;left:14px;top:12px}
.grid{display:grid;gap:20px}
.swatch{display:flex;flex-direction:column;gap:10px}
.swatch .chip{border-radius:12px;outline:1px solid var(--line);outline-offset:-1px}
.swatch-lg .chip{height:112px}.swatch-md .chip{height:64px}.swatch-sm .chip{height:40px}
.swatch-text{display:flex;flex-direction:column;gap:1px;font-size:13px;line-height:18px}
.swatch-text .mono{font-size:11px;line-height:16px}
.swatch-text .note{color:var(--slate);font-size:12px;line-height:17px;margin-top:4px}
table.data{border-collapse:collapse;width:100%;font-size:13px;line-height:18px}
table.data th{font-size:11px;line-height:16px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--slate);text-align:left;padding:0 12px 8px 0;border-bottom:1px solid var(--line)}
table.data td{padding:7px 12px 7px 0;border-bottom:1px solid var(--line);vertical-align:middle}
table.tight td{padding:4px 12px 4px 0}
.dot{display:inline-block;width:14px;height:14px;border-radius:4px;vertical-align:-2px;margin-right:8px;outline:1px solid var(--line);outline-offset:-1px}
figure.art{margin:0}
.art-box{overflow:hidden;border-radius:10px;outline:1px solid var(--line);outline-offset:-1px}
figcaption{font-size:12px;line-height:17px;color:var(--slate);margin-top:8px}
.note-box{border-left:3px solid var(--accent);background:var(--mist);padding:12px 16px;border-radius:0 10px 10px 0;font-size:13px;line-height:19px}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip-text{border:1px solid var(--line-strong);border-radius:999px;padding:3px 12px;font-size:13px;line-height:19px}
.chip-text.strike{color:var(--slate);text-decoration:line-through}
.placeholder{display:flex;align-items:center;justify-content:center;width:260px;border:1.5px dashed var(--line-strong);border-radius:10px;color:var(--slate);font-size:12px;font-weight:500;background:var(--mist)}
.cmp-row{display:flex;align-items:center;gap:20px;padding:6px 0;border-top:1px solid var(--line)}
.cmp-meta{width:400px;flex:none}
.cmp-code{font-size:12px;line-height:16px;font-weight:600}
.cmp-tag{display:inline-block;margin-left:6px;padding:0 7px;border-radius:999px;background:var(--accent);color:var(--on-accent);font-size:11px;line-height:16px;font-weight:600}
.cmp-label{font-size:13px;line-height:18px;font-weight:600}
.cmp-art svg{display:block}
@media print{
  html,body{background:var(--paper)}
  .book{zoom:1;gap:0;padding:0}
  .spread{outline:none;break-after:page}
  @page{size:${width}px ${height}px;margin:0}
}`;
}

/** Fits the book to the viewport (the spreads keep their design size). */
export const fitScript = (width) =>
  `<script>(()=>{const fit=()=>{const s=Math.min(1,(window.innerWidth-48)/${width});document.documentElement.style.setProperty('--fit',String(s))};addEventListener('resize',fit);fit()})()</script>`;
