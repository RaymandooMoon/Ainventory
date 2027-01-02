/* The gold bead of the big hanger goes down the page with the reader: off the hanger, along the rod of the cloth logo (the garments it passes swing),
   down the card, along the rail of clothes, and into the full stop of the last heading. Going up, it goes back the same way.
   One small element moved with transforms only: no canvas, no WebGL context. Where it is depends on nothing but how far the page is scrolled. */
(()=>{
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v)),mix=(a,b,t)=>a+(b-a)*t,sm=t=>t*t*(3-2*t);
/* g = the page as measured, in px of <main>: vh window height, max the last scroll position, hang [x,y,r,u] the bead in the hanger and the hanger's unit,
   rod [x0,x1,y] of the logo, rail [x0,x1,y] of the clothes or null, left and right: the lanes where no text is, gap: where it may cross without a rail,
   edge: the top of the last card, stop [x,y,r] = the full stop. Legs are [from, to, kind, place(t)] in scroll px. */
const path=g=>{
 const L=[],[hx,hy,r0,u]=g.hang,[xa,xb,yl]=g.rod,vh=g.vh,r1=g.r,r2=g.R,low=g.max;let s=hy-vh*.6;const s0=s;
 const leg=(to,kind,f,min=24)=>{const a=s,b=Math.max(to,s+min);L.push([a,b,kind,f]);s=b};
 const yb=hy+.408*u-r0;                                                              /* on the bar of the hanger */
 leg(s+vh*.06,'fall',t=>[hx,mix(hy,yb,t*t),r0]);
 const x1=xa+r2*.5,y1=yl-r2;
 leg(Math.max(s+vh*.16,yl-vh*.66),'fall',t=>[mix(hx,x1,t),mix(yb,y1,t*t)-u*.5*t*(1-t)*2,mix(r0,r2,Math.min(1,t*1.1))*(1+.42*Math.sin(Math.min(1,t*1.25)*Math.PI))]);   /* it comes towards the reader as it falls */
 leg(s+vh*.34,'rod',t=>{const k=mix(t,sm(t),.5);return[mix(x1,xb,k),y1,r2]});
 const down=(x,y,lane,X,Y,p,q)=>{const d=Y-y,a=Math.min(.35,Math.abs(lane-x)*1.1/d),b=1-Math.min(.35,Math.abs(X-lane)*1.1/d);   /* out to the lane in a curve, down it, in again */
  return t=>[t<a?mix(x,lane,Math.sin(t/a*Math.PI/2)):t>b?mix(lane,X,1-Math.cos((t-b)/(1-b)*Math.PI/2)):lane,y+d*t-(t<a?Math.sin(t/a*Math.PI)*r1*.8:0),t<.5?mix(p,r1,Math.min(1,t/Math.max(a,.06))):mix(r1,q,Math.max(0,(t-b)/(1-b)))]};
 let x=xb,y=y1,rr=r2;
 if(g.rail){const[ra,rb,ry]=g.rail,Y=ry-r2;leg(ry-vh*.66,'lane',down(x,y,g.mid,rb,Y,r2,r2));
  leg(Math.max(s+vh*.2,ry-vh*.36),'rail',t=>{const k=mix(t,sm(t),.5);return[mix(rb,ra,k),Y,r2]});x=ra;y=Y}
 else{leg(g.gap-vh*.6,'lane',down(x,y,g.mid,g.mid,g.gap,r2,r1));x=g.mid;y=g.gap;rr=r1;if(x>g.left+40){const X=x;leg(s+vh*.2,'cross',t=>[mix(X,g.left,sm(t)),g.gap,r1]);x=g.left}}
 const[px,py,pr]=g.stop,e=g.edge-r1,ex=g.left+r1+22;
 leg(Math.min(low-vh*.2,e-vh*.66),'lane',down(x,y,g.left,ex,e,rr,r1));
 leg(Math.min(low-vh*.08,s+vh*.14),'edge',t=>[mix(ex,px,sm(t)),e,r1]);
 leg(Math.min(low-4,Math.max(s+vh*.12,py-vh*.66)),'stop',t=>{const a=.62,k=t<a?(t/a)**2:1-.16*Math.sin((t-a)/(1-a)*Math.PI);return[px,mix(e,py,k),mix(r1,pr,Math.min(1,t/a))]},12);
 return{s0,s1:s,legs:L,at:v=>{v=clamp(v,s0,s);let l=L[0];for(const q of L)if(v>=q[0])l=q;const p=l[3](clamp((v-l[0])/(l[1]-l[0]),0,1));return{x:p[0],y:p[1],r:p[2],kind:l[2]}}}};
