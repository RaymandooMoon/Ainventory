// 무대 날씨 효과. WebGL2만 쓰고 외부 라이브러리는 없다.
// 좌표: x, y 모두 무대 크기에 대한 비율(왼쪽 위가 0,0). 깊이 z는 모델 발 위치가 1, 멀수록 크다.

export type StageWeatherKind =
  | 'clear' | 'cloud' | 'fog' | 'rain' | 'thunder' | 'sleet'
  | 'snow' | 'wind' | 'cold' | 'heat' | 'dust' | 'typhoon';
export interface StageRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

export interface StageWeatherState {
  kind: StageWeatherKind;
  level: 0 | 1 | 2;
  /** 밤이거나 어두운 배경 */
  dark: boolean;
  /** 바닥 선들이 모이는 높이 */
  horizonY: number;
  /** 모델 발바닥 높이 */
  soleY: number;
  /** 바닥 선들이 모이는 가로 위치 */
  vanishX?: number;
  /** 발 깊이에서 잰 바닥 절반 너비. 양옆이 벽인 골목은 작고 광장은 크다. [왼쪽, 오른쪽]으로 따로 줄 수도 있다 */
  floorHalf?: number | readonly [number, number];
  /** 바닥이 시작되는(가장 먼) 높이 */
  floorTop?: number;
  /** 모델이 실제로 보이는 영역. 없으면(펼친 옷 보기) 앞 캔버스와 입김, 발자국을 그리지 않는다 */
  figure: StageRect | null;
  /** 비 없이 번개만 치는 날씨 */
  dryFlash?: boolean;
  /** 흙먼지가 섞인 비 */
  dusty?: boolean;
  /** 배경 그림과, 그 그림이 무대 안에서 차지하는 자리 */
  light: { readonly image: CanvasImageSource; readonly rect: StageRect } | null;
  reducedMotion?: boolean;
  /** full 전부, lite 입자와 해상도를 줄임, still 한 장만 그림. 없으면 GPU가 없을 때만 still */
  quality?: 'full' | 'lite' | 'still';
  dprCap?: number;
}

export interface StageWeatherStats { drawCalls: number; particles: number; lost: boolean; tainted: boolean; still: boolean }
export interface StageWeather {
  set(next: Partial<StageWeatherState>): void;
  resize(): void;
  render(timeSec: number): void;
  start(): void;
  stop(): void;
  dispose(): void;
  stats(): StageWeatherStats;
}

type GL = WebGL2RenderingContext;
type V4 = readonly [number, number, number, number];

const LW = 48;
const LH = 56;
const WRAP = 256; // 시간과 바람 이동량을 이 값에서 되감는다. 셰이더의 속도는 1/256 단위라 이음매가 없다.
const STILL_TIME = 7.4;
const FADE_MS = 300; // 사라지기와 나타나기를 합쳐 0.6초

// ─────────────────────────────── 셰이더

