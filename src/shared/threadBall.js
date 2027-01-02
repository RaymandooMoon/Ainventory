/* The gold bead of /ceo and of the home page is a ball of thread: fine gold thread wound round in six directions, one layer over the next.
   One recipe, written three times: GLSL and WGSL for the metal, the last card and the home page, and plain numbers for the small ball that rolls down the page.
   wind(p): p is a place on the unit ball; the answer is the normal of the thread there, and how much light reaches it. */
/* The source. site/public/ceo/js/thread-ball.js is made from it by scripts/ceo-3d/build.mjs: change it here. */
const norm=v=>{const l=Math.hypot(...v);return v.map(x=>x/l)};
/* the axes the thread is wound about, the last layer first, and how far each layer reaches to both sides of its middle */
const A=[[.34,.93,.16],[-.86,.38,.34],[.52,-.30,.80],[.93,.18,-.32],[-.22,.52,-.83],[.10,-.62,-.78]].map(norm),WIDE=[.30,.36,.42,.50,.66,2],PITCH=.2;
const f=x=>{const s=String(+x.toFixed(4));return/\./.test(s)?s:s+'.'},V=(t,a)=>`${t}(${a.map(f).join(',')})`;
const glsl=`
vec3 wind(vec3 p,float fine,out float lit){vec3 W[6]=vec3[6](${A.map(a=>V('vec3',a)).join(',')});float R[6]=float[6](${WIDE.map(f).join(',')});lit=1.;
 for(int i=0;i<6;i++){float s=dot(p,W[i]),o=abs(s)-R[i];if(o>0.){lit*=mix(.55,1.,smoothstep(0.,.085,o));continue;}
  float u=(fract(s/${f(PITCH)}+float(i)*.37)-.5)*2.;vec3 t=(W[i]-p*s)/sqrt(max(1.-s*s,.02)),g=cross(p,t);lit*=mix(1.,.40,pow(abs(u),3.));
  vec3 e=abs(W[i].y)<.8?vec3(0.,1.,0.):vec3(1.,0.,0.),b1=normalize(cross(W[i],e)),b2=cross(W[i],b1);float ply=sin(atan(dot(p,b1),dot(p,b2))*58.+u*2.4);lit*=1.-.22*fine*(.5-.5*ply);
  return normalize(p*sqrt(1.-.80*u*u)+t*u*.90+g*ply*.20*fine);}return p;}
`;
const wgsl=`
fn wind(p:vec3f,fine:f32)->vec4f{var W=array<vec3f,6>(${A.map(a=>V('vec3f',a)).join(',')});var R=array<f32,6>(${WIDE.map(f).join(',')});var lit=1.;
 for(var i=0;i<6;i++){let w=W[i];let s=dot(p,w);let o=abs(s)-R[i];if(o>0.){lit*=mix(.55,1.,smoothstep(0.,.085,o));continue;}
  let u=(fract(s/${f(PITCH)}+f32(i)*.37)-.5)*2.;let t=(w-p*s)/sqrt(max(1.-s*s,.02));let g=cross(p,t);lit*=mix(1.,.40,pow(abs(u),3.));
  var e=vec3f(1.,0.,0.);if(abs(w.y)<.8){e=vec3f(0.,1.,0.);}let b1=normalize(cross(w,e));let b2=cross(w,b1);let ply=sin(atan2(dot(p,b1),dot(p,b2))*58.+u*2.4);lit*=1.-.22*fine*(.5-.5*ply);
  return vec4f(normalize(p*sqrt(1.-.80*u*u)+t*u*.90+g*ply*.20*fine),lit);}return vec4f(p,lit);}
`;
/* the studio that is mirrored in the metal (DK: 1 in the dark, 0 in the light; YAW: how far the room is turned), and the gold of the thread in it */
const studio=`
float bx(float v,float w,float s){return smoothstep(0.,s,w-abs(v));}
vec3 env(vec3 d,float s){float c=cos(YAW),n=sin(YAW);d=vec3(c*d.x+n*d.z,d.y,c*d.z-n*d.x);float h=d.y;
 float lamp=bx(d.x+.40,.34,.07+s)*bx(h-.60,.25,.07+s),str=bx(d.x-.74,.10,.05+s)*bx(h-.02,.62,.2+s),low=smoothstep(-.30,-.95,h);
 vec3 dk=mix(vec3(.035,.037,.05),vec3(.62,.65,.74),smoothstep(-.12,.95,h))+lamp*vec3(3.6,3.5,3.3)+str*vec3(1.7,1.8,2.1)+low*vec3(.62,.56,.50)+bx(h+.30,.05,.10)*.16;
 vec3 lt=mix(vec3(.30,.29,.28),vec3(.80,.81,.84),smoothstep(-.3,.8,h))+lamp*2.6+low*.35;lt*=1.-.86*bx(d.x-.60,.17,.07+s)*bx(h-.1,.8,.2);lt*=1.-.72*bx(h+.10,.09,.08);
 return mix(lt,dk,DK);}
vec3 goldThread(vec3 n,float lit,float s){vec3 e=env(reflect(vec3(0.,0.,-1.),n),s),c=e*vec3(1.14,.61,.14)*1.45+vec3(.17,.078,.008);return mix(c,e,pow(1.-n.z,4.)*.35)*lit;}
vec3 tone(vec3 c){return pow(max(c/(1.+c*.32)*1.12,0.),vec3(1./2.2));}
`;
/* ---- the small one: a picture of S by S pixels, drawn again only when the ball has turned ---- */
const sm=(a,b,x)=>{x=Math.min(1,Math.max(0,(x-a)/(b-a)));return x*x*(3-2*x)},bx=(v,w,s)=>sm(0,s,w-Math.abs(v));
const LUT=64,cap=dark=>{const o=new Float32Array(LUT*LUT*3);for(let j=0;j<LUT;j++)for(let i=0;i<LUT;i++){let x=(i+.5)/LUT*2-1,y=1-(j+.5)/LUT*2;const l=Math.hypot(x,y);if(l>1){x/=l;y/=l}const z=Math.sqrt(Math.max(0,1-x*x-y*y)),dx=2*z*x,dy=2*z*y;
  const lamp=bx(dx+.42,.44,.2)*bx(dy-.58,.34,.2),strip=bx(dx-.74,.15,.14)*bx(dy,.6,.3),c=(dark?.20:.34)+.78*sm(-.25,.95,dy)+lamp*2.3+strip*1.0+.34*sm(-.3,-.95,dy),k=(j*LUT+i)*3,white=Math.min(.55,lamp*.34);
  [1.32,.68,.15].forEach((g,q)=>{const v=c*(g+(1-g)*white)*1.25;o[k+q]=255*Math.min(1,(v*(2.51*v+.03))/(v*(2.43*v+.59)+.14))})}return o};
