/* The closet of the last months: nothing but lines. metal.js lays the silver beads along its edges and says how far the scene has come; here the lines that are left are drawn.
   The beads melt into a thin metal frame, which runs on into the depth and across as the rail. Then the gold ball tips over the corner and falls: its thread, held at the top, draws the free
   edge of one door, runs on round it to the hinge and winds itself into a knob. The door opens; the ball waits outside on the floor and only then rolls in, into the hanger.
   Nothing has a surface: the page and the hanger are seen through it. One draw call of plain boxes, no shadow maps, no textures, nothing to load.
   Without it (no WebGL2, a slow device) the beads wind round the hanger alone. */
(()=>{
const BALL=window.THREAD_BALL,sec=document.querySelector('.forge');if(!BALL||!sec)return;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v)),sm=t=>{t=clamp(t,0,1);return t*t*(3-2*t)},mix=(a,b,t)=>a+(b-a)*t;
/* where it stands, from the measures of metal.js. It is turned by YAW about its height, so that its right side shows, and seen from a little above (TILT). In its own room x runs along the front,
   y up, z to the reader, from its middle: half width w, half height H, half depth d. cx, my: its middle on the page; top, floor: the front as it would be without the turn;
   y0, y1, x0, x1: what it takes of the page, with the door open; rail: the height of the rail, hx: where on it the hanger hangs; u: the unit of the hanger; f: how far off the eye is;
   ky: the height at which the ball holds the door */
const YAW=-Math.PI/6,TILT=.2,OPEN=1.3,cY=Math.cos(YAW),sY=Math.sin(YAW),cT=Math.cos(TILT),sT=Math.sin(TILT),VIEW=new Float32Array([cY,sT*sY,-cT*sY,0,cT,sT,sY,-sT*cY,cT*cY]);
/* a place of the room on the page: x, y, how large things are there, and how near */
const at=(C,x,y,z)=>{const a=cY*x+sY*z,b=-sY*x+cY*z,n=sT*y+cT*b,s=C.f/(C.f-n);return[C.cx+a*s,C.my-(cT*y-sT*b)*s,s,n]},seen=(C,x,y,z=C.d)=>at(C,x-C.cx,C.my-y,z);
/* a place of the door, l from its hinge and o in front of it */
const leaf=(C,o,l,y,n=0)=>{const a=o*OPEN,c=Math.cos(a),q=Math.sin(a);return[-C.w+l*c-n*q,y,C.d+l*q+n*c]};
const plan=(G,W,end)=>{const u=100,C={cx:0,my:0,u,w:1.75*u,d:1.8*u,H:0,f:3800},box=()=>{const P=[];for(const x of[-1,1])for(const y of[-1,1]){for(const z of[-1,1])P.push(at(C,x*C.w,y*C.H,z*C.d));P.push(at(C,...leaf(C,1,2*C.w,y*C.H)))}return[Math.min(...P.map(p=>p[0])),Math.max(...P.map(p=>p[0])),Math.min(...P.map(p=>p[1])),Math.max(...P.map(p=>p[1]))]};
 /* as large as the window is wide and its place is high; on a phone it is taller than it has to be */
 const room=end-20-G.fb[1]-G.fu*.3;C.H=1.72*u;let b=box();const k=Math.min((W-(W>899?W*.3:30))/(b[1]-b[0]),room/(b[3]-b[2]),G.fu/u*1.05);C.H=clamp((room/k-(b[3]-b[2]))/2+1.72*u,1.72*u,2.5*u);
 for(const n of['u','w','d','H','f'])C[n]*=k;b=box();C.cx=G.fx-(b[0]+b[1])/2;C.my=end-18-b[3];b=box();[C.x0,C.x1,C.y0,C.y1]=b;const v=C.u;
 return Object.assign(C,{top:C.my-C.H,floor:C.my+C.H,end,W,bar:clamp(v*.036,2.4,5.5),rr:v*.05,yarn:clamp(v*.022,1.5,2.8),hx:-.15*v,rail:C.H-.5*v-(C.H-1.72*v)*.35,ky:-.1*v})};
