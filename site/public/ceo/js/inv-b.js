/* ?inv=b — a chrome rail above 사기 전 / 입기 전 / 팔기 전: a hanger brings a new piece in, a coat turns, the coat leaves with a gold tag.
   Plain WebGL2 raymarch, no library, no texture. Loaded only with the query. */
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
uniform vec2 RES;uniform float SC,DK,AX,GS,TAG,SIM,EF;uniform vec4 G[3];   /* G[i] = x on the rail, yaw, swing, kind (0 tee, 1 coat; +10 = gold) */
out vec4 O;
int mat=0;float gIn=0.0,gRib=0.0,gHem=0.0,gLap=0.0;vec3 gLoc=vec3(0.0);
const float RY=0.90,VC=0.22,RR=0.028;                                     /* rail height, view centre, rail radius */
float sq(float x){return x*x;}
float safeAtan(float y,float x){return(abs(x)+abs(y)<0.00001)?0.0:atan(y,x);}
float smin(float a,float b,float k){float h=max(k-abs(a-b),0.0)/k;return min(a,b)-h*h*k*0.25;}
float smax(float a,float b,float k){return -smin(-a,-b,k);}
float seg3(vec3 p,vec3 a,vec3 b){vec3 pa=p-a,ba=b-a;return length(pa-ba*clamp(dot(pa,ba)/dot(ba,ba),0.0,1.0));}
float sdEllipse2(vec2 p,vec2 ab){vec2 q=p/ab;float k0=length(q),k1=length(q/ab);return(k0<0.0001)?-min(ab.x,ab.y):k0*(k0-1.0)/k1;}
/* cross-section semi-axes (rx, rz): adult tee proportioned to the coat, straighter torso without wide hem flare */
vec2 teeCross(float y){
 float tc=smoothstep(0.0,1.0,clamp((-y-0.23)/0.22,0.0,1.0));
 float th=smoothstep(0.0,1.0,clamp((-y-0.45)/0.55,0.0,1.0));
 float rx=mix(0.248,0.258,tc);rx=mix(rx,0.262,smoothstep(0.45,1.0,th))-0.008*sin(th*3.14159);
 float rz=mix(0.068,0.112,tc);rz=mix(rz,0.118,smoothstep(0.45,1.0,th));
 return vec2(rx,rz);}
vec2 coatCross(float y){
 float tc=smoothstep(0.0,1.0,clamp((-y-0.23)/0.25,0.0,1.0));
 float th=smoothstep(0.0,1.0,clamp((-y-0.48)/0.94,0.0,1.0));
 float rx=mix(0.295,0.302,tc);rx=mix(rx,0.340,smoothstep(0.22,1.0,th))-0.012*sin(min(th*1.4,1.0)*3.14159);
 float rz=mix(0.082,0.138,tc);rz=mix(rz,0.156,smoothstep(0.22,1.0,th));
 return vec2(rx,rz);}
/* one clean thin wire loop resting over the rail, rotated 30 deg around Y so the open arch reads clearly */
float hangerHook(vec3 q){
 vec2 uw=vec2(0.5*q.x+0.8660254*q.z,0.8660254*q.x-0.5*q.z);
 vec2 p2=vec2(uw.x,q.y+0.007);
 float ca=clamp(safeAtan(p2.x,p2.y),-1.75,1.85);
 vec2 cp=0.044*vec2(sin(ca),cos(ca));
 float hook=length(vec3(p2-cp,uw.y))-0.008;
 float neck=seg3(q,vec3(0.0211,-0.0191,0.0366),vec3(0.0,-0.088,0.0))-0.008;
 float stem=seg3(q,vec3(0.0,-0.088,0.0),vec3(0.0,-0.215*GS,0.0))-0.008;
 return smin(smin(hook,neck,0.005),stem,0.006);}
/* swivel collar and wire arms tucked inside the garment shoulders (local garment scale) */
float hangerBody(vec3 q,bool isCoat){
 float d=length(q-vec3(0.0,-0.196,0.0))-0.015;
 vec3 m=vec3(abs(q.x),q.y,q.z);
 d=min(d,seg3(m,vec3(0.0,-0.215,0.0),vec3(0.210,-0.330,0.0))-0.009);
 if(isCoat)d=min(d,seg3(m,vec3(0.200,-0.330,0.0),vec3(0.0,-0.330,0.0))-0.008);
 return d;}