const make=S=>{const cv=document.createElement('canvas');cv.width=cv.height=S;const g=cv.getContext('2d'),im=g?.createImageData(S,S),px=im?.data,at=[],caps={};
 for(let j=0;j<S;j++)for(let i=0;i<S;i++){const x=(i+.5)/S*2-1,y=1-(j+.5)/S*2,l=Math.hypot(x,y),c=Math.min(1,Math.max(0,(1-l)*S/2+.5));if(c<=0)continue;const q=Math.min(1,.999/l);at.push((j*S+i)*4,x*q,y*q,Math.sqrt(1-Math.min(.9999,(x*q)**2+(y*q)**2)),c*255)}
 const P=Float32Array.from(at),n=P.length/5,ax=A.flat();
 return{cv,ok:!!px,draw:(m,dark)=>{if(!px)return;const C=caps[dark?1:0]||(caps[dark?1:0]=cap(dark));
  for(let k=0;k<n;k++){const o=k*5,a=P[o+1],b=P[o+2],c=P[o+3],x=m[0]*a+m[3]*b+m[6]*c,y=m[1]*a+m[4]*b+m[7]*c,z=m[2]*a+m[5]*b+m[8]*c;let lit=1,nx=x,ny=y,nz=z;
   for(let i=0;i<6;i++){const wx=ax[i*3],wy=ax[i*3+1],wz=ax[i*3+2],s=x*wx+y*wy+z*wz,e=Math.abs(s)-WIDE[i];if(e>0){if(e<.085){const h=e/.085;lit*=.55+.45*h*h*(3-2*h)}continue}
    const t=s/PITCH+i*.37,u=(t-Math.floor(t)-.5)*2,d=.90*u/Math.sqrt(Math.max(1-s*s,.02)),h=Math.sqrt(1-.80*u*u)-d*s;lit*=1-.60*Math.abs(u*u*u);nx=x*h+wx*d;ny=y*h+wy*d;nz=z*h+wz*d;break}
   const l=1/Math.sqrt(nx*nx+ny*ny+nz*nz),X=(m[0]*nx+m[1]*ny+m[2]*nz)*l,Y=(m[3]*nx+m[4]*ny+m[5]*nz)*l,i=P[o],q=(Math.min(LUT-1,Math.max(0,(.5-Y*.5)*LUT|0))*LUT+Math.min(LUT-1,Math.max(0,(X*.5+.5)*LUT|0)))*3,v=lit*(.62+.38*c);
   px[i]=C[q]*v;px[i+1]=C[q+1]*v;px[i+2]=C[q+2]*v;px[i+3]=P[o+4]}
  g.putImageData(im,0,0)}}};
/* turn the ball: about z (along a rod, in the plane of the page) and about x (down the page) */
const roll=(m,az,ax)=>{const c=Math.cos(az),s=Math.sin(az),d=Math.cos(ax),e=Math.sin(ax),o=m.slice();for(let r=0;r<3;r++){const a=o[r],b=o[3+r],z=o[6+r],a1=a*c+b*s,b1=b*c-a*s;m[r]=a1;m[3+r]=b1*d+z*e;m[6+r]=z*d-b1*e}return m};
/* without 3D: the gold disc with a few threads on it */
const svg=(r,x=0,y=0)=>`<g class="ctr" transform="translate(${x} ${y}) scale(${r})"><circle r="1" fill="url(#bead-g)"/><path d="M-.95-.3Q0 .25.95-.3M-.99-.08Q0 .47.99-.08M-.98.16Q0 .7.98.16M-.6-.8Q.5-.3.75.66M-.34-.94Q.72-.44.93.36M-.8-.6Q.26-.1.5.86M-.7.7Q-.1.5.1.99" style="fill:none;stroke:#5a3600;stroke-width:.07;stroke-linecap:round" opacity=".62"/></g>`;
export{glsl,studio,wgsl,make,roll,svg};
