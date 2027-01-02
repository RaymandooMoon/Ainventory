/* The end of the page: all the beads of the career (one bead, one month) come back. They pour in from the depth, swirl once round the gold one and lock into an @;
   the gold bead lands last, a light runs along the @ and on to the mail button. Then the @ turns a little and follows the finger.
   Drawn as shaded discs in one WebGL2 canvas behind the text of the last card. Plays once; reduced motion and still pages keep a picture of the finished @. */
(()=>{
const N=window.BEADS?.rows.reduce((a,b)=>a+b)||2,M=N-1,R=.1,TAU=Math.PI*2,clamp=(v,a,b)=>Math.min(b,Math.max(a,v)),mix=(a,b,t)=>a+(b-a)*t,sm=t=>{t=clamp(t,0,1);return t*t*(3-2*t)};
const rnd=i=>{const x=Math.sin(i*127.1+311.7)*43758.5453;return x-Math.floor(x)};
/* the @ as centre lines, one unit = half its inner width: the bowl of the a, its stem and hook, the ring. The beads sit on them in two rows. Each slot: x, y, place along the line 0..1 */
const slots=()=>{const P=[],arc=(x,y,r,a,b,n)=>{for(let i=0;i<=n;i++){const t=(a+(b-a)*i/n)*Math.PI/180;P.push([x+Math.cos(t)*r,y+Math.sin(t)*r])}},out=[];
 const lay=(pts,n,u0,u1,closed)=>{const L=[0];for(let i=1;i<pts.length;i++)L.push(L[i-1]+Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]));const all=L[L.length-1];
  for(let k=0;k<n;k++){const d=all*(closed?k/n:(k+.5)/n);let i=1;while(i<L.length-1&&L[i]<d)i++;const a=pts[i-1],b=pts[i],f=(d-L[i-1])/(L[i]-L[i-1]||1),l=Math.hypot(b[0]-a[0],b[1]-a[1])||1,o=(k%2?1:-1)*R*.84;
   out.push([a[0]+(b[0]-a[0])*f-(b[1]-a[1])/l*o,a[1]+(b[1]-a[1])*f+(b[0]-a[0])/l*o,mix(u0,u1,d/all),k%2?-.06:.06])}return all};
 arc(0,0,.50,20,380,90);const bowl=P.splice(0);P.push([.60,.60]);arc(.945,-.24,.345,180,360,40);arc(0,0,1.295,-9+1,304,160);
 const n=32;lay(bowl,n,0,.25,true);lay(P,M-n,.25,1,false);return out};
