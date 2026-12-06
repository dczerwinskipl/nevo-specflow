import { createRequire } from 'node:module';
import {writeFile} from 'node:fs/promises';
const require=createRequire(new URL('../../tools/storybook/package.json',import.meta.url));
const {chromium,expect}=require('@playwright/test');
const browser=await chromium.launch({headless:true});
const results=[];
for(const [stage,port] of [['main',6020],['head',6018]]) for(const theme of ['dark','light']) for(const [width,height] of [[320,640],[375,812],[768,1024],[1440,900]]){
const page=await browser.newPage({viewport:{width,height}});
await page.goto(`http://127.0.0.1:${port}/iframe.html?id=specflow-features-workspace-selection--default&viewMode=story&args=variant:long-names&globals=theme:${theme}`);
await page.getByRole('radio',{name:'Istniejące środowisko pracy'}).locator('..').click();
const trigger=page.getByRole('combobox',{name:'Środowisko pracy',exact:true});
await trigger.click(); await page.getByRole('option',{name:/feature\/platform\/very-long/}).click(); await trigger.click();
const list=page.getByRole('listbox');await expect(list).toHaveAttribute('data-state','open');
await page.evaluate(async()=>{await document.fonts.ready;await Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{})));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
await expect(list).toBeVisible();await expect(list).toHaveCSS('opacity','1');await expect(list).toHaveCSS('transform','none');
const evidence=await list.evaluate(el=>{const s=getComputedStyle(el),b=el.getBoundingClientRect();return {state:el.getAttribute('data-state'),background:s.backgroundColor,backdropFilter:s.backdropFilter,opacity:s.opacity,transform:s.transform,shadow:s.boxShadow,border:s.borderColor,rim:getComputedStyle(el,'::before').background,rect:{x:b.x,y:b.y,width:b.width,height:b.height},theme:el.dataset.nevoTheme,animations:document.getAnimations().filter(a=>a.playState==='running').length,options:[...el.querySelectorAll('[role=option]')].map(e=>({text:e.textContent,color:getComputedStyle(e).color,bg:getComputedStyle(e).backgroundColor})),ancestors:[...function*(n){while(n){yield n;n=n.parentElement}}(el.parentElement)].map(n=>({tag:n.tagName,opacity:getComputedStyle(n).opacity,filter:getComputedStyle(n).filter,backdropFilter:getComputedStyle(n).backdropFilter,willChange:getComputedStyle(n).willChange}))}});
await page.screenshot({path:`.local/review-228/dropdown-${stage}-${theme}-${width}.png`,fullPage:false});
await expect(list).toBeVisible(); await expect(list).toHaveAttribute('data-state','open'); await expect(list).toHaveCSS('opacity','1'); const stateAfter=await list.getAttribute('data-state'); const animationsAfter=await page.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running').length); if(animationsAfter!==0) throw new Error('Animations restarted during screenshot'); results.push({stage,theme,width,height,...evidence,stateAfter,animationsAfter}); console.log(stage,theme,width,evidence.background,evidence.backdropFilter);
await page.close();
}
await writeFile('.local/review-228/dropdown-evidence.json',JSON.stringify(results,null,2));await browser.close();