/* the gold ball, the only one: over the corner, down beside the front; it springs up again to the height of the hand and holds the door from then on, and the door opens with it. x, y, size and nearness on the page */
const fell=f=>f<.5?(f/.5)**2:1,ball=(C,A)=>{const f=A.fall,R=mix(.27,.185,.35*fell(f)+.65*A.yarn)*C.u,e=C.bar+C.yarn*2,x=C.w+(R-e)*sm(f/.25),low=-C.H-C.bar+R;let p;
 if(f<.5)p=[x,mix(C.H+C.bar+R,low,fell(f)),C.d];else{const t=(f-.5)/.5,h=1-(1-t)**2,k=leaf(C,A.open,2*C.w-e-R*.9,C.ky,R*.3),q=sm(t);p=[mix(x,k[0],q),mix(low,C.ky,h),mix(C.d,k[2],q)]}
 const[a,b,s,n]=at(C,...p);return[a,b,R*s,n]};
/* from the open door, seen at a, into the hanger at g: it lets go and drops in, in a bow */
const enter=(C,a,g,k)=>{const x=k*(2-k)*.35+k*.65,h=k<.82?(k/.82)**2:1-.1*Math.sin((k-.82)/.18*Math.PI);return[mix(a[0],g[0],sm(x)),mix(a[1],g[1],h)-Math.sin(Math.min(1,k/.82)*Math.PI)*C.u*.34,mix(a[2],g[2],k)]};
const VS=`#version 300 es
precision highp float;layout(location=0)in vec4 a;layout(location=1)in vec4 b;layout(location=2)in vec4 c;uniform vec4 V;uniform vec2 E;uniform mat3 W;out vec3 L,P;flat out vec2 T;flat out vec3 S;flat out float K;
const vec3 Q[6]=vec3[6](vec3(-1,-1,1),vec3(1,-1,1),vec3(1,1,1),vec3(-1,-1,1),vec3(1,1,1),vec3(-1,1,1));
void main(){int f=gl_VertexID/6;vec3 q=Q[gl_VertexID%6],n=vec3(0,0,1);if(f==1){q=vec3(q.z,q.y,-q.x);n=vec3(1,0,0);}else if(f==2){q=vec3(-q.z,q.y,q.x);n=vec3(-1,0,0);}else if(f==3){q=vec3(q.x,q.z,-q.y);n=vec3(0,1,0);}else if(f==4){q=vec3(q.x,-q.z,q.y);n=vec3(0,-1,0);}else if(f==5){q=vec3(-q.x,q.y,-q.z);n=vec3(0,0,-1);}
 L=q*b.xyz;S=b.xyz;K=a.w;vec3 p=a.xyz+L;vec2 d=p.xz-c.xy;p.xz=c.xy+vec2(d.x*c.z+d.y*c.w,d.y*c.z-d.x*c.w);P=p;T=c.zw;p=W*p;
 float w=1.-p.z/V.z;gl_Position=vec4(((E.x+p.x/w)/V.x*2.-1.)*w,(1.-(E.y-p.y/w)/V.y*2.)*w,-p.z/V.z*2.*w,w);}`;
