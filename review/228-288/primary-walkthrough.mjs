import { createRequire } from 'node:module';
import { renameSync,writeFileSync } from 'node:fs';
const require=createRequire(new URL('../../tools/storybook/package.json',import.meta.url));
const {chromium,expect}=require('@playwright/test');
const browser=await chromium.launch();
const out='.local/create-flow-228-288';const results=[];
async function pause(p,ms=650){await p.waitForTimeout(ms);}
async function reveal(p,loc){
  for(let n=0;n<65;n++){
    const r=await loc.boundingBox();const {width,height}=p.viewportSize();
    if(r&&r.y>=65&&r.y+r.height<=height-70)return;
    await p.mouse.move(Math.floor(width*.75),Math.floor(height*.5));
    await p.mouse.wheel(0,r&&r.y<65?-180:180);await pause(p,100);
  }
  throw Error('Could not reveal '+await loc.innerText());
}
async function click(p,loc){await reveal(p,loc);await loc.click();}
for(const variant of ['sequential','compact'])for(const [width,height] of [[1440,900],[844,390]]){
  const c=await browser.newContext({viewport:{width,height},recordVideo:{dir:`${out}/videos`,size:{width,height}}});
  const p=await c.newPage();
  await p.goto(`http://127.0.0.1:6019/iframe.html?id=specflow-screens-create-flow-proposals--${variant}`);
  await p.getByRole('heading',{name:'Jak chcesz zacząć?'}).waitFor();await pause(p);
  await p.getByRole('button',{name:/Z agentem/}).click();
  await p.getByRole('textbox',{name:'Nazwa specyfikacji'}).fill('Limity płatności');
  await p.getByRole('textbox',{name:'Cel (opcjonalnie)'}).fill('Limity wielu walut.\nHistoria pozostaje dostępna.');await pause(p);
  async function archetype(){
    await click(p,p.getByRole('radio',{name:'Feature',exact:true}));await pause(p);
    const optional=p.getByRole('checkbox',{name:'Research',exact:true});await reveal(p,optional);await optional.check();await pause(p);
  }
  async function agent(){
    await click(p,p.getByRole('radio',{name:'Claude',exact:true}));
    const model=p.getByRole('button',{name:'Model',exact:true});await click(p,model);await pause(p);
    await p.keyboard.press('Escape');await expect(model).toBeFocused();
    const effort=p.getByRole('combobox',{name:'Effort',exact:true});await click(p,effort);await pause(p);
    await p.getByRole('option',{name:'high',exact:true}).click();await pause(p);
  }
  if(variant==='sequential'){await archetype();await agent();}else{await agent();await archetype();}
  await click(p,p.getByRole('radio',{name:'Bieżący katalog',exact:true}));
  await pause(p,1000);
  // Reveal the chosen workspace's actual local summary and warning through the same scroll owner.
  const warning=p.getByText('Katalog ma zmiany niezapisane w commicie. Nowe pliki specyfikacji pojawią się obok nich.',{exact:true});
  await expect(warning).toBeVisible();await reveal(p,warning);
  await pause(p,1200);
  await expect(p.getByRole('textbox',{name:'Nazwa specyfikacji'})).toHaveValue('Limity płatności');
  await expect(p.getByRole('radio',{name:'Feature',exact:true})).toBeChecked();
  const video=p.video();await c.close();const path=`${out}/videos/${variant}-${width}x${height}-primary.webm`;
  renameSync(await video.path(),path);results.push({variant,width,height,path,order:variant==='sequential'?'name/goal→archetype/documents→agent→workspace':'name/goal→agent→archetype/documents→workspace',create:'not invoked; prototype only'});
  console.log('RECORDED',variant,width);
}
writeFileSync(`${out}/primary-results.json`,JSON.stringify(results,null,2));await browser.close();
