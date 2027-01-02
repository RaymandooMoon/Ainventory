/* The closet of the last months: nothing but lines. metal.js lays the silver beads along its edges and says how far the scene has come; here the lines that are left are drawn.
   The beads melt into a thin metal frame, which runs on into the depth and across as the rail. Then the gold ball falls, and its thread draws two doors from the middle outwards and winds
   itself into a knob on each; the doors open by their knobs. Nothing has a surface: the page and the hanger are seen through it. One draw call of plain boxes, no shadow maps,
   no textures, nothing to load. Without it (no WebGL2, a slow device) the beads wind round the hanger alone. */
(()=>{
const BALL=window.THREAD_BALL,sec=document.querySelector('.forge');if(!BALL||!sec)return;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v)),sm=t=>{t=clamp(t,0,1);return t*t*(3-2*t)},mix=(a,b,t)=>a+(b-a)*t;
/* where it stands, from the measures of metal.js: cx, half width w, top, floor, rail in page px, depth d to both sides of the rail, f: how far off the eye is;
   gy: where the gold ball comes to rest before the doors, and the height of their knobs; grip: how far a knob lies from the free edge, and its size */
const plan=(G,W,end)=>{const u=G.fu,w=Math.min(u*1.95,(W-116)/2),d=u*1.5,f=W>899?2200:1500,top=G.fy-Math.min(u*2.27,G.fy-G.fb[1]-8);return{cx:G.fx,w,top,floor:end-32,end,rail:G.fy-1.283*u,rr:u*.05,d,f,u,W,bar:clamp(u*.036,2.4,5.5),gy:G.fy-u*.3,grip:[Math.max(5.5,u*.085)*.8+u*.05,Math.max(5.5,u*.085)],yarn:clamp(u*.021,1.5,2.8)}};
/* the height the eye looks at, in page px; a place on the front of the closet as it is seen */
const eye=(C,y,vh)=>clamp(y+vh*.5,C.top+(C.floor-C.top)*.2,C.floor-(C.floor-C.top)*.2),seen=(C,ey,x,y,z=C.d)=>{const s=C.f/(C.f-z);return[C.cx+(x-C.cx)*s,ey+(y-ey)*s]};
const TURN=1.62;
/* how far from the middle a place of an open door is seen; e: how far it lies from the free edge */
const gap=(C,o,e=0)=>{const a=o*TURN;return(C.w-(C.w-e)*Math.cos(a))*C.f/(C.f-C.d-(C.w-e)*Math.sin(a))};
const VS=`#version 300 es
precision highp float;layout(location=0)in vec4 a;layout(location=1)in vec4 b;layout(location=2)in vec4 c;uniform vec4 V;uniform vec2 E;out vec3 L,P,M;flat out vec3 S;flat out float K;
const vec3 Q[6]=vec3[6](vec3(-1,-1,1),vec3(1,-1,1),vec3(1,1,1),vec3(-1,-1,1),vec3(1,1,1),vec3(-1,1,1));
void main(){int f=gl_VertexID/6;vec3 q=Q[gl_VertexID%6],n=vec3(0,0,1);if(f==1){q=vec3(q.z,q.y,-q.x);n=vec3(1,0,0);}else if(f==2){q=vec3(-q.z,q.y,q.x);n=vec3(-1,0,0);}else if(f==3){q=vec3(q.x,q.z,-q.y);n=vec3(0,1,0);}else if(f==4){q=vec3(q.x,-q.z,q.y);n=vec3(0,-1,0);}else if(f==5){q=vec3(-q.x,q.y,-q.z);n=vec3(0,0,-1);}
 L=q*b.xyz;S=b.xyz;K=a.w;vec3 p=a.xyz+L;vec2 d=p.xz-c.xy;p.xz=c.xy+vec2(d.x*c.z+d.y*c.w,d.y*c.z-d.x*c.w);M=vec3(n.x*c.z+n.z*c.w,n.y,n.z*c.z-n.x*c.w);P=p;
 float w=1.-p.z/V.z;gl_Position=vec4(((E.x+p.x/w)/V.x*2.-1.)*w,(1.-(E.y-p.y/w)/V.y*2.)*w,-p.z/V.z*.5*w,w);}`;
