/* ?inv=b on phones: the chrome rail. Garments are BAKED on a PC by the real inv-b.js raymarcher into one WebP atlas (bake.mjs);
   the phone only draws 3 textured quads (2 texture reads each) and one analytic chrome rail strip. No raymarching on the phone. */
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
const CW=220,CH=400,N=28,COLS=16,ROWS=2,AW=CW*COLS,AH=CH*ROWS,RY=.90,VC=.22,RR=.028,SIDE=16;
const VS=`#version 300 es
uniform vec4 Q;uniform vec2 RES,PV;uniform float RO;out vec2 uv;   /* Q = quad x0,y0,x1,y1 in px; PV = pivot px; RO = swing */
void main(){vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1);uv=c;vec2 p=mix(Q.xy,Q.zw,c)-PV;float s=sin(RO),k=cos(RO);p=vec2(k*p.x-s*p.y,s*p.x+k*p.y)+PV;gl_Position=vec4(p/RES*2.-1.,0.,1.);}`;
const FS_S=`
uniform sampler2D S;uniform vec4 A,B;uniform vec2 RES;uniform float MX,SIM,EF;in vec2 uv;out vec4 O;       /* A,B = atlas rect (x,y,w,h) of two neighbouring turn frames */
void main(){vec2 u=vec2(uv.x,1.-uv.y);
 vec4 c=MX<=0.?texture(S,A.xy+u*A.zw):MX>=1.?texture(S,B.xy+u*B.zw):mix(texture(S,A.xy+u*A.zw),texture(S,B.xy+u*B.zw),MX);
 c.rgb+=SIM*vec3(.55,.36,.10)*c.a*smoothstep(.15,.9,c.a);
 c*=mix(smoothstep(0.,.10,uv.x)*smoothstep(0.,.10,1.-uv.x),1.,smoothstep(.3,.6,c.a));   /* baked shadow never shows the cell edge */
 float fx=min(gl_FragCoord.x,RES.x-gl_FragCoord.x);O=c*smoothstep(0.,EF,fx);}`;
const FS_R=`
uniform vec2 RES;uniform float SC,DK,AX,CY,FG;out vec4 O;
void main(){vec2 v=(gl_FragCoord.xy-vec2(RES.x*.5,CY))/SC;
 float al=FG>.5?0.:mix(.12,.30,DK)*(1.-smoothstep(-.02,.11,max(abs(v.y+.055)-.030,abs(v.x+.045)-AX)));vec3 col=vec3(0.);
 float px=1./SC,y=v.y/${RR},cov=(1.-smoothstep(1.-px/${RR},1.,abs(y)))*(1.-smoothstep(-px,px,abs(v.x)-AX));
 if(cov>0.){vec3 n=vec3(0.,y,sqrt(max(1.-y*y,0.)));vec3 c=chrome(reflect(vec3(0.,0.,-1.),n),pow(max(1.-n.z,0.0001),5.),DK);col=c*cov;al=mix(al,1.,cov);}
 if(FG<.5){vec2 b=vec2(abs(v.x)-AX,v.y);float r=length(b)/.062,cb=1.-smoothstep(1.-px/.062,1.,r);
  if(cb>0.){vec3 n=vec3(b*sign(vec2(v.x,1.))/.062,sqrt(max(1.-r*r,0.)));vec3 c=chrome(reflect(vec3(0.,0.,-1.),n),pow(max(1.-n.z,0.0001),5.),DK);col=mix(col,c,cb);al=mix(al,1.,cb);}}
 col+=grain(gl_FragCoord.xy)*al;O=vec4(clamp(col,0.,al),al);}`;
