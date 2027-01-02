/* ?inv=a on phones: the two screenshots as two chrome phones, drawn as REAL GEOMETRY (about 590 triangles each), not raymarched.
   Chrome = env() per pixel on the frame only; glass = the page's own webp. Canvas scrolls with the document (position:absolute). */
(()=>{
/* Shared by inv-a.js and inv-b.js: paste into each file (no build step). env/box/tone/grain are copied 1:1 from metal-shaders.js glslCommon. */
const INV_GLSL=`#version 300 es
precision highp float;
float box(vec2 p,vec2 c,vec2 h,float s){vec2 d=abs(p-c)-h;return 1.-smoothstep(-s,s,max(d.x,d.y));}
vec3 env(vec3 d){float y=d.y;float sky=mix(1.,.42,pow(max(y,0.),.6)),gr=mix(.10,.92,pow(max(-y,0.),.55));float c=mix(gr,sky,smoothstep(-.05,.05,y));
 vec2 a=vec2(atan(d.x,d.z),asin(clamp(y,-1.,1.)));
 c+=1.7*box(a,vec2(-1.05,.6),vec2(.5,.4),.09);c+=.9*box(a,vec2(1.55,.3),vec2(.2,.7),.09);c+=1.2*box(a,vec2(.3,1.05),vec2(.7,.12),.08);
 c*=1.-.72*box(a,vec2(.72,.34),vec2(.13,.4),.09);c*=1.-.6*box(a,vec2(-2.1,.1),vec2(.35,.8),.12);
 return vec3(c)*mix(vec3(.95,.98,1.04),vec3(1.03,1.,.96),smoothstep(-.6,.8,y));}
vec3 tone(vec3 c){c*=.92;return clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);}
float grain(vec2 p){return(fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453)-.5)/255.;}
/* page metal: chrome, then the light-mode contrast lift (dk=1 dark, 0 light) */
vec3 chrome(vec3 r,float f,float dk){vec3 c=tone(env(r)*mix(vec3(.86,.87,.9),vec3(1.),f));return mix(clamp((c-.5)*1.22+.46,0.,1.),c,dk);}
vec3 gold(vec3 r,float f){return tone(env(r)*mix(vec3(.98,.60,.17),vec3(1.,.92,.78),f));}
`;
const INV_VS=`#version 300 es
void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(p,0.,1.);}`;
function invProgram(gl,fs){const mk=(t,s)=>{const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);if(!gl.getShaderParameter(o,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(o));return o};
 const p=gl.createProgram();gl.attachShader(p,mk(gl.VERTEX_SHADER,INV_VS));gl.attachShader(p,mk(gl.FRAGMENT_SHADER,INV_GLSL+fs));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));return p}
/* true when the live version may run: same gates as the rest of the page */
const invLive=()=>!window.STILL&&!matchMedia('(prefers-reduced-motion:reduce)').matches;
const VS=`#version 300 es
layout(location=0)in vec3 P;layout(location=1)in vec3 N;layout(location=2)in float T;
uniform mat3 M;uniform vec2 C,RES;uniform float SC;out vec3 vp,vn;out float vt;
const float CAM=7.,HZ=.052;
void main(){vp=P;vn=N;vt=T;
 if(T>1.5){gl_Position=vec4((C+vec2(P.x*max(abs(M[0][0]),.5),P.y-.03)*SC)/RES*2.-1.,.9,1.);return;}   /* contact shadow card */
 vec3 w=M*P;float W=(CAM-w.z)/(CAM-HZ);                       /* plane z=HZ maps 1:1 on the still picture */
 gl_Position=vec4((C+w.xy*SC/W)/RES*2.-1.,-w.z*.5,1.)*W;}`;