/* K: 0 a line that stands, 1 one that lies, 2 the rail, 3 a line into the depth, 5 the light, 6 a knob; 10 more: of gold thread */
const FS=`#version 300 es
precision highp float;in vec3 L,P,M;flat in vec3 S;flat in float K;uniform float DK,GL;uniform vec4 R;out vec4 O;
#define YAW 0.
${BALL.glsl}${BALL.studio}
vec3 silver(vec3 n){return env(reflect(vec3(0.,0.,-1.),n),.05)*mix(vec3(.34),vec3(.95),DK);}
void main(){vec3 n=normalize(M),c;
 vec3 deep=mix(vec3(.72,.58,.36),vec3(1.),DK);/* on paper the gold has to be darker to be seen */
 if(K>5.5&&K<6.5){/* a small ball of the same thread, always facing the reader */vec2 p=L.xy/S.x;float l=length(p),w=fwidth(l),a=1.-smoothstep(1.-w*1.5,1.,l);if(M.z<.2||a<.01)discard;float lit;
  vec3 b=vec3(p,sqrt(max(0.,1.-dot(p,p)))),m=wind(b,0.,lit);m.z=max(m.z,.02);c=goldThread(m,lit*(.5+.5*b.z),.02)*deep;c*=.45+.55*smoothstep(-1.,.35,m.y*.8+m.z*.5);O=vec4(tone(c)*a,a);return;}
 if(K>9.5){/* the thread: two strands twisted round each other, seen from any side */float k=K-10.,u=clamp(k<.5?(abs(n.z)>.5?L.x/S.x:L.z/S.z):L.y/S.y,-.97,.97),t=(k<.5?L.y:L.x)/R.w,ply=sin(t*2.1+u*1.5);vec3 m=k<.5?vec3(u,.35*ply,sqrt(1.-u*u)):vec3(.35*ply,u,sqrt(1.-u*u));
  c=goldThread(normalize(m),.80+.20*ply,.05)*deep*mix(1.,1.25,DK);O=vec4(tone(c),1.);return;}
 if(K>4.5&&K<5.5){float e=exp(-pow(abs(L.y)/S.y*2.6,2.))*(1.-pow(abs(L.x)/S.x,6.)),core=smoothstep(.16,.05,abs(L.y)/S.y);O=vec4(mix(vec3(1.,.80,.52),vec3(1.,.95,.84),core),1.)*GL*max(core,e*mix(.16,.34,DK))*min(1.,(1.-pow(abs(L.x)/S.x,6.))*2.);return;}
 vec3 m=n;if(K<2.5&&n.z>.3){float u=clamp(K<.5?L.x/S.x:L.y/S.y,-.98,.98);m=K<.5?vec3(u,0.,sqrt(1.-u*u)):vec3(0.,u,sqrt(1.-u*u));m=normalize(m+vec3(L.x/R.x*.10,L.y/R.y*.16,0.));}
 c=silver(m);if(K>2.5)c=mix(c,vec3(mix(.10,.42,DK)),.5)*mix(1.,.62,smoothstep(R.z,-R.z,P.z));if(P.z<-R.z*.5)c*=mix(1.,.5,DK);/* what lies further back is quieter */
 O=vec4(tone(c),1.);}`;
let gl=null,cv=null,U={},buf=null,bad=false,last='',ov=null,o2=null,tp=null,t2=null;const D=new Float32Array(12*48);
const fail=()=>{bad=true;cv?.remove();ov?.remove();gl=null;api.ready=false;window.__metal?.set?.({})};
const start=()=>{if(gl||bad)return;cv=document.createElement('canvas');cv.className='clos';cv.setAttribute('aria-hidden','true');gl=cv.getContext('webgl2',{antialias:true,alpha:true,premultipliedAlpha:true,powerPreference:'high-performance'});if(!gl)return fail();
 const par=gl.getExtension('KHR_parallel_shader_compile'),pr=gl.createProgram();for(const[t,s]of[[gl.VERTEX_SHADER,VS],[gl.FRAGMENT_SHADER,FS]]){const h=gl.createShader(t);gl.shaderSource(h,s);gl.compileShader(h);gl.attachShader(pr,h)}gl.linkProgram(pr);gl.flush();
 cv.addEventListener('webglcontextlost',e=>{e.preventDefault();fail()});
 const made=()=>{if(bad)return;if(par&&!gl.getProgramParameter(pr,par.COMPLETION_STATUS_KHR))return void setTimeout(made,40);if(!gl.getProgramParameter(pr,gl.LINK_STATUS)){console.info('closet:',gl.getProgramInfoLog(pr));return fail()}
  gl.useProgram(pr);for(const n of['V','E','DK','GL','R'])U[n]=gl.getUniformLocation(pr,n);buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,D.byteLength,gl.DYNAMIC_DRAW);for(let i=0;i<3;i++){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,4,gl.FLOAT,false,48,i*16);gl.vertexAttribDivisor(i,1)}
  gl.enable(gl.CULL_FACE);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);sec.prepend(cv);api.ready=true;window.__metal?.set?.({})};setTimeout(made,0)};