/* K: 0 a line that stands, 1 one along the front, 2 the rail, 3 one into the depth; 5 the light, 7 the floor; 10 and 11: 0 and 1 of gold thread. All are round: the normal turns with the place on the box */
const FS=`#version 300 es
precision highp float;in vec3 L,P;flat in vec2 T;flat in vec3 S;flat in float K;uniform mat3 W;uniform float DK,GL,CL;uniform vec4 R,Q;out vec4 O;
#define YAW 0.
${BALL.glsl}${BALL.studio}
void main(){vec3 c;if(P.x<CL)discard;bool all=CL<-1e8;
 if(K>4.5&&K<5.5){if(!all)discard;float e=exp(-pow(abs(L.y)/S.y*2.6,2.))*(1.-pow(abs(L.x)/S.x,6.)),core=smoothstep(.16,.05,abs(L.y)/S.y);O=vec4(mix(vec3(1.,.80,.52),vec3(1.,.95,.84),core),1.)*GL*max(core,e*mix(.16,.34,DK))*min(1.,(1.-pow(abs(L.x)/S.x,6.))*2.);return;}
 if(K>6.5&&K<7.5){if(!all)discard;/* the floor is not there, only what lies on it: the shade of the frame on the ground, the shade under the hanger, and the light that falls from above and fades to the back */
  vec2 h=vec2(R.x,R.z),a=abs(P.xz)-h;float o=length(max(a,0.)),in_=1.-smoothstep(-2.,2.,max(a.x,a.y)),u=Q.x;
  float gr=(1.-smoothstep(0.,u*.8,o))*.5*Q.w,e=length((P.xz-Q.yz)/vec2(u*.62,u*1.9)),sh=exp(-e*e*1.6)*Q.w;
  float li=in_*exp(-dot(P.xz/h,P.xz/h)*.9)*(.55+.45*P.z/h.y)*GL;
  O=mix(vec4(vec3(.10,.07,.04)*(gr*.30+sh*.34),gr*.30+sh*.34),vec4(vec3(1.,.80,.54)*li*.20*(1.-sh*.85),li*.10+sh*.35),DK);return;}
 float k=K>9.5?K-10.:K;vec3 m=k<.5?vec3(L.x,0.,L.z):k<2.5?vec3(0.,L.y,L.z):vec3(L.xy,0.);m=normalize(m+1e-5);
 float back=K>1.5&&K<2.5?0.:smoothstep(R.z,-R.z,P.z),high=smoothstep(-R.y,R.y,P.y);
 if(K>9.5){/* two strands twisted round each other */float t=(k<.5?L.y:L.x)/R.w,w=k<.5?atan(L.z,L.x):atan(L.y,L.z),ply=sin(t*2.1+w);m+=(k<.5?vec3(0.,1.,0.):vec3(1.,0.,0.))*.38*ply;}
 m=normalize(m);m=W*vec3(m.x*T.x+m.z*T.y,m.y,m.z*T.x-m.x*T.y);if(m.z<0.)m.z=-m.z*.2;
 if(K>9.5){float ply=dot(m,m);c=goldThread(normalize(m),.95,.05)*mix(vec3(.72,.58,.36),vec3(1.25),DK);O=vec4(tone(c),1.);return;}
 c=env(reflect(vec3(0.,0.,-1.),normalize(m)),.06)*mix(vec3(.34),vec3(.95),DK);
 /* the light hangs at the top: what is further down and further back gets less of it, and the page shows through */
 c*=mix(1.,mix(.62,1.,high),DK)*mix(1.,.55,back*DK);float al=mix(1.,mix(.42,.62,DK),back);O=vec4(tone(c),1.)*al;}`;
let gl=null,cv=null,pr=null,U={},buf=null,bad=false,last='',ov=null,o2=null,due=0;const D=new Float32Array(12*48);
/* the end of it, for good: the old scene goes on without the closet, and nothing of it is kept */
const fail=()=>{if(bad)return;bad=true;clearTimeout(due);api.ready=false;const g=gl;gl=null;if(g){g.deleteBuffer(buf);g.deleteProgram(pr);g.getExtension('WEBGL_lose_context')?.loseContext()}
 for(const c of[cv,ov])if(c){c.width=c.height=0;c.remove()}cv=ov=o2=pr=buf=null;window.__metal?.set?.({})};