window.AT_SLOTS=slots;const BALL=window.THREAD_BALL,RB=[1,0,0,0,1,0,0,0,1];
const root=document.documentElement,$=q=>document.querySelector(q),card=$('.end>.wrap'),stage=$('.at'),mail=$('.mail'),calm=matchMedia('(prefers-reduced-motion:reduce)');
if(!card||!stage)return;
/* without WebGL2 the @ is drawn with plain circles, one for each month as well */
{const b=document.createElement('div');b.className='stl';b.innerHTML='<svg viewBox="-1.48 -1.48 2.96 2.96">'+slots().map(([x,y],i)=>`<circle cx="${x.toFixed(3)}" cy="${(-y).toFixed(3)}" r=".105" fill="url(#bead-${i<(window.BEADS?.glass||0)?'c':'s'})"/>`).join('')+(BALL?.svg(.235)||'<circle class="ctr" r=".235" fill="url(#bead-g)"/>')+'</svg>';stage.append(b)}
const VS=`#version 300 es
layout(location=0)in vec4 a;layout(location=1)in vec4 b;uniform vec2 V;uniform float S;out vec2 q;flat out vec4 A,B;
const vec2 Q[4]=vec2[4](vec2(-1,-1),vec2(1,-1),vec2(-1,1),vec2(1,1));
void main(){A=a;B=b;float R=S>0.?a.w*(1.25+b.w)+b.w*16.:a.w+b.x+1.5;q=Q[gl_VertexID]*R;vec2 p=a.xy+(S>0.?vec2(.30,-.42)*(a.z+S)*(1.-.0*b.y):vec2(0.))+q;gl_Position=vec4(p/V*2.-1.,0.,1.);}`;
/* a studio: a large soft lamp at the upper left, a strip at the right, a dark floor. In the light it is a white room with dark flags, or silver would vanish on paper */
const FS=`#version 300 es
precision highp float;in vec2 q;flat in vec4 A,B;uniform float S,DK,YAW;uniform vec4 G;uniform mat3 RB;out vec4 O;${BALL?.glsl||'vec3 wind(vec3 p,float fine,out float lit){lit=1.;return p;}'}
float bx(float v,float w,float s){return smoothstep(0.,s,w-abs(v));}
vec3 env(vec3 d,float s){float c=cos(YAW),n=sin(YAW);d=vec3(c*d.x+n*d.z,d.y,c*d.z-n*d.x);float h=d.y;
 float lamp=bx(d.x+.40,.34,.07+s)*bx(h-.60,.25,.07+s),str=bx(d.x-.74,.10,.05+s)*bx(h-.02,.62,.2+s),low=smoothstep(-.30,-.95,h);
 vec3 dk=mix(vec3(.035,.037,.05),vec3(.62,.65,.74),smoothstep(-.12,.95,h))+lamp*vec3(3.6,3.5,3.3)+str*vec3(1.7,1.8,2.1)+low*vec3(.62,.56,.50)+bx(h+.30,.05,.10)*.16;
 vec3 lt=mix(vec3(.30,.29,.28),vec3(.80,.81,.84),smoothstep(-.3,.8,h))+lamp*2.6+low*.35;lt*=1.-.86*bx(d.x-.60,.17,.07+s)*bx(h-.1,.8,.2);lt*=1.-.72*bx(h+.10,.09,.08);
 return mix(lt,dk,DK);}
void main(){float r=A.w,l=length(q);
 if(S>0.){float w=r*(1.25+B.w)+B.w*16.,k=1.-smoothstep(r*(.35-.3*min(1.,B.w)),w,l);O=vec4(0.,0.,0.,k*mix(.30,.62,DK)*B.z/(1.+B.w*1.6));return;}
 float e=.75+B.x,cov=1.-smoothstep(r-e,r+e,l);if(cov<=.003)discard;
 vec2 p=q/max(r,l);vec3 n=vec3(p,sqrt(max(0.,1.-dot(p,p)))),v=vec3(0.,0.,-1.);float lit=1.,rim=n.z;if(B.y>.5){n=wind(RB*n,smoothstep(26.,60.,r),lit)*RB;n.z=max(n.z,.02);lit*=.5+.5*rim;}vec3 d=reflect(v,n);float f=pow(1.-n.z,4.),so=.02+B.x/r*.5;
 vec3 c=env(d,so);float g=B.y;
 if(g<.5)c=c*mix(vec3(.86,.88,.92),vec3(1.),f)*.95;else{c=env(d,so)*vec3(1.14,.61,.14)*1.45+vec3(.17,.078,.008);c=mix(c,env(d,so),f*.35)*lit;}
 /* the gold one shines back from its neighbours */
 if(g<.5&&G.w>0.){vec3 o=vec3(A.xy+n.xy*r,A.z+n.z*r)-G.xyz;float b=dot(o,d),h=b*b-dot(o,o)+G.w*G.w;if(h>0.&&b<0.){vec3 m=normalize(o+d*(-b-sqrt(h)));c=mix(c,(env(reflect(d,m),.1)+.25)*vec3(1.15,.72,.2),.85);}
  float D=length(o);c+=vec3(.9,.55,.12)*.55*pow(G.w/max(D,G.w),2.)*max(0.,dot(n,-o/D));}
 c*=mix(1.,.45+.55*smoothstep(-1.,.35,n.y*.8+n.z*.5),.75);
 c+=B.z*(vec3(1.25,.98,.52)*(.12+.88*n.z*n.z)+c*.6);
 c=c/(1.+c*.32)*1.12;c=pow(max(c,0.),vec3(1./2.2));float al=cov*mix(1.,.80,min(1.,B.x/14.));O=vec4(c*al,al);}`;