window.GOLD_PATH=path;
const root=document.documentElement,main=document.querySelector('main'),calm=matchMedia('(prefers-reduced-motion:reduce)'),$=q=>document.querySelector(q);
if(!main)return;
const R=37,el=document.createElement('div');el.className='goldb';el.setAttribute('aria-hidden','true');el.append(document.createElement('i'));const shade=document.createElement('b');shade.className='golds';   /* where it touches the rod: its shadow, and its gold in the metal */const mark=el.firstChild;
const api=window.__gold={away:false,get place(){return at&&{...at,s,on}},get path(){return P}};
let P=null,G=null,on=false,s=0,raf=0,last=0,turn=0,at=null,off=null,home=false,dot=null,due=0;
/* the lowest place the page can be scrolled to, with the address bar away */
const tall=document.createElement('div');tall.style.cssText='position:absolute;left:0;top:0;visibility:hidden;width:0;height:100vh;height:100lvh';
const measure=()=>{
 const M=window.__metal?.info?.().G,logo=$('#cloth'),app=$('.app'),fact=$('.fact'),end=$('.end>.wrap');dot=[...document.querySelectorAll('.end h2 .dot')].find(d=>d.offsetParent);
 if(!M?.fu||!logo||!app||!end||!dot)return P=null;
 const m=main.getBoundingClientRect(),y0=m.top,x0=m.left,box=e=>{const r=e.getBoundingClientRect();return{l:r.left-x0,r:r.right-x0,t:r.top-y0,b:r.bottom-y0,w:r.width,h:r.height}};
 const l=box(logo),c=box(app.closest('.wrap')),a=box(app),st=box($('.st3')),e=box(end),d=box(dot),col=box(logo.parentElement),k=l.w/1120,my=y0+scrollY,pad=a.l-c.l,rail=window.__invB?.rail?.(),f=parseFloat(getComputedStyle(dot).fontSize);
 const two=st.r<a.r-80,r1=clamp(l.w*.021,5,Math.min(10,pad/2-1.5)),lane=pad/2;
 G={vh:root.clientHeight,R:clamp(l.w*.037,13.5,17),max:root.scrollHeight-Math.max(tall.offsetHeight,root.clientHeight)-my,hang:[M.fx-x0,M.fy+.3*M.fu-my,.2*M.fu,M.fu],r:r1,rod:[l.l+229*k,l.l+1040*k,l.t+60*k],rail:rail?[rail[0]-x0,rail[1]-x0,rail[2]-y0]:null,
  left:c.l+lane,right:c.r-lane,mid:two?col.r+32:c.r-lane,gap:(a.b+(fact?box(fact).t:c.b))/2,edge:e.t,stop:[d.l+d.w*.5+f*.05,d.b-d.h*.5+f*.255,Math.max(3.4,f*.125)],my,logo:[l.l,l.w],cv:rail?box($('.st3 canvas')).l:0};
 P=path(G)};
const put=(x,y,r)=>{const k=r/R;el.style.transform=`translate3d(${(x-R).toFixed(2)}px,${(y-R).toFixed(2)}px,0) scale(${k.toFixed(4)})`;mark.style.transform=`rotate(${turn.toFixed(3)}rad)`;const q=!api.taken&&on&&at&&(at.kind==='rod'||at.kind==='rail')?1:0;shade.style.opacity=q;if(q)shade.style.transform=`translate3d(${(x-40).toFixed(1)}px,${(y+r-8.5).toFixed(1)}px,0) scale(${(r/13).toFixed(3)},${(r/24).toFixed(3)})`};
/* both lie in the same place at the hand-over, so this one goes only after the hanger has been drawn with its bead again (or after a moment without a drawing) */
let left=0;const hide=()=>{if(on)return;if(api.seen&&left-->0)requestAnimationFrame(hide);else el.style.visibility='hidden'};
const show=(v,now)=>{if(on===v)return;on=v;api.away=v;window.__metal?.set?.({});if(!v)shade.style.opacity=0;if(v)el.style.visibility='visible';else if(now)el.style.visibility='hidden';else{left=20;requestAnimationFrame(hide)}};
/* the printed full stop makes room while the bead drops into its place */
let room=false;const clear=v=>{if(room===v)return;room=v;document.querySelectorAll('.end h2 .dot').forEach(d=>d.classList.toggle('in',v))};
/* it has come home: the small metal in the bar nods, a ring runs out from the full stop, the last card lights up once */
const finale=()=>{const w=(e,k,o)=>e?.animate?.(k,o),p=at;
 const ring=document.createElement('b');ring.className='goldr';ring.style.left=p.x+'px';ring.style.top=p.y+'px';main.append(ring);
 const a=w(ring,[{transform:'scale(.1)',opacity:.9},{transform:'scale(1)',opacity:0}],{duration:900,easing:'cubic-bezier(.15,.7,.3,1)'});if(a)a.onfinish=()=>ring.remove();else ring.remove();
 w($('.pin canvas'),[{transform:'none'},{transform:'rotate(-7deg)',offset:.25},{transform:'rotate(4deg)',offset:.55},{transform:'none'}],{duration:900,easing:'ease-in-out'});
 w($('.end>.wrap'),[{borderColor:'var(--gold)'},{}],{duration:1100,easing:'ease-out'})};
