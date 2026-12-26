/* ?inv=a — the two phone screenshots become two 3D phones (chrome frame, glass, the page's own webp as the screen).
   Plain WebGL2, no library. Loaded only with the query; the still pictures stay in the DOM (opacity 0) and come back on any failure. */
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
const FS=`
uniform vec2 C[2],RES;uniform float SC,DK,PD;uniform mat3 R[2];uniform sampler2D S0,S1;out vec4 O;
const vec2 HS=vec2(.5604,1.);          /* screen half size: 640x1142 webp, half height = 1 unit */
const vec2 HB=vec2(.5604+.034,1.034);  /* body half size: 0.034 chrome bezel */
const float RC=.125,HZ=.052,RE=.034,RS=.094,CAM=7.;
float body(vec3 p){vec2 q=abs(p.xy)-HB+RC;float d=length(max(q,0.))+min(max(q.x,q.y),0.)-RC;vec2 w=vec2(d+RE,abs(p.z)-HZ+RE);return min(max(w.x,w.y),0.)+length(max(w,0.))-RE;}
float key(vec3 p){vec3 q=abs(p-vec3(HB.x+.004,.34,0.))-vec3(.008,.085,.014);return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.)-.008;}
float map(vec3 p){return min(body(p),key(p));}
float scr(vec2 p){vec2 q=abs(p)-HS+RS;return length(max(q,0.))+min(max(q.x,q.y),0.)-RS;}
float shd(vec2 fc,vec2 c,mat3 m){return scr(((fc-c)/SC-vec2(0.,-.045))*vec2(1./max(abs(m[0][0]),.5),1.));}
void main(){vec2 fc=gl_FragCoord.xy;int k=abs(fc.x-C[0].x)<abs(fc.x-C[1].x)?0:1;vec2 v=(fc-C[k])/SC;
 /* the camera looks at each phone's own centre, so at rest the screen lies exactly on the still picture */
 vec3 ro=vec3(0.,0.,CAM),rd=normalize(vec3(v,HZ)-ro);mat3 M=R[k];vec3 o=ro*M,d=rd*M;   /* v*M = inverse rotation */
 /* screen uv from the exact ray/plane hit, for every pixel, so the derivatives are smooth and the mip level is right */
 float tp=(HZ-o.z)/d.z;vec2 sp=(o+d*tp).xy,uv=sp/HS*.5+.5;vec2 gx=dFdx(uv),gy=dFdy(uv);
 /* contact shadow on the page, faded strictly to 0 well inside the canvas edge */
 vec2 ed=min(fc,RES-fc);float em=smoothstep(PD*.18,PD*.65,ed.x)*smoothstep(PD*.18,PD*.65,ed.y);
 float sh=(1.-smoothstep(-.02,.12,min(shd(fc,C[0],R[0]),shd(fc,C[1],R[1]))-.02))*em;
 float al=mix(.16,.42,DK)*sh;vec3 col=vec3(0.);
 float px=1./SC,t=CAM-1.6,te=CAM+1.6,best=1e3,tb=t,h;bool hit=false;
 if(length(v)<1.7){for(int i=0;i<48;i++){h=map(o+d*t);if(h<best){best=h;tb=t;}if(h<.0008){hit=true;break;}t+=h;if(t>te)break;}}
 float cov=hit?1.:1.-smoothstep(0.,px*1.3,best);if(!hit)t=tb;
 if(cov>.003){vec3 p=o+d*t;vec2 e=vec2(.002,-.002);vec3 n=normalize(e.xyy*map(p+e.xyy)+e.yyx*map(p+e.yyx)+e.yxy*map(p+e.yxy)+e.xxx*map(p+e.xxx));
  vec3 r=reflect(d,n),rw=M*r;float f=pow(1.-max(dot(-d,n),0.),5.);
  vec3 c=key(p)<body(p)?gold(rw,f):chrome(rw,f,DK);
  /* glass: only on the flat front, inside the screen outline (1px soft edge) */
  float g=smoothstep(.985,.999,n.z)*(1.-smoothstep(-px,px,scr(sp)));
  if(g>0.){vec3 s=k==0?textureGrad(S0,uv,gx*.75,gy*.75).rgb:textureGrad(S1,uv,gx*.75,gy*.75).rgb;
   vec3 gr=reflect(d,vec3(0.,0.,1.));float l=env(M*gr).x;          /* flat glass normal: one clean sweep of the softboxes */
   s=s*(1.-.05)+vec3(.035*min(l,1.)+.17*smoothstep(1.15,2.4,l))+.5*f;  /* base sheen + softbox band + grazing */
   float rim=smoothstep(-.012,0.,scr(sp));s*=1.-.35*rim;             /* thin dark seat where glass meets chrome */
   c=mix(c,s,g);}
  col=c*cov;al=mix(al,1.,cov);}
 col+=grain(fc)*al;O=vec4(clamp(col,0.,al),al);}`;