let gl=null,cv=null,U={},prog=null,buf=null,raf=0,last=0,t=-1,K=2,W=0,H=0,dead=false,vis=false,ready=false,held=null,lit=false,slow=0,good=0,still=false,took=false;
const SL=slots(),X=new Float64Array(N*3),V=new Float64Array(N*3),D=new Float32Array(N*8),order=[...Array(N).keys()];
const spin={x:0,y:0};const C={x:0,y:0,u:100,l:0,r:0,b:0,top:0},rot={y:0,p:0,vy:0,vp:0,ty:0,tp:0,at:-1e9},T={swirl:1.7,lock:2.6,land:3.32,wave:3.5,end:4.4};
const gold={from:null,t0:0,x:0,y:0,z:0,r:.235};
const size=()=>{const c=card.getBoundingClientRect(),s=stage.getBoundingClientRect();if(!c.width||!s.width)return;W=c.width;H=c.height;
 const k=Math.min(K,devicePixelRatio||1,Math.sqrt(3.2e6/(W*H))),w=Math.round(W*k),h=Math.round(H*k);if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h}
 C.k=w/W;C.x=s.left-c.left+s.width/2;C.y=H-(s.top-c.top+s.height/2);C.u=Math.min(s.width/2.96,s.height/2.96);/* the beads keep to the @'s own part of the card, away from the words */const wide=s.width<c.width*.7;C.l=wide?-s.width*.5/C.u-.35:-C.x/C.u;C.r=(W-C.x)/C.u;C.b=wide?-C.y/C.u:-s.height*.5/C.u+.02;C.t=(H-C.y)/C.u};
