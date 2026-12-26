import type { ConversationEntry, SessionSnapshot } from '@nevo/specflow-contracts/sessions';
import type { ManagedSessionsApi } from '../../api';
import { liveFixtureApi } from '../../managedSession.liveFeed.stories-support';
import {
  artifactsSessionApi,
  artifactsSnapshot,
  htmlArtifact,
  type Fixture,
} from '../sessionArtifacts.stories-support';

/**
 * Proposals of the same invented Session: plain grey screens that work. Storybook has no Runtime, so
 * a document comes as a `data:` address with a short stand-in for the Runtime's own script. That
 * shows what the application does with the messages of an isolated frame; the headers, the policy and
 * the real script are proven in the Runtime and in a browser against it.
 */
const standIn = `(() => {
  const root = document.documentElement;
  const post = (message) => parent.postMessage(message, '*');
  const start = JSON.parse(name);
  const theme = (value) => { root.dataset.theme = root.style.colorScheme = value; };
  theme(start.theme);
  root.dataset.view = start.view;
  window.artifact = { answer: (text) => post({ type: 'answer', text }) };
  // A story asks whether the frame has reported everything: its size is measured between two paints.
  addEventListener('message', ({ data }) => {
    if (data.type === 'ask') requestAnimationFrame(() => requestAnimationFrame(() => post({ type: 'told' })));
    else theme(data.theme);
  });
  addEventListener('error', (event) => post({ type: 'error', reason: 'script', detail: event.message }));
  addEventListener('keydown', (event) => { if (event.key === 'Escape') post({ type: 'escape' }); });
  addEventListener('DOMContentLoaded', () => {
    const size = () => post({ type: 'size', height: document.body.scrollHeight, width: 0 });
    new ResizeObserver(size).observe(document.body);
    size();
  });
})();`;

const base = `body{margin:0;display:flow-root}[data-view=inline]{overflow:hidden}[data-view=inline] body{padding:4px}[data-view=window] [data-page]{min-height:100vh}[data-view=window]:not(:has([data-page])) body{box-sizing:border-box;width:fit-content;min-width:min(1148px,100%);margin:0 auto;padding:32px 24px}[data-view=window]:not(:has([data-page])) body>:nth-child(1 of :not(script,style)):nth-last-child(1 of :not(script,style)){margin-inline:auto}
:root{--ink:#171717;--quiet:#525252;--line:#d4d4d4;--back:#fff;--strong:#262626;--on-strong:#fff}
[data-theme=dark]{--ink:#fafafa;--quiet:#a3a3a3;--line:#404040;--back:#1c1c1c;--strong:#e5e5e5;--on-strong:#171717}
*{box-sizing:border-box}[hidden]{display:none!important}[data-view=window] body{background:var(--back)}body{font:15px/1.45 system-ui,sans-serif;color:var(--ink)}
[data-screen]{background:var(--back);border:1px solid var(--line);border-radius:10px;padding:20px}[data-view=window] [data-screen]{border:0;border-radius:0}[data-view=window] [data-screen]:not([data-page]){padding:0}
h1{font-size:19px;margin:0 0 2px}p{margin:0 0 16px;color:var(--quiet)}
.hours{display:grid;grid-template-columns:repeat(auto-fill,minmax(88px,1fr));gap:8px}
button{font:inherit;min-height:44px;padding:0 14px;border:1px solid var(--line);border-radius:6px;background:var(--back);color:var(--ink);cursor:pointer}
button[aria-pressed=true],button.main{background:var(--strong);color:var(--on-strong);border-color:var(--strong)}button:disabled{color:var(--quiet);border-style:dashed}
fieldset{border:0;margin:0 0 20px;padding:0}fieldset:last-of-type{margin:0}legend{font-weight:600;padding:0;margin-bottom:8px}
.options{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.options label{border:1px solid var(--line);border-radius:6px;min-height:44px;display:grid;place-items:center;cursor:pointer}.options input{position:absolute;opacity:0}.options label:has(:checked){outline:2px solid var(--ink);outline-offset:-1px;font-weight:600}.options label:has(:focus-visible){outline-offset:2px}
.list label{display:flex;gap:10px;align-items:center;min-height:44px}.list input{width:18px;height:18px;margin:0;accent-color:var(--strong)}
button:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.end{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-top:16px;padding-top:16px;border-top:1px solid var(--line)}
.room{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 0;border-top:1px solid var(--line)}.room small{color:var(--quiet);display:block;font-size:14px}`;