const root=document.documentElement,box=document.querySelector('#invtry .shots');if(!box||!invLive()||window.WORLD)return;
const figs=[...box.querySelectorAll('figure')];if(figs.length!==2)return;
const cv=document.createElement('canvas');cv.setAttribute('aria-hidden','true');
const gl=cv.getContext('webgl2',{alpha:true,premultipliedAlpha:true,antialias:false,powerPreference:'low-power'});if(!gl)return;
const free=()=>gl.getExtension('WEBGL_lose_context')?.loseContext();
let P;try{P=invProgram(gl,FS)}catch{free();return}
const U=n=>gl.getUniformLocation(P,n),PAD=56;                 /* css px the canvas reaches past the pictures, room for the turn */
Object.assign(cv.style,{position:'absolute',pointerEvents:'none',zIndex:1,left:-PAD+'px',top:-PAD+'px'});
box.style.position='relative';box.append(cv);
const aniso=gl.getExtension('EXT_texture_filter_anisotropic');
const tex=[0,1].map(i=>{const t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);return t});
const shown=f=>[...f.querySelectorAll('img')].find(i=>i.offsetWidth>0);
let imgs=[],ready=false,K=1,geo=null,vis=false,raf=0,last=0,dead=false,gen=0;
const load=async()=>{const g=++gen,want=figs.map(shown);if(want.some(i=>!i))return;await Promise.all(want.map(i=>i.decode().catch(()=>{})));if(dead||g!==gen||want.some(i=>!i.naturalWidth))return;
 gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
 want.forEach((im,i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,tex[i]);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,im);gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  if(aniso)gl.texParameterf(gl.TEXTURE_2D,aniso.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(8,gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)))});
 imgs=want;ready=true;size();kick()};
const size=()=>{if(!imgs.length)return;const b=box.getBoundingClientRect(),r=imgs.map(i=>i.getBoundingClientRect());
 const w=b.width+PAD*2,h=Math.max(r[0].bottom,r[1].bottom)-b.top+PAD*2;K=Math.min(devicePixelRatio||1,2)*((window.__quality?.step||0)>2?.75:1);
 cv.style.width=w+'px';cv.style.height=h+'px';const W=Math.round(w*K),H=Math.round(h*K);if(cv.width!==W||cv.height!==H){cv.width=W;cv.height=H}
 geo={c:r.map(q=>[(q.left+q.width/2-b.left+PAD)*K,H-(q.top+q.height/2-b.top+PAD)*K]),sc:r[0].height/2*K,b}};
/* motion: [yaw,pitch] per phone, radians */
const D=Math.PI/180,cur=[[0,0],[0,0]],tgt=[[0,0],[0,0]],ptr=[0,0];let first=true;
const aim=()=>{const b=box.getBoundingClientRect(),vh=innerHeight,s=Math.min(1,Math.max(0,(vh-b.top)/(vh+b.height))),t=(s-.5)*2,e=t*(1.5-.5*t*t); /* smooth ends */
 for(let k=0;k<2;k++){const toe=k?-5:5;tgt[k][0]=(toe-e*15+ptr[0]*7)*D;tgt[k][1]=(e*5-ptr[1]*4)*D}};
