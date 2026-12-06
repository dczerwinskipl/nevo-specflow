import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(new URL('../../tools/storybook/package.json', import.meta.url));
const { chromium, expect } = require('@playwright/test');
const folder = '.local/create-flow-228-288/baseline';
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch();
const result = [];
async function settled(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => !document.getAnimations().some(a => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
for (const [width, height] of [[1440,900], [844,390]]) {
  for (const theme of ['dark','light']) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(`http://127.0.0.1:6019/iframe.html?id=specflow-screens-create-flow-proposals--current-composition&globals=theme:${theme}`);
    await page.getByRole('button', { name: /^Z agentem/ }).click();
    await page.getByRole('textbox', { name: 'Nazwa specyfikacji', exact: true }).waitFor();
    await settled(page);
    const before = `current-${width}x${height}-${theme}-before-archetype.png`;
    await page.screenshot({path:`${folder}/${before}`,fullPage:false});
    const beforeAgent = await page.getByRole('heading', { name: 'Agent', exact: true }).count();
    await page.getByRole('textbox', { name: 'Nazwa specyfikacji', exact: true }).fill('Limity płatności');
    await page.getByRole('radio', { name: 'Feature', exact:true }).click();
    await expect(page.getByRole('heading', { name: 'Agent', exact:true })).toBeVisible();
    await page.locator('.scroll-area-viewport').first().evaluate(e => { e.scrollTop = 0; });
    await settled(page);
    const after = `current-${width}x${height}-${theme}-after-archetype.png`;
    await page.screenshot({path:`${folder}/${after}`,fullPage:false});
    result.push({width,height,theme,before,after,beforeAgentHeadings:beforeAgent,afterAgentHeadings:1});
    await page.close();
  }
}
await browser.close();
writeFileSync(`${folder}/baseline-results.json`,JSON.stringify({head:'3d6ff8db736981f6a74dd351a2e5028c5251b13d',story:'specflow-screens-create-flow-proposals--current-composition',captures:result},null,2));
console.log(JSON.stringify(result));