/* s: melt (the edges come out of the beads), lines (they run on into the depth, round the doors and across as the rail), open, all 0 to 1; h: the hanger; ey: the height of the eye.
   Drawn from the back to the front, so nothing needs a depth buffer */
const draw=(C,s,ey,dark,quality=1)=>{if(!gl||bad)return;const k=Math.min(C.W>899?1.5:2,devicePixelRatio||1)*quality,pad=Math.ceil(C.w*.34),t0=Math.floor(C.top-pad),h=Math.floor(C.end-t0),off=s.melt<=0,key=off?'-':[s.melt,s.lines,s.yarn,s.open].map(v=>v.toFixed(3))+`,${ey|0},${dark},${C.W},${h},${k},${s.h?s.h.xr.toFixed(1):''},${s.ball?s.ball.map(v=>v.toFixed(1)):''}`;
 if(key===last)return;last=key;const w=Math.round(C.W*k),hh=Math.round(h*k);if(cv.width!==w||cv.height!==hh){cv.width=w;cv.height=hh}
 if(C!==cv.at){cv.at=C;const y=sec.getBoundingClientRect();cv.style.cssText=`left:${-y.left}px;top:${t0-y.top-scrollY}px;width:${C.W}px;height:${h}px`}
 gl.viewport(0,0,w,hh);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);if(off)return over(C,s,k,t0,true);
 let n=0;const Y=y=>ey-y,add=(x,y,z,K,a,b,c,px=0,pz=0,an=0)=>{if(a>0&&b>0&&c>0)D.set([x,y,z,K,a,b,c,1,px,pz,Math.cos(an),Math.sin(an)],n++*12)},T=Y(C.top),F=Y(C.floor),mid=(T+F)/2,H=(T-F)/2,r=C.bar*sm(s.melt*1.4),{w:cw,d}=C,thin=C.bar*.5,f=(a,b)=>sm((s.lines-a)/(b-a));
 const deep=f(0,.55),back=f(.5,1),sill=f(.35,.9),y=(a,b)=>clamp((s.yarn-a)/(b-a),0,1),an=s.open*TURN,gy=Y(C.gy),[gx,gr]=C.grip,yr=C.yarn;
 /* the far frame: its lines run from the corners to the middle */
 for(const q of[-1,1]){for(const v of[-1,1])add(q*cw,mid+v*H*(1-back/2),-d,0,thin,H*back/2,thin);for(const v of[-1,1])add(q*cw*(1-back/2),mid+v*H,-d,1,cw*back/2,thin,thin)}
 for(const q of[-1,1])for(const v of[-1,1])add(q*cw,mid+v*H,d-d*deep,3,thin,thin,d*deep);
 /* the rail, from both sides */for(const q of[-1,1])add(q*cw*(1-sill/2),Y(C.rail),0,2,cw*sill/2+(sill>=1?.5:0),C.rr,C.rr);
 add(0,T-C.bar*1.6,0,5,cw*.9*sm(s.open*1.3),C.u*.16,.01);
 for(const q of[-1,1]){add(q*cw,mid,d,0,r,H+r,r);add(0,mid+q*H,d,1,cw+r,r,r)}
 /* the doors, hinged at the outer edge: the thread runs up and down from the ball, out along the top and the floor, and along the hinge until both ends meet; then the knobs */
 const e=C.bar+yr*2,up0=mid+H-e-gy,dn0=gy-(mid-H+e),ln0=cw-yr*1.8-e,all=Math.max(up0,dn0)+ln0+Math.max(up0,dn0),run=s.yarn/.86*all;
 for(const q of[-1,1]){const px=q*cw,a=q*an,x0=q*yr*1.8;for(const[v,l]of[[1,up0],[-1,dn0]]){const A=clamp(run,0,l),B=clamp(run-l,0,ln0),D=clamp(run-l-ln0,0,l),yy=mid+v*(H-e);
   add(x0,gy+v*A/2,d,10,yr,A/2,yr,px,d,a);add(x0+q*B/2,yy,d,11,B/2,yr,yr,px,d,a);add(q*(cw-e),yy-v*D/2,d,10,yr,D/2,yr,px,d,a)}
  const c=Math.cos(a),z=Math.sin(a),l=q*gx-px,o=gr*.9,k=gr*sm(y(.72,1));add(px+l*c+o*z,gy,d+o*c-l*z,6,k,k,.5)}
 gl.uniform4f(U.V,C.W,h,C.f,0);gl.uniform2f(U.E,C.cx,ey-t0);gl.uniform1f(U.DK,dark?1:0);gl.uniform1f(U.GL,sm(s.open*1.25));gl.uniform4f(U.R,cw,H,d,yr);
 gl.bufferSubData(gl.ARRAY_BUFFER,0,D,0,n*12);gl.drawArraysInstanced(gl.TRIANGLES,0,36,n);over(C,s,k,t0,false)};