/* hollow 3D cloth body: elliptic torso, slanted tapered sleeves, varied drape folds, open neck/hem/cuffs */
float cloth(vec3 q,bool isCoat,float seed,out float oIn,out float oRib,out float oHem,out float oLap){
 oIn=0.0;oRib=0.0;oHem=0.0;oLap=0.0;
 float wt=isCoat?0.013:0.010;
 float yHem=isCoat?-1.42:-1.00;
 float shX=isCoat?0.310:0.266;
 float ax=abs(q.x);
 vec2 ab=isCoat?coatCross(q.y):teeCross(q.y);
 float yTop=isCoat?(-0.192-0.018*(ax/shX)-0.058*smoothstep(0.07,shX,ax)):(-0.190-0.034*(ax/shX)-0.076*smoothstep(0.075,shX,ax));
 float dTube=sdEllipse2(q.xz,ab);
 /* varied-width vertical drape folds (integer angular harmonics, no seam, no uniform stripes) */
 vec2 eDir=q.xz/max(ab,vec2(0.04));
 float eRad=length(eDir);
 float ang=safeAtan(eDir.y,eDir.x);
 float sideFade=0.48+0.52*(eDir.y*eDir.y)/max(eRad*eRad,0.001);
 float rFade=smoothstep(0.04,0.25,eRad);
 float plkFlat=isCoat?mix(1.0,smoothstep(0.018,0.095,ax),smoothstep(0.0,0.05,q.z)):1.0;
 float yDrop=isCoat?(1.0-smoothstep(-1.38,-0.30,q.y)):(1.0-smoothstep(-0.98,-0.30,q.y));
 float amp=(isCoat?0.046:0.028)*(0.06+0.94*pow(max(yDrop,0.0001),1.15));
 float wave=0.44*sin(3.0*ang+seed+0.55*q.y)
  +0.34*sin(5.0*ang+seed*1.9-0.80*q.y+0.35*sin(q.y*2.1+seed))
  +0.22*sin(7.0*ang-seed*0.7+1.10*q.y)
  +0.12*sin(11.0*ang+seed*2.3+0.65*q.y);
 float fDisp=amp*sideFade*rFade*plkFlat*wave;
 /* pull folds at armpit and shoulder cap */
 vec2 ap=vec2(ax-(isCoat?0.268:0.228),q.y+(isCoat?0.435:0.445));
 float apR=length(ap);
 float apFade=exp(-apR*apR*70.0)*smoothstep(0.025,0.075,apR)*smoothstep(0.01,0.05,abs(q.z));
 fDisp+=(isCoat?0.0065:0.005)*apFade*sin(6.0*safeAtan(ap.y,ap.x)+seed*1.3);
 vec2 shP=vec2(ax-(isCoat?0.225:0.198),q.y+(isCoat?0.265:0.275));
 float shR=length(shP);
 float shFade=exp(-shR*shR*95.0)*smoothstep(0.02,0.06,shR)*smoothstep(0.01,0.04,abs(q.z));
 fDisp+=0.0045*shFade*sin(5.0*safeAtan(shP.y,shP.x)+seed);
 /* coat front placket overlap step */
 if(isCoat){
  float plkStep=0.005*(1.0-smoothstep(0.006,0.022,q.x))*smoothstep(-0.18,-0.04,q.x)*smoothstep(0.02,0.06,q.z)*(1.0-smoothstep(-0.58,-0.52,q.y));
  fDisp+=plkStep;}
 float dTorso=smax(dTube-fDisp,q.y-yTop,0.022);
 /* slanted tapered sleeves; tee sleeves end above the coat elbow */
 vec3 sa=isCoat?vec3(0.268,-0.325,0.0):vec3(0.228,-0.340,0.0);
 vec3 sb=isCoat?vec3(0.405,-0.970,0.018):vec3(0.340,-0.600,0.010);
 vec3 ba=sb-sa;float sLen=length(ba);vec3 uAx=ba/sLen;
 vec3 vSd=normalize(vec3(-uAx.y,uAx.x,0.0));vec3 wFr=cross(uAx,vSd);
 vec3 pa=vec3(ax,q.y,q.z)-sa;
 float sAlong=dot(pa,uAx),st=clamp(sAlong/sLen,0.0,1.0);
 float spx=dot(pa,vSd),spz=dot(pa,wFr);
 float sRad=mix(isCoat?0.090:0.076,isCoat?0.068:0.062,st);
 float dEll=sdEllipse2(vec2(spx,spz),vec2(sRad,sRad*0.84));
 float sAng=safeAtan(spz,spx);
 float sAmp=(isCoat?0.011:0.006)*smoothstep(0.05,sLen,sAlong)*(1.0-0.6*smoothstep(sLen-0.06,sLen,sAlong));
 float sFold=sAmp*(0.65*sin(sAng*3.0+sAlong*5.0+seed)+0.35*sin(sAng*5.0-sAlong*3.5+seed*1.4));
 float dSleeve=smax(dEll-sFold,-sAlong-0.04,0.024);
 dSleeve=max(dSleeve,sAlong-(sLen+0.06));
 /* hollow shell shared seamlessly across torso and sleeves */
 float dSolid=smin(dTorso,dSleeve,isCoat?0.042:0.036);
 oIn=1.0-smoothstep(-0.004,0.004,dSolid);
 float dShell=abs(dSolid)-wt;
 /* open bottom hem + subtle folded hem line */
 dShell=smax(dShell,yHem-q.y,0.006);
 float hemBand=(1.0-smoothstep(yHem+0.019,yHem+0.030,q.y))*(1.0-oIn);
 dShell-=0.003*hemBand;
 oHem=exp(-sq((q.y-(yHem+0.026))/0.0045))*(1.0-oIn);
 /* open sleeve cuff + subtle cuff hem line (tight margin keeps torso intact) */
 float cuffMargin=isCoat?0.019:0.016;
 float dCuffCut=max(max(sLen-sAlong,dEll-cuffMargin),sAlong-(sLen+0.10));
 dShell=smax(dShell,-dCuffCut,0.005);
 float cuffMask=smoothstep(sLen-0.038,sLen-0.030,sAlong)*(1.0-smoothstep(sLen+0.002,sLen+0.010,sAlong))*(1.0-smoothstep(cuffMargin-0.004,cuffMargin+0.008,dEll))*(1.0-oIn);
 dShell-=0.0028*smoothstep(sLen-0.028,sLen-0.016,sAlong)*cuffMask;
 oHem=max(oHem,exp(-sq((sAlong-(sLen-0.025))/0.0045))*cuffMask);
 /* open round crew-neck (low front, higher back, thin 3D rib ring) or coat V-opening & lapels */
 if(!isCoat){
  float neckRy=mix(0.032,0.132,smoothstep(-0.030,0.050,q.z));
  float dHoleRaw=sdEllipse2(vec2(q.x,q.y+0.200),vec2(0.106,neckRy));
  float dHole=dHoleRaw*0.62;
  dShell=smax(dShell,-dHole,0.003);
  float dRib=(length(vec2(dHoleRaw-0.008,dSolid))-0.0125)*0.62;
  dRib=max(dRib,-0.37-q.y);
  dShell=smin(dShell,dRib,0.0025);
  float ribMask=smoothstep(-0.37,-0.34,q.y)*(1.0-smoothstep(0.125,0.145,abs(q.x)))*(1.0-oIn);
  oRib=exp(-sq((dHoleRaw-0.018)/0.004))*ribMask;
 }else{
  float dNeck=sdEllipse2(q.xz-vec2(0.0,-0.008),vec2(0.102,0.090));
  float neckY=-0.184-0.044*smoothstep(-0.03,0.06,q.z);
  float dHole=max(dNeck,neckY-q.y);
  dShell=smax(dShell,-dHole,0.004);
  float colMask=smoothstep(-0.25,-0.22,q.y)*(1.0-smoothstep(0.022,0.036,abs(dNeck)))*(1.0-oIn);
  float colBand=(1.0-smoothstep(0.016,0.026,abs(dHole)))*(1.0-smoothstep(-0.01,0.03,q.z))*colMask;
  dShell-=0.004*colBand;
  oRib=exp(-sq((abs(dHole)-0.024)/0.0045))*colMask;
  /* front V-opening down to top button */
  float vW=max(0.0,0.098*(q.y+0.56)/0.36);
  float dV=max(max(ax-vW,-q.z),max(-0.56-q.y,q.y+0.15));
  dShell=smax(dShell,-dV,0.004);
  /* notched lapels resting on the elliptic front surface */
  if(q.y<-0.18&&q.y>-0.59&&q.z>0.01){
   float lt=clamp((q.y+0.56)/0.35,0.0,1.0);
   float vw=0.098*lt;
   float lw=0.012+0.068*pow(max(lt,0.0001),0.85)*(1.0-smoothstep(0.86,1.03,lt))+0.022*smoothstep(0.75,1.0,lt);
   lw-=0.020*exp(-sq((lt-0.72)/0.055));
   float inLap=max(max(vw-ax,ax-(vw+lw)),max(-0.56-q.y,q.y+0.21));
   float zF=ab.y*sqrt(max(0.04,1.0-min(0.95,(q.x*q.x)/(ab.x*ab.x))))+wt;
   float dLap=max(inLap+0.004,abs(q.z-(zF+0.009))-0.009)-0.004;
   oLap=1.0-smoothstep(0.001,0.012,dLap);
   dShell=smin(dShell,dLap,0.004);}
  /* front placket opening groove (widens subtly at bottom hem without piercing wall) */
  float plkW=0.0075+0.004*(1.0-smoothstep(-1.42,-1.24,q.y));
  float plkGr=0.0095*exp(-sq((q.x-0.014)/plkW))*smoothstep(0.02,0.06,q.z)*(1.0-smoothstep(-0.58,-0.52,q.y));
  dShell+=plkGr*(1.0-oIn);
  /* center back seam and lower back vent */
  float bkW=0.008+0.004*(1.0-smoothstep(-1.26,-1.12,q.y));
  float bkSeam=(0.0075+0.002*(1.0-smoothstep(-1.24,-1.12,q.y)))*exp(-sq(q.x/bkW))*(1.0-smoothstep(-0.06,-0.02,q.z))*(1.0-smoothstep(-0.25,-0.20,q.y));
  dShell+=bkSeam*(1.0-oIn);
  /* slim tailored back waist tab for clear 360 turn distinction */
  if(q.z<-0.05&&q.y>-0.83&&q.y<-0.69&&ax<0.17){
   float zB=-ab.y*sqrt(max(0.04,1.0-min(0.95,(q.x*q.x)/(ab.x*ab.x))))-wt;
   vec3 bt=vec3(ax-0.135,abs(q.y+0.76)-0.026,abs(q.z-(zB-0.007))-0.007);
   float dTab=length(max(bt,0.0))+min(max(bt.x,max(bt.y,bt.z)),0.0)-0.004;
   dShell=smin(dShell,dTab,0.005);}}
 return dShell*0.54;}
