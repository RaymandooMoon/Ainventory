/* ?fps=1 only: shows how fast this page draws on this device. Nothing is sent or stored. Tap the box to start again. */
(()=>{
const el=document.createElement('pre');el.style.cssText='position:fixed;left:8px;bottom:calc(8px + env(safe-area-inset-bottom));z-index:99;margin:0;padding:10px 12px;border-radius:12px;background:#000d;color:#fff;font:12px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap;max-width:calc(100vw - 40px)';document.body.append(el);
let a=[],m=0,js=0,silk=0,t0=performance.now(),last=0,be=null,dr=0;/* dr: the metal drew since the last frame, however many canvases it has */
const reset=()=>{a=[];m=js=silk=0;t0=performance.now();last=0;window.__invA?.reset?.();window.__invB?.reset?.()};el.addEventListener('click',reset);
const hook=()=>{const M=window.__metal;if(!M||M.be===be)return;be=M.be;if(!be)return;const d=be.draw;be.draw=function(...x){const t=performance.now(),r=d.apply(this,x);js+=performance.now()-t;dr=1;return r}};
const s0=window.__onSilk;window.__onSilk=c=>{silk++;s0?.(c)};
const tick=n=>{requestAnimationFrame(tick);if(document.hidden){last=0;return}if(last){a.push(n-last);if(a.length>900)a.shift()}last=n;m+=dr;dr=0;hook()};requestAnimationFrame(tick);
setInterval(()=>{const M=window.__metal,sts=[window.__invA,window.__invB].map(v=>v?.stats?.()).filter(Boolean),inv=sts.find(v=>v.on)||sts[0],en=/^en/i.test(document.documentElement?.dataset?.lang||document.documentElement?.lang||''),invLine=inv?inv.on?`iNVTRY ${inv.fps}회/초 · 중간 ${(+inv.med||0).toFixed(1)}ms · 최대 ${(+inv.worst||0).toFixed(1)}ms · ${inv.px}px · K ${inv.K}`:en?'iNVTRY paused':'iNVTRY 멈춤':'';
 if((!M||M.stopped)&&invLine){el.textContent=`${invLine}\n누르면 다시 잽니다`;return}
 if(a.length<5)return;const s=[...a].sort((x,y)=>x-y),sec=(performance.now()-t0)/1000,at=p=>s[Math.min(s.length-1,Math.floor(s.length*p))],i=window.__metal?.info?.()||{},q=window.__quality||{},cv=document.querySelector('#cv');
 el.textContent=`화면 ${Math.round(1000/at(.5))}회/초 · 금속 ${(m/sec).toFixed(0)} · 배경 ${(silk/sec).toFixed(0)}\n간격 중간 ${at(.5).toFixed(1)}ms · 느린 5% ${at(.95).toFixed(1)}ms · 최대 ${at(1).toFixed(0)}ms\n끊긴 프레임 ${(s.filter(v=>v>at(.5)*1.5).length/s.length*100).toFixed(1)}% · 그리기 명령 ${(js/Math.max(1,m)).toFixed(1)}ms (GPU 시간 아님)\n${!window.__metal||window.__metal.stopped?'정지 그림':i.name} · ${i.tiles?`${i.tiles[1]}×${i.tiles[2]} ${i.tiles[3]}/${i.tiles[0]}장`:`${cv?.width}×${cv?.height}`} · 화면비 ${devicePixelRatio} · 단계 ${q.step??'-'}\n지금 화면의 선명도: CSS 1픽셀에 ${i.K?(+i.K).toFixed(2):'-'}픽셀\n${sec.toFixed(0)}초째, 간격은 최근 900프레임 · 누르면 다시 잽니다${invLine?'\n'+invLine:''}`},500);
})();