const FS=`
uniform mat3 M;uniform float DK,SH;uniform sampler2D S;in vec3 vp,vn;in float vt;out vec4 O;
const vec2 HS=vec2(.5604,1.),HB=vec2(.5944,1.034);const float RS=.094,CAM=7.;
float rr(vec2 p,vec2 h,float r){vec2 q=abs(p)-h+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
void main(){
 if(vt>1.5){float a=SH*(1.-smoothstep(-.07,.10,rr(vp.xy,HB,.125)));O=vec4(0.,0.,0.,a);return;}
 vec3 e=vec3(0.,0.,CAM)*M,d=normalize(vp-e),n=normalize(vn),r=reflect(d,n),rw=M*r;
 float f=pow(max(1.-max(dot(-d,n),0.),0.0001),5.);
 vec3 c=vt>.5?gold(rw,f):chrome(rw,f,DK);
 float sd=rr(vp.xy,HS,RS),px=fwidth(sd)+0.00001,g=step(.999,n.z)*(1.-smoothstep(-px,px,sd));
 if(g>0.){vec3 s=texture(S,vp.xy/HS*.5+.5,-.5).rgb;float l=env(M*reflect(d,vec3(0.,0.,1.))).x;
  s=s*.95+vec3(.035*min(l,1.)+.17*smoothstep(1.15,2.4,l))+.5*f;
  s*=1.-.35*smoothstep(-.012,0.,sd);c=mix(c,s,g);}
 c+=grain(gl_FragCoord.xy);O=vec4(clamp(c,0.,1.),1.);}`;
const root=document.documentElement,box=document.querySelector('#invtry .shots');if(!box||matchMedia('(prefers-reduced-motion:reduce)').matches)return;
const figs=[...box.querySelectorAll('figure')];if(figs.length!==2)return;
const cv=document.createElement('canvas');cv.setAttribute('aria-hidden','true');
const gl=cv.getContext('webgl2',{alpha:true,premultipliedAlpha:true,antialias:true,depth:true,powerPreference:'default'});if(!gl)return;
const free=()=>gl.getExtension('WEBGL_lose_context')?.loseContext();const par=gl.getExtension('KHR_parallel_shader_compile');
/* ---- mesh: rounded-rectangle slab with a fully rounded side, a gold key, a shadow card ---- */
const HB=[.5944,1.034],RC=.125,HZ=.052,RE=.034,CS=7,RN=5,V=[],I=[];
const ring=(ins,z,nz)=>{const h=[HB[0]-ins,HB[1]-ins],r=RC-ins,nr=Math.sqrt(1-nz*nz);
 for(let q=0;q<4;q++)for(let i=0;i<=CS;i++){const a=(q+i/CS)*Math.PI/2,ca=Math.cos(a),sa=Math.sin(a),sx=q==0||q==3?1:-1,sy=q<2?1:-1;
  V.push(sx*(h[0]-r)+r*ca,sy*(h[1]-r)+r*sa,z,ca*nr,sa*nr,nz,0)}};
const NP=4*(CS+1),rings=[];
for(let i=0;i<=RN;i++){const t=i/RN*Math.PI/2;rings.push([RE*(1-Math.sin(t)),HZ-RE*(1-Math.cos(t)),Math.cos(t)])}     /* front quarter round */
for(let i=RN;i>=0;i--){const t=i/RN*Math.PI/2;rings.push([RE*(1-Math.sin(t)),-HZ+RE*(1-Math.cos(t)),-Math.cos(t)])}   /* back quarter round */
rings.forEach(r=>ring(...r));
for(let k=0;k<rings.length-1;k++)for(let i=0;i<NP;i++){const a=k*NP+i,b=k*NP+(i+1)%NP,c=a+NP,d=b+NP;I.push(a,c,b,b,c,d)}
const cap=(k,z,nz)=>{const c=V.length/7;V.push(0,0,z,0,0,nz,0);for(let i=0;i<NP;i++)nz>0?I.push(c,k*NP+i,k*NP+(i+1)%NP):I.push(c,k*NP+(i+1)%NP,k*NP+i)};
cap(0,HZ,1);cap(rings.length-1,-HZ,-1);
{const b=V.length/7,c=[HB[0]+.004,.34,0],h=[.016,.093,.022];for(let i=0;i<8;i++){const s=[i&1?1:-1,i&2?1:-1,i&4?1:-1],l=Math.hypot(1.6,.5,1);V.push(c[0]+s[0]*h[0],c[1]+s[1]*h[1],c[2]+s[2]*h[2],s[0]*1.6/l,s[1]*.5/l,s[2]/l,1)}
 [[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]].forEach(q=>I.push(b+q[0],b+q[1],b+q[2],b+q[0],b+q[2],b+q[3]))}