const HEAD = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uL,uN;
uniform vec4 uV;${/* 소실점 x, 지평선 y, 발 y, 모델 x */''}
uniform vec4 uT;${/* 바람 이동량, 시간, 바람 속도, 돌풍 세기(0~1) */''}
uniform vec4 uR;${/* 너비, 높이(css px), 픽셀 배율 */''}
uniform vec4 uE;${/* 어두운 배경, 바닥 시작 y, 번개, 번개 x */''}
uniform vec2 uW;${/* 소실점 왼쪽, 오른쪽 바닥 너비 */''}
float wallAt(float x){return max((x<uV.x?uV.x-x:0.)/uW.x+(x>uV.x?x-uV.x:0.)/uW.y,(uE.y-uV.y)/(uV.z-uV.y));}
vec3 li(vec2 p,float l){return textureLod(uL,clamp(p,.01,.99),l).rgb;}
${/* 내장 smoothstep은 a>b일 때, pow는 밑이 음수일 때 값이 정해져 있지 않다(Metal) */''}
#define S(a,b,c) J(a,b,c)
float J(float a,float b,float c){c=clamp((c-a)/(b-a),0.,1.);return c*c*(3.-2.*c);}
float Q(float v){return v*v;}
#define X(p) texture(uN,p)
float lum(vec3 c){return dot(c,vec3(.3,.59,.11));}
float mx(vec3 c){return max(max(c.r,c.g),c.b);}
vec3 sp(float h){return .5+.5*cos(6.28318*(h+vec3(0.,.33,.67)));}
`;

const QUAD = `#version 300 es
precision highp float;
out vec2 p;
void main(){vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1);p=vec2(c.x,1.-c.y);gl_Position=vec4(c*2.-1.,0.,1.);}`;

// 이어 붙는 256 노이즈: r 큰 결, g 중간 결, b 가는 결, a 알갱이
const NOISE = `#version 300 es
precision highp float;
in vec2 p;out vec4 o;
float h(vec2 a,float s){uvec2 q=uvec2(a)*uvec2(1597334673u,3812015801u);uint n=(q.x^q.y^uint(s*977.))*1597334673u;n^=n>>15;n*=2246822519u;n^=n>>13;return float(n>>8)/16777215.;}
float v(vec2 x,float P,float s){x*=P;vec2 i=floor(x),f=fract(x);f=f*f*f*(f*(f*6.-15.)+10.);
return mix(mix(h(mod(i,P),s),h(mod(i+vec2(1,0),P),s),f.x),mix(h(mod(i+vec2(0,1),P),s),h(mod(i+1.,P),s),f.x),f.y);}
float fb(vec2 x,float P,float s){float a=.5,r=0.;for(int i=0;i<5;i++){r+=a*v(x,P,s+float(i));a*=.5;P*=2.;}return r/.97;}
void main(){vec2 w=vec2(fb(p,4.,7.),fb(p,4.,17.))*.18;
o=vec4(fb(p+w,4.,1.),fb(p+w.yx,8.,31.),1.-abs(fb(p+w,8.,61.)*2.-1.),h(floor(p*256.),91.));}`;

// 안개와 바람결. 작은 버퍼에 그린 뒤 키운다.
const HAZE = `${HEAD}
in vec2 p;out vec4 o;
uniform vec4 uF;${/* 멀수록 짙어지는 안개, 바닥 안개, 낮게 몰려가는 먼지, 결의 대비 */''}
uniform vec4 uG;${/* 전체 색조 rgb, 진하기 */''}
uniform vec4 uC;${/* 안개 색 rgb, 불빛이 번지는 정도 */''}
uniform vec4 uX;${/* 구름 그림자, 햇살, 더운 기운, 먼지 높이 */''}
uniform vec4 uP;${/* 입김 x, y, 반지름, 진하기 */''}
void over(vec3 c,float a){a=clamp(a,0.,1.);o=vec4(c*a,a)+o*(1.-a);}
void glow(vec3 c){c=clamp(c,0.,1.);o=vec4(o.rgb+c*(1.-o.rgb),o.a+(1.-o.a)*mx(c));}
void main(){
o=vec4(0);
float D=uT.x,T=uT.y,H=uV.y,cam=uV.z-H,as=uR.x/uR.y,x=(p.x-uV.x)*as,dy=p.y-H,N=uE.x,day=1.-N;
vec3 L=li(p,1.6),A=li(p,4.3);
${/* 벽과 바닥으로 어림한 실제 깊이. 가까운 곳은 맑게 두고 먼 곳만 흐린다 */''}
float wl=wallAt(p.x),fm=S(-.015,.06,dy-cam*wl),z=min(1./max(wl,dy/cam),9.);
float far=1.-exp(-max(z-1.2,0.)*.42),lamp=N*S(.30,.80,mx(L));
over(uG.rgb*mix(1.,.55+lum(li(vec2(.5),5.)),N),uG.a*(.35+.85*far)*(1.-.5*lamp));
if(uX.x>0.){${/* 구름 그림자가 바닥과 하늘을 천천히 지난다 */''}
float s=S(.41,.57,X(vec2((x*z*.5-D)*.0625+.13,z*.045)).r),k=S(.36,.64,X(vec2((x*1.4-D*.5)*.125,p.y*.55)).r);
k=mix(k*(1.-.6*lamp)*S(.6,.1,p.y),s,fm);
over(vec3(.03,.045,.08),uX.x*k);
glow(vec3(.55,.66,.85)*uX.x*.16*N*(1.-k)*mix(.4,1.,fm));
}
vec3 fc=mix(uC.rgb*mix(1.,.30+1.2*lum(A),N),A*mix(1.,1.75,N),.28+.5*N*S(.25,.05,uC.r-uC.b))+.03*day*(sp(p.x*.9+p.y*.5)-.5);
vec3 gl=max(L-mix(.62,.16,N),0.)*uC.a;
if(uF.x+uF.y+uF.z>0.){
float n=X(vec2((x*3.-D)*.0703125,p.y*.7)).r*.6+X(vec2((x*3.-D)*.15625,p.y*1.5+T*.0078125)).g*.4;
n=mix(1.,.35+1.1*S(.30,.68,n),uF.w);
over(fc+gl*.8,uF.x*far*n*(1.-.7*lamp));
for(int i=0;i<3;i++){${/* 바닥에 깔린 안개와 몰려가는 먼지 세 겹 */''}
float zi=i==0?3.4:i==1?1.9:1.1,f=i==0?.0703125:i==1?.1015625:.15625,h=cam-dy*zi,up=max(h,0.),u=x*zi-up*.5+float(i)*1.7;
float n=X(vec2((u-D)*f,up*f*2.6+float(i)*.37)).r*.6+X(vec2((u-D*1.25)*f*2.,up*f*6.+T*.015625)).g*.4;
float g=S(.40,.56,X(vec2((u-D)*f*.5,float(i)*.29+.12)).r);
float d=uF.y*mix(.6,S(.28,.70,n),uF.w)*exp(-up/.34)+uF.z*g*S(.28,.60,n)*(.8+.9*uT.w)*exp(-up/(uX.w*(.35+g)+.01));
over(fc*mix(1.3,.92,day)+gl*.6,.70*(1.-exp(-d*1.5))*S(-.20,.06,h)*S(.5,1.,z/zi));
}
}
${/* 불빛 무리와 낮의 무지갯빛 */''}
if(N>0.)glow((max(li(p,2.6)-.14,0.)*.55+max(li(p,3.7)-.10,0.)*.75)*uC.a);
if(uX.z>0.){${/* 더위: 먼 바닥의 열기와 모델 둘레의 따뜻한 빛 */''}
float n=X(vec2((x*2.-D)*.125,p.y*.6-T*.015625)).r;
vec2 d=(p-vec2(uV.w,uV.z*.62))*vec2(as/.20,2.3);
float b=exp(-Q((p.y-uE.y-.01)/.07))*(.2+.9*n),r=exp(-dot(d,d))*.42;
vec3 c=vec3(1.,.60,.32+.1*day);
glow(c*uX.z*(b+r)*mix(.55,.75,N));
over(vec3(1.,.84,.62),uX.z*day*(b*.6+far*.25));
}
if(uX.y>0.){${/* 맑은 낮의 햇살, 밤의 불빛 번짐 */''}
float s=p.x*.85+p.y*.52-.28;
float n=S(.36,.72,X(vec2(s*.55+.2,T*.00390625)).r*.7+X(vec2(s*1.6,.4+T*.00390625)).g*.3);
glow(vec3(1.,.95,.84)*uX.y*day*n*S(1.05,.05,p.y)+max(li(p,2.6)-.12,0.)*uX.y*N);
if(day>0.){float q=(s-.02)/.34,e=S(0.,.25,q)*S(1.,.75,q);over(mix(vec3(1.,.86,.64),vec3(.84,.88,1.),q*q),uX.y*.9*e*(.35+.65*n)*S(1.2,.1,p.y));}
}
if(uE.z>0.){${/* 번개: 구름 속이 은은히 밝아진다 */''}
float n=X(vec2(x*.5+.1,p.y*.7+.3)).r;
vec2 d=(p-vec2(uE.w,-.02))/vec2(.75,.52);
glow(mix(vec3(.92,.95,1.),vec3(.74,.81,1.),N)*uE.z*exp(-dot(d,d)*1.6)*(.45+.75*S(.3,.7,n))*.58+vec3(.6,.66,.8)*uE.z*.07);
}
if(uP.w>0.){${/* 입김 */''}
vec2 d=(p-uP.xy)*vec2(as,1.);
float r=uP.z,n=X(d*1.4+vec2(.3,.7)-vec2(T*.0078125,0.)).r,m=X(d*4.+vec2(T*.015625,.2)).g;
d.y*=1.25;
float a=exp(-dot(d,d)/(r*r)*1.5)*S(.16,.84,n*.6+m*.45);
over(mix(vec3(.90,.94,1.)*mix(.95,.72,N),L,.18),min(a*uP.w,.75));
}
}`;

// 바닥(젖음, 쌓인 눈, 서리)과 안개 합치기, 구석 성에, 아지랑이
const COMP = `${HEAD}
in vec2 p;out vec4 o;
uniform sampler2D uH,uI,uQ;
uniform vec4 uS;${/* 젖은 바닥, 쌓인 눈, 쓰지 않음, 구석 성에 */''}
uniform vec4 uM;${/* 아지랑이, 띠 시작 y, 띠 높이, 잔물결 */''}
void over(vec4 c){o=c+o*(1.-c.a);}
void main(){
o=vec4(0);
float D=uT.x,T=uT.y,H=uV.y,cam=uV.z-H,as=uR.x/uR.y,x=(p.x-uV.x)*as,dy=p.y-H;
float yb=H+cam*wallAt(p.x);
float z=cam/max(dy,.03);vec2 P=vec2(x*z,z*1.9);
float fm=uS.x+uS.y>0.?S(yb,yb+.03,p.y):0.;
if(uM.x>0.){${/* 아지랑이: 배경을 흔든 차이만 그린다 */''}
float v=(p.y-uM.y)/uM.z;
if(v>0.&&v<1.){
float e=S(0.,.35,v)*S(1.,.55,v);
vec2 w=vec2(X(vec2(x*1.1,p.y*7.+T*.21875)).g*.7+X(vec2(x*3.,p.y*17.+T*.40625)).r*.9-.8,X(vec2(x*2.,p.y*6.+T*.171875)).g-.5);
vec3 a=texture(uQ,vec2(p.x,v)).rgb,b=texture(uQ,vec2(p.x,v)+w*vec2(.015,.05)*e*uM.x).rgb,d=(b-a)*e;
float k=max(0.,-min(d.r,min(d.g,d.b)))*1.2;
vec3 c=max(d,0.)*1.1;
o=vec4(c,min(1.,max(k,mx(c))));
}
}
if(uS.x>0.&&fm>0.){${/* 젖은 바닥: 벽과 하늘을 벽 밑선에서 뒤집어 세로로 번지게 */''}
float bright=S(.34,.62,lum(li(p,3.)));
float pd=X(P*vec2(.16,.13)).r*.65+X(P*vec2(.5,.42)+.3).g*.35;
pd=S(.40,.60,pd+uS.x*.07);
float d=p.y-yb;
vec2 rp=(X(P*vec2(1.1,.9)+vec2(T*.03125,T*.0546875)).rg-.5)*vec2(.028,.02)*(uM.w+.35)/sqrt(z);
vec3 r=vec3(0);
for(int i=0;i<6;i++){float k=(.35+.27*float(i))*.72;r+=li(vec2(p.x+rp.x*(1.+k),yb-d*k-rp.y*k),.4+float(i)*.28);}
r/=6.;
float fr=mix(.95,1.,S(1.,4.,z))*mix(mix(.65,.18,bright),1.,pd)*fm*uS.x;
over(vec4(vec3(.01,.02,.035),1.)*fr*mix(.38,.66,bright));
float sat=mx(r)-min(r.r,min(r.g,r.b));
vec3 c=mix(max(mix(vec3(lum(r)),r,1.4)-.06,0.)*(.95+2.4*sat+3.*sat*S(.22,.6,mx(r))-.25),r*r*1.08*mix(.5,1.,pd),bright)*fr;
o=vec4(o.rgb+c*(1.-o.rgb),o.a+(1.-o.a)*mx(c)*.9);
}
if(uS.y*fm>0.){${/* 고르게 얇은 눈. 벽 쪽과 먼 쪽이 두껍고 발 앞이 가장 얇다 */''}
float e=clamp(abs(p.x-uV.x)*z/(p.x<uV.x?uW.x:uW.y),0.,1.),am=mix(1.,.50+1.15*lum(li(vec2(p.x,yb*.8),4.)),uE.x);
float g=X(P*vec2(1.9,1.5)).a*.15+X(P*vec2(3.1,2.4)+.4).a*.20+.325;
vec2 ft=vec2(abs(p.x-uV.w)*as-.047,p.y-uV.z+.006)/vec2(.034,.013);
float foot=exp(-dot(ft,ft)*.7),sl=min(uS.x*1.4,1.);
float cv=uS.y*1.30-.10+(.25+uS.y*.4)*(e*e*e+.7*S(1.,3.6,z))+(X(P*vec2(.21,.34)).r-.5)*.34-foot*.5;
float c=S(g-.46,g+.46,cv)*fm;
vec3 F=li(vec2(p.x,yb*.9),3.4),w=mix(vec3(.97,.985,1.),vec3(.80,.89,1.),uE.x)*am*(.93+.14*g);
w=mix(w,w*.75+F*.45,uE.x*.7)*mix(1.,.80,sl);
over(vec4(vec3(0,.01,.03),1.)*.34*foot*fm);
over(vec4(min(w,1.),1.)*c*mix(.90,.66,sl));
}
vec4 h=texture(uH,vec2(p.x,1.-p.y));
over(h);
if(uS.w>0.){${/* 구석 성에: 불빛을 머금어 빛난다 */''}
vec2 e=min(p,1.-p)*vec2(as,1.);
float R=.24*uS.w*(1.-.45*S(.6,1.,p.y)),r=length(max(R-e,0.))/R;
if(r>.05){float f=texture(uI,p).r,n=X(p*vec2(1.6*as,1.6)).r,g=X(p*vec2(5.*as,5.)).b;
float in1=S(.55,1.12,r+(n-.5)*.9);
float hz=S(.80,1.40,r+(n-.5)*.7+(g-.6)*.5);
float a=clamp(f*in1*(.34+.55*g)+hz*(.10+.30*g),0.,.8);
vec3 l=li(p,2.4),c=mix(vec3(.70,.85,1.)*(.20+.15*lum(l))+l*1.15,vec3(.93,.97,1.),1.-uE.x);
over(vec4(c,1.)*a*mix(.72,.84,uE.x));}
}
float d=fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))))-.5;
o=clamp(o+d/255.,0.,1.);o.rgb=min(o.rgb,vec3(o.a));
}`;

// 입자. 버퍼 없이 번호만으로 자리를 정하므로 아무 시각이나 그릴 수 있다.
const PV = `${HEAD}
uniform int uK;
uniform vec4 uA;${/* 가까운 z, 먼 z, 크기(높이 비율), 진하기 */''}
uniform vec4 uB;${/* 낙하 속도, 바람을 타는 정도, 노출 시간, 흔들림 */''}
uniform vec4 uC;${/* 높이 범위, 높이 쏠림, 초점 깊이, 씨앗 */''}
out vec2 c;flat out vec4 a;flat out vec3 k;flat out vec3 k2;flat out vec2 e;out vec2 w;
vec3 h3(uint i,uint j){uvec3 v=uvec3(i,j,uint(uC.w))*1664525u+1013904223u;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;v^=v>>16;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;return vec3(v>>8)/16777215.;}
float q(float s){return floor(s*256.+.5)/256.;}
float fy(float z){return uV.y+(uV.z-uV.y)/z;}
vec2 px(vec2 s){return s*uR.xy;}
vec2 no(vec2 v){return normalize(v+1e-4);}
void put(vec2 s){vec2 t=s/uR.xy*2.-1.;gl_Position=vec4(t.x,-t.y,0.,1.);}
void main(){
c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;w=vec2(0,1);
uint id=uint(gl_InstanceID);
vec3 r=h3(id,1u),s=h3(id,2u),t=h3(id,3u);
float D=uT.x,T=uT.y,cam=uV.z-uV.y,px1=1./uR.y;
float z=mix(uA.x,uA.y,pow(r.x,1.5)),lo=max(-.1,uV.x-uW.x/z),W=min(1.1,uV.x+uW.y/z)-lo,al=uA.a,fade=1.;
float sx=q(uB.y/z/W*(.8+.4*s.x));
vec2 pos,v;float R=uA.z/z*(.6+.8*s.y*s.y);
e=vec2(0);k2=vec3(0);

if(uK<2){${/* 비, 눈 */''}
float fl=min(fy(z),1.15),top=-.1,sp=max(1./256.,q(uB.x/z/(fl-top)*(.85+.3*s.z)));
float ph=r.y+T*sp,f=fract(ph),cy=mod(floor(ph),256.*sp);
vec3 u=h3(id,10u+uint(cy));
float X=fract(u.x+D*sx);
pos=vec2(lo+X*W,mix(top,fl,f));
fade=S(0.,.06,X)*S(1.,.94,X);
v=vec2(uT.z*uB.y/z,uB.x/z);${/* 화면 비율/초 */''}
if(uK==0){
fade*=S(0.,.05,f);
v.x+=(pos.x-uV.x)*.24*v.y;${/* 소실점에서 뻗는 기울기 */''}
vec2 vp=px(v),dir=normalize(vp),nn=vec2(-dir.y,dir.x);
float len=length(vp)*uB.z*(.7+.6*t.x),wd=max(R*uR.y,.62);
al*=min(1.,R*uR.y/.62)*mix(1.,.55,S(1.,uA.y,z));
float cc=max(0.,.66-z)*19.;wd+=cc;al/=1.+cc*.42;
float g=(c.y+1.)*.5;${/* 0 꼬리, 1 머리 */''}
vec2 o=px(pos)-dir*len*(1.-g)+nn*c.x*(wd*1.5+.5);
e=vec2(wd,len);put(o);
}else{
float sw=uB.w/z*(.5+s.x);
float a1=T*q(.10+.16*t.y)*6.28318+t.x*6.28318,a2=T*q(.23+.2*t.z)*6.28318+t.z*9.;
pos.x+=(sin(a1)+.4*sin(a2))*sw;pos.y+=.35*sin(a2)*sw*(1.-f);
float foc=abs(1./z-1./uC.z)*.01785;
float rr=max(R,px1*.55)+foc;
al*=pow(max(R,px1*.55)/rr,1.25)*mix(1.,.5,S(1.2,uA.y,z))*S(1.,.965,f);
float q1=rr*uR.y*1.25+.7;
v=px(v)*uB.z;float vl=length(v);vec2 dir=normalize(v+1e-4),nn=vec2(-dir.y,dir.x);
put(px(pos)+dir*c.x*(q1+vl*.5)+nn*c.y*q1);
if(uC.z==7.)al*=S(.70,.35,pos.y);
e=vec2(rr*uR.y,uC.z==7.?rr*uR.y:foc*uR.y);w=vec2(c.x*(q1+vl*.5),vl*.5);c.y*=q1;k2=vec3(t.xy,0);
}
}
else if(uK==2||uK==3||uK==5){${/* 먼지, 잎, 얼음 결정: 높이를 지니고 떠간다 */''}
float cyc=r.y+D*sx,X=fract(cyc);
vec3 u=h3(id,10u+uint(mod(floor(cyc),max(1.,256.*sx))));
float Y=uC.x*pow(u.y,uC.y),a1=T*q(.11+.2*t.y)*6.28318+t.x*6.28318,a2=T*q(.31+.3*t.z)*6.28318+t.y*9.;
float vy;
if(uK==3){${/* 잎: 낮게 튀거나 크게 돈다 */''}
float hop=abs(sin(a1*.5+X*9.));
Y=u.z<.45?.015+.10*hop*u.y:Y+.07*sin(a1+X*7.);Y=max(Y,.012);
vy=-cos(a1+X*7.)*.12;
}else{
Y+=uB.w*(sin(a1)+.5*sin(a2));Y=max(Y,.003);
vy=-uB.w*(cos(a1)*(.11+.2*t.y)+.5*cos(a2)*(.31+.3*t.z))*6.28318;
if(uK==5)Y=uC.x*fract(u.y-T*q(uB.x*(.6+.8*t.x)));
}
pos=vec2(lo+X*W,uV.y+(cam-Y)/z);
fade=S(0.,.07,X)*S(1.,.93,X);
if(uK==5)fade*=S(0.,.06,Y)*S(uC.x,uC.x*.85,Y);
v=vec2(uT.z*uB.y/z,vy/z);
if(uK==2){
vec2 vp=px(v)*uB.z*(.6+.8*t.x);float len=length(vp);vec2 dir=normalize(vp+1e-4),nn=vec2(-dir.y,dir.x);
float foc=abs(1./z-1./uC.z)*.0045,wd=max(R+foc,px1*.5)*uR.y;
al*=min(1.,R*uR.y/wd)*mix(1.,.5,S(1.,uA.y,z))*(.35+.5*uT.w*t.y+.5*t.z*t.z);
al*=mix(mix(.30,1.7,S(.06,.5,lum(li(pos,2.5)))),.8,1.-uE.x);
put(px(pos)+dir*c.x*(len*.5+wd*1.4)+nn*c.y*(wd*1.5+.5));e=vec2(wd,len);
}else if(uK==3){
float sp=q(.35+.5*t.x),A1=6.28318*(T*sp+t.y),A2=sin(6.28318*(T*q(.27+.45*t.z)+t.x))*.8,A3=sin(6.28318*(T*q(.2+.3*s.z)+s.x))*.95;
float ca=cos(A1),sa=sin(A1),cb=cos(A2),sb=sin(A2),cg=cos(A3),sg=sin(A3);
vec3 U=vec3(ca*cb,sa*cb,-sb),V=vec3(ca*sb*sg-sa*cg,sa*sb*sg+ca*cg,cb*sg),N=cross(U,V);
float S=uA.z/z*uR.y*(.75+.6*s.y);
put(px(pos)+(U.xy*c.x+V.xy*c.y*.84)*S*1.12);c*=1.12;
k2=vec3(s.z,N.z,N.x*.5-N.y*.8);
e=vec2(S,min(.5,(abs(1./z-1./uC.z)*.010*uR.y+length(px(v))*.004)/S));
}else{
float an=T*q(.10+.22*t.y)*6.28318+t.z*6.28318,g=pow(max(0.,cos(an)),uB.z);
float foc=abs(1./z-1./uC.z)*.004,S=(max(R,px1*.45)+foc)*uR.y;
float big=S*(1.+g*8.);
put(px(pos)+c*(big*1.6+1.));c*=(big*1.6+1.);
e=vec2(S,g);k2=vec3(t.y,t.x,big);
}
}
else if(uK==4){${/* 바닥에 닿은 자리: 고리와 작은 왕관 */''}
float sp=q(uB.x*(.8+.4*t.x)),ph=r.y+T*sp,f=fract(ph);
vec3 u=h3(id,10u+uint(mod(floor(ph),256.*sp)));
z=mix(uA.x,uA.y,pow(u.z,1.5));lo=max(-.1,uV.x-uW.x/z);W=min(1.1,uV.x+uW.y/z)-lo;R=uA.z/z*(.6+.7*s.y);
pos=vec2(lo+(.02+.96*u.x)*W,fy(z));
float S=R*uR.y*(.35+1.5*t.z*t.z),sq=.34/max(z,.8);
al*=mix(1.,.55,S(1.,uA.y,z));
put(px(pos)+vec2(c.x*S*1.15,c.y*S*.85-S*.45));
c=vec2(c.x*1.15,c.y*.85-.45);e=vec2(f,sq);k2=vec3(u.y,t.y,1./S);
}
else{${/* 6 소실점으로 좁아지는 빛줄기 */''}
float sp=q(uB.y*(.7+.6*t.x)*.14),ph=r.y+D*sp,f=fract(ph);
vec3 u=h3(id,10u+uint(mod(floor(ph),max(1.,256.*sp))));
float sd=u.x*2.-1.;if(sd>0.)f=1.-f;${/* 왼쪽은 모여들고 오른쪽은 빠져나가 모두 오른쪽으로 흐른다 */''}
float zs=.62+f*5.2,ze=zs+uB.z*(.6+.8*u.z)*(.5+.5*uT.w)*zs*.7;
float X=min(min(.95,1.1*uR.x/uR.y),(sd<0.?uW.x:uW.y)*.93)*sign(sd)*pow(abs(sd),.55),Y=uC.x*pow(u.y,uC.y)+.01;
float bow=.04;
vec2 a0=vec2(uV.x+(X+bow*zs*.2)/zs,uV.y+(cam-Y)/zs),b0=vec2(uV.x+(X+bow*ze)/ze,uV.y+(cam-Y)/ze);
vec2 A0=px(a0),B0=px(b0),dir=normalize(B0-A0+1e-4),nn=vec2(-dir.y,dir.x);
float g=(c.x+1.)*.5,wd=max(uA.z/mix(zs,ze,g)*uR.y*(.5+u.z),.8);
put(mix(A0,B0,g)+nn*c.y*wd*2.);
w=vec2(c.y*wd,wd);pos=mix(a0,b0,.35);z=zs;
fade=S(0.,.10,f)*S(1.,.6,f);e=vec2(uT.w,0);
}
al*=fade;
${/* 근처 불빛으로 물들인다 */''}
vec2 lp=uK==6?vec2(pos.x<uV.x?.1:.9,pos.y*.75):uC.z==7.?vec2(t.x<.55?.02+.28*t.y:.82+.16*t.y,.03+.42*t.z):pos;${/* 빛망울은 등불 하나하나의 색 */''}
vec3 L=li(lp,1.3),G=li(lp,3.6);
float br=S(.34,.60,lum(li(pos,1.5)));
k=mix(L,G,.7);a=vec4(al,br,z,lum(G));
}`;

const PF = `${HEAD}
uniform int uK;
uniform vec4 uF;${/* 앞 캔버스에서 비워 둘 모델 영역(중심 x, 위, 반너비, 아래) */''}
uniform vec4 uH;${/* 입자 색 rgb, 색을 쓰는 정도 */''}
in vec2 c;flat in vec4 a;flat in vec3 k;flat in vec3 k2;flat in vec2 e;in vec2 w;
out vec4 o;
vec4 body(vec3 x,float f){f=clamp(f,0.,1.);return vec4(clamp(x,0.,1.)*f,f);}
void main(){
float al=a.x,br=a.y,A=0.;
vec3 neon=k/max(.12,mx(k));${/* 불빛의 색만 */''}
float pw=mx(k);neon*=sqrt(neon);
vec3 lit=mix(vec3(.80,.87,.96),neon,.95*S(.06,.34,pw))*min(.64+1.15*pw,.95);
if(uK==0){${/* 빗줄기: 머리 쪽이 밝고 꼬리로 갈수록 가늘다 */''}
float g=(c.y+1.)*.5,x=abs(c.x)*(e.x*1.5+.5),wd=e.x*mix(.45,1.,g);
A=(1.-S(wd*.35,wd+.45,x))*S(0.,.8,g)*S(1.,.93,g);
vec3 dk=k*.50+vec3(.0,.02,.05);
o=body(mix(lit*1.15,mix(dk,mix(vec3(1),sp(g),.13),max(.18*S(.5,.0,x/wd),.85*(1.-uE.x))),br),A*al*mix(1.,1.5,br));
}else if(uK==1){${/* 눈송이 */''}
float x=max(abs(w.x)-w.y,0.),r=length(vec2(x,c.y)),an=atan(c.y,w.x+.001);
float sf=clamp(e.y/e.x,0.,1.),R=e.x*(1.+(1.-sf)*(.06*sin(an*3.+k2.x*6.28)+.04*sin(an*5.+k2.y*6.28)));
A=1.-S(R*mix(.05,.62,sf),R*1.15+.5,r);
vec3 wh=mix(lit*1.35+.10,vec3(.95,.97,1.)*(.45+pw),.45);
vec3 dk=mix(vec3(.97,.985,1.),k*.96+vec3(.05,.065,.10),S(.52,.74,a.w));
if(uH.w>0.){br=0.;wh=uE.x>0.?neon*(.55+1.2*pw):mix(vec3(1.,.94,.80),vec3(1.,.82,.74),k2.x);al*=uE.x>0.?S(.05,.20,pw-min(k.r,min(k.g,k.b))*.7):.85;A=(1.-S(R*.72,R*1.08+.5,r))*(.36+.12*S(.3,.9,r/R))*(.45+.6*k2.y);}${/* 빛망울은 불빛 곁에서만 보인다 */''}
o=body(mix(wh,dk,br),A*al*mix(1.,1.15,br));
}else if(uK==2){${/* 잔먼지 */''}
float x=abs(c.y)*(e.x*1.5+.5),g=abs(c.x);
A=(1.-S(0.,e.x*1.3+.5,x))*S(-1.,.55,c.x)*S(1.,.7,c.x);
vec3 d=mix(lit*1.2,uH.rgb*mix(.30+1.3*a.w,1.,1.-uE.x),uH.a);
o=body(mix(d,mix(k*.62,uH.rgb*.72,uH.a),br),A*al);
}else if(uK==3){${/* 잎 */''}
float x=c.x,y=c.y,hw=.50*pow(max(0.,1.-x*x),.75)*(1.-.28*x);
hw*=1.+.025*sin(x*38.);
float aa=max(fwidth(y)*1.2,.02)+e.y*.55;
A=1.-S(hw-aa,hw+aa*.6,abs(y));
A*=S(1.02,.95,abs(x));
A=max(A,(1.-S(.025,.05+aa*.5,abs(y-.05*(x+.8))))*step(x,-.72)*step(-1.1,x)*.9);
float vn=S(.05,.0,abs(y)-.005)*.35+S(.10,.0,abs(fract((x*.9+abs(y)*.9)*4.)-.5)-.06)*.10;
vec3 L1=mix(mix(vec3(.62,.30,.12),vec3(.78,.55,.22),S(.2,.7,k2.x)),vec3(.33,.17,.11),S(.75,1.,k2.x));
float sh=.42+.58*abs(k2.y)+.22*sign(k2.z*y)*S(.0,.2,abs(y));
sh+=.25*max(0.,k2.z);
vec3 cl=L1*(1.-vn*.6)*sh*mix(mix(vec3(1.),neon,.65)*(.95+2.2*pw),vec3(1.15),br);
o=body(cl,A*al);
}else if(uK==4){${/* 고리와 왕관 */''}
float f=e.x,sq=e.y,rr=sqrt(f)*.95+.04;
vec2 q=vec2(c.x,c.y/sq);float d=length(q),tw=.035+k2.z*.8;
float fd=(1.-f)*(1.-f);
float ring=exp(-Q((d-rr)/tw))*fd+.45*exp(-Q((d-rr*.58)/tw))*fd*S(.12,.3,f);
float ag=atan(q.y,q.x+1e-4);ring*=S(-.7,.9,sin(ag+k2.x*40.)+.7*sin(ag*2.+k2.y*40.)+.5)*(.55+.45*S(.6,-.6,q.y/max(d,.01)))*step(.3,fract(k2.y*7.));
float cr=0.;
if(f<.30){float u=f/.30;for(int i=0;i<4;i++){float h=fract(k2.x*7.3+float(i)*.381),ag=(float(i)+h)*1.5708;
vec2 dp=vec2(cos(ag)*(.06+.30*u),sin(ag)*sq*.3-u*(1.-u)*(.9+1.1*h));
cr+=exp(-dot(c-dp,c-dp)/pow(.012+k2.z*.42,2.));}cr*=(1.-u*u)*S(7.,13.,1./k2.z);}
vec3 cl=mix(lit*1.45,mix(k*.66,vec3(1.),.22),br);
o=body(cl,(ring*.85+cr*.7)*al);
}else if(uK==5){${/* 얼음 결정: 몸은 거의 안 보이고 돌 때만 반짝인다 */''}
float r=length(c),S=e.x,g=e.y;
A=(1.-S(S*.2,S+.5,r))*(.20+.8*g);
float an=k2.x*3.14;vec2 q=mat2(cos(an),-sin(an),sin(an),cos(an))*c;
float st=0.;
if(g>.01){float bl=k2.z;
st=exp(-abs(c.y)*1.7/max(.5,S*.55))*exp(-abs(c.x)/(bl*.34))+exp(-abs(c.x)*1.7/max(.5,S*.55))*exp(-abs(c.y)/(bl*.34));
st=st*g*.85+exp(-r*r/(bl*bl*.10))*g*.26;}
st*=S(k2.z*1.6,k2.z*.9,r);
vec3 cl=mix(mix(vec3(.90,.96,1.),neon,.45),vec3(1.),g*.5)*mix(.75+.6*pw,1.,br);
o=body(cl,(A+st)*al);
}else{${/* 소실점 빛줄기 */''}
float y=w.x/w.y,g=(c.x+1.)*.5;
A=(exp(-y*y*3.)*.45+exp(-y*y*26.)*.55)*S(0.,.6,g)*S(1.,.6,g)*(.45+.6*e.x);
o=body(mix(mix(vec3(.72,.82,.95),neon,S(.05,.25,pw))*max(.7,.4+1.6*pw),mix(vec3(1),sp(c.x*.3+w.y*.1),.3),1.-uE.x),A*al);
}
if(uF.z>0.){${/* 얼굴과 상체에는 0, 다리에는 옅게 */''}
vec2 p=vec2(gl_FragCoord.x/(uR.x*uR.z),1.-gl_FragCoord.y/(uR.y*uR.z));
float h=uF.w-uF.y,mid=uF.y+h*.30;
vec2 d=vec2((p.x-uF.x)/(uF.z*1.12),(p.y-mid)/(h*.42));
float m=S(.85,1.5,length(vec2(pow(abs(d.x),1.6),pow(abs(d.y),2.2))));
float lg=S(uF.z*.55,uF.z*1.0,abs(p.x-uF.x));
o*=m*mix(mix(.30,1.,lg),1.,S(uF.w,uF.w+.03,p.y));
}
o.rgb=min(o.rgb,vec3(o.a));
}`;

// ─────────────────────────────── 날씨별 값

interface Layer { k: number; n: number; A: V4; B: V4; C: V4; H: V4 }
interface Recipe {
  wind: number; gust: number;
  F: V4; G: V4; C: V4; X: V4; S: V4;
  shimmer: number; ripple: number; breath: number; flash: number;
  back: Layer[]; front: Layer[];
}

const Z4: V4 = [0, 0, 0, 0];
const layer = (k: number, n: number, A: V4, B: V4, C: V4, H: V4 = Z4): Layer => ({ k, n: Math.round(n), A, B, C, H });

function recipe(kind: StageWeatherKind, lv: 0 | 1 | 2, dark: boolean): Recipe {
  const p = (x: number, y: number, z: number): number => (lv === 0 ? x : lv === 1 ? y : z);
  const d = (night: number, day: number): number => (dark ? night : day);
  const r: Recipe = {
    wind: 0.03, gust: 0.35, F: Z4, G: Z4, C: [0.8, 0.85, 0.92, 0.5], X: Z4, S: Z4,
    shimmer: 0, ripple: 0, breath: 0, flash: 0, back: [], front: [],
  };
  const sun = !dark;
  const rain = (n: number, fall: number, al: number, near: number): void => {
    r.back.push(
      layer(0, n, [1.1, 6, 0.0011, al], [fall, 1, 0.066, 0], [0, 0, 1, 11]),
      layer(4, n * 0.34, [0.84, 4.5, 0.019, al * 1.1], [1.9, 0, 0, 0], [0, 0, 1, 12]),
    );
    r.front.push(layer(0, near * 1.6, [0.34, 0.62, 0.0011, al * 0.7], [fall, 1, 0.042, 0], [0, 0, 1, 13]));
  };
  const snow = (n: number, size: number, fall: number, al: number, sway: number, near: number): void => {
    r.back.push(layer(1, n, [0.95, 5.5, size, al], [fall, 1, 0.012, sway], [0, 0, 1.7, 21]));
    r.front.push(layer(1, near * 1.7, [0.24, 0.62, size * 1.6, al * 1], [fall, 1, 0.01, sway], [0, 0, 1.35, 22]));
  };
  /** 크고 흐린 빛망울 */
  const bokeh = (n: number): void => {
    r.back.push(layer(1, n * d(1.1, 0.7), [0.55, 1.7, 0.013, d(3.4, 3)], [0.02, 0.8, 0, 0.02], [0, 0, 7, 71], [0, 0, 0, 1]));
    r.front.push(layer(1, n * d(0.4, 0.2), [0.34, 0.55, 0.012, d(3.2, 1.4)], [0.02, 0.6, 0, 0.02], [0, 0, 7, 72], [0, 0, 0, 1]));
  };
  /** 소실점을 따라 좁아지는 빛줄기 */
  const trails = (n: number, al: number): void => {
    r.back.push(layer(6, n, [0.6, 6, 0.0115, al], [0, 1, 1.9, 0], [0.62, 1.5, 1, 61]));
  };
  const leaves = (n: number, near: number, h: number, seed = 31): void => {
    r.back.push(layer(3, n, [1, 2.1, 0.034, 1], [0, 0.85, 0, 0], [h, 1, 1.4, seed]));
    if (near) r.front.push(layer(3, near, [0.5, 0.7, 0.014, 0.9], [0, 0.85, 0, 0], [h * 0.5, 1.6, 1.1, 32]));
  };
  const motes = (n: number, al: number, h: number, tint: V4): void => {
    r.back.push(layer(2, n, [0.9, 4.5, 0.0011, al], [0, 1, 0.018, 0.012], [h, 1.5, 1.5, 41], tint));
  };

  switch (kind) {
    case 'clear':
      r.X = [0, d(0.34, 0.55) * p(0.7, 1, 1.35), 0, 1];
      r.C = [1, 1, 1, 0.4];
      bokeh(p(4, 7, 11));
      break;
    case 'cloud':
      r.wind = p(0.16, 0.2, 0.26);
      r.G = [0.30, 0.34, 0.40, p(0.06, 0.12, 0.18)];
      r.X = [p(0.34, 0.52, 0.70) * d(1, 0.9), 0, 0, 1];
      r.C = [0.8, 0.85, 0.92, 0.6];
      r.F = [p(0.06, 0.1, 0.15), 0, 0, 0.8];
      break;
    case 'fog':
      r.wind = 0.07;
      r.C = [0.78, 0.83, 0.88, 1.15];
      r.F = [p(0.45, 0.72, 0.95) * d(1, 1.1), p(0.16, 0.30, 0.46), 0, 0.9];
      bokeh(p(8, 12, 16));
      if (sun) r.X = [0, 0.35, 0, 1];
      break;
    case 'thunder':
      r.flash = 1;
    // 비와 같은 바탕
    case 'rain': {
      const t = kind === 'thunder' ? 1.2 : 1;
      r.wind = p(0.10, 0.20, 0.42) * t;
      r.G = [0.13, 0.17, 0.23, p(0.10, 0.18, 0.28) * d(0.9, 1.7) * t];
      r.C = [0.66, 0.74, 0.84, 0.95];
      r.F = [p(0.10, 0.20, 0.36), p(0.02, 0.05, 0.14), 0, 0.5];
      r.S = [p(0.5, 0.8, 1) * 1, 0, 0, 0];
      r.ripple = p(0.4, 0.7, 1);
      if (sun) r.X = [0, 0.3, 0, 1];
      rain(p(190, 560, 1050) * t, p(1.7, 2.1, 2.6), p(0.50, 0.60, 0.68) * 1, p(4, 10, 18));
      bokeh(p(5, 9, 13));
      break;
    }
    case 'typhoon':
      r.wind = p(0.95, 1.3, 1.8); r.gust = 0.5;
      r.G = [0.15, 0.19, 0.24, p(0.20, 0.28, 0.36)];
      r.C = [0.66, 0.73, 0.81, 0.85];
      r.F = [p(0.2, 0.3, 0.42), p(0.05, 0.08, 0.12), p(0.4, 0.6, 0.85), 0.9];
      r.X = [0, 0, 0, 0.5];
      r.S = [p(0.7, 0.9, 1), 0, 0, 0]; r.ripple = 1.4;
      rain(p(320, 560, 900), 2.4, p(0.5, 0.58, 0.66) * 1, p(6, 11, 17));
      trails(p(12, 20, 32), p(0.45, 0.6, 0.75));
      leaves(p(3, 4, 6), p(0, 1, 2), 0.7, 34);
      break;
    case 'sleet':
      r.wind = p(0.10, 0.17, 0.30);
      r.G = [0.24, 0.29, 0.36, p(0.08, 0.14, 0.21) * d(0.9, 1.3)];
      r.C = [0.78, 0.84, 0.92, 0.95];
      r.F = [p(0.10, 0.18, 0.30), p(0.02, 0.05, 0.10), 0, 0.55];
      r.S = [p(0.4, 0.62, 0.8), p(0.20, 0.34, 0.50), 0, 0]; r.ripple = 0.4;
      rain(p(80, 180, 340), 2.0, p(0.42, 0.5, 0.56), p(1, 4, 7));
      snow(p(80, 180, 340), 0.0034, 0.48, p(0.7, 0.8, 0.88), 0.006, p(2, 4, 7));
      bokeh(p(5, 8, 12));
      break;
    case 'snow':
      r.wind = p(0.05, 0.09, 0.20);
      r.G = dark ? [0.30, 0.38, 0.50, p(0.05, 0.08, 0.12)] : [0.40, 0.45, 0.53, p(0.10, 0.15, 0.20)];
      r.C = [0.86, 0.91, 0.98, 0.95];
      r.F = [p(0.10, 0.20, 0.40), p(0.02, 0.05, 0.12), 0, 0.5];
      r.S = [0, p(0.18, 0.52, 0.95), 0, 0];
      snow(p(150, 420, 1000), p(0.0036, 0.0042, 0.0048) * 1.2, p(0.13, 0.16, 0.22), p(0.8, 0.88, 0.94), 0.016, p(4, 9, 16));
      bokeh(p(7, 12, 18));
      if (sun) r.X = [0, 0.3, 0, 1];
      break;
    case 'wind':
      r.wind = p(0.45, 0.78, 1.2); r.gust = 0.55;
      r.C = [0.74, 0.71, 0.66, 0.7];
      r.F = [p(0.05, 0.09, 0.14), 0, p(0.55, 0.85, 1.1), 0.9];
      r.X = [0, sun ? 0.35 : 0, 0, p(0.16, 0.24, 0.34)];
      motes(p(150, 320, 620), p(0.6, 0.75, 0.9), 0.9, [0.84, 0.76, 0.64, 0.5]);
      trails(p(12, 22, 36), p(0.5, 0.7, 0.9));
      leaves(p(4, 6, 8), p(1, 1, 2), 1.0);
      break;
    case 'cold':
      r.wind = p(0.10, 0.14, 0.20); r.gust = 0.4;
      r.G = dark ? [0.16, 0.32, 0.58, p(0.10, 0.16, 0.23)] : [0.42, 0.58, 0.80, p(0.12, 0.20, 0.28)];
      r.C = [0.82, 0.90, 1.0, 0.85];
      r.F = [p(0.06, 0.11, 0.18), 0, p(0.16, 0.30, 0.46), 0.85];
      r.X = [0, sun ? 0.4 : 0, 0, 0.09];
      r.S = [0, 0, 0, p(0.42, 0.80, 1.12) * 1];
      r.breath = p(0.40, 0.52, 0.62);
      bokeh(p(7, 11, 16));
      r.back.push(layer(5, p(110, 240, 480), [0.85, 3.6, 0.0014, p(0.75, 0.9, 1) * 1], [0.012, 1, 10, 0], [1.1, 1, 1.4, 51]));
      r.front.push(layer(5, p(4, 7, 12), [0.45, 0.75, 0.0011, 0.9], [0.012, 1, 12, 0], [1.0, 1, 0.9, 52]));
      break;
    case 'heat':
      r.wind = 0.03;
      r.C = [1.0, 0.88, 0.70, 0.7];
      r.X = [0, sun ? 0.5 : 0, p(0.30, 0.48, 0.68) * 1.3, 1];
      r.shimmer = p(0.5, 0.85, 1.3);
      bokeh(p(3, 6, 9));
      break;
    case 'dust':
      r.wind = p(0.22, 0.32, 0.48); r.gust = 0.4;
      r.C = [0.78, 0.62, 0.40, 0.8];
      r.G = [0.60, 0.44, 0.24, p(0.04, 0.08, 0.13)];
      r.F = [p(0.42, 0.68, 0.92), p(0.06, 0.12, 0.2), p(0.3, 0.5, 0.7), 0.7];
      r.X = [0, 0, 0, 0.3];
      motes(p(220, 440, 820), p(0.6, 0.75, 0.9), 1.1, [0.90, 0.70, 0.42, 0.85]);
      bokeh(p(4, 7, 10));
      break;
  }
  // 낮은 해가, 밤의 눈은 불빛이 바닥에서 반짝인다
  if (sun || kind === 'snow') r.back.push(layer(5, p(70, 120, 200), [0.8, 3.2, 0.0016, 1], [0, 0, 7, 0], [0.03, 1, 1.2, 81]));
  return r;
}

// ─────────────────────────────── GL 도우미

interface Prog { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> }

function program(gl: GL, vs: string, fs: string): Prog {
  const p = gl.createProgram()!;
  for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const h = gl.createShader(t)!;
    gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(p, h); gl.deleteShader(h);
    if (!gl.getShaderParameter(h, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(h) ?? 'shader');
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
  const u: Prog['u'] = {};
  const n = (gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number) || 0;
  for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i)!; u[a.name] = gl.getUniformLocation(p, a.name); }
  gl.useProgram(p);
  const units: Record<string, number> = { uL: 0, uN: 1, uH: 2, uI: 3, uQ: 4 };
  for (const k in units) { if (u[k] && !(k === 'uH' && vs === PV)) gl.uniform1i(u[k]!, units[k]!); }
  return { p, u };
}

function texture(gl: GL, unit: number, wrap: number, mip: boolean): WebGLTexture {
  const t = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([90, 100, 116, 255]));
  return t;
}

function upload(gl: GL, unit: number, src: TexImageSource | null, mip: boolean): void {
  gl.activeTexture(gl.TEXTURE0 + unit);
  if (src) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([90, 100, 116, 255]));
  if (mip) gl.generateMipmap(gl.TEXTURE_2D);
}

/** 창에 끼는 성에: 네 구석에서 깃털처럼 자라는 가는 바늘을 한 번만 그린다. */
function drawFrost(w: number, h: number): HTMLCanvasElement {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d')!;
  let s = 7;
  const rnd = (): number => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  g.strokeStyle = '#fff'; g.lineCap = 'round';
  const feather = (x: number, y: number, a: number, len: number, bend: number, sub: boolean): void => {
    const step = sub ? 3.2 : 3; const n = Math.ceil(len / step);
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const u = i / n; const reach = len * (sub ? 0.20 : 0.13) * Math.sin(Math.PI * Math.min(1, u * 0.85 + 0.12));
      const px = x; const py = y;
      x += Math.cos(a) * step; y += Math.sin(a) * step; a += bend + (rnd() - 0.5) * 0.04;
      g.moveTo(px, py); g.lineTo(x, y);
      for (let d = -1; d < 2; d += 2) {
        const l = reach * (0.45 + rnd() * 0.75); const t = a + d * (0.72 + rnd() * 0.25);
        g.moveTo(x, y); g.lineTo(x + Math.cos(t) * l, y + Math.sin(t) * l);
      }
    }
    g.globalAlpha = sub ? 0.20 : 0.34; g.lineWidth = sub ? 0.55 : 0.8; g.stroke();
  };
  for (let c = 0; c < 4; c++) {
    g.setTransform(c & 1 ? -1 : 1, 0, 0, c & 2 ? -1 : 1, c & 1 ? w : 0, c & 2 ? h : 0);
    for (let i = 0; i < 26; i++) {
      const t = (i / 26) ** 1.4 * 0.36; const side = i & 1;
      const len = h * (0.22 - t * 0.42) * (0.5 + rnd() * 0.8);
      if (len < 14) continue;
      const x = side ? t * w * 1.1 : -2; const y = side ? -2 : t * h; const b = (rnd() - 0.5) * 0.022;
      const a = (side ? 0.95 : 0.62) + (rnd() - 0.5) * 1.0;
      feather(x, y, a, len, b, false);
      for (let k = 1; k < 5; k++) {
        const q = (k / 5) * len; const aa = a + b * (q / 3) * 0.5;
        feather(x + Math.cos(aa) * q, y + Math.sin(aa) * q, aa + (k & 1 ? 0.8 : -0.8) + (rnd() - 0.5) * 0.3, len * 0.42 * (1 - k / 7), -b, true);
      }
    }
  }
  return cv;
}

// ─────────────────────────────── 본체

export function createStageWeather(host: {
  back: HTMLCanvasElement;
  front: HTMLCanvasElement;
  /** 움직이는 동안 직전 프레임과의 간격(ms) */
  onFrame?: (deltaMs: number) => void;
  /** 그릴 수 있는지가 바뀔 때(컨텍스트 유실과 복구) */
  onAvailable?: (ok: boolean) => void;
}): StageWeather {
  const { back, front } = host;
  const opt: WebGLContextAttributes = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' };
  const gb = back.getContext('webgl2', opt);
  const gf = front.getContext('webgl2', opt);

  const st: StageWeatherState = {
    kind: 'clear', level: 1, dark: true, horizonY: 0.3, soleY: 0.87,
    figure: { x: 0.39, y: 0.18, w: 0.22, h: 0.7 }, light: null,
  };
  const mix = (): Recipe => {
    const r = recipe(st.kind, st.level, st.dark);
    if (st.dryFlash) r.flash = 1;
    if (st.dusty) { r.C = [0.74, 0.60, 0.42, r.C[3]]; r.G = [0.52, 0.39, 0.22, r.G[3] * 1.1]; }
    return r;
  };
  let rc = mix();
  let W = 1; let H = 1; let dpr = 1;
  let haze: Prog; let comp: Prog; let pb: Prog; let pf: Prog;
  let fbo: WebGLFramebuffer | null = null; let hw = 0; let hh = 0;
  let lightKey: unknown = null; let lightId = ''; let detailOn = false; let frostOn = false;
  let tainted = false; let lost = !gb || !gf; let dead = false; let prev = 0; let one = 0;
  let raf = 0; let running = false; let visible = true; let t0 = 0; let lastT = STILL_TIME;
  let draws = 0; let parts = 0; let odd = 0; let soft = false; let fade = 0;
  // 프레임마다 새로 만들지 않도록 값은 여기에 둔다
  let windD = 0; let windV = 0; let gust = 0; let flash = 0; let flashX = 0.3;
  let bx = 0; let by = 0; let br = 0; let ba = 0;

  const initBack = (): void => {
    const gl = gb!;
    gl.bindVertexArray(gl.createVertexArray());
    gl.disable(gl.DEPTH_TEST);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    texture(gl, 0, gl.CLAMP_TO_EDGE, true);
    const n = texture(gl, 1, gl.REPEAT, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, n, 0);
    const np = program(gl, QUAD, NOISE);
    gl.viewport(0, 0, 256, 256); gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE1); gl.generateMipmap(gl.TEXTURE_2D);
    gl.deleteProgram(np.p); gl.deleteFramebuffer(f);
    const ht = texture(gl, 2, gl.CLAMP_TO_EDGE, false);
    fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ht, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    texture(gl, 3, gl.CLAMP_TO_EDGE, true);
    texture(gl, 4, gl.CLAMP_TO_EDGE, false);
    haze = program(gl, QUAD, HAZE);
    comp = program(gl, QUAD, COMP);
    pb = program(gl, PV, PF);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    hw = hh = 0; frostOn = false;
  };
  const initFront = (): void => {
    const gl = gf!;
    gl.bindVertexArray(gl.createVertexArray());
    gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    texture(gl, 0, gl.CLAMP_TO_EDGE, true);
    pf = program(gl, PV, PF);
  };

  const still = (): boolean => !!st.reducedMotion || (st.quality ?? (soft ? 'still' : 'full')) === 'still';
  const lite = (): boolean => st.quality === 'lite';
  const floorTop = (): number => st.floorTop ?? st.horizonY + 0.04;

  /** 배경에서 보이는 부분만 아주 작게 그려 흐린 뒤 빛 지도로 올린다. */
  const syncLight = (): void => {
    if (lost) return;
    const L = st.light;
    const im = L?.image as (HTMLImageElement & HTMLCanvasElement) | undefined;
    const r = L?.rect;
    const id = L && r ? `${im?.currentSrc || ''}|${r.x}|${r.y}|${r.w}|${r.h}` : '';
    const heat = rc.shimmer > 0;
    if (lightKey === im && lightId === id && (!heat || detailOn)) return;
    lightKey = im; lightId = id; detailOn = heat; tainted = false;
    const cpu: CanvasRenderingContext2DSettings = { willReadFrequently: true }; // GPU에서 되읽느라 멈추지 않게
    let small: HTMLCanvasElement | null = null; let band: HTMLCanvasElement | null = null;
    if (L && r) {
      try {
        small = document.createElement('canvas'); small.width = LW; small.height = LH;
        const g = small.getContext('2d', cpu)!;
        g.imageSmoothingQuality = 'high';
        // 단계적으로 줄여야 가는 네온도 밝기가 남는다
        const mid = document.createElement('canvas'); mid.width = LW * 4; mid.height = LH * 4;
        const m = mid.getContext('2d', cpu)!; m.imageSmoothingQuality = 'high';
        m.drawImage(im!, r.x * mid.width, r.y * mid.height, r.w * mid.width, r.h * mid.height);
        g.drawImage(mid, 0, 0, LW, LH);
        blur(g); // 읽기가 막힌 그림이면 여기서 예외가 난다
        if (heat) {
          band = document.createElement('canvas'); band.width = 640; band.height = 256;
          const y0 = bandY(); const bh = BAND;
          const c = band.getContext('2d')!; c.imageSmoothingQuality = 'high';
          c.drawImage(im!, r.x * 640, ((r.y - y0) / bh) * 256, r.w * 640, (r.h / bh) * 256);
        }
      } catch { small = null; band = null; tainted = true; }
    }
    upload(gb!, 0, small, true); upload(gf!, 0, small, true);
    if (heat) upload(gb!, 4, band, false);
  };
  const BAND = 0.34;
  const bandY = (): number => floorTop() - 0.14;
  /** 한 픽셀씩 밀어 겹쳐 흐린다. 그림 읽기가 막혀 있으면 여기서 예외가 난다. */
  const blur = (g: CanvasRenderingContext2D): void => {
    for (let i = 0; i < 8; i++) {
      g.globalAlpha = i & 1 ? 0.33 : 0.25;
      g.drawImage(g.canvas, i & 2 ? 0 : i & 1 ? 1 : -1, i & 2 ? (i & 1 ? 1 : -1) : 0);
    }
    g.getImageData(0, 0, 1, 1);
  };

  const syncFrost = (): void => {
    if (lost || frostOn || rc.S[3] <= 0) return;
    frostOn = true;
    upload(gb!, 3, drawFrost(900, Math.max(64, Math.round(900 * (H / Math.max(1, W))))), true);
  };

  const resize = (): void => {
    const w = Math.max(1, back.clientWidth); const h = Math.max(1, back.clientHeight);
    const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
    dpr = Math.min(globalThis.devicePixelRatio || 1, lite() || soft ? 1 : st.dprCap ?? (phone ? 1.5 : 2));
    const cw = Math.round(w * dpr); const ch = Math.round(h * dpr);
    if (Math.abs(w / h - W / H) > 0.01) frostOn = false;
    W = w; H = h;
    for (const c of [back, front]) if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    if (lost) return;
    const k = lite() ? 3 : 2; const nw = Math.max(8, Math.round(w / k)); const nh = Math.max(8, Math.round(h / k));
    if (nw !== hw || nh !== hh) {
      hw = nw; hh = nh;
      gb!.activeTexture(gb!.TEXTURE2);
      gb!.texImage2D(gb!.TEXTURE_2D, 0, gb!.RGBA, hw, hh, 0, gb!.RGBA, gb!.UNSIGNED_BYTE, null);
    }
    syncFrost();
    if (!raf) later();
  };

  /** 돌풍이 섞인 바람. 사인 합이라 이동량을 식으로 바로 적분할 수 있다. */
  const wind = (t: number): void => {
    const V = rc.wind; const g = rc.gust;
    const s = Math.sin(t * 0.61 + 0.4) * 0.5 + Math.sin(t * 1.07 + 2.1) * 0.3 + Math.sin(t * 2.3 + 4.0) * 0.2;
    const I = (-Math.cos(t * 0.61 + 0.4) * 0.5) / 0.61 - (Math.cos(t * 1.07 + 2.1) * 0.3) / 1.07 - (Math.cos(t * 2.3 + 4.0) * 0.2) / 2.3;
    gust = 0.5 + 0.5 * s;
    windV = V * (1 + g * s);
    windD = (((V * (t + g * I)) % WRAP) + WRAP) % WRAP;
  };

  const common = (gl: GL, pr: Prog, t: number): void => {
    const u = pr.u;
    gl.useProgram(pr.p);
    gl.uniform4f(u.uV!, st.vanishX ?? 0.5, st.horizonY, st.soleY, st.figure ? st.figure.x + st.figure.w / 2 : -9);
    const fh = st.floorHalf ?? 3;
    gl.uniform2f(u.uW!, typeof fh === 'number' ? fh : fh[0], typeof fh === 'number' ? fh : fh[1]);
    gl.uniform4f(u.uT!, windD, t % WRAP, windV, gust);
    gl.uniform4f(u.uR!, W, H, dpr, 0);
    gl.uniform4f(u.uE!, st.dark ? 1 : 0, floorTop(), flash, flashX);
  };
  const v4 = (gl: GL, l: WebGLUniformLocation | null | undefined, v: V4): void => { if (l) gl.uniform4f(l, v[0], v[1], v[2], v[3]); };
  const particles = (gl: GL, pr: Prog, ls: readonly Layer[], t: number): void => {
    if (!ls.length) return;
    common(gl, pr, t);
    const f = st.figure; const u = pr.u;
    if (f) gl.uniform4f(u.uF!, f.x + f.w / 2, f.y, pr === pf ? f.w / 2 : 0, f.y + f.h);
    for (let i = 0; i < ls.length; i++) {
      const l = ls[i]!;
      gl.uniform1i(u.uK!, l.k); v4(gl, u.uA, l.A); v4(gl, u.uB, l.B); v4(gl, u.uC, l.C); v4(gl, u.uH, l.H);
      const n = lite() && l.n > 20 ? l.n >> 1 : l.n;
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      draws++; parts += n;
    }
  };

  function render(t: number, skipHaze = false): void {
    lastT = t;
    if (lost || dead) return;
    wind(t);
    flash = 0;
    if (rc.flash) { // 11초마다 한 번, 앞뒤 간격은 항상 8초 이상
      const slot = Math.floor(t / 11); const h = Math.abs(Math.sin(slot * 91.7 + 1.3)); const a = t - slot * 11 - 1 - h * 3;
      if (a > 0 && a < 3.2) { flash = (1 - Math.exp(-a * 9)) * Math.exp(-a * 1.7) * 1.25; flashX = 0.2 + 0.6 * Math.abs(Math.sin(slot * 37.1)); }
    }
    ba = 0;
    const f = st.figure;
    if (rc.breath && f) { // 4.8초마다 입 옆에서 나와 바람을 타고 흩어진다
      const a = (t + 3.3) % 4.8; const life = 3.1;
      if (a < life) {
        const q = a / life; const o = 1 - Math.exp(-a * 1.5);
        bx = f.x + f.w * 0.72 + o * 0.060 + windV * a * 0.25; by = f.y + f.h * 0.118 + o * 0.006 - a * 0.006;
        br = 0.020 + o * 0.040 + a * 0.010; ba = rc.breath * Math.min(1, a * 3.5) * (1 - q) * 3;
      }
    }
    draws = 0; parts = 0;
    const gl = gb!;
    gl.disable(gl.BLEND);
    if (!skipHaze) { // 안개는 천천히 변하므로 움직일 때는 두 번에 한 번만 다시 그린다
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, hw, hh);
    common(gl, haze, t);
    v4(gl, haze.u.uF, rc.F); v4(gl, haze.u.uG, rc.G); v4(gl, haze.u.uC, rc.C); v4(gl, haze.u.uX, rc.X);
    gl.uniform4f(haze.u.uP!, bx, by, br, ba);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); draws++;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.viewport(0, 0, back.width, back.height);
    common(gl, comp, t);
    v4(gl, comp.u.uS, rc.S);
    gl.uniform4f(comp.u.uM!, tainted || !st.light ? 0 : rc.shimmer, bandY(), BAND, rc.ripple);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    draws++;
    gl.enable(gl.BLEND);
    particles(gl, pb, rc.back, t);
    const g2 = gf!;
    g2.viewport(0, 0, front.width, front.height);
    g2.clearColor(0, 0, 0, 0); g2.clear(g2.COLOR_BUFFER_BIT);
    if (f) particles(g2, pf, rc.front, t);
  }

  const loop = (now: number): void => {
    raf = requestAnimationFrame(loop);
    if (prev) host.onFrame?.(now - prev);
    prev = now;
    render((now - t0) / 1000, !flash && (odd ^= 1) === 0);
  };
  /** 멈춰 있을 때의 한 장. 한꺼번에 들어온 변경을 모아 한 번만 그린다. */
  const later = (): void => {
    if (!one) one = requestAnimationFrame(() => { one = 0; if (!raf && W > 1) render(still() ? STILL_TIME : lastT); });
  };
  const pump = (): void => {
    const go = running && visible && !document.hidden && !lost && !dead && !still();
    if (go && !raf) { prev = 0; t0 = performance.now() - lastT * 1000; raf = requestAnimationFrame(loop); }
    else if (!go && raf) { cancelAnimationFrame(raf); raf = 0; }
    if (running && still()) later();
  };

  const onLost = (ev: Event): void => {
    ev.preventDefault(); lost = true; pump();
    back.style.visibility = front.style.visibility = 'hidden';
    host.onAvailable?.(false);
  };
  const onBack = (): void => {
    if (dead || gb!.isContextLost() || gf!.isContextLost()) return;
    lost = false; lightKey = null; lightId = ''; detailOn = false;
    initBack(); initFront(); syncLight(); resize();
    back.style.visibility = front.style.visibility = '';
    render(lastT); pump();
    host.onAvailable?.(true);
  };
  const io = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((es) => { visible = es[es.length - 1]!.isIntersecting; pump(); }) : null;

  if (!lost) {
    const info = gb!.getExtension('WEBGL_debug_renderer_info');
    soft = /swiftshader|llvmpipe|software|basic render/i.test(String(gb!.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gb!.RENDERER)));
    initBack(); initFront();
    for (const c of [back, front]) {
      c.addEventListener('webglcontextlost', onLost);
      c.addEventListener('webglcontextrestored', onBack);
    }
    io?.observe(back);
    document.addEventListener('visibilitychange', pump);
  }

  return {
    set(next) {
      if (dead) return;
      const id = (): string => `${st.kind}${st.level}${st.dryFlash}${st.dusty}${st.dark}`;
      const was = id();
      const sized = st.quality;
      Object.assign(st, next);
      const swap = (): void => {
        fade = 0;
        rc = mix();
        back.style.opacity = front.style.opacity = '';
        if (!lost) { syncLight(); syncFrost(); if (!raf) later(); }
      };
      if (sized !== st.quality && W > 1) resize();
      if (raf && was !== id()) { // 지금 날씨가 사라진 뒤 새 날씨가 나타난다
        back.style.transition = front.style.transition = `opacity ${FADE_MS}ms`;
        back.style.opacity = front.style.opacity = '0';
        clearTimeout(fade); fade = setTimeout(swap, FADE_MS) as unknown as number;
      } else if (!fade) swap();
      pump();
    },
    resize,
    render: (t) => render(t),
    start() { running = true; pump(); },
    stop() { running = false; pump(); },
    dispose() {
      if (dead) return;
      running = false; pump(); dead = true; clearTimeout(fade); cancelAnimationFrame(one);
      io?.disconnect(); document.removeEventListener('visibilitychange', pump);
      for (const c of [back, front]) {
        c.removeEventListener('webglcontextlost', onLost);
        c.removeEventListener('webglcontextrestored', onBack);
      }
      gb?.getExtension('WEBGL_lose_context')?.loseContext();
      gf?.getExtension('WEBGL_lose_context')?.loseContext();
    },
    stats: () => ({ drawCalls: draws, particles: parts, lost, tainted, still: still() }),
  };
}
