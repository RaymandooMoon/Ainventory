/* 123 balls with weight, in page pixels (y grows downwards). No drawing here, so it can be timed and tested alone. */
window.BEAD_PHYSICS=N=>{
const F=()=>new Float32Array(N),I=()=>new Uint8Array(N);
/* what a ball is doing */
const HID=0,AIR=1,DROP=2,KEEP=3,TUBE=4,PULL=5,FLOW=6;
const o={N,HID,AIR,DROP,KEEP,TUBE,PULL,FLOW,X:F(),Y:F(),Z:F(),VX:F(),VY:F(),VZ:F(),R:F(),RT:F(),S:I(),T:F(),C:F(),TF:F(),TX:F(),TY:F(),TZ:F(),UP:I(),
 g:1800,floor:1e9,wl:-1e9,wr:1e9,lx:0,tw:10,vt:800,pk:90,pc:12,hit:1,fv:520,fs:0,fw:10,box:null,ptr:null,gate:null,steps:0,pairs:0,ms:0};
const{X,Y,Z,VX,VY,VZ,R,RT,S,T,C,TF,TX,TY,TZ,UP}=o,ord=Array.from({length:N},(_,i)=>i),E=.52,sq=Math.sqrt,ab=Math.abs;
/* throw ball i so that it comes down on its place; lift is how far above the higher end it flies */
o.toss=(i,tx,ty,lift,v0)=>{TX[i]=tx;TY[i]=ty;S[i]=DROP;T[i]=0;C[i]=0;const g=o.g,up=Math.max(0,Y[i]-ty)+lift;VY[i]=lift>0?-sq(2*g*up):v0||0;
 TF[i]=Math.max(.05,(-VY[i]+sq(Math.max(0,VY[i]*VY[i]+2*g*(ty-Y[i]))))/g);VX[i]=(tx-X[i])/TF[i]};
o.keep=(i,x,y,r)=>{X[i]=TX[i]=x;Y[i]=TY[i]=y;Z[i]=VX[i]=VY[i]=VZ[i]=0;if(r)R[i]=RT[i]=r;S[i]=KEEP;C[i]=1};
const sub=h=>{const g=o.g*h,n=ord.length;let live=0;
 for(let i=0;i<N;i++){const s=S[i];if(!s)continue;T[i]+=h;R[i]+=(RT[i]-R[i])*Math.min(1,h*7);let sleep=false;
  if(s===AIR){VY[i]+=g*.6;VX[i]*=1-.25*h;VZ[i]-=Z[i]*3*h;live=1}
  else if(s===DROP){live=1;
   if(T[i]<TF[i]*.96&&C[i]===0){VY[i]+=g;const l=TF[i]-T[i];VX[i]+=((TX[i]-X[i])/Math.max(l,.09)-VX[i])*Math.min(1,7*h);VZ[i]-=(Z[i]*30+VZ[i]*9)*h}
   else{C[i]=Math.min(1,C[i]+h/.5);const k=90+430*C[i],c=2*(.2+.16*C[i])*sq(k);VX[i]+=((TX[i]-X[i])*k-VX[i]*c)*h;VY[i]+=((TY[i]-Y[i])*k-VY[i]*c)*h+g*(1-C[i]);VZ[i]-=(Z[i]*160+VZ[i]*22)*h;if(C[i]>=1){S[i]=KEEP;T[i]=0}}}
  else if(s===KEEP){const dx=TX[i]-X[i],dy=TY[i]-Y[i];if(ab(dx)+ab(dy)+ab(Z[i])<.12&&ab(VX[i])+ab(VY[i])+ab(VZ[i])<5){X[i]=TX[i];Y[i]=TY[i];VX[i]=VY[i]=VZ[i]=Z[i]=0;sleep=true}
   else{live=1;VX[i]+=(dx*520-VX[i]*14)*h;VY[i]+=(dy*520-VY[i]*14)*h;
    /* one that is wedged in the wrong place climbs over its neighbours */
    const far=dx*dx+dy*dy>R[i]*R[i]*.5;if(!far)T[i]=0;const zt=far&&T[i]>.35?R[i]*2.6:0;VZ[i]+=((zt-Z[i])*300-VZ[i]*26)*h}}
  else if(s===TUBE){live=1;const d=UP[i]?-1:1,w=Math.sin(T[i]*9+i*2.4)*o.tw*.6;VY[i]+=d*2400*h;if(VY[i]*d>o.vt)VY[i]+=(d*o.vt-VY[i])*Math.min(1,8*h);VX[i]+=((o.lx+w-X[i])*240-VX[i]*20)*h;VZ[i]+=((R[i]*3-Z[i])*120-VZ[i]*20)*h;if((Y[i]-TY[i])*d>=0)o.gate&&o.gate(i)}
  else if(s===PULL){live=1;const a=Math.min(1,T[i]/.7),k=o.pk*(.12+.88*a);VX[i]+=((TX[i]-X[i])*k-VX[i]*o.pc)*h;VY[i]+=((TY[i]-Y[i])*k-VY[i]*o.pc)*h;VZ[i]+=((TZ[i]-Z[i])*k-VZ[i]*o.pc)*h}
  else if(s===FLOW){live=1;const v=o.fv*(.75+.5*((i*.618)%1))+o.fs,w=Math.sin(T[i]*2.3+i*1.9)*o.fw;VY[i]+=(v-VY[i])*Math.min(1,6*h);VX[i]+=((TX[i]+w-X[i])*60-VX[i]*10)*h;VZ[i]+=((R[i]*1.5-Z[i])*80-VZ[i]*14)*h}
  if(!sleep){const v=sq(VX[i]*VX[i]+VY[i]*VY[i]),m=2600;if(v>m){VX[i]*=m/v;VY[i]*=m/v}X[i]+=VX[i]*h;Y[i]+=VY[i]*h;Z[i]+=VZ[i]*h}
  const p=o.ptr;if(p&&s!==HID&&s!==PULL||p&&s===PULL&&o.hit){const dx=X[i]-p[0],dy=Y[i]-p[1],l=sq(dx*dx+dy*dy)+.01;if(l<p[2]){live=1;const f=(1-l/p[2])*p[3]*h;VX[i]+=dx/l*f;VY[i]+=dy/l*f-f*.35;if(s===KEEP&&sleep){X[i]+=VX[i]*h;Y[i]+=VY[i]*h}}}
  /* floor and walls */
  if(s===DROP||s===KEEP){const f=o.floor-R[i];if(Y[i]>f&&TY[i]<=f+1){Y[i]=f;if(VY[i]>0)VY[i]=VY[i]>70?-VY[i]*E:0;VX[i]*=.985}
   if(C[i]>0||s===KEEP){const l=o.wl+R[i],r=o.wr-R[i];if(X[i]<l){X[i]=l;VX[i]=ab(VX[i])*E}else if(X[i]>r){X[i]=r;VX[i]=-ab(VX[i])*E}}
   if(o.box&&(C[i]>0||s===KEEP)){const b=o.box(i);if(b){if(X[i]<b[0]){X[i]=b[0];VX[i]=ab(VX[i])*.4}else if(X[i]>b[1]){X[i]=b[1];VX[i]=-ab(VX[i])*.4}if(Y[i]<b[2]){Y[i]=b[2];VY[i]=ab(VY[i])*.4}}}}
 }
 if(!live)return false;
 /* ball against ball: sort by height, look only at neighbours, trade speed along the line between them */
 if(o.hit){for(let a=1;a<n;a++){const v=ord[a],yv=Y[v];let b=a-1;while(b>=0&&Y[ord[b]]>yv){ord[b+1]=ord[b];b--}ord[b+1]=v}
  let rm=0;for(let i=0;i<N;i++)if(S[i]&&R[i]>rm)rm=R[i];
  for(let a=0;a<n;a++){const i=ord[a],s=S[i];if(!s)continue;const xi=X[i],lim=Y[i]+R[i]+rm;
   for(let b=a+1;b<n;b++){const j=ord[b];if(Y[j]>lim)break;const t=S[j];if(!t)continue;const dx=X[j]-X[i],D=(R[i]+R[j])*(s===KEEP&&t===KEEP?.895:.995)*o.hit;if(dx>D||dx<-D)continue;const dy=Y[j]-Y[i],dz=Z[j]-Z[i],q=dx*dx+dy*dy+dz*dz;o.pairs++;if(q>=D*D)continue;
    const l=sq(q)||.01,nx=q?dx/l:0,ny=q?dy/l:1,nz=q?dz/l:0,push=(D-l)*.38;X[i]-=nx*push;Y[i]-=ny*push;Z[i]-=nz*push;X[j]+=nx*push;Y[j]+=ny*push;Z[j]+=nz*push;
    const vn=(VX[j]-VX[i])*nx+(VY[j]-VY[i])*ny+(VZ[j]-VZ[i])*nz;if(vn<0){const e=vn<-60?E:0,m=-(1+e)*vn*.5;VX[i]-=nx*m;VY[i]-=ny*m;VZ[i]-=nz*m;VX[j]+=nx*m;VY[j]+=ny*m;VZ[j]+=nz*m}}}}
 return true};
/* a fixed step of about 1/180 s keeps fast balls from passing through each other at any frame rate */
o.step=dt=>{const n=Math.max(1,Math.min(20,Math.ceil(dt*180))),h=dt/n,t0=performance.now();let live=false;for(let k=0;k<n;k++)if(sub(h))live=true;else break;const t=performance.now()-t0;o.ms+=(t-o.ms)*.08;o.steps+=n;return live};
return o};