const NB=I.length;{const b=V.length/7,x=HB[0]+.11,y=HB[1]+.11;V.push(-x,-y,0,0,0,1,2, x,-y,0,0,0,1,2, x,y,0,0,0,1,2, -x,y,0,0,0,1,2);I.push(b,b+1,b+2,b,b+2,b+3)}
let P;try{const mk=(t,s)=>{const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);return o};
 P=gl.createProgram();gl.attachShader(P,mk(gl.VERTEX_SHADER,VS));gl.attachShader(P,mk(gl.FRAGMENT_SHADER,INV_GLSL+FS));gl.linkProgram(P);gl.flush()}catch{free();return}
const va=gl.createVertexArray();gl.bindVertexArray(va);gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(V),gl.STATIC_DRAW);
[[0,3,0],[1,3,12],[2,1,24]].forEach(([l,n,o])=>{gl.enableVertexAttribArray(l);gl.vertexAttribPointer(l,n,gl.FLOAT,false,28,o)});
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(I),gl.STATIC_DRAW);
let U=null;const PAD=20,prevPos=box.style.position,prevTA=box.style.touchAction;
Object.assign(cv.style,{position:'absolute',pointerEvents:'none',zIndex:1,left:-PAD+'px',top:-PAD+'px',visibility:'hidden'});
box.style.position='relative';box.style.touchAction='pan-y pinch-zoom';box.append(cv);
const aniso=gl.getExtension('EXT_texture_filter_anisotropic');const tex=[gl.createTexture(),gl.createTexture()];
const shown=f=>[...f.querySelectorAll('img')].find(i=>i.offsetWidth>0);
let imgs=[],ready=false,ok=false,K=0,KMAX=Math.min(devicePixelRatio||1,3),geo=null,vis=false,raf=0,last=0,prev=0,lastDraw=0,dead=false,gen=0,idle=true,T0=performance.now();
const load=async()=>{if(dead)return;const g=++gen,want=figs.map(shown);if(want.some(i=>!i))return;try{await Promise.all(want.map(i=>i.decode()))}catch{if(dead||g!==gen)return;return stop()}if(dead||g!==gen)return;
 const mx=gl.getParameter(gl.MAX_TEXTURE_SIZE);if(!mx||want.some(i=>!i.naturalWidth||!i.naturalHeight||i.naturalWidth>mx||i.naturalHeight>mx)){stop();return}
 for(let n=0;n<16&&gl.getError()!==gl.NO_ERROR;n++);
 try{gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
  want.forEach((im,i)=>{gl.bindTexture(gl.TEXTURE_2D,tex[i]);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,im);gl.generateMipmap(gl.TEXTURE_2D);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
   if(aniso)gl.texParameterf(gl.TEXTURE_2D,aniso.TEXTURE_MAX_ANISOTROPY_EXT,4)})}catch{stop();return}
 if(gl.getError()!==gl.NO_ERROR){stop();return}
 imgs=want;ready=true;ok=false;size();kick()};
const size=()=>{if(!imgs.length)return;const b=box.getBoundingClientRect(),r=imgs.map(i=>i.getBoundingClientRect());if(!b.width||!r[0].height||!r[1].height)return;if(!K)K=KMAX;
 const w=b.width+PAD*2,h=Math.max(r[0].bottom,r[1].bottom)-b.top+PAD*2;
 cv.style.width=w+'px';cv.style.height=h+'px';const W=Math.round(w*K),H=Math.round(h*K);if(cv.width!==W||cv.height!==H){cv.width=W;cv.height=H;ok=false}
 geo={c:r.map(q=>[(q.left+q.width/2-b.left+PAD)*K,H-(q.top+q.height/2-b.top+PAD)*K]),sc:r[0].height/2*K}};