float map(vec3 p){
 /* rail cylinder uses mat=6 for exact analytical normal and smooth chrome reflection */
 float d=max(length(vec2(p.y-RY,p.z))-RR,abs(p.x)-AX);
 mat=6;gIn=0.0;gRib=0.0;gHem=0.0;gLap=0.0;gLoc=p;
 float e=length(vec3(abs(p.x)-AX,p.y-RY,p.z))-0.064;
 if(e<d){d=e;mat=1;}
 for(int i=0;i<3;i++){
  vec4 g=G[i];vec3 q=p-vec3(g.x,RY,0.0);
  float kind=mod(g.w,10.0);bool isCoat=kind>0.5;
  float bot=isCoat?1.58*GS:1.12*GS;
  float bxy=max(abs(q.x)-0.70*GS,max(-q.y-bot,q.y-0.09));
  if(bxy>0.06){d=min(d,bxy);continue;}
  float cs=cos(g.z),sn=sin(g.z);q.xy=mat2(cs,sn,-sn,cs)*q.xy;
  e=hangerHook(q);if(e<d){d=e;mat=0;gIn=0.0;gRib=0.0;gHem=0.0;gLap=0.0;}
  cs=cos(g.y);sn=sin(g.y);q.xz=mat2(cs,-sn,sn,cs)*q.xz;
  vec3 qg=q/GS;
  e=hangerBody(qg,isCoat)*GS;if(e<d){d=e;mat=0;gIn=0.0;gRib=0.0;gHem=0.0;gLap=0.0;}
  float cIn=0.0,cRib=0.0,cHem=0.0,cLap=0.0;
  e=cloth(qg,isCoat,float(i)*2.1,cIn,cRib,cHem,cLap)*GS;
  if(e<d){d=e;mat=g.w>9.0?5:2+i;gIn=cIn;gRib=cRib;gHem=cHem;gLap=cLap;gLoc=qg;}
  if(isCoat){
   for(int bi=0;bi<3;bi++){
    float by=-0.59-float(bi)*0.19;
    vec2 br=coatCross(by);
    float zb=br.y*sqrt(max(0.01,1.0-(0.022*0.022)/(br.x*br.x)))+0.019;
    vec3 bp=qg-vec3(-0.022,by,zb);
    vec2 db=vec2(length(bp.xy)-0.019,abs(bp.z)-0.005);
    float eb=(min(max(db.x,db.y),0.0)+length(max(db,0.0))-0.003)*GS;
    if(eb<d){d=eb;mat=1;gIn=0.0;gRib=0.0;gHem=0.0;gLap=0.0;}}}
  if(i==2&&TAG>0.001){
   vec3 t=qg-vec3(0.340,-0.595,0.106);float ct=cos(0.16),st=sin(0.16);t.xy=mat2(ct,st,-st,ct)*t.xy;
   vec3 b=abs(t)-vec3(0.044,0.068,0.004)*TAG;
   float et=length(max(b,0.0))+min(max(b.x,max(b.y,b.z)),0.0)-0.006*TAG;
   et=max(et,-(length(t.xy-vec2(0.0,0.050*TAG))-0.008*TAG));
   et=min(et,seg3(qg,vec3(0.340,-0.528,0.106),vec3(0.285,-0.420,0.078))-0.004*TAG);
   et*=GS;
   if(et<d){d=et;mat=1;gIn=0.0;gRib=0.0;gHem=0.0;gLap=0.0;}}}
 return d;}
