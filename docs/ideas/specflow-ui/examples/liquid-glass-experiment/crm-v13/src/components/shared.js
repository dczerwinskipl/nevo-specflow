const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>Array.from(r.querySelectorAll(s));
const icon=(name,small=false)=>`<svg class="icon${small?' sm':''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const volatileStorage=new Map();const storage={get(k,f){try{return JSON.parse(localStorage.getItem('northline-'+k))??volatileStorage.get(k)??f}catch{return volatileStorage.get(k)??f}},set(k,v){volatileStorage.set(k,v);try{localStorage.setItem('northline-'+k,JSON.stringify(v))}catch{}}};
const money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(n),compact=n=>n>=1000000?'$'+(n/1000000).toFixed(2)+'m':n>=1000?'$'+(n/1000).toFixed(n%1000?1:0)+'k':money(n);