export const framedDocument = (html: string) =>
  `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><script>${standIn}</script><style>${base}</style>${html}`,
  )}`;

const hours = [9, 10, 11, 12, 13, 14, 15, 16]
  .map(
    (hour) => `<button aria-pressed="false" ${hour === 12 ? 'disabled' : ''}>${hour}:00</button>`,
  )
  .join('');

/** Choosing an hour names it; from the second version the choice can be confirmed. */
const hourPicker = (confirm: boolean) => `<section data-screen>
<h1>Sala Brzoza</h1><p>Wtorek, 6 osób, ekran i tablica</p><div class="hours">${hours}</div>
<div class="end" hidden><span></span>${confirm ? '<button class="main">Rezerwuj</button>' : ''}</div></section>
<script>
const end = document.querySelector('.end');
document.querySelector('.hours').addEventListener('click', ({ target }) => {
  if (!target.matches('button')) return;
  for (const button of document.querySelectorAll('.hours button')) button.setAttribute('aria-pressed', button === target);
  end.firstElementChild.textContent = 'Wybrano ' + target.textContent;
  end.hidden = false;
});
</script>`;

const rooms = [
  'Brzoza',
  'Klon',
  'Lipa',
  'Dąb',
  'Jesion',
  'Wierzba',
  'Buk',
  'Olcha',
  'Grab',
  'Topola',
]
  .map(
    (name, index) =>
      `<div class="room"><span>Sala ${name}<small>${4 + index * 2} osób, piętro ${1 + (index % 3)}</small></span><button>Wybierz</button></div>`,
  )
  .join('');
/** A whole screen, taller than any window here. */
const roomList = `<main data-page data-screen><h1>Wybierz salę</h1><p>Wtorek, 9 czerwca, od 10:00 do 11:00</p>${rooms}${rooms}</main>`;

const broken = `${hourPicker(true)}<script>showOccupancy();</script>`;
/** Its button leaves for another page, which the frame can never come back from. */
const leaving = `<section data-screen><h1>Sala Brzoza</h1><p>Wtorek, 6 osób</p><button onclick="location.href='data:text/html,gone'">Szczegóły sali</button></section>`;

const choice = (name: string, legend: string, layout: string, options: Record<string, string>) =>
  `<fieldset><legend>${legend}</legend><div class="${layout}">${Object.entries(options)
    .map(
      ([label, said], index) =>
        `<label><input type="radio" name="${name}" value="${said}" ${index === 1 ? 'checked' : ''}>${label}</label>`,
    )
    .join('')}</div></fieldset>`;
/** Says what is chosen at the start and on every change, as the agent is told to. */
const visitRules = `<form data-screen>${choice('until', 'Do kiedy pacjent może przełożyć wizytę?', 'options', { '2 godziny': '2 godzin', '24 godziny': '24 godzin', '48 godzin': '48 godzin' })}${choice('times', 'Ile razy może przełożyć tę samą wizytę?', 'options', { Raz: 'najwyżej raz', '2 razy': 'najwyżej 2 razy', 'Bez limitu': 'dowolnie wiele razy' })}${choice('none', 'Co pokazać, gdy lekarz nie ma wolnych terminów?', 'list', { 'Zapis na listę oczekujących': 'zapis na listę oczekujących', 'Terminy innych lekarzy tej specjalności': 'terminy innych lekarzy tej specjalności', 'Numer do rejestracji': 'numer do rejestracji' })}</form>
<script>
const form = document.querySelector('form');
const say = () => {
  const { until, times, none } = Object.fromEntries(new FormData(form));
  window.artifact?.answer('Wizytę można przełożyć do ' + until + ' przed terminem, ' + times + '. Gdy lekarz nie ma wolnych terminów, pokaż ' + none + '.');
};
form.addEventListener('change', say);
say();
</script>`;

const alone = { count: 0 };
const html = (index: number, title: string, versions: readonly string[]): Fixture =>
  htmlArtifact(index, title, versions.map(framedDocument), alone);

export const htmlFixtures = {
  picker: html(11, 'Wybór godziny', [hourPicker(false), hourPicker(true)]),
  rooms: html(12, 'Lista sal', [roomList]),
  broken: html(13, 'Wybór godziny z zajętością', [broken]),
  leaving: html(14, 'Szczegóły sali', [leaving]),
  rules: html(15, 'Zasady przekładania wizyty', [visitRules]),
};
const all = Object.values(htmlFixtures);

export const htmlReference = (fixture: Fixture, version = fixture.versions.length) =>
  `![${fixture.artifact.title}](artifact:${fixture.artifact.artifactId}@${version})`;

/** Each pair is a question and the lines of its answer. */
export function htmlSnapshot(
  turns: readonly (readonly [string, readonly string[]])[],
): SessionSnapshot {
  const snapshot = artifactsSnapshot();
  const [request, answer] = snapshot.entries;

  return {
    ...snapshot,
    entries: turns.flatMap(([question, lines], index): ConversationEntry[] => {
      const turnId = `00000000-0000-4000-8000-0000000002${String(index).padStart(2, '0')}`;

      return [
        {
          ...request!,
          id: `html-${index}-request`,
          turnId,
          ordinal: index * 2 + 1,
          text: { text: question, complete: true },
        },
        {
          ...answer!,
          id: `html-${index}-answer`,
          turnId,
          ordinal: index * 2 + 2,
          text: { text: lines.join('\n\n'), complete: true },
        },
      ];
    }),
  };
}

export const htmlSessionApi = (snapshot: SessionSnapshot): ManagedSessionsApi =>
  artifactsSessionApi(() => all, snapshot);

/** A Session that takes messages: each one is there at once, as its request. */
export function answeringSessionApi(snapshot: SessionSnapshot) {
  const sent: string[] = [];
  const live = liveFixtureApi(snapshot, { base: htmlSessionApi(snapshot) });
  const api: ManagedSessionsApi = {
    ...live.api,
    start: (_sessionId, { message }) => {
      const request = snapshot.entries.findLast((entry) => entry.kind === 'request')!;
      const turnId = `00000000-0000-4000-8000-0000000003${String(sent.push(message)).padStart(2, '0')}`;
      live.push({
        ...request,
        id: `html-sent-${sent.length}`,
        turnId,
        ordinal: 100 + sent.length,
        text: { text: message, complete: true },
      });

      return Promise.resolve({ turnId });
    },
  };

  return { api, sent };
}