float shadowField(vec2 vp){
 float s=max(abs(vp.y-RY)-0.030,abs(vp.x)-AX);
 for(int i=0;i<3;i++){
  vec4 g=G[i];vec2 q=vp-vec2(g.x,RY);
  if(abs(q.x)>0.72*GS)continue;
  float cs=cos(g.z),sn=sin(g.z);q=mat2(cs,sn,-sn,cs)*q;q/=GS;
  bool isCoat=mod(g.w,10.0)>0.5;
  float cw=abs(cos(g.y));
  float rx=isCoat?mix(0.15,0.325,cw):mix(0.12,0.265,cw);
  vec2 hb=vec2(abs(q.x)-rx,max(-q.y-(isCoat?1.40:0.99),q.y+0.22));
  float db=length(max(hb,0.0))+min(max(hb.x,hb.y),0.0)-0.02;
  vec2 hs=vec2(abs(q.x)-mix(isCoat?0.13:0.11,isCoat?0.45:0.39,cw),max(-q.y-(isCoat?0.96:0.60),q.y+0.33));
  float ds=length(max(hs,0.0))+min(max(hs.x,hs.y),0.0)-0.015;
  s=min(s,min(db,ds)*GS);}
 return s;}
/* wider vertical filter across the environment horizon so the thin rail never breaks into dashed streaks */
vec3 chromeSmooth(vec3 r,float f,float dk){
 return chrome(r,f,dk)*0.30
  +chrome(normalize(r+vec3(0.0,0.12,0.0)),f,dk)*0.21
  +chrome(normalize(r-vec3(0.0,0.12,0.0)),f,dk)*0.21
  +chrome(normalize(r+vec3(0.0,0.26,0.0)),f,dk)*0.14
  +chrome(normalize(r-vec3(0.0,0.26,0.0)),f,dk)*0.14;}
