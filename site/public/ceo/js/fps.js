/* ?fps=1 only: shows how fast this page draws on this device. Nothing is sent or stored. Tap the box to start again. */
(()=>{
const el=document.createElement('pre');el.style.cssText='position:fixed;left:8px;bottom:calc(8px + env(safe-area-inset-bottom));z-index:99;margin:0;padding:10px 12px;border-radius:12px;background:#000d;color:#fff;font:12px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap;max-width:calc(100vw - 40px)';document.body.append(el);
let a=[],m=0,js=0,silk=0,t0=performance.now(),last=0,be=null,dn=0,fi=0,py=null,pend=null,mvS=[],rsS=[],ex=0,fr=0,vvd=0,mv0=0;
const reset=()=>{a=[];m=js=silk=0;t0=performance.now();last=0;dn=window.__metalDraw?.n||0;fi=0;py=null;pend=null;mvS=[];rsS=[];ex=0;fr=0;vvd=0;mv0=window.__metalDraw?.moves||0};el.addEventListener('click',reset);
const hook=()=>{const M=window.__metal;if(!M||M.be===be)return;be=M.be;const d=be.draw;be.draw=function(...x){const t=performance.now(),r=d.apply(this,x);js+=performance.now()-t;m++;return r}};
const s0=window.__onSilk;window.__onSilk=c=>{silk++;s0?.(c)};
const tick=n=>{requestAnimationFrame(tick);if(document.hidden){last=0;pend=null;return}if(last){a.push(n-last);if(a.length>900)a.shift()}last=n;hook();
 fi++;const y=scrollY,d=window.__metalDraw,vv=window.visualViewport;
 if(pend&&pend.f<fi){const lead=Math.abs(y-pend.y);(y!==py||lead?mvS:rsS).push(lead);if(mvS.length>600)mvS.shift();if(rsS.length>600)rsS.shift();
  const o=y-pend.y;ex=Math.max(ex,pend.T-pend.lo-o,pend.hi+o-(pend.T+pend.CH));pend=null}
 if(d&&d.n!==dn){dn=d.n;pend={y:d.y,T:d.T,CH:d.CH,lo:d.lo,hi:d.hi,f:fi}}
 fr=Math.max(fr,Math.abs(y-Math.round(y)));if(vv)vvd=Math.max(vvd,Math.abs(vv.pageTop-y));py=y};requestAnimationFrame(tick);
const p=(arr,f)=>{if(!arr.length)return'-';const s=[...arr].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(s.length*f))].toFixed(1)};
const mx=arr=>arr.length?Math.max(...arr).toFixed(1):'-';
setInterval(()=>{if(a.length<5)return;const s=[...a].sort((x,y)=>x-y),sec=(performance.now()-t0)/1000,at=f=>s[Math.min(s.length-1,Math.floor(s.length*f))],i=window.__metal?.info?.()||{},q=window.__quality||{},cv=document.querySelector('#cv'),gl=document.querySelector('.gl'),fixed=gl?getComputedStyle(gl).position==='fixed':false,moves=Math.max(0,(window.__metalDraw?.moves||0)-mv0);
 el.textContent=`화면 ${Math.round(1000/at(.5))}회/초 · 금속 ${(m/sec).toFixed(0)} · 배경 ${(silk/sec).toFixed(0)}\n간격 중간 ${at(.5).toFixed(1)}ms · 느린 5% ${at(.95).toFixed(1)}ms · 최대 ${at(1).toFixed(0)}ms\n끊긴 프레임 ${(s.filter(v=>v>at(.5)*1.5).length/s.length*100).toFixed(1)}% · 그리기 명령 ${(js/Math.max(1,m)).toFixed(1)}ms (GPU 시간 아님)\n${!window.__metal||window.__metal.stopped?'정지 그림':i.name} · ${cv?.width}×${cv?.height} · 화면비 ${devicePixelRatio} · 단계 ${q.step??'-'}\n그림 나이(JS가 보는 하한) 스크롤 중 중간 ${p(mvS,.5)} · 95% ${p(mvS,.95)} · 최대 ${mx(mvS)} px · 멈춤 ${mx(rsS)} px\n캔버스 ${fixed?'고정: 위 숫자만큼 카드와 어긋남':'페이지와 함께 스크롤(화면에 나온 어긋남은 여기서 못 잼)'} · 이동 ${(moves/Math.max(.001,sec)).toFixed(1)}회/초 · 가장자리 노출 ${Math.max(0,ex).toFixed(1)} px · scrollY 소수 ${fr.toFixed(2)} · vv차 ${vvd.toFixed(2)}\n${sec.toFixed(0)}초째, 간격은 최근 900프레임 · 누르면 다시 잽니다`},500);
})();
