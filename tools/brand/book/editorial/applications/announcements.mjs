// Two feature announcements, each built around a cropped product screen that shows the feature:
// the redesigned Specification Overview (#357) as a 1200 × 675 social card, and Run with agent on
// a Task step as a 1080 × 1080 square. Functions are (kit, screens) => { width, height, html }.
import { at, crop, frame, gradient, h, paletteOf, plane, slant } from './common.mjs';

/**
 * Social card, Night. A gradient plane on one slanted edge takes the upper right; the Overview's
 * work block, enlarged to the card's width, crosses it. The headline sits above, on the dark field.
 */
export function announceOverview(kit, screens) {
  const c = paletteOf(kit);
  const W = 1200;
  const H = 675;
  const m = 60;
  const shot = { x: 296, y: 343, w: 762, h: 240 };
  const scale = (W - 2 * m) / shot.w;
  const shotTop = 236;
  const foot = 690;
  const base = 470;
  const edgeAt = (y) => foot + slant(H - y);

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.night, colour: c.snow },
      `${plane(
        [
          [edgeAt(-2), -2],
          [W + 2, -2],
          [W + 2, base],
          [edgeAt(base), base],
        ],
        gradient(c, 155, [0, 70, 125]),
      )}
${kit.logo('horizontal-colour-on-dark', { height: 32, style: `position:absolute;left:${m}px;top:${m - 6}px` })}
${at(
  `left:${m - 3}px;top:112px;width:720px;font-size:46px;line-height:54px;font-weight:700;letter-spacing:-.03em;color:${c.snow}`,
  'The Overview starts<br>with what needs you',
  'h1',
)}
${crop(screens.overview, shot, scale, { left: m, top: shotTop, radius: 12, shadow: `0 24px 60px rgba(1,19,34,.6)` })}
${at(
  `left:${m}px;top:${shotTop + shot.h * scale + 26}px;width:${W - 2 * m}px;font-size:20px;line-height:28px;color:${c.fog}`,
  h('Each Specification’s Overview now groups its work under Needs you, In progress and Next.'),
  'p',
)}`,
    ),
  };
}

/**
 * Square, Nevo Blue. A Deep Blue plane on a slanted edge takes the lower right; the Task's step
 * block, enlarged, crosses the edge so both buttons read at once. Headline at the top, logo at
 * the foot on Nevo Blue.
 */
export function announceRunWithAgent(kit, screens) {
  const c = paletteOf(kit);
  const S = 1080;
  const m = 72;
  const shot = { x: 298, y: 236, w: 760, h: 196 };
  const scale = (S - 2 * m) / shot.w;
  const shotTop = 540;
  const top = 450;
  const foot = 330;

  return {
    width: S,
    height: S,
    html: frame(
      { width: S, height: S, ground: c.blue, colour: c.paper },
      `${plane(
        [
          [foot + slant(S - top), top],
          [S + 2, top],
          [S + 2, S + 2],
          [foot - slant(2), S + 2],
        ],
        c.deep,
      )}
${at(
  `left:${m - 5}px;top:${m + 8}px;width:940px;font-size:88px;line-height:92px;font-weight:700;letter-spacing:-.04em;color:${c.paper}`,
  'Hand a step to<br>a coding agent',
  'h1',
)}
${at(
  `left:${m}px;top:300px;width:930px;font-size:28px;line-height:40px;color:${c.paper}`,
  h(
    'When a step can be run by an agent, Run with agent appears next to Start. It opens a managed session with that step’s brief.',
  ),
  'p',
)}
${crop(screens.task, shot, scale, { left: m, top: shotTop, radius: 14, shadow: `0 30px 70px rgba(1,19,34,.45)` })}
${kit.logo('horizontal-mono-white', { height: 40, style: `position:absolute;left:${m}px;bottom:${m}px` })}`,
    ),
  };
}

export function announcements(kit, screens) {
  return [
    { name: 'announce-overview-social', ...announceOverview(kit, screens) },
    { name: 'announce-run-with-agent-square', ...announceRunWithAgent(kit, screens) },
  ];
}