const root=document.documentElement,list=document.querySelector('#invtry .st3'),HCSS=root.classList.contains('invm')?220:240;   /* PC: 240 css px, the 220x400 cells stay within 1.25x at 2x screens */
if(!list||matchMedia('(prefers-reduced-motion:reduce)').matches){root.classList.remove('invb','invm');return}
const colW0=list.getBoundingClientRect().width;if(colW0>0&&colW0<300){root.classList.remove('invb','invm');return}
const items=[...list.children],cv=document.createElement('canvas');cv.setAttribute('aria-hidden','true');
const gl=cv.getContext('webgl2',{alpha:true,premultipliedAlpha:true,antialias:false,depth:false,powerPreference:'default'});if(!gl){root.classList.remove('invb','invm');return}
const free=()=>gl.getExtension('WEBGL_lose_context')?.loseContext();
let PS,PR;const par=gl.getExtension('KHR_parallel_shader_compile');try{
 const mk=(t,s)=>{const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);return o},prog=(v,f)=>{const p=gl.createProgram();gl.attachShader(p,mk(gl.VERTEX_SHADER,v));gl.attachShader(p,mk(gl.FRAGMENT_SHADER,f));gl.linkProgram(p);return p};
 PS=prog(VS,'#version 300 es\nprecision highp float;'+FS_S);PR=prog(INV_VS,INV_GLSL+FS_R);gl.flush()/* built from now on, not at the first look */}catch{free();root.classList.remove('invb','invm');return}
let US=null,UR=null;const prevPos=list.style.position,prevTA=list.style.touchAction;
Object.assign(cv.style,{position:'absolute',pointerEvents:'none',left:-SIDE+'px',bottom:'100%',height:HCSS+'px',width:`calc(100% + ${SIDE*2}px)`,marginBottom:'6px',visibility:'hidden'});
list.style.position='relative';list.style.touchAction='pan-y pinch-zoom';list.append(cv);
const tex=gl.createTexture();let ready=false,ok=false,dead=false,K=0,vis=false,raf=0,last=0,prev=0,lastDraw=0,u=0,uc=-1,vel=0,dbdt=0,xf=1,sw=0,swv=0,forced=null,stage=-1,idle=true,gen=0,T0=performance.now();
/* each garment's own swing after the gold bead has rolled over its hook: coat, T-shirt, new one; gx = where they hang, css px from the canvas's left */
const gs=[0,0,0],gv=[0,0,0],gx=[-1,-1,-1];
const base=(document.currentScript?.dataset.atlas)||'img/';
const load=async()=>{if(dead)return;const g=++gen,im=new Image();im.src=base+'b-atlas-'+(root.dataset.theme==='light'?'l':'d')+'.webp';try{await im.decode()}catch{if(dead||g!==gen)return;return stop()}if(dead||g!==gen)return;
 const mx=gl.getParameter(gl.MAX_TEXTURE_SIZE);if(!mx||!im.naturalWidth||!im.naturalHeight||im.naturalWidth>mx||im.naturalHeight>mx)return stop();
 for(let n=0;n<16&&gl.getError()!==gl.NO_ERROR;n++);
 try{gl.bindTexture(gl.TEXTURE_2D,tex);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,im);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)}catch{return stop()}
 if(gl.getError()!==gl.NO_ERROR)return stop();
 ready=true;ok=false;size();kick()};