void main(){
 vec2 fc=gl_FragCoord.xy,v=(fc-RES*0.5)/SC+vec2(0.0,VC);
 vec3 ro=vec3(0.0,1.08,9.0),rd=normalize(vec3(v,0.0)-ro);
 /* soft shadow on the page behind the clothes, cast from the room's upper-left key light */
 float al=mix(0.12,0.30,DK)*(1.0-smoothstep(-0.02,0.16,shadowField(v+vec2(-0.045,0.055))));
 float px=1.0/SC,t=(0.58-ro.z)/rd.z,te=(-0.58-ro.z)/rd.z,best=1000.0,tb=t,h=0.0;
 bool hit=false;int m=0;
 for(int i=0;i<80;i++){h=map(ro+rd*t);if(h<best){best=h;tb=t;m=mat;}if(h<0.001){hit=true;break;}t+=h;if(t>te)break;}
 float cov=hit?1.0:1.0-smoothstep(0.0,px*1.25,best);if(!hit)t=tb;
 vec3 col=vec3(0.0);
 if(cov>0.003){
  vec3 p=ro+rd*t;
  map(p);int fm=hit?mat:m;float fIn=gIn,fRib=gRib,fHem=gHem,fLap=gLap;vec3 fLoc=gLoc;
  vec3 n;
  if(fm==6){
   float oy=ro.y-RY,oz=ro.z,a2=dot(rd.yz,rd.yz),b2=oy*rd.y+oz*rd.z,c2=oy*oy+oz*oz-RR*RR,dc=b2*b2-a2*c2;
   vec3 pc=dc>0.0?ro+rd*((-b2-sqrt(dc))/max(a2,0.00001)):p;
   vec2 rn=vec2(pc.y-RY,pc.z);
   n=vec3(0.0,rn/max(length(rn),0.00001));
  }else{
   vec2 e=vec2(0.0028,-0.0028);
   vec3 gn=e.xyy*map(p+e.xyy)+e.yyx*map(p+e.yyx)+e.yxy*map(p+e.yxy)+e.xxx*map(p+e.xxx);
   n=gn/max(length(gn),0.00001);}
  vec3 r=reflect(rd,n),vv=-rd;
  float ndv=max(dot(n,vv),0.0),f=pow(max(1.0-ndv,0.0001),5.0);
  /* two-scale SDF ambient occlusion darkens fold valleys, armholes, lapels, and collar crevices */
  float ao1=clamp(map(p+n*0.032)/0.032,0.0,1.0);
  float ao2=clamp(map(p+n*0.115)/0.115,0.0,1.0);
  float ao=pow(max(ao1*0.65+ao2*0.35,0.0001),1.25);
  vec3 c=vec3(0.0);
  if(fm==0||fm==6)c=chromeSmooth(r,f,DK)*mix(0.45,1.0,ao);
  else if(fm==1)c=gold(r,f)*mix(0.45,1.0,ao);
  else{
   /* soft diffuse from the page's room light with gentle wrap terminator */
   vec3 L1=normalize(vec3(-0.74,0.48,0.47));
   vec3 L2=normalize(vec3(0.92,0.30,0.25));
   vec3 H1=normalize(L1+vv);
   float w1=max((dot(n,L1)+0.40)/1.40,0.0);
   float w2=max((dot(n,L2)+0.44)/1.44,0.0);
   float diff1=pow(max(w1,0.0001),1.30);
   float diff2=pow(max(w2,0.0001),1.45);
   float hemi=0.5+0.5*n.y;
   vec3 envIrr=mix(env(n),env(normalize(n+vec3(0.0,0.22,0.22))),0.45);
   /* fine cloth weave locked to garment space, visible only up close / high DPR */
   float wFade=1.0-smoothstep(0.0040,0.0095,px);
   float wFine=1.0-smoothstep(0.0024,0.0052,px);
   float weave=sin((fLoc.x+fLoc.z*0.65)*260.0+fLoc.y*260.0)*sin((fLoc.x-fLoc.z*0.65)*260.0-fLoc.y*120.0);
   float slub=sin(fLoc.x*520.0+fLoc.z*380.0)*sin(fLoc.y*480.0);
   float tex=1.0+(weave*0.048*wFade+slub*0.025*wFine);
   /* base cloth palette: muted antique old-gold satin, heather grey cotton, charcoal/oatmeal wool */
   vec3 base=fm==5?mix(vec3(0.54,0.42,0.20),vec3(0.60,0.47,0.22),DK)
    :fm==3?mix(vec3(0.52,0.54,0.57),vec3(0.42,0.44,0.48),DK)
    :mix(vec3(0.84,0.82,0.78),vec3(0.16,0.168,0.185),DK);
   base*=tex;
   float seam=mix(1.0,0.80,fRib)*mix(1.0,0.84,fHem);
   float inShade=mix(1.0,0.26,fIn);
   vec3 light=vec3(0.14+0.12*hemi)+envIrr*0.26+vec3(1.04,1.00,0.94)*diff1*0.62+vec3(0.86,0.90,0.98)*diff2*0.24;
   c=base*light*mix(0.32,1.0,ao)*seam*inShade;
   /* soft grazing-angle sheen; satin highlights on the muted old-gold shirt */
   float graze=pow(max(1.0-ndv,0.0001),fm==5?2.8:fm==4?3.0:3.6);
   if(fm==5){
    float s1=pow(max(dot(n,H1),0.0001),10.0);
    float s2=pow(max(dot(n,H1),0.0001),4.0);
    float sr=pow(max(dot(r,L1),0.0001),16.0);
    vec3 shCol=vec3(0.95,0.81,0.50);
    c+=shCol*(s1*0.36+s2*0.14+sr*0.20+graze*0.44)*mix(0.35,1.0,ao)*inShade;
   }else if(fm==4){
    vec3 woolRim=mix(vec3(0.94,0.92,0.88),vec3(0.34,0.36,0.41),DK);
    c+=woolRim*graze*(0.30+0.12*fLap)*mix(0.35,1.0,ao)*inShade;
    c+=vec3(0.28,0.30,0.35)*hemi*DK*0.09*ao*inShade;
   }else{
    vec3 cotRim=mix(vec3(0.92,0.93,0.95),vec3(0.68,0.70,0.74),DK);
    c+=cotRim*graze*0.22*mix(0.4,1.0,ao)*inShade;
    c+=vec3(0.92,0.68,0.30)*SIM*(0.18+0.82*pow(max(1.0-ndv,0.0001),2.6))*0.62*inShade;}
   c=tone(c*1.12);}
  col=c*cov;al=mix(al,1.0,cov);}
 /* fade everything (garments, rail, shadow) to alpha 0 over the outer 28 CSS px left and right */
 float edgeX=smoothstep(0.0,EF,min(fc.x,RES.x-fc.x));
 al*=edgeX;col*=edgeX;
 col+=grain(fc)*al;O=vec4(clamp(col,0.0,al),al);}`;
const root=document.documentElement,list=document.querySelector('#invtry .st3');if(!list||!invLive())return;
const colW0=list.getBoundingClientRect().width;if(colW0>0&&colW0<420){root.classList.remove('invb');return}
const items=[...list.children],cv=document.createElement('canvas');cv.setAttribute('aria-hidden','true');
const gl=cv.getContext('webgl2',{alpha:true,premultipliedAlpha:true,antialias:false,powerPreference:'low-power'});if(!gl){root.classList.remove('invb');return}
const free=()=>gl.getExtension('WEBGL_lose_context')?.loseContext();
let P;try{P=invProgram(gl,FS)}catch{free();root.classList.remove('invb');return}
const U=n=>gl.getUniformLocation(P,n),HCSS=320;                 /* scene height in css px; leaves clean space below the line above */
Object.assign(cv.style,{position:'absolute',pointerEvents:'none',left:'-24px',bottom:'100%',height:HCSS+'px',width:'calc(100% + 48px)',marginBottom:'8px'});
list.style.position='relative';list.append(cv);list.classList.add('rail3d');
let K=1,vis=false,raf=0,last=0,dead=false,u=0,uc=-1,vel=0,sw=0,swv=0,forced=null,stage=-1;
const size=()=>{const w=cv.clientWidth,h=cv.clientHeight;K=Math.min(devicePixelRatio||1,2)*((window.__quality?.step||0)>2?.75:1);const W=Math.round(w*K),H=Math.round(h*K);if(cv.width!==W||cv.height!==H){cv.width=W;cv.height=H}};
const ss=(a,b,x)=>{x=Math.min(1,Math.max(0,(x-a)/(b-a)));return x*x*(3-2*x)};
/* scroll -> 0..1: 0 when the list top reaches 78% of the window height, 1 when the list bottom reaches 42% */
const prog=()=>{const b=list.getBoundingClientRect(),vh=innerHeight,y0=vh*.78,y1=vh*.42-b.height;return Math.min(1,Math.max(0,(y0-b.top)/(y0-y1)))};
const draw=()=>{if(dead)return;const W=cv.width,H=cv.height;if(!W||!H)return;const SC=H/2.0,EF=28*K;
 const AX=W/2/SC-32*K/SC-.064,freeHalf=W/2/SC-38*K/SC;
 const GS=Math.min(1.02,Math.max(.68,freeHalf/1.40)),hwT=.41*GS,hwC=.49*GS,sum=4*hwT+2*hwC;
 const gap=Math.min(.32*GS,Math.max(.09*GS,(freeHalf*2-sum)/2)),total=sum+2*gap;
 const x1New=-total/2+hwT,x1Tee=x1New+hwT+gap+hwT,x1Coat=x1Tee+hwT+gap+hwC;
 const narrow=(list.clientWidth||W/K)<560,out=W/2/SC+.55*GS;
 const x0Tee=narrow?-(hwT+gap*.75):x1Tee-.14*GS,x0Coat=narrow?(hwC+gap*.75):x1Coat-.08*GS;
 const endHalf=hwT+Math.min(.24*GS,gap*.95);
 const a=ss(.02,.30,uc),b=ss(.36,.64,uc),c=ss(.70,.98,uc),eA=1-Math.pow(1-a,3);
 const xNew=-out+(x1New+out)*eA+(-endHalf-x1New)*c*c;
 const xTee=x0Tee+(x1Tee-x0Tee)*eA+(endHalf-x1Tee)*c*c;
 const xCoat=x0Coat+(x1Coat-x0Coat)*eA+(out-x1Coat)*c*c;
 const lag=x=>sw*(1+.18*Math.sin(x*2.5));
 gl.viewport(0,0,W,H);gl.useProgram(P);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
 gl.uniform4fv(U('G'),[xNew,0,lag(xNew)-(1-a)*.08*Math.sin(a*9.),10, xTee,0,lag(xTee),0, xCoat,b*Math.PI*2,lag(xCoat)-c*(1-c)*.22,1]);
 gl.uniform2f(U('RES'),W,H);gl.uniform1f(U('SC'),SC);gl.uniform1f(U('AX'),AX);gl.uniform1f(U('GS'),GS);gl.uniform1f(U('EF'),EF);gl.uniform1f(U('DK'),root.dataset.theme==='light'?0:1);
 gl.uniform1f(U('TAG'),ss(.64,.74,uc));gl.uniform1f(U('SIM'),ss(.22,.32,uc)*(1-ss(.36,.5,uc)));gl.drawArrays(gl.TRIANGLES,0,3);
 const st=uc<.33?0:uc<.67?1:2;if(st!==stage){stage=st;items.forEach((li,i)=>li.classList.toggle('on',i===st))}};
const frame=now=>{raf=0;if(!vis||dead)return;const dt=Math.min(.05,(now-last)/1e3||.016);last=now;u=forced??prog();
 if(uc<0)uc=u;const d=u-uc,step=d*(1-Math.exp(-dt/.14));uc+=step;vel=step/dt;                    /* eased; a jump takes ~0.4 s, never a teleport of the garments */
 swv+=(-vel*.8-sw*62.-swv*10.)*dt;sw+=swv*dt;sw=Math.max(-.14,Math.min(.14,sw));                 /* hangers swing against the motion, damped spring */
 draw();if(Math.abs(d)>4e-4||Math.abs(sw)>2e-3||Math.abs(swv)>2e-2)raf=requestAnimationFrame(frame)};
const kick=()=>{if(vis&&!raf&&!dead){last=performance.now();raf=requestAnimationFrame(frame)}};
const onResize=()=>{size();kick()},mq=matchMedia('(prefers-reduced-motion:reduce)');
const io=new IntersectionObserver(e=>{vis=e[0].isIntersecting;if(vis){uc=-1;sw=swv=0;size();kick()}},{rootMargin:'120px 0px'});io.observe(cv);
const mo=new MutationObserver(kick);mo.observe(root,{attributes:true,attributeFilter:['data-theme']});
const onMq=e=>{if(e.matches)stop()};
const stop=()=>{if(dead)return;dead=true;if(raf){cancelAnimationFrame(raf);raf=0}io.disconnect();mo.disconnect();
 removeEventListener('scroll',kick);removeEventListener('resize',onResize);mq.removeEventListener('change',onMq);
 list.classList.remove('rail3d');items.forEach(li=>li.classList.remove('on'));cv.remove();free();root.classList.remove('invb')};
addEventListener('scroll',kick,{passive:true});addEventListener('resize',onResize);
cv.addEventListener('webglcontextlost',stop);mq.addEventListener('change',onMq);
window.__invB={stop,set(x){forced=x;uc=x;sw=swv=0;size();draw()},info:()=>({K,w:cv.width,h:cv.height,u,uc})};
size();
})();