const CAM=7.5;
/* one step of the show, dt in s. Free beads fall, bounce off the card's edges and each other; then a place is called for each of them */
const pour=i=>{const a=rnd(i)*TAU,q=i*3;/* one in four comes past the reader; the others rise from behind, where the @ will be */if(i%4){X[q]=Math.cos(a)*(1.1+rnd(i+300));X[q+1]=Math.sin(a)*(1+.6*rnd(i+400))+.3;X[q+2]=-14-rnd(i+500)*4;V[q]=V[q+1]=0;V[q+2]=6+rnd(i+800)*3;return}X[q]=Math.cos(a)*2.2*rnd(i+300)+(rnd(i+7)-.5)*2;X[q+1]=3.2+rnd(i+400)*2;X[q+2]=-16-rnd(i+500)*5;V[q]=(rnd(i+600)-.5)*3.4;V[q+1]=1.5+rnd(i+700)*2.5;V[q+2]=20+rnd(i+800)*9};
const step=dt=>{
 const a0=T.swirl,swirl=sm((t-a0)/.35);
 for(let i=0;i<M;i++){const q=i*3,e=rnd(i+40)*(i%4?1.1:.8);if(t<e){X[q+2]=-99;continue}if(X[q+2]<-90||V[q+2]===0&&t-dt<=e)pour(i);
  const s=SL[i],on=sm((t-T.lock-s[2]*.34)/.30);let ax=0,ay=i%4?0:-10,az=0;
  if(swirl>0){const ro=.62+.95*rnd(i+50),th=rnd(i+60)*TAU+9.2*(t-a0)-1.9*(t-a0)**2,tilt=mix(1.05,.25,sm((t-a0)/.8)),tx=Math.cos(th)*ro*1.05,ty0=Math.sin(th)*ro,ty=ty0*Math.cos(tilt),tz=ty0*Math.sin(tilt)*1.5+.35*(rnd(i+70)-.5);
   const k=mix(70,150,on)*swirl,c=mix(9,17,on)*swirl;const gx=mix(tx,s[0],on),gy=mix(ty,s[1],on),gz=mix(tz,s[3],on);
   ax=(gx-X[q])*k-V[q]*c;ay=(gy-X[q+1])*k-V[q+1]*c-(i%4?0:10)*(1-swirl);az=(gz-X[q+2])*k-V[q+2]*c;
   if(on>.98&&t>T.land){ax=(s[0]-X[q])*260-V[q]*19;ay=(s[1]-X[q+1])*260-V[q+1]*19;az=(s[3]-X[q+2])*260-V[q+2]*19}}
  V[q]+=ax*dt;V[q+1]+=ay*dt;V[q+2]+=az*dt;X[q]+=V[q]*dt;X[q+1]+=V[q+1]*dt;X[q+2]+=V[q+2]*dt;
  if(swirl<.5){const p=CAM/(CAM-Math.min(X[q+2],5.4)),l=C.l/p+R,r=C.r/p-R,b=C.b/p+R;const zf=2.4+3*rnd(i+90)**2;if(X[q+2]>zf){X[q+2]=zf;V[q+2]*=-.35}
   if(X[q+2]>-3){if(X[q]<l){X[q]=l;V[q]=Math.abs(V[q])*.6}if(X[q]>r){X[q]=r;V[q]=-Math.abs(V[q])*.6}if(X[q+1]<b){X[q+1]=b;V[q+1]=Math.abs(V[q+1])*.62;V[q+2]-=V[q+2]*.25}}}}
 if(t<T.lock)for(let i=0;i<M;i++){const a=i*3;if(X[a+2]<-6)continue;for(let j=i+1;j<M;j++){const b=j*3,dx=X[b]-X[a];if(dx>.2||dx<-.2)continue;const dy=X[b+1]-X[a+1];if(dy>.2||dy<-.2)continue;const dz=X[b+2]-X[a+2],d2=dx*dx+dy*dy+dz*dz;if(d2>=.04||d2<1e-9)continue;
  const d=Math.sqrt(d2),o=(.2-d)/d*.5,v=((V[b]-V[a])*dx+(V[b+1]-V[a+1])*dy+(V[b+2]-V[a+2])*dz)/d2*.8;X[a]-=dx*o;X[a+1]-=dy*o;X[a+2]-=dz*o;X[b]+=dx*o;X[b+1]+=dy*o;X[b+2]+=dz*o;if(v<0){V[a]+=dx*v;V[a+1]+=dy*v;V[a+2]+=dz*v;V[b]-=dx*v;V[b+1]-=dy*v;V[b+2]-=dz*v}}}
 /* the gold one waits in front of the middle, then drops in; what lies round it gives way for a moment */
 if(t-dt<T.land+.16&&t>=T.land+.16)for(let i=0;i<M;i++){const q=i*3,l=Math.hypot(X[q],X[q+1])+.05,f=3.4/(.5+l*l);V[q]+=X[q]/l*f;V[q+1]+=X[q+1]/l*f;V[q+2]-=f*.9}};