const size=()=>{const w=cv.clientWidth,h=cv.clientHeight;if(!w||!h)return;if(!K)K=Math.min(devicePixelRatio||1,2);const W=Math.round(w*K),H=Math.round(h*K);if(cv.width!==W||cv.height!==H){cv.width=W;cv.height=H;ok=false}};
const shrink=()=>{const n=K>1.5?1.5:K>1?1:0;if(!n){stop();return false}K=n;size();return true};
const ss=(a,b,x)=>{x=Math.min(1,Math.max(0,(x-a)/(b-a)));return x*x*(3-2*x)};
const prg=()=>{const b=list.getBoundingClientRect(),vh=innerHeight,y0=vh*.78,y1=vh*.42-b.height;return Math.min(1,Math.max(0,(y0-b.top)/(y0-y1)))};
const cell=i=>[((i%COLS)*CW+.5)/AW,(Math.floor(i/COLS)*CH+.5)/AH,(CW-1)/AW,(CH-1)/AH];
const draw=now=>{if(dead||!ready||!cv.width||!cv.height)return false;const W=gl.drawingBufferWidth,H=gl.drawingBufferHeight;if(!W||!H){stop();return false}if(W!==cv.width||H!==cv.height)return shrink()&&draw(now);
 if(!US){if(par&&!(gl.getProgramParameter(PS,par.COMPLETION_STATUS_KHR)&&gl.getProgramParameter(PR,par.COMPLETION_STATUS_KHR))){setTimeout(kick,80);return false}if(!gl.getProgramParameter(PS,gl.LINK_STATUS)||!gl.getProgramParameter(PR,gl.LINK_STATUS)){console.warn(gl.getProgramInfoLog(PS),gl.getProgramInfoLog(PR));stop();return false}
  US={};for(const n of['Q','RES','PV','RO','S','A','B','MX','SIM','EF'])US[n]=gl.getUniformLocation(PS,n);UR={};for(const n of['RES','SC','DK','AX','CY','FG'])UR[n]=gl.getUniformLocation(PR,n)}
 const SC=H/2,AX=W/2/SC-14*K/SC-.064,freeHalf=W/2/SC-18*K/SC,GS=Math.min(1.02,Math.max(.68,freeHalf/1.40)),hwT=.41*GS,hwC=.49*GS,sum=4*hwT+2*hwC;
 const gap=Math.min(.32*GS,Math.max(.09*GS,(freeHalf*2-sum)/2)),total=sum+2*gap,x1New=-total/2+hwT,x1Tee=x1New+hwT+gap+hwT,x1Coat=x1Tee+hwT+gap+hwC,out=W/2/SC+.55*GS;
 const x0Tee=-(hwT+gap*.75),x0Coat=hwC+gap*.75,endHalf=hwT+Math.min(.24*GS,gap*.95);
 const a=ss(.02,.30,uc),b=ss(.36,.64,uc),c=ss(.70,.98,uc),eA=1-Math.pow(1-a,3);
 const xNew=-out+(x1New+out)*eA+(-endHalf-x1New)*c*c,xTee=x0Tee+(x1Tee-x0Tee)*eA+(endHalf-x1Tee)*c*c,xCoat=x0Coat+(x1Coat-x0Coat)*eA+(out-x1Coat)*c*c;
 const ph=(now-T0)/1e3,sy=idle&&!window.__metal?.running,lag=(x,i)=>sw*(1+.18*Math.sin(x*2.5))+gs[i]+(sy?.014*Math.sin(ph*1.3+i*1.7):0),dk=root.dataset.theme==='light'?0:1,cy=H/2+(RY-VC)*SC;
 gl.viewport(0,0,W,H);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
 gl.useProgram(PR);gl.uniform2f(UR.RES,W,H);gl.uniform1f(UR.SC,SC);gl.uniform1f(UR.DK,dk);gl.uniform1f(UR.AX,AX);gl.uniform1f(UR.CY,cy);gl.uniform1f(UR.FG,0);
 gl.enable(gl.SCISSOR_TEST);gl.scissor(0,Math.floor(cy-.22*SC),W,Math.ceil(.32*SC));gl.drawArrays(gl.TRIANGLES,0,3);gl.disable(gl.SCISSOR_TEST);
 gl.useProgram(PS);gl.uniform2f(US.RES,W,H);gl.uniform1i(US.S,0);gl.uniform1f(US.EF,28*K);gl.bindTexture(gl.TEXTURE_2D,tex);
 const f=b*N,fl=Math.floor(f),i0=((fl%N)+N)%N,t=f-fl,tag=ss(.64,.74,uc);
 const cA=tag>0?cell(0):cell(i0),cB=tag>0?cell(N+2):cell((i0+1)%N),cMx=tag>0?tag:(xf<.01?(t<.5?0:1):ss(.5-.5*xf,.5+.5*xf,t));
 let gi=0;for(const[x,ro,A,B,mx,sim]of[[xCoat,lag(xCoat,2)-c*(1-c)*.22,cA,cB,cMx,0],[xTee,lag(xTee,1),cell(N),cell(N),0,ss(.22,.32,uc)*(1-ss(.36,.5,uc))],[xNew,lag(xNew,0)-(1-a)*.08*Math.sin(a*9),cell(N+1),cell(N+1),0,0]]){
  const px=W/2+x*SC,hw=CW/CH*SC*GS;gx[gi++]=px/K;if(px+hw<0||px-hw>W)continue;
  gl.uniform2f(US.PV,px,cy);gl.uniform4f(US.Q,px-hw,cy-(RY-VC+1)*SC*GS,px+hw,cy+(1-RY+VC)*SC*GS);gl.uniform1f(US.RO,-ro);gl.uniform4fv(US.A,A);gl.uniform4fv(US.B,B);gl.uniform1f(US.MX,mx);gl.uniform1f(US.SIM,sim);gl.drawArrays(gl.TRIANGLE_STRIP,0,4)}
 const ry0=Math.floor(cy);gl.useProgram(PR);gl.uniform1f(UR.FG,1);gl.enable(gl.SCISSOR_TEST);gl.scissor(0,ry0,W,Math.ceil(cy+RR*SC)-ry0);gl.drawArrays(gl.TRIANGLES,0,3);gl.disable(gl.SCISSOR_TEST);   /* upper half of rail over the back hooks */
 if(!ok){if(gl.getError()!==gl.NO_ERROR){stop();return false}const rw=gl.drawingBufferWidth,rh=gl.drawingBufferHeight;if(rw!==cv.width||rh!==cv.height){if(!rw||!rh){stop();return false}return shrink()&&draw(now)}ok=true}
 cv.style.visibility='';if(!list.classList.contains('rail3d'))list.classList.add('rail3d');const st=uc<.33?0:uc<.67?1:2;if(st!==stage){stage=st;items.forEach((li,i)=>li.classList.toggle('on',i===st))}return true};
