import {createRequire} from 'node:module';import {writeFileSync,mkdirSync,renameSync} from 'node:fs';const require=createRequire(new URL('../../tools/storybook/package.json',import.meta.url));const {chromium,expect}=require('@playwright/test');const out='.local/create-flow-228-288';const b=await chromium.launch();const observations=[];
async function settle(p){await p.evaluate(()=>document.fonts.ready);await p.waitForFunction(()=>!document.getAnimations().some(a=>a.playState==='running'&&a.effect?.getTiming().iterations!==Infinity));}
async function reveal(p,loc){
  for(let tries=0;tries<50;tries++){
    const r=await loc.boundingBox();const {height}=p.viewportSize();
    if(r && r.y>=65 && r.y+r.height<=height-70)return;
    await p.mouse.move(Math.floor(p.viewportSize().width*.75),Math.floor(height*.5));
    await p.mouse.wheel(0,r && r.y<65 ? -140 : 140);await p.waitForTimeout(100);
  }
  throw Error('Could not naturally reveal '+await loc.innerText());
}
async function click(p,loc){await reveal(p,loc);await loc.click();}
async function pause(p){await settle(p);await p.waitForTimeout(650);}
for(const v of ['sequential','compact'])for(const [width,height] of [[1440,900],[844,390]]){
const c=await b.newContext({viewport:{width,height},recordVideo:{dir:`${out}/videos`,size:{width,height}}});const p=await c.newPage();await p.goto(`http://127.0.0.1:6019/iframe.html?id=specflow-screens-create-flow-proposals--${v}&args=unavailable:false`);await p.getByRole('heading',{name:'Jak chcesz zacząć?'}).waitFor();await pause(p);await p.getByRole('button',{name:/Z agentem/}).click();const name=p.getByRole('textbox',{name:'Nazwa specyfikacji'});await name.fill('Limity płatności');await p.getByRole('textbox',{name:'Cel (opcjonalnie)'}).fill('Limity wielu walut.\nBez utraty historii.');await pause(p);
// Configure the agent before choosing an archetype; this is a real available interaction.
await click(p,p.getByRole('radio',{name:'Claude',exact:true}));const effort=p.getByRole('combobox',{name:'Effort',exact:true});await reveal(p,effort);await effort.click();await pause(p);await p.getByRole('option',{name:'high',exact:true}).click();await expect(p.getByRole('radio',{name:'Feature',exact:true})).not.toBeChecked();await pause(p);
// Catalogue refresh simulation supplied by controls remains independent from local choices.
await click(p,p.getByRole('radio',{name:'Antigravity',exact:true}));const model=p.getByRole('button',{name:'Model',exact:true});await reveal(p,model);await model.click();await p.getByRole('dialog',{name:'Wybierz model'}).waitFor();const bounds=await p.getByRole('dialog',{name:'Wybierz model'}).boundingBox();observations.push({variant:v,viewport:[width,height],modelList:bounds});await pause(p);await p.getByRole('radio',{name:'Gemini 2 Pro',exact:true}).click();await reveal(p,effort);await effort.click();await pause(p);await p.getByRole('option',{name:'high',exact:true}).click();await pause(p);
await click(p,p.getByRole('radio',{name:'Feature',exact:true}));await pause(p);await reveal(p,p.getByRole('checkbox',{name:'Research',exact:true}));await p.getByRole('checkbox',{name:'Research',exact:true}).check();await click(p,p.getByRole('radio',{name:'Architecture',exact:true}));await pause(p);await click(p,p.getByRole('radio',{name:'Feature',exact:true}));await expect(p.getByRole('checkbox',{name:'Research',exact:true})).toBeChecked();await expect(model).toContainText('Gemini 2 Pro');await expect(effort).toContainText('high');await pause(p);
await click(p,p.getByRole('radio',{name:'Bieżący katalog',exact:true}));await pause(p);await click(p,p.getByRole('radio',{name:'Istniejące środowisko pracy',exact:true}));await pause(p);await click(p,p.getByRole('radio',{name:'Nowe środowisko pracy',exact:true}));await pause(p);
// Resize while a data field owns focus; all values and focus must survive.
await reveal(p,name);await name.click();const before=await name.inputValue();await p.setViewportSize({width:width-40,height});await expect(name).toBeFocused();await expect(name).toHaveValue(before);await p.setViewportSize({width,height});await pause(p);
await click(p,p.getByRole('button',{name:'Wróć do sposobów rozpoczęcia'}));await expect(p.getByRole('heading',{name:'Jak chcesz zacząć?'})).toBeFocused();await pause(p);await p.getByRole('button',{name:/Ręcznie Utwórz/}).click();await expect(name).toHaveValue(before);await expect(p.getByRole('radio',{name:'Feature',exact:true})).toBeChecked();await pause(p);await click(p,p.getByRole('button',{name:'Wróć do sposobów rozpoczęcia'}));await p.getByRole('button',{name:/Z agentem/}).click();await expect(model).toContainText('Gemini 2 Pro');await expect(effort).toContainText('high');await pause(p);const video=p.video();await c.close();renameSync(await video.path(),`${out}/videos/${v}-${width}x${height}-walkthrough.webm`);console.log('RECORDED',v,width);
}
writeFileSync(`${out}/interaction-results.json`,JSON.stringify(observations,null,2));await b.close();
