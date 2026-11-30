/* Candidate Nevo material renderer. No CRM data, shell selectors or positioning. */
let opticalFilterSequence = 0;
function supportsOptics() {
  return !!window.CSS && CSS.supports('backdrop-filter', 'url(#material-lens)') &&
    /Chrom(e|ium)\//.test(navigator.userAgent) &&
    !matchMedia('(prefers-reduced-transparency: reduce)').matches;
}

// Contract: positioned host, uniform circular corner radius, CSS-defined optical tokens.
// Docked, floating, pill and rectangular hosts use the same material; the host owns geometry.
function mountOpticalMaterial(host) {
  const template = document.querySelector('#material-lens');
  if (!template || !supportsOptics() || host.classList.contains('lens-ready')) return () => {};
  const filter = template.cloneNode(true);
  filter.id = `material-lens-${opticalFilterSequence++}`;
  filter.querySelector('[id]')?.removeAttribute('id');
  template.parentNode.append(filter);
  filter.setAttribute('filterUnits', 'userSpaceOnUse');
  filter.setAttribute('primitiveUnits', 'userSpaceOnUse');
  const map = document.createElementNS('http://www.w3.org/2000/svg', 'feImage');
  map.setAttribute('result', 'map');
  map.setAttribute('preserveAspectRatio', 'none');
  filter.querySelector('feFlood').replaceWith(map);
  let previous = '';

  function update() {
    const w = Math.round(host.clientWidth), h = Math.round(host.clientHeight);
    if (!w || !h) return;
    const cs = getComputedStyle(host);
    const radiusText = cs.borderTopLeftRadius;
    const radius = radiusText.endsWith('%')
      ? Math.min(w, h) * (parseFloat(radiusText) || 0) / 100
      : parseFloat(radiusText) || 0;
    const value = (name, fallback) => {
      const raw = cs.getPropertyValue(name).trim();
      return raw && Number.isFinite(Number(raw)) ? Number(raw) : fallback;
    };
    const band = Math.max(0.01, value('--material-refraction-band', 8));
    const amplitude = value('--material-refraction-amplitude', 90);
    const blur = value('--material-refraction-blur', 10);
    const scale = value('--material-refraction-scale', 8);
    const key = [w, h, radius, band, amplitude, blur, scale].join(':');
    if (key === previous) return;
    previous = key;
    filter.querySelector('feGaussianBlur').setAttribute('stdDeviation', blur);
    filter.querySelector('feDisplacementMap').setAttribute('scale', scale);
    for (const element of [filter, map]) {
      for (const [k,v] of Object.entries({x:0,y:0,width:w,height:h})) element.setAttribute(k,v);
    }
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(w,h);
    const r = Math.min(radius, w/2, h/2);
    for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
      const cx = Math.max(r,Math.min(w-r,x+.5));
      const cy = Math.max(r,Math.min(h-r,y+.5));
      let dx=x+.5-cx, dy=y+.5-cy, len=Math.hypot(dx,dy), depth=r-len;
      if (!len) {
        const distances=[x+.5,w-x-.5,y+.5,h-y-.5];
        const edge=distances.indexOf(Math.min(...distances));
        depth=distances[edge];
        if (depth<band) {dx=edge===0?-1:edge===1?1:0;dy=edge===2?-1:edge===3?1:0;len=1;}
      }
      const t=Math.max(0,Math.min(1,1-depth/band));
      const a=amplitude*t*t*(3-2*t), i=(y*w+x)*4;
      image.data[i]=128-(len?dx/len*a:0);
      image.data[i+1]=128-(len?dy/len*a:0);
      image.data[i+2]=128; image.data[i+3]=255;
    }
    ctx.putImageData(image,0,0);
    map.setAttribute('href',canvas.toDataURL());
    host.style.setProperty('--lens-filter',`url(#${filter.id})`);
    host.classList.add('lens-ready');
  }
  const observer = window.ResizeObserver ? new ResizeObserver(update) : null;
  if (observer) observer.observe(host); else window.addEventListener('resize', update);
  update();
  return () => {
    observer?.disconnect();
    if (!observer) window.removeEventListener('resize',update);
    filter.remove();
    host.style.removeProperty('--lens-filter');
    host.classList.remove('lens-ready');
  };
}
function mountOpticalMaterials(root=document) {
  const cleanups = Array.from(root.querySelectorAll('.clear-glass:not(.lens-ready)'),mountOpticalMaterial);
  return () => cleanups.forEach(cleanup=>cleanup());
}
