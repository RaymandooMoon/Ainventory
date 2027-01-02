/* The same scene written twice: GLSL for WebGL2, WGSL for WebGPU. */
(()=>{
const E='2.20',Z='192.0';
const G={};
G.glslHead=`#version 300 es
precision highp float;precision highp int;precision highp sampler2DArray;precision highp sampler2D;
`;
G.glslCommon=`
layout(std140) uniform Frame{vec4 size,look,place,form,gold,misc;vec4 N[9];vec4 pad[4];};
uniform sampler2DArray T;uniform sampler2D S;
/* pad[2]: seen from above by x, swung in its own plane by z */mat3 sway(){float cy=cos(look.y),sy=sin(look.y),cx=cos(look.x),sx=sin(look.x),ct=cos(pad[2].x),st=sin(pad[2].x),cr=cos(pad[2].z),sr=sin(pad[2].z);return mat3(1.,0.,0.,0.,ct,st,0.,-st,ct)*mat3(cy,0.,-sy,0.,1.,0.,sy,0.,cy)*mat3(1.,0.,0.,0.,cx,sx,0.,-sx,cx)*mat3(cr,sr,0.,-sr,cr,0.,0.,0.,1.);}
float box(vec2 p,vec2 c,vec2 h,float s){vec2 d=abs(p-c)-h;return 1.-smoothstep(-s,s,max(d.x,d.y));}
vec3 env(vec3 d){float y=d.y;float sky=mix(1.,.42,pow(max(y,0.),.6)),gr=mix(.10,.92,pow(max(-y,0.),.55));float c=mix(gr,sky,smoothstep(-.05,.05,y));
 vec2 a=vec2(atan(d.x,d.z),asin(clamp(y,-1.,1.)));
 c+=1.7*box(a,vec2(-1.05,.6),vec2(.5,.4),.09);c+=.9*box(a,vec2(1.55,.3),vec2(.2,.7),.09);c+=1.2*box(a,vec2(.3,1.05),vec2(.7,.12),.08);
 c*=1.-.72*box(a,vec2(.72,.34),vec2(.13,.4),.09);c*=1.-.6*box(a,vec2(-2.1,.1),vec2(.35,.8),.12);
 return vec3(c)*mix(vec3(.95,.98,1.04),vec3(1.03,1.,.96),smoothstep(-.6,.8,y));}
vec3 silk(vec2 p){vec3 s=textureLod(S,vec2(p.x/size.x,1.-(p.y-pad[0].x)/pad[0].y),0.).rgb;return s*s;}
/* the room, coloured by the silk that hangs behind the page */
vec3 world(vec2 p,vec3 d){vec3 s=silk(p+d.xy*size.xx*vec2(.42,.34));float l=dot(s,vec3(.33));vec3 t=s/(l+.03);return env(d)*mix(vec3(1.),t,.62*smoothstep(.01,.14,l))+s*mix(.12,.55,size.z);}
vec3 tone(vec3 c){c*=.92;return clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);}
float grain(vec2 p){return(fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453)-.5)/255.;}
`+(window.THREAD_BALL?.glsl||'vec3 wind(vec3 p,float fine,out float lit){lit=1.;return p;}\n');
G.glslTri=`void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.-1.,0.,1.);}`;
G.glslMetal=`out vec4 O;
const float E=${E},Z=${Z};float bump,sunk=-.3;/* how deep a form that is not there lies; deeper for the shadow, which would show it */
float tx(vec2 p,float l){vec2 q=clamp(p,-E+.03,E-.03),o=p-q;return textureLod(T,vec3(q/E*.5+.5,l),0.).r+dot(o,o);}
/* tx() falls short of the true distance beyond the map's edge, which cut the wide shadow in a straight line: here the slope at the edge carries on */
float txo(vec2 p,float l){vec2 q=clamp(p,-E+.03,E-.03),o=p-q;float d=textureLod(T,vec3(q/E*.5+.5,l),0.).r,e=length(o);if(e>0.)d+=((d-textureLod(T,vec3((q-o/e*.08)/E*.5+.5,l),0.).r)/.08+.08)*e+e*e;return d;}
float bc(vec2 p,float l){vec2 q=clamp(p,-E+.05,E-.05),o=p-q,u=(q/E*.5+.5)*Z-.5,f=fract(u);u-=f;vec2 f2=f*f,f3=f2*f,w0=(1.-f)*(1.-f)*(1.-f)/6.,w1=(4.-6.*f2+3.*f3)/6.,w2=(1.+3.*f+3.*f2-3.*f3)/6.,w3=f3/6.,s0=w0+w1,s1=w2+w3,a=(u-1.+w1/s0+.5)/Z,b=(u+1.+w3/s1+.5)/Z;
 return s0.x*(s0.y*textureLod(T,vec3(a,l),0.).r+s1.y*textureLod(T,vec3(a.x,b.y,l),0.).r)+s1.x*(s0.y*textureLod(T,vec3(b.x,a.y,l),0.).r+s1.y*textureLod(T,vec3(b,l),0.).r)+dot(o,o);}
float sm(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float form1(float d2,vec3 p,float r,float reach){float f=smoothstep(0.,.9,reach-length(p.xy));return sqrt(max(d2+p.z*p.z,0.))-mix(sunk,r,f);}
float join(float da,float db,vec3 p){float m=place.w,br=misc.x;
 if(br>0.){float th=mix(form.z,-.09,smoothstep(.05,.95,br)),rb=misc.z*smoothstep(0.,.55,br);return sm(sqrt(max(da+p.z*p.z,0.))-th,sqrt(max(db+p.z*p.z,0.))-rb,mix(.07,.006,br));}
 float a=form1(da,p,form.z,mix(3.4,-.3,smoothstep(0.,.6,m)));if(m<=.001)return a;
 float b=form1(db,p,form.w,mix(-.3,3.4,smoothstep(.4,1.,m))),d=sm(a,b,.02+.42*bump);
 for(int i=0;i<9;i++)d=sm(d,length(p-N[i].xyz)-N[i].w,.02+.3*bump);return d;}
bool two(){return place.w>.001||misc.x>0.;}
float map(vec3 p){return join(tx(p.xy,form.x),two()?tx(p.xy,form.y):9.,p);}
float mapO(vec2 p){return join(txo(p,form.x),two()?txo(p,form.y):9.,vec3(p,0.));}
float mapS(vec3 p){return join(bc(p.xy,form.x),two()?bc(p.xy,form.y):9.,p);}
/* the ball rolls: pad[1] is an axis and an angle */vec3 rolled(vec3 v,float k){vec4 q=pad[1];float c=cos(q.w);return v*c+cross(q.xyz,v)*sin(q.w)*k+q.xyz*dot(q.xyz,v)*(1.-c);}
float hitG(vec3 o,vec3 d,out vec3 n){n=vec3(0.);vec3 q=o-gold.xyz;float b=dot(q,d)/dot(d,d);vec3 c=q-d*b;float h=gold.w*gold.w-dot(c,c);if(h<0.)return -1.;float t=-b-sqrt(h);n=normalize(q+d*t);return t;}
void main(){vec2 fc=gl_FragCoord.xy,v=(fc-place.xy)/place.z;float dk=size.z;vec3 ro=vec3(0.,0.,9.),rd=normalize(vec3(v,0.)-ro);mat3 rot=sway();
 vec3 o=ro*rot,d=rd*rot;bump=pow(max(sin(clamp(place.w,0.,1.)*3.14159),0.),.8);float al=0.;
 {sunk=-.75;vec2 w=v*1.13+vec2(-.34,.42);vec3 gs=rot*gold.xyz;/* as it is seen: its shadow stays with it wherever it is */float sh=1.-smoothstep(-.03,.5,length((v-gs.xy*(9./(9.-gs.z)))*1.13+vec2(-.34,.38))-gold.w);if(sh<1.)sh=max(sh,1.-smoothstep(-.05,.62,mapO(w)));float t=0.;if(sh>0.)t=1.-smoothstep(-.02,.2,mapO(v*1.03+vec2(-.1,.13)));al=(1.-pad[2].y)*mix(.30,.62,dk)*sh*(.75+.25*t)*(1.-.45*misc.x);sunk=-.3;}
 vec3 col=vec3(0.);float px=1./place.z,zb=mix(.3,1.2,min(1.,bump*2.)),t0=(zb-o.z)/d.z,t1=(-zb-o.z)/d.z,t=min(t0,t1),te=max(t0,t1),best=1e3,tb=t,h=1e3,cov=0.;bool hit=false;
 // z=0 ray point pm cancels sway+persp at z=0; |p.xy-pm.xy|<=zb*|d.xy/d.z| across |z|<=zb; +.45 morph N.z/reach, +.05 margin, +px*1.3 AA
 vec3 pm=o+d*(t+te)*.5;float md=zb*length(d.xy)/max(abs(d.z),.1)+(place.w>.001?.5:.05)+px*1.3;
 if(mapO(pm.xy)<md){for(int i=0;i<64;i++){h=map(o+d*t);if(h<best){best=h;tb=t;}if(h<.0012){hit=true;break;}t+=h*.8;if(t>te)break;}
  cov=hit?1.:1.-smoothstep(0.,px*1.3,best);if(!hit)t=tb;}vec3 gn;float tg=hitG(o,d,gn);
 if(cov>.003&&(tg<0.||t<tg)){vec3 p=o+d*t;vec2 e=vec2(.004,-.004);vec3 n=normalize(e.xyy*mapS(p+e.xyy)+e.yyx*mapS(p+e.yyx)+e.yxy*mapS(p+e.yxy)+e.xxx*mapS(p+e.xxx));
  vec3 r=reflect(d,n);float f=pow(1.-max(dot(-d,n),0.),5.);vec3 c=world(fc,rot*r)*mix(vec3(.86,.87,.9),vec3(1.),f);
  float ao=clamp(map(p+n*.16)/.16,0.,1.),so=clamp(map(p+r*.3)/.26,0.,1.);c*=mix(.45,1.,ao)*mix(.4,1.,so);
  vec3 m;float k=hitG(p,r,m);if(k>0.){vec3 r2=reflect(r,m);c=world(fc,rot*r2)*vec3(.98,.60,.17)*.9;}
  c=tone(c);c=mix(clamp((c-.5)*1.22+.46,0.,1.),c,dk);col=c*cov;al=mix(al,1.,cov);}
 if(tg>0.&&(!hit||tg<t)){vec3 g0=gn;float lit;gn=rolled(wind(rolled(g0,-1.),smoothstep(40.,90.,gold.w*place.z),lit),1.);vec3 p=o+d*tg,r=reflect(d,gn);float f=pow(1.-max(dot(-d,gn),0.),5.);vec3 c=world(fc,rot*r)*mix(vec3(.98,.60,.17),vec3(1.,.92,.78),f);c*=mix(.35,1.,clamp(map(p+r*.3)/.28,0.,1.))*lit*1.3;float ed=smoothstep(0.,.22,dot(-d,g0));col=mix(col,tone(c),ed);al=mix(al,1.,ed);}
 col+=grain(fc)*al;O=vec4(clamp(col,0.,al),al);}`;
const quad=`const vec2 Q[6]=vec2[6](vec2(-1.,-1.),vec2(1.,-1.),vec2(1.,1.),vec2(-1.,-1.),vec2(1.,1.),vec2(-1.,1.));
layout(std140) uniform Beads{vec4 B[246];};
`;
G.glslShadowV=quad+`out vec2 q;out float k;void main(){vec4 b=B[gl_InstanceID*2];vec4 m=B[gl_InstanceID*2+1];k=m.w-m.z;q=Q[gl_VertexID];vec2 p=b.xy+vec2(.32,-.46)*b.w+q*b.w*2.;gl_Position=vec4(p/size.xy*2.-1.,0.,1.);}`;
G.glslShadowF=`in vec2 q;in float k;out vec4 O;void main(){float l=length(q);float a=1.-smoothstep(.2,1.,l);O=vec4(0.,0.,0.,a*a*mix(.30,.5,size.z)*k*k);}`;
G.glslBeadV=quad+`flat out int id;out vec2 q;void main(){vec4 b=B[gl_InstanceID*2];id=gl_InstanceID;float k=(b.w+1.5)/b.w;q=Q[gl_VertexID]*k;gl_Position=vec4((b.xy+q*b.w)/size.xy*2.-1.,0.,1.);}`;
G.glslBeadF=quad.slice(quad.indexOf('layout'))+`flat in int id;in vec2 q;out vec4 O;
vec3 tint(float m){return m>1.5?vec3(1.,.64,.2):m>.5?vec3(.62,.7,.74):vec3(.88,.89,.92);}
int hitAll(vec3 o,vec3 d,int self,out float best){best=1e9;int id2=-1;for(int i=0;i<123;i++){vec4 s=B[i*2];vec3 a=o-s.xyz;float b=dot(a,d),h=b*b-dot(a,a)+s.w*s.w;if(i==self||b>0.||h<0.)continue;float t=-b-sqrt(h);if(t>0.&&t<best){best=t;id2=i;}}return id2;}
vec3 light(vec3 P,vec3 d,int self,int lv){vec3 thr=vec3(1.);for(int k=0;k<lv;k++){float t;int j=hitAll(P,d,self,t);if(j<0)break;vec3 c=B[j*2].xyz;P+=d*t;vec3 n=normalize(P-c);d=reflect(d,n);thr*=tint(B[j*2+1].x)*.94;self=j;}return thr*world(P.xy,d);}
void main(){vec4 b=B[id*2];float m=B[id*2+1].x,l=length(q),cov=clamp((1.-l)*b.w+.5,0.,1.);if(cov<=0.)discard;
 vec2 xy=q*min(1.,.999/max(l,1e-4));vec3 n=vec3(xy,sqrt(max(0.,1.-dot(xy,xy)))),P=b.xyz+n*b.w,d=vec3(0.,0.,-1.),r=reflect(d,n);int lv=int(size.w);float lit=1.;
 if(m>1.5){float a=b.x/max(b.w,.01),e=b.z/max(b.w,.01),ca=cos(a),sa=sin(a),ce=cos(e),se=sin(e);mat3 w=mat3(ca,-sa,0.,sa,ca,0.,0.,0.,1.)*mat3(1.,0.,0.,0.,ce,se,0.,-se,ce);n=w*wind(n*w,0.,lit);n.z=max(n.z,.02);r=reflect(d,n);}
 float ao=0.;if(lv>0)for(int i=0;i<123;i++){if(i==id)continue;vec4 s=B[i*2];vec3 a=s.xyz-P;float L=dot(a,a);if(L>s.w*s.w*16.)continue;ao+=max(0.,dot(n,a)/sqrt(L)+.15)*s.w*s.w/L;}ao=1./(1.+ao*.8);
 float f=pow(1.-n.z,5.);vec3 c=vec3(0.);
 if(m<.999||m>1.5){c=light(P,r,id,lv)*mix(tint(m),vec3(1.),f)*mix(.3,1.,ao)*lit*(m>1.5?1.35:1.);c=tone(c);if(m<.001)c=mix(clamp((c-.5)*1.22+.46,0.,1.),c,size.z);}
 if(m>.001&&m<1.5){vec3 a=refract(d,n,1./1.42);float ch=-2.*dot(a,n)*b.w;vec3 P2=P+a*ch,n2=-normalize(P2-b.xyz),e=refract(a,n2,1.42);if(dot(e,e)<.1)e=reflect(a,n2);
  vec2 at=P2.xy+e.xy/max(-e.z,.25)*b.w*5.;vec3 g=sqrt(silk(at))*mix(vec3(.93,.97,.96),vec3(.98,1.,1.),n.z);float fr=.04+.96*f;
  vec3 w=tone(light(P,r,id,min(lv,1)));vec3 rm=tone(env(normalize(vec3(-e.x,e.y,abs(e.z))))*vec3(.8,.95,.98));g=mix(g,rm,mix(.10,.44,size.z)*(.35+.65*(1.-n.z)));g=g*(1.-fr*.8)*mix(.6,1.,smoothstep(.05,.6,n.z))+w*(fr*.9+.1);
  g*=mix(vec3(.40,.43,.48),vec3(1.),size.z);g*=mix(mix(.55,1.,smoothstep(.0,.55,n.z)),1.,size.z);
  vec3 h=normalize(vec3(-.45,.62,.64));g+=vec3(1.)*smoothstep(.965,.992,dot(n,h))*.9+vec3(1.,.9,.75)*pow(max(0.,dot(normalize(vec3(.5,-.62,.6)),n)),9.)*.35;
  c=mix(c,clamp(g,0.,1.),clamp(m,0.,1.));}
 gl_FragDepth=clamp(.5-P.z/(size.x*4.),0.,1.);float g=B[id*2+1].y;c=mix(c,(c*.85+.2)*vec3(1.,.74,.3)+vec3(1.,.62,.15)*.5*pow(1.-n.z,1.6),max(g,0.)*.85);cov*=1.+.72*min(g,0.);vec2 lm=B[id*2+1].zw;c=lm.x+(lm.y-lm.x)*clamp(c,0.,1.);c+=grain(gl_FragCoord.xy);O=vec4(clamp(c,0.,1.)*cov,cov);}`;

G.wgslCommon=`
struct Frame{size:vec4f,look:vec4f,place:vec4f,form:vec4f,gold:vec4f,misc:vec4f,N:array<vec4f,9>,pad:array<vec4f,4>};
@group(0) @binding(0) var<uniform> F:Frame;
struct Bead{b:vec4f,m:vec4f};
@group(0) @binding(1) var<storage,read> B:array<Bead,123>;
@group(0) @binding(2) var T:texture_2d_array<f32>;
@group(0) @binding(3) var S:texture_2d<f32>;
@group(0) @binding(4) var sp:sampler;
fn sway()->mat3x3f{let cy=cos(F.look.y);let sy=sin(F.look.y);let cx=cos(F.look.x);let sx=sin(F.look.x);let ct=cos(F.pad[2].x);let st=sin(F.pad[2].x);let cr=cos(F.pad[2].z);let sr=sin(F.pad[2].z);return mat3x3f(1.,0.,0.,0.,ct,st,0.,-st,ct)*mat3x3f(cy,0.,-sy,0.,1.,0.,sy,0.,cy)*mat3x3f(1.,0.,0.,0.,cx,sx,0.,-sx,cx)*mat3x3f(cr,sr,0.,-sr,cr,0.,0.,0.,1.);}
fn box(p:vec2f,c:vec2f,h:vec2f,s:f32)->f32{let d=abs(p-c)-h;return 1.-smoothstep(-s,s,max(d.x,d.y));}
fn env(d:vec3f)->vec3f{let y=d.y;let sky=mix(1.,.42,pow(max(y,0.),.6));let gr=mix(.10,.92,pow(max(-y,0.),.55));var c=mix(gr,sky,smoothstep(-.05,.05,y));
 let a=vec2f(atan2(d.x,d.z),asin(clamp(y,-1.,1.)));
 c+=1.7*box(a,vec2f(-1.05,.6),vec2f(.5,.4),.09);c+=.9*box(a,vec2f(1.55,.3),vec2f(.2,.7),.09);c+=1.2*box(a,vec2f(.3,1.05),vec2f(.7,.12),.08);
 c*=1.-.72*box(a,vec2f(.72,.34),vec2f(.13,.4),.09);c*=1.-.6*box(a,vec2f(-2.1,.1),vec2f(.35,.8),.12);
 return vec3f(c)*mix(vec3f(.95,.98,1.04),vec3f(1.03,1.,.96),smoothstep(-.6,.8,y));}
fn silk(p:vec2f)->vec3f{let s=textureSampleLevel(S,sp,vec2f(p.x/F.size.x,1.-(p.y-F.pad[0].x)/F.pad[0].y),0.).rgb;return s*s;}
fn world(p:vec2f,d:vec3f)->vec3f{let s=silk(p+d.xy*F.size.xx*vec2f(.42,.34));let l=dot(s,vec3f(.33));let t=s/(l+.03);return env(d)*mix(vec3f(1.),t,.62*smoothstep(.01,.14,l))+s*mix(.12,.55,F.size.z);}
fn tone(c0:vec3f)->vec3f{let c=c0*.92;return clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),vec3f(0.),vec3f(1.));}
fn grain(p:vec2f)->f32{return(fract(sin(dot(p,vec2f(12.9898,78.233)))*43758.5453)-.5)/255.;}
`+(window.THREAD_BALL?.wgsl||'fn wind(p:vec3f,fine:f32)->vec4f{return vec4f(p,1.);}\n');
G.wgslMetal=`
const E=${E}f;const Z=${Z}f;var<private> bump:f32;var<private> sunk:f32=-.3;
@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{let p=vec2f(f32((i<<1u)&2u),f32(i&2u));return vec4f(p*2.-1.,0.,1.);}
fn at(p:vec2f,l:f32)->f32{return textureSampleLevel(T,sp,p,i32(l+.5),0.).r;}
fn tx(p:vec2f,l:f32)->f32{let q=clamp(p,vec2f(-E+.03),vec2f(E-.03));let o=p-q;return at(q/E*.5+.5,l)+dot(o,o);}
fn txo(p:vec2f,l:f32)->f32{let q=clamp(p,vec2f(-E+.03),vec2f(E-.03));let o=p-q;var d=at(q/E*.5+.5,l);let e=length(o);if(e>0.){d+=((d-at((q-o/e*.08)/E*.5+.5,l))/.08+.08)*e+e*e;}return d;}
fn bc(p:vec2f,l:f32)->f32{let q=clamp(p,vec2f(-E+.05),vec2f(E-.05));let o=p-q;var u=(q/E*.5+.5)*Z-.5;let f=fract(u);u-=f;let f2=f*f;let f3=f2*f;let g=1.-f;let w0=g*g*g/6.;let w1=(4.-6.*f2+3.*f3)/6.;let w2=(1.+3.*f+3.*f2-3.*f3)/6.;let w3=f3/6.;let s0=w0+w1;let s1=w2+w3;let a=(u-1.+w1/s0+.5)/Z;let b=(u+1.+w3/s1+.5)/Z;
 return s0.x*(s0.y*at(a,l)+s1.y*at(vec2f(a.x,b.y),l))+s1.x*(s0.y*at(vec2f(b.x,a.y),l)+s1.y*at(b,l))+dot(o,o);}
fn sm(a:f32,b:f32,k:f32)->f32{let h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
fn form1(d2:f32,p:vec3f,r:f32,reach:f32)->f32{let f=smoothstep(0.,.9,reach-length(p.xy));return sqrt(max(d2+p.z*p.z,0.))-mix(sunk,r,f);}
fn join(da:f32,db:f32,p:vec3f)->f32{let m=F.place.w;let br=F.misc.x;
 if(br>0.){let th=mix(F.form.z,-.09,smoothstep(.05,.95,br));let rb=F.misc.z*smoothstep(0.,.55,br);return sm(sqrt(max(da+p.z*p.z,0.))-th,sqrt(max(db+p.z*p.z,0.))-rb,mix(.07,.006,br));}
 let a=form1(da,p,F.form.z,mix(3.4,-.3,smoothstep(0.,.6,m)));if(m<=.001){return a;}
 let b=form1(db,p,F.form.w,mix(-.3,3.4,smoothstep(.4,1.,m)));var d=sm(a,b,.02+.42*bump);
 for(var i=0;i<9;i++){let n=F.N[i];d=sm(d,length(p-n.xyz)-n.w,.02+.3*bump);}return d;}
fn two()->bool{return F.place.w>.001||F.misc.x>0.;}
fn map(p:vec3f)->f32{var b=9.;if(two()){b=tx(p.xy,F.form.y);}return join(tx(p.xy,F.form.x),b,p);}
fn mapO(p:vec2f)->f32{var b=9.;if(two()){b=txo(p,F.form.y);}return join(txo(p,F.form.x),b,vec3f(p,0.));}
fn mapS(p:vec3f)->f32{var b=9.;if(two()){b=bc(p.xy,F.form.y);}return join(bc(p.xy,F.form.x),b,p);}
fn rolled(v:vec3f,k:f32)->vec3f{let q=F.pad[1];let c=cos(q.w);return v*c+cross(q.xyz,v)*sin(q.w)*k+q.xyz*dot(q.xyz,v)*(1.-c);}
fn hitG(o:vec3f,d:vec3f)->vec4f{let q=o-F.gold.xyz;let b=dot(q,d)/dot(d,d);let c=q-d*b;let h=F.gold.w*F.gold.w-dot(c,c);if(h<0.){return vec4f(0.,0.,0.,-1.);}let t=-b-sqrt(h);return vec4f(normalize(q+d*t),t);}
@fragment fn fs(@builtin(position) fp:vec4f)->@location(0) vec4f{let fc=vec2f(fp.x,F.size.y-fp.y);let v=(fc-F.place.xy)/F.place.z;let dk=F.size.z;let ro=vec3f(0.,0.,9.);let rd=normalize(vec3f(v,0.)-ro);let rot=sway();
 let o=ro*rot;let d=rd*rot;bump=pow(max(sin(clamp(F.place.w,0.,1.)*3.14159),0.),.8);var al=0.;
 {sunk=-.75;let w=v*1.13+vec2f(-.34,.42);let gs=rot*F.gold.xyz;var sh=1.-smoothstep(-.03,.5,length((v-gs.xy*(9./(9.-gs.z)))*1.13+vec2f(-.34,.38))-F.gold.w);if(sh<1.){sh=max(sh,1.-smoothstep(-.05,.62,mapO(w)));}var sh2=0.;if(sh>0.){sh2=1.-smoothstep(-.02,.2,mapO(v*1.03+vec2f(-.1,.13)));}al=(1.-F.pad[2].y)*mix(.30,.62,dk)*sh*(.75+.25*sh2)*(1.-.45*F.misc.x);sunk=-.3;}
 var col=vec3f(0.);let px=1./F.place.z;let zb=mix(.3,1.2,min(1.,bump*2.));let t0=(zb-o.z)/d.z;let t1=(-zb-o.z)/d.z;var t=min(t0,t1);let te=max(t0,t1);var best=1e3;var tb=t;var hit=false;var cov=0.;
 // z=0 ray point pm cancels sway+persp at z=0; |p.xy-pm.xy|<=zb*|d.xy/d.z| across |z|<=zb; +.45 morph N.z/reach, +.05 margin, +px*1.3 AA
 let pm=o+d*(t+te)*.5;let md=zb*length(d.xy)/max(abs(d.z),.1)+select(.05,.5,F.place.w>.001)+px*1.3;
 if(mapO(pm.xy)<md){for(var i=0;i<64;i++){let h=map(o+d*t);if(h<best){best=h;tb=t;}if(h<.0012){hit=true;break;}t+=h*.8;if(t>te){break;}}
  cov=1.;if(!hit){cov=1.-smoothstep(0.,px*1.3,best);t=tb;}}let g=hitG(o,d);let gn=g.xyz;let tg=g.w;
 if(cov>.003&&(tg<0.||t<tg)){let p=o+d*t;let e=vec2f(.004,-.004);let n=normalize(e.xyy*mapS(p+e.xyy)+e.yyx*mapS(p+e.yyx)+e.yxy*mapS(p+e.yxy)+e.xxx*mapS(p+e.xxx));
  let r=reflect(d,n);let f=pow(1.-max(dot(-d,n),0.),5.);var c=world(fc,rot*r)*mix(vec3f(.86,.87,.9),vec3f(1.),f);
  let ao=clamp(map(p+n*.16)/.16,0.,1.);let so=clamp(map(p+r*.3)/.26,0.,1.);c*=mix(.45,1.,ao)*mix(.4,1.,so);
  let m=hitG(p,r);if(m.w>0.){c=world(fc,rot*reflect(r,m.xyz))*vec3f(.98,.60,.17)*.9;}
  c=tone(c);c=mix(clamp((c-.5)*1.22+.46,vec3f(0.),vec3f(1.)),c,dk);col=c*cov;al=mix(al,1.,cov);}
 if(tg>0.&&(!hit||tg<t)){let g0=gn;let wd=wind(rolled(g0,-1.),smoothstep(40.,90.,F.gold.w*F.place.z));let gb=rolled(wd.xyz,1.);let p=o+d*tg;let r=reflect(d,gb);let f=pow(1.-max(dot(-d,gb),0.),5.);var c=world(fc,rot*r)*mix(vec3f(.98,.60,.17),vec3f(1.,.92,.78),f);c*=mix(.35,1.,clamp(map(p+r*.3)/.28,0.,1.))*wd.w*1.3;let ed=smoothstep(0.,.22,dot(-d,g0));col=mix(col,tone(c),ed);al=mix(al,1.,ed);}
 col+=grain(fc)*al;return vec4f(clamp(col,vec3f(0.),vec3f(al)),al);}`;
G.wgslBeads=`
const Q=array<vec2f,6>(vec2f(-1.,-1.),vec2f(1.,-1.),vec2f(1.,1.),vec2f(-1.,-1.),vec2f(1.,1.),vec2f(-1.,1.));
struct V{@builtin(position) p:vec4f,@location(0) q:vec2f,@location(1) @interpolate(flat) id:i32};
@vertex fn vshadow(@builtin(vertex_index) i:u32,@builtin(instance_index) k:u32)->V{let b=B[k].b;var qs=Q;let q=qs[i];let p=b.xy+vec2f(.32,-.46)*b.w+q*b.w*2.;return V(vec4f(p/F.size.xy*2.-1.,0.,1.),q,i32(k));}
@fragment fn fshadow(v:V)->@location(0) vec4f{let a=1.-smoothstep(.2,1.,length(v.q));let m=B[v.id].m;let k=m.w-m.z;return vec4f(0.,0.,0.,a*a*mix(.30,.5,F.size.z)*k*k);}
@vertex fn vbead(@builtin(vertex_index) i:u32,@builtin(instance_index) k:u32)->V{let b=B[k].b;var qs=Q;let q=qs[i]*(b.w+1.5)/b.w;return V(vec4f((b.xy+q*b.w)/F.size.xy*2.-1.,0.,1.),q,i32(k));}
fn tint(m:f32)->vec3f{if(m>1.5){return vec3f(1.,.64,.2);}if(m>.5){return vec3f(.62,.7,.74);}return vec3f(.88,.89,.92);}
struct H{t:f32,id:i32};
fn hitAll(o:vec3f,d:vec3f,me:i32)->H{var r=H(1e9,-1);for(var i=0;i<123;i++){let s=B[i].b;let a=o-s.xyz;let b=dot(a,d);let h=b*b-dot(a,a)+s.w*s.w;if(i==me||b>0.||h<0.){continue;}let t=-b-sqrt(h);if(t>0.&&t<r.t){r=H(t,i);}}return r;}
fn light(P0:vec3f,d0:vec3f,s0:i32,lv:i32)->vec3f{var P=P0;var d=d0;var me=s0;var thr=vec3f(1.);for(var k=0;k<lv;k++){let h=hitAll(P,d,me);if(h.id<0){break;}let c=B[h.id].b.xyz;P+=d*h.t;d=reflect(d,normalize(P-c));thr*=tint(B[h.id].m.x)*.94;me=h.id;}return thr*world(P.xy,d);}
struct O{@location(0) c:vec4f,@builtin(frag_depth) z:f32};
@fragment fn fbead(v:V)->O{let q=v.q;let id=v.id;let b=B[id].b;let m=B[id].m.x;let l=length(q);var cov=clamp((1.-l)*b.w+.5,0.,1.);if(cov<=0.){discard;}
 let xy=q*min(1.,.999/max(l,1e-4));var n=vec3f(xy,sqrt(max(0.,1.-dot(xy,xy))));let P=b.xyz+n*b.w;let d=vec3f(0.,0.,-1.);var r=reflect(d,n);let lv=i32(F.size.w);var lit=1.;
 if(m>1.5){let a=b.x/max(b.w,.01);let e=b.z/max(b.w,.01);let ca=cos(a);let sa=sin(a);let ce=cos(e);let se=sin(e);let w=mat3x3f(ca,-sa,0.,sa,ca,0.,0.,0.,1.)*mat3x3f(1.,0.,0.,0.,ce,se,0.,-se,ce);let wd=wind(n*w,0.);lit=wd.w;n=w*wd.xyz;n.z=max(n.z,.02);r=reflect(d,n);}
 var ao=0.;if(lv>0){for(var i=0;i<123;i++){let s=B[i].b;let a=s.xyz-P;let L=dot(a,a);if(i==id||L>s.w*s.w*16.){continue;}ao+=max(0.,dot(n,a)/sqrt(L)+.15)*s.w*s.w/L;}}ao=1./(1.+ao*.8);
 let f=pow(1.-n.z,5.);var c=vec3f(0.);
 if(m<.999||m>1.5){c=tone(light(P,r,id,lv)*mix(tint(m),vec3f(1.),f)*mix(.3,1.,ao)*lit*select(1.,1.35,m>1.5));if(m<.001){c=mix(clamp((c-.5)*1.22+.46,vec3f(0.),vec3f(1.)),c,F.size.z);}}
 if(m>.001&&m<1.5){let a=refract(d,n,1./1.42);let P2=P+a*(-2.*dot(a,n)*b.w);let n2=-normalize(P2-b.xyz);var e=refract(a,n2,1.42);if(dot(e,e)<.1){e=reflect(a,n2);}
  let at=P2.xy+e.xy/max(-e.z,.25)*b.w*5.;var g=sqrt(silk(at))*mix(vec3f(.93,.97,.96),vec3f(.98,1.,1.),n.z);let fr=.04+.96*f;
  let w=tone(light(P,r,id,min(lv,1)));let rm=tone(env(normalize(vec3f(-e.x,e.y,abs(e.z))))*vec3f(.8,.95,.98));g=mix(g,rm,mix(.10,.44,F.size.z)*(.35+.65*(1.-n.z)));g=g*(1.-fr*.8)*mix(.6,1.,smoothstep(.05,.6,n.z))+w*(fr*.9+.1);
  g*=mix(vec3f(.40,.43,.48),vec3f(1.),F.size.z);g*=mix(mix(.55,1.,smoothstep(.0,.55,n.z)),1.,F.size.z);
  g+=vec3f(1.)*smoothstep(.965,.992,dot(n,normalize(vec3f(-.45,.62,.64))))*.9+vec3f(1.,.9,.75)*pow(max(0.,dot(normalize(vec3f(.5,-.62,.6)),n)),9.)*.35;
  c=mix(c,clamp(g,vec3f(0.),vec3f(1.)),clamp(m,0.,1.));}
 let gl=B[id].m.y;c=mix(c,(c*.85+.2)*vec3f(1.,.74,.3)+vec3f(1.,.62,.15)*.5*pow(1.-n.z,1.6),max(gl,0.)*.85);cov*=1.+.72*min(gl,0.);let lm=B[id].m.zw;c=vec3f(lm.x)+(lm.y-lm.x)*clamp(c,vec3f(0.),vec3f(1.));c+=grain(v.p.xy);return O(vec4f(clamp(c,vec3f(0.),vec3f(1.))*cov,cov),clamp(.5-P.z/(F.size.x*4.),0.,1.));}`;
window.METAL_SHADERS=G;
})();