const settle=()=>{for(let i=0;i<M;i++){const q=i*3;X[q]=SL[i][0];X[q+1]=SL[i][1];X[q+2]=SL[i][3];V[q]=V[q+1]=V[q+2]=0}};
const draw=()=>{const cy=Math.cos(rot.y),sy=Math.sin(rot.y),cp=Math.cos(rot.p),sp=Math.sin(rot.p),on=sm((t-T.lock)/.5),w=(t-T.wave)/(T.end-T.wave),k=C.k;
 for(let i=0;i<N;i++){const q=i*3,o=i*8,g=i===M;let x,y,z,r=R*1.07,glow=0;
  if(g){x=gold.x;y=gold.y;z=gold.z;r=gold.r;glow=t>T.land+.14?.55*Math.exp(-(t-T.land-.14)*5):0}
  else{x=X[q];y=X[q+1];z=X[q+2];if(w>-.2&&w<1.3){const d=(SL[i][2]*1.05-w)/.075;glow=Math.exp(-d*d);z+=glow*.32;r*=1+glow*.16}}
  if(on>0){const a=cy*x+sy*z,b=cy*z-sy*x,c=cp*y-sp*b,d=cp*b+sp*y;x=mix(x,a,on);y=mix(y,c,on);z=mix(z,d,on)}
  const s=z<-90?0:CAM/(CAM-Math.min(z,CAM-1.2)),far=clamp((z+15)/6,0,1);
  D[o]=(C.x+x*s*C.u)*k;D[o+1]=(C.y+y*s*C.u)*k;D[o+2]=z*C.u*k;D[o+3]=r*s*C.u*k*sm(far)*(g?1:clamp((y*s-C.b)/.1+.6,0,1)*clamp((x*s-C.l)/.1+.6,0,1));/* out of sight before it comes to the words below, or beside on a wide page */D[o+4]=Math.max(0,Math.abs(z-.2)-1.1)*(z>0?4.2:.5)*k;D[o+5]=g?1:0;D[o+6]=glow;D[o+7]=clamp((z+1.1)*.5,.05,3);if(!s)D[o+3]=0}
 order.sort((a,b)=>D[a*8+2]-D[b*8+2]);const E=draw.b||(draw.b=new Float32Array(N*8));let n=0;for(const i of order)if(D[i*8+3]>.4)E.set(D.subarray(i*8,i*8+8),8*n++);
 gl.viewport(0,0,cv.width,cv.height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);if(!n)return;
 gl.useProgram(prog);gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,E.subarray(0,n*8),gl.DYNAMIC_DRAW);
 gl.uniform2f(U.V,cv.width,cv.height);gl.uniform1f(U.DK,root.dataset.theme==='light'?0:1);gl.uniform1f(U.YAW,rot.y*.9);{const a=spin.y+rot.y,b=.35+spin.x+rot.p,c=Math.cos(a),n=Math.sin(a),d=Math.cos(b),e=Math.sin(b);RB.splice(0,9,c,0,n,n*e,d,-c*e,-n*d,e,c*d);gl.uniformMatrix3fv(U.RB,false,RB)}const o=M*8;gl.uniform4f(U.G,D[o],D[o+1],D[o+2],D[o+3]);
 const S=E.slice(0,n*8);for(let i=0;i<n;i++)S[i*8+6]=1;
 gl.bufferData(gl.ARRAY_BUFFER,S,gl.DYNAMIC_DRAW);gl.uniform1f(U.S,1.1*C.u*k);gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,n);
 gl.bufferData(gl.ARRAY_BUFFER,E.subarray(0,n*8),gl.DYNAMIC_DRAW);gl.uniform1f(U.S,0);gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,n)};
const aim=(dt,now)=>{
 const q=clamp((t-T.land)/.16,0,1),w=gold.from,a=w?sm((t-gold.t0)/.7):1,bob=Math.sin(t*5)*.05*(1-q),tx=0,ty=mix(.06+bob,0,q*q),tz=mix(2.1,.06,q*q);
 gold.x=w?mix(w[0],tx,a):tx;gold.y=w?mix(w[1],ty,a)+Math.sin(a*Math.PI)*.5:ty;gold.z=w?mix(w[2],tz,a):tz;gold.r=took?mix(w?w[3]:.235,.235,a):0;
 {const e=Math.min(1,Math.max(0,(t-T.land)/1.6)),w=3.1*(1-e)*(1-e);spin.y+=w*dt;spin.x+=w*.35*dt}/* it winds itself up, and comes to rest in the middle */
 const idle=now-rot.at>1400,e=Math.max(0,t-T.end);rot.ty=idle?.42*Math.sin(e*.62)*sm(e/1.5):rot.ty;rot.tp=idle?.10*Math.sin(e*.41+.6)*sm(e/1.5):rot.tp;
 rot.vy+=((rot.ty-rot.y)*26-rot.vy*8)*dt;rot.vp+=((rot.tp-rot.p)*26-rot.vp*8)*dt;rot.y+=rot.vy*dt;rot.p+=rot.vp*dt};