/* What of the closet lies in front of the hanger, which is drawn over this canvas: a small picture over the metal, copied from this one. The edges of the doors with their knobs while they
   pass before it, and the rail where it goes through the hook: it covers the part of the hook behind it and ends where the plane of the hanger meets the rail */
const over=(C,s,k,t0,off)=>{if(off||!s.h){if(ov)ov.style.visibility='hidden';return}if(!ov){ov=document.createElement('canvas');ov.className='clos over';ov.setAttribute('aria-hidden','true');o2=ov.getContext('2d');tp=document.createElement('canvas');t2=tp.getContext('2d');sec.append(ov)}
 const hw=Math.ceil(C.u*1.5),x0=Math.round(C.cx)-hw,y0=Math.floor(C.top),W=hw*2,h=Math.ceil(C.floor-y0),w=Math.round(W*k),H=Math.round(h*k);if(ov.width!==w||ov.height!==H){ov.width=w;ov.height=H}else o2.clearRect(0,0,w,H);
 const e=C.bar,a=gap(C,s.open,-e)-e*2,b=gap(C,s.open,C.grip[0]+C.grip[1]*1.3)+e*2,lo=Math.min(a,b),hi=Math.max(a,b);if(s.yarn>0&&lo<hw)for(const q of[-1,1]){const l=q>0?C.cx+lo:C.cx-hi,i=Math.round((l-x0)*k),j=Math.ceil((hi-lo)*k);o2.drawImage(cv,Math.round(x0*k)+i,(y0-t0)*k,j,H,i,0,j,H)}
 if(s.ball){/* the ball lies before its thread */const[x,y,r]=s.ball;o2.globalCompositeOperation='destination-out';o2.beginPath();o2.arc((x-x0)*k,(y-y0)*k,r*k,0,7);o2.fill();o2.globalCompositeOperation='source-over'}
 if(s.lines>=1){const V=Math.ceil(C.u*.56),X=Math.round(s.h.xr)-V,Y=Math.floor(C.rail-C.rr),c=Math.ceil(C.rr*2)+1,v=Math.round(V*k),z=Math.round(c*k);if(tp.width!==v||tp.height!==z){tp.width=v;tp.height=z}
  t2.globalCompositeOperation='copy';t2.drawImage(cv,X*k,(Y-t0)*k,v,z,0,0,v,z);t2.globalCompositeOperation='destination-in';t2.fillStyle='#000';t2.beginPath();t2.rect(0,(C.rail-C.rr-Y)*k,v,C.rr*2*k);t2.fill();
  /* the shade of the hook */if(s.h.on>0){t2.globalCompositeOperation='source-atop';const g=t2.createLinearGradient(v*.6,0,v,0);g.addColorStop(0,'#0000');g.addColorStop(1,`rgba(0,0,0,${.33*s.h.on})`);t2.fillStyle=g;t2.fillRect(0,0,v,z)}o2.drawImage(tp,Math.round((X-x0)*k),Math.round((Y-y0)*k))}
 const q=sec.getBoundingClientRect();ov.style.cssText=`left:${x0-q.left}px;top:${y0-q.top-scrollY}px;width:${W}px;height:${h}px`};
const api=window.__closet={ready:false,start,plan,eye,seen,gap,draw,drop:fail};
})();