const arrive=(v,loud)=>{if(home===v)return;home=v;el.classList.toggle('in',v);if(v&&loud)finale()};
const frame=now=>{raf=0;if(!P||!live())return;
 const y=scrollY-G.my,dt=Math.min(.05,(now-last)/1e3||.016);last=now;
 const d=y-s,far=Math.abs(d)>G.vh*1.5;if(far||!on)s=clamp(y,P.s0-1,P.s1+1);else s+=d*(1-Math.exp(-dt*10));
 if(Math.abs(y-s)<.3)s=y;const v=clamp(s,P.s0,P.s1);
 if(s<=P.s0&&y<=P.s0){if(on){const h=P.at(P.s0),g=window.__metal?.gold?.();if(g)put(g[0]-main.getBoundingClientRect().left,g[1]-G.my,g[2]);else put(h.x,h.y,h.r);mark.style.opacity=0;shade.style.opacity=0;window.__metal?.tilt?.(-.9);show(false);clear(false);arrive(false);at=off=null;window.__cloth?.logo?.roll?.()}return}
 const was=at,p=P.at(v);
 if(!on){const g=window.__metal?.gold?.();const h=P.at(P.s0);off=g&&v<P.legs[0][1]?[g[0]-main.getBoundingClientRect().left-h.x,g[1]-G.my-h.y,g[2]-h.r]:null;if(v<P.legs[1][1])window.__metal?.tilt?.(1.5);show(true)}
 /* it may leave before the hanger is whole: from where it flies, onto the path */
 if(off){const k=1-clamp((v-P.s0)/(P.legs[1][1]-P.s0),0,1),q=k*k;if(k<=0)off=null;else{p.x+=off[0]*q;p.y+=off[1]*q;p.r+=off[2]*q}}
 if(was&&!far){const dx=p.x-was.x,dy=p.y-was.y;turn+=(Math.abs(dx)>=Math.abs(dy)?dx:dy*.4)/p.r;
  if(p.kind==='rod'||was.kind==='rod')window.__cloth?.logo?.roll?.((was.x-G.logo[0])/G.logo[1],(p.x-G.logo[0])/G.logo[1]);
  if(p.kind==='rail'||was.kind==='rail')window.__invB?.push?.(was.x-G.cv,p.x-G.cv)}
 if(p.kind!=='rod'&&was?.kind==='rod')window.__cloth?.logo?.roll?.();
 at=p;mark.style.opacity=(clamp((v-P.s0)/(G.vh*.1),0,1)*clamp(p.r-4.5,0,1)).toFixed(2);put(p.x,p.y,p.r);if(!api.taken){clear(p.kind==='stop');arrive(v>=P.s1-.5,!far&&!!was)}
 if(s!==y&&(s<P.s1||y<P.s1))raf=requestAnimationFrame(frame)};
const kick=()=>{if(!raf&&P){last=performance.now();raf=requestAnimationFrame(frame)}};
const live=()=>root.classList.contains('live')&&!calm.matches&&!!window.__metal&&!window.__metal.stopped;
/* the page changed: measure again, and stay where the reader is */
const again=()=>{clearTimeout(due);due=setTimeout(()=>{const ok=live();root.classList.toggle('goldt',ok);if(at)window.__cloth?.logo?.roll?.();if(!ok){P=null;show(false,true);clear(false);arrive(false);at=null;return}measure();if(at)at=null;if(!P)show(false,true);kick()},80)};
addEventListener('scroll',kick,{passive:true});addEventListener('resize',again);addEventListener('beforeprint',()=>{el.style.display='none';clear(false)});addEventListener('afterprint',()=>{el.style.display='';again()});calm.addEventListener('change',again);api.again=again;
/* the finale (finale.js) takes the bead out of the page and gives it back when its card has left the window */
api.take=()=>{const r=on&&at?{x:at.x+main.getBoundingClientRect().left,y:at.y+main.getBoundingClientRect().top,r:at.r}:null;api.taken=true;el.style.opacity=shade.style.opacity=0;clear(false);arrive(false);return r};api.give=()=>{api.taken=false;el.style.opacity='';kick()};/* the rail of clothes is made later than this */
document.body.append(tall);main.append(shade,el);new ResizeObserver(again).observe(main);
let key='';const state=()=>[live(),root.dataset.lang,root.classList.contains('invb')].join();                            /* classes come and go while the beads fly: only these matter here */
new MutationObserver(()=>{const k=state();if(k!==key){key=k;again()}}).observe(root,{attributes:true,attributeFilter:['class','data-lang']});document.fonts?.ready.then(again);again()})();