const tick=(dt,now)=>{let left=dt;while(left>1e-5){const h=Math.min(left,1/120);t+=h;if(t<T.end+1.2)step(h);left-=h}aim(dt,now);if(!lit&&t>T.end-.12){lit=true;mail?.classList.add('lit')}};
const frame=now=>{raf=0;if(dead||!vis||document.hidden)return;const gap=now-last,dt=clamp(gap/1e3,0,.034);last=now;
 if(t>=0){reach();tick(dt,now);draw();
  /* a slow device gets fewer pixels; where even that does not help, the finished @ stands still */
  if(gap<400){if(gap>23){slow++;good=0}else if(++good>40)slow=0;if(slow>24){slow=0;if(K>1){K=K>1.5?1.5:1;size()}else if(gap>45){rest();if(!lit){lit=true;mail?.classList.add('lit')}return}}}}
 if(!still)raf=requestAnimationFrame(frame)};
const go=()=>{if(!raf&&!dead&&vis&&ready&&!still){last=performance.now();raf=requestAnimationFrame(frame)}};
/* the bead that came down the page is the one that lands in the middle */
const take=()=>{const p=window.__gold?.take?.();gold.t0=Math.max(0,t);if(!p){gold.from=t>T.end?null:[0,C.t+.6,-2,.2];return}
 const c=card.getBoundingClientRect(),z=.4,s=CAM/(CAM-z);gold.from=[(p.x-c.left-C.x)/C.u/s,(H-(p.y-c.top)-C.y)/C.u/s,z,p.r/C.u/s]};
const look=()=>{if(calm.matches||!ready||dead)return;const r=stage.getBoundingClientRect(),h=innerHeight,in_=Math.min(r.bottom,h)-Math.max(r.top,0),part=in_/Math.min(r.height,h);
 if(part>.42&&!held){held=true;took=false;if(t<0)t=0;go();if(still){/* nothing moves here any more: the gold one is in its place at once */took=true;take();gold.from=null;aim(0,performance.now());draw()}}
 else if(part<.04&&held){held=false;if(window.__gold){took=false;tick(0,performance.now());draw();window.__gold.give?.()}}};
/* the gold one comes in once it has rolled onto the card's edge; it does not keep the others waiting */
const reach=()=>{if(took||!held)return;const p=window.__gold?.place;if(!p||!p.on||p.kind==='edge'||p.kind==='stop'||t>1.5&&t<T.end){took=true;take()}};
const fail=()=>{if(dead)return;dead=true;if(raf)cancelAnimationFrame(raf);raf=0;root.classList.remove('at3d');cv?.remove();window.__gold?.give?.();window.__gold?.again?.();mail?.classList.add('lit')};
const rest=()=>{still=true;t=Math.max(t,T.end+2);settle();gold.from=null;took=true;rot.ty=rot.tp=rot.vy=rot.vp=0;aim(0,-1e9);rot.y=.16;rot.p=.05;draw()};
const start=()=>{if(cv||dead)return;cv=document.createElement('canvas');cv.className='atc';cv.setAttribute('aria-hidden','true');
 gl=cv.getContext('webgl2',{alpha:true,premultipliedAlpha:true,antialias:false,depth:false});if(!gl)return fail();
 const sh=(y,s)=>{const o=gl.createShader(y);gl.shaderSource(o,s);gl.compileShader(o);return o};prog=gl.createProgram();gl.attachShader(prog,sh(gl.VERTEX_SHADER,VS));gl.attachShader(prog,sh(gl.FRAGMENT_SHADER,FS));gl.linkProgram(prog);gl.flush();
 const par=gl.getExtension('KHR_parallel_shader_compile'),built=()=>{if(dead)return;if(par&&!gl.isContextLost()&&!gl.getProgramParameter(prog,par.COMPLETION_STATUS_KHR))return void setTimeout(built,40);
 if(!gl.getProgramParameter(prog,gl.LINK_STATUS)){console.warn(gl.getProgramInfoLog(prog));return fail()}
 for(const n of['V','S','DK','YAW','G','RB'])U[n]=gl.getUniformLocation(prog,n);buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);for(const i of[0,1]){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,4,gl.FLOAT,false,32,i*16);gl.vertexAttribDivisor(i,1)}
 gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);cv.addEventListener('webglcontextlost',e=>{e.preventDefault();fail()});
 for(let i=0;i<M;i++)X[i*3+2]=-99;card.prepend(cv);size();ready=true;root.classList.add('at3d');window.__gold?.again?.();if(calm.matches)rest();
 new ResizeObserver(()=>{size();if(t>=0)draw()}).observe(card);new MutationObserver(()=>{if(t>=0)draw()}).observe(root,{attributes:true,attributeFilter:['data-theme']});look();go()/* a jump to the end shows the card before this is ready: the show has been asked for, so start it */};built()};