const start=()=>{if(gl||bad)return;ov=document.createElement('canvas');o2=ov.getContext('2d');if(!o2)return fail();ov.className='clos over';ov.setAttribute('aria-hidden','true');ov.style.visibility='hidden';
 cv=document.createElement('canvas');cv.className='clos';cv.setAttribute('aria-hidden','true');gl=cv.getContext('webgl2',{antialias:true,alpha:true,depth:true,premultipliedAlpha:true,powerPreference:'high-performance'});if(!gl)return fail();
 const par=gl.getExtension('KHR_parallel_shader_compile');pr=gl.createProgram();const t0=performance.now();for(const[t,s]of[[gl.VERTEX_SHADER,VS],[gl.FRAGMENT_SHADER,FS]]){const h=gl.createShader(t);gl.shaderSource(h,s);gl.compileShader(h);gl.attachShader(pr,h);gl.deleteShader(h)}gl.linkProgram(pr);gl.flush();
 cv.addEventListener('webglcontextlost',e=>{e.preventDefault();fail()});
 const made=()=>{if(bad)return;if(par&&!gl.getProgramParameter(pr,par.COMPLETION_STATUS_KHR))return void(performance.now()-t0>3e4?fail():due=setTimeout(made,40));if(!gl.getProgramParameter(pr,gl.LINK_STATUS)){console.info('closet:',gl.getProgramInfoLog(pr));return fail()}
  gl.useProgram(pr);for(const n of['V','E','W','DK','GL','CL','R','Q'])U[n]=gl.getUniformLocation(pr,n);buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,D.byteLength,gl.DYNAMIC_DRAW);for(let i=0;i<3;i++){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,4,gl.FLOAT,false,48,i*16);gl.vertexAttribDivisor(i,1)}
  gl.enable(gl.CULL_FACE);gl.enable(gl.DEPTH_TEST);gl.uniformMatrix3fv(U.W,false,VIEW);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);sec.prepend(cv);sec.append(ov);api.ready=true;window.__metal?.set?.({})};due=setTimeout(made,0)};
/* s: melt (the edges come out of the beads), lines (they run on into the depth, round the door and across as the rail), open, all 0 to 1; h: the hanger; ey: the height of the eye.
   h: the hanger as metal.js draws it. What stands nearer than the hanger is drawn first and copied over it, then everything */