const iv=[];let slow=0,bad=0,frozen=false;
/* this file wins over the phones while the middle of its canvas is inside the window */
const own=()=>{if(dead||!vis||!ready||frozen)return false;const r=cv.getBoundingClientRect(),m=r.top+r.height/2;return m>0&&m<innerHeight};
const mine=()=>!window.__metal?.own&&(!window.__invA?.live?.()||own());
const reset=()=>{iv.length=0;slow=0;prev=0;lastDraw=0};
const stats=()=>{const s=[...iv].sort((a,b)=>a-b);return{fps:s.length?Math.round(1e3/(iv.reduce((a,b)=>a+b,0)/iv.length)):0,med:s[s.length>>1]||0,worst:s[s.length-1]||0,px:cv.width*cv.height,K,idle,on:!dead&&lastDraw>0&&performance.now()-lastDraw<500}};
const frame=now=>{raf=0;if(!vis||off||dead||document.hidden||!ready||!cv.width||!cv.height||ok&&(frozen||!mine())){prev=0;return}const ms=now-last,dt=Math.max(.001,Math.min(.05,ms/1e3||.016));last=now;u=forced??prg();
 if(uc<0){uc=u;vel=0;dbdt=0;xf=1}const d=u-uc,step=d*(1-Math.exp(-dt/.14));uc+=step;vel=step/dt;
 const dbdu=uc>.36&&uc<.64?6*(uc-.36)/.28*(1-(uc-.36)/.28)/.28:0;dbdt=Math.abs(dbdu*vel);
 const fTgt=1-ss(.35,.90,dbdt);xf+=(fTgt-xf)*(1-Math.exp(-dt/(fTgt<xf?.03:.12)));if(Math.abs(fTgt-xf)<.005)xf=fTgt;
 let gm=0;for(let i=0;i<3;i++){gv[i]+=(-gs[i]*62.-gv[i]*5.)*dt;gs[i]=Math.max(-.2,Math.min(.2,gs[i]+gv[i]*dt));gm=Math.max(gm,Math.abs(gs[i])*10,Math.abs(gv[i]))}
 swv+=(-vel*.8-sw*62.-swv*10.)*dt;sw+=swv*dt;sw=Math.max(-.14,Math.min(.14,sw));
 if(!draw(now)){prev=0;return}const p=prev;prev=now;lastDraw=performance.now();
 if(p&&ok){const dms=now-p;if(dms>0&&dms<1000){if(dms<250){iv.push(dms);if(iv.length>120)iv.shift()}slow=dms>22?slow+1:Math.max(0,slow-1);bad=dms>42?bad+1:Math.max(0,bad-1);if(slow>=30){slow=0;if(K>1.5){K=1.5;size();if(!draw(now)){prev=0;return}}else idle=false}if(bad>=30&&!idle){frozen=true;list.classList.add('frz');window.__invA?.kick?.()}}}   /* even then 30 more frames under 24 f/s than over it: keep the last picture */
 if(idle&&!window.__metal?.running||Math.abs(d)>4e-4||Math.abs(fTgt-xf)>.005||Math.abs(sw)>2e-3||Math.abs(swv)>2e-2||gm>2e-2)raf=requestAnimationFrame(frame);else prev=0};