/* turn it: a mouse anywhere over the card, a finger on the @, or the phone itself where that needs no permission. A tap opens the mail, a drag does not. */
let x0=0,y0=0,moved=false,down=false;const turn=(x,y)=>{rot.ty=clamp(x,-.75,.75);rot.tp=clamp(y,-.45,.45);rot.at=performance.now()};
const at=e=>{const r=stage.getBoundingClientRect();return[(e.clientX-r.left)/r.width-.5,(e.clientY-r.top)/r.height-.5]};
card.addEventListener('pointermove',e=>{if(e.pointerType==='mouse'){const[a,b]=at(e);if(down&&Math.hypot(e.clientX-x0,e.clientY-y0)>8)moved=true;turn(a*1.1,b*.7)}else if(down){const a=(e.clientX-x0)/stage.clientWidth,b=(e.clientY-y0)/stage.clientHeight;if(Math.hypot(a,b)>.03)moved=true;turn(a*1.9,b*1.1)}},{passive:true});
stage.addEventListener('pointerdown',e=>{down=true;moved=false;x0=e.clientX;y0=e.clientY});for(const n of['pointerup','pointercancel'])addEventListener(n,()=>{down=false});
stage.addEventListener('click',e=>{if(moved)e.preventDefault();moved=false});stage.addEventListener('dragstart',e=>e.preventDefault());
if(matchMedia('(pointer:coarse)').matches&&typeof DeviceOrientationEvent!=='undefined'&&typeof DeviceOrientationEvent.requestPermission!=='function'){let g0=null,b0=null;
 addEventListener('deviceorientation',e=>{if(e.gamma==null||!vis||down)return;g0=g0==null?e.gamma:g0+(e.gamma-g0)*.01;b0=b0==null?e.beta:b0+(e.beta-b0)*.01;const a=(e.gamma-g0)/28,b=(e.beta-b0)/40;if(Math.abs(a)+Math.abs(b)>.06)turn(a,b)},{passive:true})}
calm.addEventListener('change',()=>{if(calm.matches&&ready&&!dead)rest()});
new IntersectionObserver(e=>{vis=e[e.length-1].isIntersecting;if(vis){look();go()}},{rootMargin:'40px 0px'}).observe(card);
new IntersectionObserver((e,o)=>{if(e.some(v=>v.isIntersecting)){o.disconnect();window.__rest?window.__rest(start):start()}},{rootMargin:'120% 0px'}).observe(card);
addEventListener('scroll',()=>{if(ready&&(vis||held))look()},{passive:true});document.addEventListener('visibilitychange',go);
window.__finale={get ready(){return ready&&!dead},get t(){return t},T,info:()=>({K,W,H,slow,still,dead,C}),/* for pictures: the show at a moment */at(s){cancelAnimationFrame(raf);raf=0;dead=true;held=true;for(let i=0;i<M;i++)X[i*3+2]=-99;V.fill(0);t=0;rot.y=rot.p=rot.vy=rot.vp=0;lit=false;gold.from=[C.l+.2,C.t-.1,.4,.1];gold.t0=0;took=true;rot.at=-1e9;while(t<s)tick(1/60,1e9);draw()}};
})();