const rot=(y,x)=>{const cy=Math.cos(y),sy=Math.sin(y),cx=Math.cos(x),sx=Math.sin(x);return[cy,0,-sy, sy*sx,cx,cy*sx, sy*cx,-sx,cy*cx]}; /* column-major Ry*Rx */
const draw=()=>{if(!ready||!geo||dead)return;gl.viewport(0,0,cv.width,cv.height);gl.useProgram(P);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
 gl.uniform2fv(U('C'),geo.c.flat());gl.uniform2f(U('RES'),cv.width,cv.height);gl.uniform1f(U('SC'),geo.sc);gl.uniform1f(U('PD'),PAD*K);gl.uniform1f(U('DK'),root.dataset.theme==='light'?0:1);
 gl.uniformMatrix3fv(U('R'),false,[...rot(...cur[0]),...rot(...cur[1])]);gl.uniform1i(U('S0'),0);gl.uniform1i(U('S1'),1);gl.drawArrays(gl.TRIANGLES,0,3);
 if(!box.classList.contains('on3d')){cv.style.visibility='';box.classList.add('on3d')}};
const frame=now=>{raf=0;if(!vis||dead)return;const dt=Math.min(.05,(now-last)/1e3||.016);last=now;aim();let move=0;
 for(let k=0;k<2;k++)for(let j=0;j<2;j++){const a=first?1:1-Math.exp(-dt/(k?.17:.11));const d=tgt[k][j]-cur[k][j];cur[k][j]+=d*a;move=Math.max(move,Math.abs(d))}
 first=false;draw();if(move>3e-4)raf=requestAnimationFrame(frame)};         /* settles, then no more frames */
const kick=()=>{if(vis&&!raf&&!dead){last=performance.now();raf=requestAnimationFrame(frame)}};
const io=new IntersectionObserver(e=>{vis=e[0].isIntersecting;if(vis){first=true;size();kick()}},{rootMargin:'120px 0px'}),ac=new AbortController(),on={signal:ac.signal,passive:true};io.observe(box);
addEventListener('scroll',kick,on);addEventListener('resize',()=>{size();kick()},on);
addEventListener('pointermove',e=>{if(!vis||!geo||e.pointerType==='touch')return;const b=box.getBoundingClientRect();ptr[0]=Math.max(-1,Math.min(1,(e.clientX-b.left-b.width/2)/(b.width*.9)));ptr[1]=Math.max(-1,Math.min(1,(e.clientY-b.top-b.height/2)/(b.height*.9)));kick()},on);
/* a new mode or language: the page's own pictures show until the new textures are drawn, and stay if one can't be read */
const mo=new MutationObserver(()=>{ready=false;box.classList.remove('on3d');cv.style.visibility='hidden';load()});mo.observe(root,{attributes:true,attributeFilter:['data-theme','data-lang']});
const ro=new ResizeObserver(()=>{size();kick()});ro.observe(box);
document.fonts?.ready.then(()=>{if(!dead){size();kick()}});
const stop=()=>{if(dead)return;dead=true;if(raf){cancelAnimationFrame(raf);raf=0}ac.abort();io.disconnect();mo.disconnect();ro.disconnect();box.classList.remove('on3d');cv.remove();free()};
cv.addEventListener('webglcontextlost',stop,on);matchMedia('(prefers-reduced-motion:reduce)').addEventListener('change',e=>e.matches&&stop(),on);
window.__invA={draw,stop,set(y0,x0,y1,x1){cur[0]=[y0*D,x0*D];cur[1]=[y1*D,x1*D];vis=false;draw()},info:()=>({K,w:cv.width,h:cv.height,cur})};
load();
})();