const draw=(C,s,dark,quality=1)=>{if(!gl||bad)return;const k=Math.min(C.W>899?1.5:2,devicePixelRatio||1)*quality,t0=Math.floor(C.y0-C.u*.15),h=Math.floor(C.end-t0),off=s.melt<=0,key=off?'-':[s.melt,s.lines,s.fall,s.yarn,s.open].map(v=>(v||0).toFixed(3))+`,${dark},${C.W},${h},${k},${s.h?s.h.box.map(v=>v|0):''},${s.ball?s.ball.map(v=>v.toFixed(1)):''}`;
 if(key===last)return;last=key;const w=Math.round(C.W*k),hh=Math.round(h*k);if(cv.width!==w||cv.height!==hh){cv.width=w;cv.height=hh}
 if(C!==cv.at){cv.at=C;const y=sec.getBoundingClientRect();cv.style.cssText=`left:${-y.left}px;top:${t0-y.top-scrollY}px;width:${C.W}px;height:${h}px`}
 gl.viewport(0,0,w,hh);gl.clearColor(0,0,0,0);if(off){gl.clear(gl.COLOR_BUFFER_BIT);ov.style.visibility='hidden';return}
 let n=0;const{w:cw,d,H}=C,r=C.bar*sm(s.melt*1.4),thin=C.bar*.62,add=(x,y,z,K,a,b,c,px=0,pz=0,an=0)=>{if(a>0&&b>0&&c>0)D.set([x,y,z,K,a,b,c,1,px,pz,Math.cos(an),Math.sin(an)],n++*12)},f=(a,b)=>sm((s.lines-a)/(b-a));
 const deep=f(0,.55),back=f(.5,1),sill=f(.35,.9),an=-s.open*OPEN,yr=C.yarn;
 if(deep>0)add(0,-H-r,0,7,cw+C.u,.01,d+C.u);const floor=n;
 for(const q of[-1,1]){add(q*cw,0,d,0,r,H+r,r);add(0,q*H,d,1,cw+r,r,r)}
 for(const q of[-1,1])for(const v of[-1,1])add(q*cw,v*H,d-d*deep,3,thin,thin,d*deep);
 /* the far frame: its lines run from the corners to the middle, and are one when they meet */
 for(const q of[-1,1])if(back<1)for(const v of[-1,1]){add(q*cw,v*H*(1-back/2),-d,0,thin,H*back/2,thin);add(q*cw*(1-back/2),v*H,-d,1,cw*back/2,thin,thin)}else{add(q*cw,0,-d,0,thin,H+thin,thin);add(0,q*H,-d,1,cw+thin,thin,thin)}
 /* the rail, from both sides */if(sill<1)for(const q of[-1,1])add(q*cw*(1-sill/2),C.rail,0,2,cw*sill/2,C.rr,C.rr);else add(0,C.rail,0,2,cw,C.rr,C.rr);
 /* and what holds it on both sides */for(const q of[-1,1])add(q*cw,C.rail,0,3,thin,thin,d*sill);
 /* the door: the falling ball draws its free edge from the top down; then one end of the thread runs along the top and one along the floor, and they meet on the hinge */
 const e=C.bar+yr*2,dh=H-e,dl=cw*2-e*2,run=s.yarn/.9*(dl+dh),B=clamp(run,0,dl),D2=clamp(run-dl,0,dh),A=s.fall<.5?clamp(H-e-mix(H+C.bar,-H,fell(s.fall)),0,dh*2):dh*2/* down to where the thread leaves the ball */,x1=cw-e;
 if(s.fall>0){add(x1,dh-A/2,d,10,yr,A/2,yr,-cw,d,an);for(const v of[-1,1]){add(x1-B/2,v*dh,d,11,B/2,yr,yr,-cw,d,an);add(-x1,v*(dh-D2/2),d,10,yr,D2/2,yr,-cw,d,an)}}
 add(0,H-C.bar*1.6,0,5,cw*.9*sm(s.open*1.3),C.u*.16,.01);
 gl.uniform4f(U.V,C.W,h,C.f,0);gl.uniform2f(U.E,C.cx,C.my-t0);gl.uniform1f(U.DK,dark?1:0);gl.uniform1f(U.GL,sm(s.open*1.25));gl.uniform4f(U.R,cw,H,d,yr);gl.uniform4f(U.Q,C.u,C.hx,s.h?s.h.z*C.u:0,s.h?1-.55*clamp(s.h.up,0,1):0);
 gl.bufferSubData(gl.ARRAY_BUFFER,0,D,0,n*12);const go=cl=>{gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.uniform1f(U.CL,cl);gl.drawArraysInstanced(gl.TRIANGLES,0,36,n)};
 if(s.h&&s.lines>0){go(C.hx);over(C,s,k,t0,w,hh)}else ov.style.visibility='hidden';go(-1e9)};
/* what stands before the hanger: the right half of the room, the door while it is closed, and the rail from the hook to the right. Only where the hanger is */
const over=(C,s,k,t0,cw,ch)=>{let[x0,y0,x1,y1]=s.h.box;x0=Math.max(0,Math.floor(x0));y0=Math.max(t0,Math.floor(y0));x1=Math.min(C.W,x1);y1=Math.min(C.end,y1);const W=Math.ceil(x1-x0),h=Math.ceil(y1-y0),w=Math.round(W*k),H=Math.round(h*k);if(w<1||H<1)return;
 if(ov.width!==w||ov.height!==H){ov.width=w;ov.height=H}else o2.clearRect(0,0,w,H);o2.drawImage(cv,Math.round(x0*k),Math.round((y0-t0)*k),w,H,0,0,w,H);
 if(s.ball){/* the ball is nearer still */const[x,y,r]=s.ball;o2.globalCompositeOperation='destination-out';o2.beginPath();o2.arc((x-x0)*k,(y-y0)*k,r*k,0,7);o2.fill();o2.globalCompositeOperation='source-over'}
 const q=sec.getBoundingClientRect();ov.style.cssText=`left:${x0-q.left}px;top:${y0-q.top-scrollY}px;width:${W}px;height:${h}px`};
const api=window.__closet={ready:false,start,plan,YAW,TILT,at,seen,leaf,ball,enter,draw(...a){try{draw(...a)}catch(e){console.info('closet:',e.message);fail()}},drop:fail};
})();