const shrink=()=>{const n=K>2?2:K>1.5?1.5:K>1?1:0;if(!n){stop();return false}K=n;size();return true};
/* ---- motion: [yaw,pitch] per phone ---- */
const D=Math.PI/180,cur=[[0,0],[0,0]],tgt=[[0,0],[0,0]];let first=true,drag=0,dragging=false,x0=0,pid=-1;
const aim=now=>{const b=box.getBoundingClientRect(),vh=innerHeight,s=Math.min(1,Math.max(0,(vh-b.top)/(vh+b.height))),t=(s-.5)*2,e=t*(1.5-.5*t*t),ph=(now-T0)/1e3,sy=idle&&!window.__metal?.running;
 for(let k=0;k<2;k++){const sw=sy?2.5*Math.sin(ph*1.05+k*1.3):0,sp=sy?1.2*Math.sin(ph*.8+k*.9+1.):0;
  tgt[k][0]=((k?-4:4)-e*17+drag+sw)*D;tgt[k][1]=(e*6+sp)*D}};
const rot=(y,x)=>{const cy=Math.cos(y),sy=Math.sin(y),cx=Math.cos(x),sx=Math.sin(x);return[cy,0,-sy, sy*sx,cx,cy*sx, sy*cx,-sx,cy*cx]};
const draw=()=>{if(!ready||!geo||dead||!cv.width||!cv.height)return false;
 if(!U){if(par&&!gl.getProgramParameter(P,par.COMPLETION_STATUS_KHR)){setTimeout(kick,80);return false}if(!gl.getProgramParameter(P,gl.LINK_STATUS)){stop();return false}U={};for(const n of['M','C','RES','SC','DK','SH','S'])U[n]=gl.getUniformLocation(P,n)}
 const bw=gl.drawingBufferWidth,bh=gl.drawingBufferHeight;if(!bw||!bh){stop();return false}if(bw!==cv.width||bh!==cv.height)return shrink()&&draw();
 gl.viewport(0,0,bw,bh);gl.useProgram(P);gl.bindVertexArray(va);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
 const dk=root.dataset.theme==='light'?0:1;gl.uniform2f(U.RES,cv.width,cv.height);gl.uniform1f(U.SC,geo.sc);gl.uniform1f(U.DK,dk);gl.uniform1f(U.SH,dk?.5:.2);gl.uniform1i(U.S,0);gl.activeTexture(gl.TEXTURE0);
 gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.enable(gl.CULL_FACE);
 for(let k=0;k<2;k++){gl.uniformMatrix3fv(U.M,false,rot(...cur[k]));gl.uniform2fv(U.C,geo.c[k]);gl.bindTexture(gl.TEXTURE_2D,tex[k]);
  gl.disable(gl.DEPTH_TEST);gl.drawElements(gl.TRIANGLES,6,gl.UNSIGNED_SHORT,NB*2);
  gl.enable(gl.DEPTH_TEST);gl.drawElements(gl.TRIANGLES,NB,gl.UNSIGNED_SHORT,0)}
 if(!ok){if(gl.getError()!==gl.NO_ERROR){stop();return false}const rw=gl.drawingBufferWidth,rh=gl.drawingBufferHeight;if(rw!==cv.width||rh!==cv.height){if(!rw||!rh){stop();return false}return shrink()&&draw()}ok=true}
 if(!box.classList.contains('on3d')){cv.style.visibility='';box.classList.add('on3d')}return true};
/* ---- frame clock, readout (?fps=1) and the one-way quality step ---- */
const iv=[];let slow=0,bad=0,stepped=0,frozen=false;
/* the rail wins while the middle of its canvas is inside the window; then this file draws nothing new */
const mine=()=>!window.__invB?.own?.()&&!window.__metal?.own;
const reset=()=>{iv.length=0;slow=0;prev=0;lastDraw=0};
const stats=()=>{const s=[...iv].sort((a,b)=>a-b);return{fps:s.length?Math.round(1e3/(iv.reduce((a,b)=>a+b,0)/iv.length)):0,med:s[s.length>>1]||0,worst:s[s.length-1]||0,px:cv.width*cv.height,K,idle,tris:NB/3*2,on:!dead&&lastDraw>0&&performance.now()-lastDraw<500}};
const frame=now=>{raf=0;if(!vis||dead||document.hidden||ok&&(frozen||!mine())){prev=0;return}const ms=now-last,dt=Math.max(.001,Math.min(.05,ms/1e3||.016));last=now;
 aim(now);let move=0;
 for(let k=0;k<2;k++)for(let j=0;j<2;j++){const a=first?1:1-Math.exp(-dt/(k?.17:.11)),d=tgt[k][j]-cur[k][j];cur[k][j]+=d*a;move=Math.max(move,Math.abs(d))}
 if(!draw()){prev=0;return}first=false;const p=prev;prev=now;lastDraw=performance.now();
 if(p&&ok){const dms=now-p;if(dms>0&&dms<1000){if(dms<250){iv.push(dms);if(iv.length>120)iv.shift()}slow=dms>22?slow+1:Math.max(0,slow-1);bad=dms>42?bad+1:Math.max(0,bad-1);
  if(slow>=30){slow=0;if(stepped===0&&K>2){K=2;stepped=1;size();if(!draw()){prev=0;return}}else{idle=false;stepped=2}}if(bad>=30&&stepped>1){frozen=true;window.__invB?.kick?.()}}}   /* even then 30 more frames under 24 f/s than over it: keep the last picture, draw again only after a resize or a new mode */  /* 3x -> 2x once; then the idle sway stops (30 f/s cap = low power) */
 if(idle&&!window.__metal?.running||dragging||move>3e-4)raf=requestAnimationFrame(frame);else prev=0};