const kick=()=>{if(vis&&!raf&&!dead&&!document.hidden){last=performance.now();raf=requestAnimationFrame(frame)}};
const io=new IntersectionObserver(e=>{vis=e[0].isIntersecting;if(vis){uc=-1;sw=swv=0;prev=0;size();kick()}else{prev=0;if(raf){cancelAnimationFrame(raf);raf=0}}},{rootMargin:'200px 0px'}),ac=new AbortController(),on={signal:ac.signal,passive:true};io.observe(cv);
addEventListener('scroll',kick,on);/* a turn or a resize into a width without room for the rail (the same limits as the early script in index.html) hides it, and back */
let off=false;const fit=()=>{const w=innerWidth,no=w<356||w>=900&&w<1080;if(no===off)return;off=no;window.__gold?.again();cv.style.display=no?'none':'';root.classList.toggle('invb',!no);if(no){list.classList.remove('rail3d');ok=false}};
addEventListener('resize',()=>{fit();size();kick()},on);document.addEventListener('visibilitychange',()=>{if(document.hidden){prev=0;if(raf){cancelAnimationFrame(raf);raf=0}}else kick()},on);
list.addEventListener('pointerdown',e=>{swv+=(e.clientX<innerWidth/2?1:-1)*1.6;kick()},on);                  /* a tap pushes the hangers; scrolling is never blocked */
const mo=new MutationObserver(()=>{ready=false;ok=false;prev=0;lastDraw=0;cv.style.visibility='hidden';load()});mo.observe(root,{attributes:true,attributeFilter:['data-theme']});
const ro=new ResizeObserver(()=>{size();if(!ok&&!off&&ready&&vis&&uc>=0&&list.classList.contains('rail3d'))draw(performance.now());kick()});   /* a new size empties the canvas: draw in the same frame */ro.observe(list);
const stop=()=>{if(dead)return;dead=true;if(raf){cancelAnimationFrame(raf);raf=0}reset();ac.abort();io.disconnect();mo.disconnect();ro.disconnect();cv.remove();list.classList.remove('rail3d');list.style.position=prevPos;list.style.touchAction=prevTA;root.classList.remove('invb','invm');items.forEach(li=>li.classList.remove('on'));free();window.__invA?.kick?.()};
cv.addEventListener('webglcontextlost',stop,on);matchMedia('(prefers-reduced-motion:reduce)').addEventListener('change',e=>e.matches&&stop(),on);
/* the gold bead went from a to b along the rail */
const push=(a,b)=>{if(dead||frozen||!vis)return;const d=Math.sign(b-a);for(let i=0;i<3;i++)if(d&&(gx[i]-a)*d>0&&(gx[i]-b)*d<=0)gv[2-i]-=d*1.1;kick()};
window.__invB={own,push,rail:()=>{const r=cv.getBoundingClientRect();return dead||off||!r.height?null:[r.left+14+.032*r.height,r.right-14-.032*r.height,r.top+r.height*.146]},live:()=>!dead&&!off&&vis&&ready&&!frozen,kick,frozen:()=>frozen,stop,stats,reset,set(x){if(dead)return;forced=x;uc=x;sw=swv=0;dbdt=0;xf=1;vis=false;prev=0;idle=false;size();draw(T0);if(!dead)gl.finish()},info:()=>({K,w:cv.width,h:cv.height,u,uc,ready})};
(window.requestIdleCallback||setTimeout)(load);window.__gold?.again();
})();