const kick=()=>{if(vis&&!raf&&!dead&&!document.hidden){last=performance.now();raf=requestAnimationFrame(frame)}};
const io=new IntersectionObserver(e=>{vis=e[0].isIntersecting;if(vis){first=true;prev=0;size();kick()}else{prev=0;if(raf){cancelAnimationFrame(raf);raf=0}}},{rootMargin:'200px 0px'}),ac=new AbortController(),on={signal:ac.signal,passive:true};io.observe(box);
addEventListener('scroll',kick,on);addEventListener('resize',()=>{size();kick()},on);document.addEventListener('visibilitychange',()=>{if(document.hidden){prev=0;if(raf){cancelAnimationFrame(raf);raf=0}}else kick()},on);
/* finger: a sideways drag turns both phones up to 24 deg and springs back; touch-action:pan-y pinch-zoom keeps vertical scrolling and zoom with the browser */
box.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button!==0)return;pid=e.pointerId;dragging=true;x0=e.clientX;kick()},on);
box.addEventListener('pointermove',e=>{if(!dragging||e.pointerId!==pid||!box.clientWidth)return;drag=Math.max(-24,Math.min(24,(e.clientX-x0)/box.clientWidth*70));kick()},on);
for(const n of['pointerup','pointercancel','pointerleave'])box.addEventListener(n,e=>{if(e.type==='pointercancel'||e.pointerId===pid){dragging=false;drag=0;pid=-1;kick()}},on);
const mo=new MutationObserver(()=>{ready=false;ok=false;prev=0;lastDraw=0;box.classList.remove('on3d');cv.style.visibility='hidden';load()});mo.observe(root,{attributes:true,attributeFilter:['data-theme','data-lang']});
const ro=new ResizeObserver(()=>{size();if(!ok&&ready&&vis&&box.classList.contains('on3d'))draw();kick()});   /* a new size empties the canvas: draw in the same frame */ro.observe(box);
const stop=()=>{if(dead)return;dead=true;if(raf){cancelAnimationFrame(raf);raf=0}reset();ac.abort();io.disconnect();mo.disconnect();ro.disconnect();box.classList.remove('on3d');box.style.position=prevPos;box.style.touchAction=prevTA;cv.remove();free();window.__invB?.kick?.()};
cv.addEventListener('webglcontextlost',stop,on);matchMedia('(prefers-reduced-motion:reduce)').addEventListener('change',e=>e.matches&&stop(),on);
window.__invA={live:()=>!dead&&vis&&ready&&!frozen,kick,frozen:()=>frozen,draw,stop,stats,reset,snap(){if(dead)return;vis=false;prev=0;aim(T0);cur[0]=[...tgt[0]];cur[1]=[...tgt[1]];draw();if(!dead)gl.finish()},set(y0,x0,y1,x1){if(dead)return;cur[0]=[y0*D,x0*D];cur[1]=[y1*D,x1*D];vis=false;prev=0;draw()},info:()=>({K,w:cv.width,h:cv.height,cur,err:dead?null:gl.getProgramInfoLog(P)})};
(window.requestIdleCallback||setTimeout)(load);   /* compile + upload in idle time, before the section is near */
})();
