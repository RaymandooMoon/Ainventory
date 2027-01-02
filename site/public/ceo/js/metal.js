/* One scene of liquid metal, driven by the scroll. RM breaks into its beads, one for each month worked,
   the beads stack by year, run down the career line to the company of each month, and melt into the
   iNVTRY hanger. WebGPU where the browser has it, the same scene in WebGL2 elsewhere.
   ?gl=1 forces WebGL2. The canvas lies behind the text, never over it. */
(async()=>{
const $=s=>document.querySelector(s),root=document.documentElement,D=window.BEADS;
if(!D||STILL||matchMedia('(prefers-reduced-motion:reduce)').matches)return;
const N=D.rows.reduce((a,b)=>a+b),Z=192,EXT=2.2,LAY=8;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v)),mix=(a,b,t)=>a+(b-a)*t,sm=t=>{t=clamp(t,0,1);return t*t*(3-2*t)};
const dark=()=>root.dataset.theme!=='light',wide=()=>innerWidth>899;

/* ---- the six forms, as centre lines ---- */
const ln=(...p)=>{const o=[];for(let i=0;i<p.length;i+=2)o.push([p[i],p[i+1]]);return o};
const arc=(x,y,r,a,b,n=28)=>Array.from({length:n+1},(_,i)=>{const t=(a+(b-a)*i/n)*Math.PI/180;return[x+Math.cos(t)*r,y+Math.sin(t)*r]});
const bez=(a,b,c,d,e,f,g,h,n=16)=>Array.from({length:n+1},(_,i)=>{const t=i/n,u=1-t;return[u*u*u*a+3*u*u*t*c+3*u*t*t*e+t*t*t*g,u*u*u*b+3*u*u*t*d+3*u*t*t*f+t*t*t*h]});
const mx=p=>p.map(([x,y])=>[-x,y]),my=p=>p.map(([x,y])=>[x,-y]),turn=p=>p.map(([x,y])=>[-x,-y]);
const loopA=arc(0,0,1.2,168,28,40),br=[...bez(-.6,1.35,-1.2,1.35,-1.12,.95,-1.12,.6),...bez(-1.12,.6,-1.12,.2,-1.22,0,-1.62,0)];
const tip=[1.2*Math.cos(28*Math.PI/180),1.2*Math.sin(28*Math.PI/180)];
const F=[
 {r:.15,g:[1.86,-.73,0,.17],p:[[[-1.62,-.9],...arc(-1.44,.72,.18,180,90,10),...arc(-1.05,.43,.47,90,-90),[-1.62,-.04]],ln(-1.05,-.04,-.52,-.9),ln(-.02,-.9,-.02,.9),ln(-.02,.9,.7,-.2),ln(.7,-.2,1.42,.9),ln(1.42,.9,1.42,-.9)]},
 {r:.082,g:[.36,-1.02,.02,.15],p:[[...arc(-.8,1.2,.2,180,90,8),[.36,1.4],[1,.76],...arc(.8,-1.2,.2,0,-90,8),...arc(-.8,-1.2,.2,-90,-180,8),[-1,1.2]],[[.36,1.4],...arc(.48,.88,.12,180,270,8),[1,.76]],ln(-.6,.5,-.05,.5),ln(.3,.5,.6,.5),ln(-.6,.19,.05,.19),ln(.3,.19,.6,.19),ln(-.6,-.12,-.15,-.12),ln(.3,-.12,.6,-.12),ln(-.6,-.45,.6,-.45),ln(-.6,-.68,.6,-.68)]},
 {r:.14,g:[0,0,0,.27],p:[loopA,ln(tip[0]-.5,tip[1]+.02,tip[0]+.02,tip[1]-.06,tip[0]+.17,tip[1]+.46),turn(loopA),turn(ln(tip[0]-.5,tip[1]+.02,tip[0]+.02,tip[1]-.06,tip[0]+.17,tip[1]+.46))]},
 {r:.15,g:[0,0,0,.24],p:[br,my(br),mx(br),turn(br)]},
 {r:.14,g:[.24,.74,.03,.18],p:[arc(-.28,.32,1.02,0,360,64),ln(.45,-.41,1.4,-1.36),ln(-.74,.3,-.38,-.06,.24,.74)]},
 {r:.112,g:[0,-.3,0,.2],p:[[...arc(0,1.14,.31,185,-90,36),[0,.5]],[[0,.5],...bez(-1.3,-.3,-1.82,-.62,-1.68,-.82,-1.3,-.82),...mx(bez(-1.3,-.3,-1.82,-.62,-1.68,-.82,-1.3,-.82)).reverse(),[0,.5]]]}
];
const RP=.083,ZIG=.066;
/* 122 beads along the centre lines, in two staggered rows as wide as the stroke; the 123rd is the gold one */
const beadsOn=f=>{const L=f.p.map(p=>p.reduce((s,q,i)=>i?s+Math.hypot(q[0]-p[i-1][0],q[1]-p[i-1][1]):0,0)),T=L.reduce((a,b)=>a+b),w=L.map(l=>l/T*(N-1)),c=w.map(Math.floor);
 let left=N-1-c.reduce((a,b)=>a+b);w.map((v,i)=>[v-c[i],i]).sort((a,b)=>b[0]-a[0]).slice(0,left).forEach(([,i])=>c[i]++);const o=[];
 f.p.forEach((p,i)=>{for(let k=0;k<c[i];k++){let d=(k+.5)/c[i]*L[i];for(let j=1;j<p.length;j++){const l=Math.hypot(p[j][0]-p[j-1][0],p[j][1]-p[j-1][1]);if(d<=l||j===p.length-1){const t=l?Math.min(1,d/l):0,w=(k%2?1:-1)*ZIG/(l||1);o.push([mix(p[j-1][0],p[j][0],t)-(p[j][1]-p[j-1][1])*w,mix(p[j-1][1],p[j][1],t)+(p[j][0]-p[j-1][0])*w]);break}d-=l}}});
 o.push([f.g[0],f.g[1]]);o.count=c;return o};
/* squared distance to the centre lines (or to the beads), one grid each */
const field=(ps,K=.009)=>{const o=new Float32Array(Z*Z);for(let j=0;j<Z;j++)for(let i=0;i<Z;i++){const x=((i+.5)/Z*2-1)*EXT,y=((j+.5)/Z*2-1)*EXT,ds=[];let lo=1e9;
 for(const p of ps){let m=1e9;for(let k=1;k<p.length;k++){const ax=p[k-1][0],ay=p[k-1][1],bx=p[k][0]-ax,by=p[k][1]-ay,px=x-ax,py=y-ay,l=bx*bx+by*by,t=l?clamp((px*bx+py*by)/l,0,1):0,u=px-bx*t,v=py-by*t,d=u*u+v*v;if(d<m)m=d}ds.push(m);if(m<lo)lo=m}
 let s=0;for(const d of ds)s+=Math.exp(-(d-lo)/K);o[j*Z+i]=lo-K*Math.log(s)}return o};
const dots=pts=>{const o=new Float32Array(Z*Z);for(let j=0;j<Z;j++)for(let i=0;i<Z;i++){const x=((i+.5)/Z*2-1)*EXT,y=((j+.5)/Z*2-1)*EXT;let m=1e9;for(let k=0;k<N-1;k++){const u=x-pts[k][0],v=y-pts[k][1],d=u*u+v*v;if(d<m)m=d}o[j*Z+i]=m}return o};
const PT={0:beadsOn(F[0]),5:beadsOn(F[5])},PL={0:6,5:7};

/* ---- what the beads are: 19 glass (before graduation), the rest metal, the running month gold ---- */
const R=[],SPL=[...D.split.map(v=>v[1]),D.glass];{let k=0;D.rows.forEach((n,j)=>{for(let c=0;c<n;c++,k++)R.push({row:j,col:c,n})})}
/* and whose month each is: 0 to 4 the companies, 5 before graduation */
{let i=0;[5,0,1,2,3,4].forEach(g=>{for(let k=0;k<SPL[g];k++,i++){R[i].g=g;R[i].k=k}})}
const rnd=i=>{const s=Math.sin(i*127.1+31.7)*43758.5453;return s-Math.floor(s)};
const mat=i=>i<D.glass?1:i===N-1?2:0;
/* which letter bead becomes which month: the lowest letters fall first */
const order=Array.from({length:N-1},(_,i)=>i).sort((a,b)=>PT[0][a][1]-PT[0][b][1]+(rnd(a)-rnd(b))*.9);order.push(N-1);

/* the hanger's wire as one line, tip of the hook first: where a thread of beads comes to lie when it is fed in from the tip. HL is its length, HD the place of every bead on it. */
const HW=F[5].p.flat().filter((q,i,a)=>!i||Math.hypot(q[0]-a[i-1][0],q[1]-a[i-1][1])>1e-4),HA=HW.reduce((a,q,i)=>(a.push(i?a[i-1]+Math.hypot(q[0]-HW[i-1][0],q[1]-HW[i-1][1]):0),a),[]),HL=HA[HA.length-1];
const onWire=(d,w)=>{d=clamp(d,0,HL);let j=1;while(j<HA.length-1&&HA[j]<d)j++;const a=HW[j-1],b=HW[j],l=HA[j]-HA[j-1],t=(d-HA[j-1])/l;return[mix(a[0],b[0],t)-(b[1]-a[1])*w*ZIG/l,mix(a[1],b[1],t)+(b[0]-a[0])*w*ZIG/l]};
/* k-th bead of PT[5]: its place on the wire, and on which of the two rows it lies */
const HD=[];{let base=0;for(const q of F[5].p){const L=q.reduce((a,v,i)=>i?a+Math.hypot(v[0]-q[i-1][0],v[1]-q[i-1][1]):0,0),n=PT[5].count[HD.parts=(HD.parts||0)];HD.parts++;for(let k=0;k<n;k++)HD.push([base+(k+.5)/n*L,k%2?1:-1]);base+=L}}
/* which bead takes which place: see thread() */
let hang=Array.from({length:N},(_,i)=>i);

/* ---- drawing: two back ends, one picture ---- */
let cv=$('#cv'),be=null,maxPx=4096;
/* the shaders are written for 123 beads; the page has one for each month up to now */
const src=Object.fromEntries(Object.entries(window.METAL_SHADERS).map(([k,v])=>[k,typeof v==='string'?v.replace(/\b123\b/g,N).replace(/\b246\b/g,N*2):v]));
const half=v=>{const f=new Float32Array(1),u=new Uint32Array(f.buffer);f[0]=v;const x=u[0],s=x>>>16&0x8000,e=(x>>>23&255)-112,m=x&0x7fffff;if(e<=0)return s|(e<-10?0:(m|0x800000)>>(14-e));if(e>=31)return s|0x7bff;return s|e<<10|m>>13};
const GPU=async late=>{
 if(/[?&]gl=1/.test(location.search)||!navigator.gpu)return null;
 const ad=await Promise.race([navigator.gpu.requestAdapter({powerPreference:'high-performance'}),new Promise(r=>setTimeout(r,2500))]);if(!ad||(ad.info?.isFallbackAdapter||ad.isFallbackAdapter)&&!/[?&]gpu=1/.test(location.search))return null;
 const dv=await ad.requestDevice();const fmt=navigator.gpu.getPreferredCanvasFormat();
 dv.pushErrorScope('validation');
 const mod=c=>dv.createShaderModule({code:src.wgslCommon+c}),mm=mod(src.wgslMetal),mb=mod(src.wgslBeads);
 const V=GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT;
 const lay=dv.createBindGroupLayout({entries:[{binding:0,visibility:V,buffer:{hasDynamicOffset:true,minBindingSize:304}},{binding:1,visibility:V,buffer:{type:'read-only-storage'}},{binding:2,visibility:V,texture:{viewDimension:'2d-array'}},{binding:3,visibility:V,texture:{}},{binding:4,visibility:V,sampler:{}}]});
 const pl=dv.createPipelineLayout({bindGroupLayouts:[lay]}),bl={color:{srcFactor:'one',dstFactor:'one-minus-src-alpha'},alpha:{srcFactor:'one',dstFactor:'one-minus-src-alpha'}};
 const pipe=(m,v,f,ds)=>dv.createRenderPipelineAsync({layout:pl,vertex:{module:m,entryPoint:v},fragment:{module:m,entryPoint:f,targets:[{format:fmt,blend:bl}]},primitive:{topology:'triangle-list'},depthStencil:{format:'depth24plus',depthWriteEnabled:ds,depthCompare:ds?'less-equal':'always'}});
 const[pm,ps,pb]=await Promise.all([pipe(mm,'vs','fs',false),pipe(mb,'vshadow','fshadow',false),pipe(mb,'vbead','fbead',true)]);
 const er=await dv.popErrorScope();if(er||late.on){dv.destroy();throw er||Error('too slow to start')}
 /* a picture that keeps failing goes to WebGL2, instead of staying empty */
 let bad=0;dv.onuncapturederror=e=>{console.info('WebGPU:',e.error.message);if(++bad>2)dv.destroy()};dv.lost.then(e=>console.info('WebGPU lost:',e.reason,e.message));
 const cx0=cv.getContext('webgpu');if(!cx0){dv.destroy();return null}const cx=cx0,cxs=new Set([cx0]),CV=()=>cv,own=()=>{if(!dt||dt.width!==cv.width||dt.height!==cv.height){dt?.destroy();dt=dv.createTexture({size:[cv.width,cv.height],format:'depth24plus',usage:X.RENDER_ATTACHMENT})}return dt};cx.configure({device:dv,format:fmt,alphaMode:'premultiplied'});maxPx=dv.limits.maxTextureDimension2D;
 const U=GPUBufferUsage,ST=512,ub=dv.createBuffer({size:ST*4,usage:U.UNIFORM|U.COPY_DST}),sb=dv.createBuffer({size:N*32,usage:U.STORAGE|U.COPY_DST});
 const X=GPUTextureUsage,ft=dv.createTexture({size:[Z,Z,LAY],format:'r16float',usage:X.TEXTURE_BINDING|X.COPY_DST});
 const st=dv.createTexture({size:[SW,SH],format:'rgba8unorm',usage:X.TEXTURE_BINDING|X.COPY_DST|X.RENDER_ATTACHMENT});
 const sp=dv.createSampler({magFilter:'linear',minFilter:'linear'});let dt=null,dropped=false;
 /* v=2: many small canvases, one depth picture for each size in use */
 const dep=new Map,depth=(w,h)=>{const k=w+'x'+h;let d=dep.get(k);if(!d){if(dep.size>2){dep.forEach(x=>x.destroy());dep.clear()}dep.set(k,d=dv.createTexture({size:[w,h],format:'depth24plus',usage:X.RENDER_ATTACHMENT}))}return d};
 const bg=dv.createBindGroup({layout:lay,entries:[{binding:0,resource:{buffer:ub,size:304}},{binding:1,resource:{buffer:sb}},{binding:2,resource:ft.createView({dimension:'2d-array'})},{binding:3,resource:st.createView()},{binding:4,resource:sp}]});
 return{name:'webgpu',lost:dv.lost,to(c){const x=c.getContext('webgpu');x.configure({device:dv,format:fmt,alphaMode:'premultiplied'});cxs.add(x);return{c,x}},drop(){if(dropped)return;dropped=true;cxs.forEach(x=>{try{x.unconfigure()}catch(e){}});cxs.clear();dt?.destroy();dt=null;dep.forEach(x=>x.destroy());dep.clear();ft.destroy();st.destroy();dv.destroy()},check:async()=>{dv.pushErrorScope('out-of-memory');dv.pushErrorScope('validation');try{frame(0)}finally{var er=dv.popErrorScope(),om=dv.popErrorScope();er.catch(()=>{});om.catch(()=>{})}await dv.queue.onSubmittedWorkDone();return!await er&&!await om},
  field(i,a){const h=new Uint16Array(Z*Z);for(let k=0;k<h.length;k++)h[k]=half(a[k]);dv.queue.writeTexture({texture:ft,origin:[0,0,i]},h,{bytesPerRow:Z*2},[Z,Z,1])},
  silk(c){try{dv.queue.copyExternalImageToTexture({source:c},{texture:st},[SW,SH])}catch(e){dv.queue.writeTexture({texture:st},s2.getImageData(0,0,SW,SH).data,{bytesPerRow:SW*4},[SW,SH])}},
  draw(fr,metals,beads,nb,top,bot,t){const cv=t?t.c:CV(),cx=t?t.x:cx0,dt=t?depth(cv.width,cv.height):own();
   fr.forEach((u,i)=>dv.queue.writeBuffer(ub,i*ST,u));if(nb)dv.queue.writeBuffer(sb,0,beads);
   const en=dv.createCommandEncoder(),ps0=en.beginRenderPass({colorAttachments:[{view:cx.getCurrentTexture().createView(),clearValue:[0,0,0,0],loadOp:'clear',storeOp:'store'}],depthStencilAttachment:{view:dt.createView(),depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'discard'}});
   if(nb&&bot>top){ps0.setScissorRect(0,top,cv.width,bot-top);ps0.setBindGroup(0,bg,[0]);ps0.setPipeline(ps);ps0.draw(6,nb);ps0.setPipeline(pb);ps0.draw(6,nb)}
   metals.forEach((m,i)=>{const[x,y,w,h]=m;ps0.setPipeline(pm);ps0.setBindGroup(0,bg,[(i+1)*ST]);ps0.setScissorRect(x,y,w,h);ps0.draw(3)});
   ps0.end();dv.queue.submit([en.finish()])}}};
const GL=()=>{
 const gl=cv.getContext('webgl2',{antialias:false,alpha:true,premultipliedAlpha:true,depth:true,powerPreference:'high-performance'});if(!gl)return null;
 const sh=(t,s)=>{const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);if(!gl.getShaderParameter(o,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(o));return o};
 const prog=(v,f)=>{const P=gl.createProgram();gl.attachShader(P,sh(gl.VERTEX_SHADER,src.glslHead+src.glslCommon+v));gl.attachShader(P,sh(gl.FRAGMENT_SHADER,src.glslHead+src.glslCommon+f));gl.linkProgram(P);if(!gl.getProgramParameter(P,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(P));
  gl.uniformBlockBinding(P,gl.getUniformBlockIndex(P,'Frame'),0);const b=gl.getUniformBlockIndex(P,'Beads');if(b!==gl.INVALID_INDEX)gl.uniformBlockBinding(P,b,1);gl.useProgram(P);const t=gl.getUniformLocation(P,'T'),k=gl.getUniformLocation(P,'S');if(t)gl.uniform1i(t,0);if(k)gl.uniform1i(k,1);return P};
 const pm=prog(src.glslTri,src.glslMetal),ps=prog(src.glslShadowV,src.glslShadowF),pb=prog(src.glslBeadV,src.glslBeadF);
 const buf=(n,i)=>{const b=gl.createBuffer();gl.bindBuffer(gl.UNIFORM_BUFFER,b);gl.bufferData(gl.UNIFORM_BUFFER,n,gl.DYNAMIC_DRAW);if(i>=0)gl.bindBufferBase(gl.UNIFORM_BUFFER,i,b);return b};
 const ub=[0,1,2,3].map(()=>buf(304,-1)),sb=buf(N*32,1);gl.bindVertexArray(gl.createVertexArray());
 const tex=(u,tg)=>{gl.activeTexture(gl.TEXTURE0+u);const t=gl.createTexture();gl.bindTexture(tg,t);for(const[k,v]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(tg,k,v);return t};
 tex(0,gl.TEXTURE_2D_ARRAY);gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.R16F,Z,Z,LAY);tex(1,gl.TEXTURE_2D);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,SW,SH,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
 gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.depthFunc(gl.LEQUAL);
 maxPx=Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),gl.getParameter(gl.MAX_TEXTURE_SIZE));
 return{name:'webgl2',to:c=>({c,x:c.getContext('2d')}),short:()=>gl.drawingBufferWidth<cv.width||gl.drawingBufferHeight<cv.height||gl.getError()!==0,lost:new Promise(r=>cv.addEventListener('webglcontextlost',r)),drop(){try{if(!gl.isContextLost())gl.getExtension('WEBGL_lose_context')?.loseContext()}catch(e){}},
  field(i,a){gl.activeTexture(gl.TEXTURE0);gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,i,Z,Z,1,gl.RED,gl.FLOAT,a)},
  silk(c){gl.activeTexture(gl.TEXTURE1);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,c)},
  draw(fr,metals,beads,nb,top,bot,t){const g=cv,w=t?t.c.width:g.width,h=t?t.c.height:g.height;if(t){if(g.width<w)g.width=w;if(g.height<h)g.height=h}/* v=2: drawn in the lower left corner of the one WebGL canvas, then copied */
   {const cv={width:w,height:h};gl.viewport(0,0,cv.width,cv.height);gl.disable(gl.SCISSOR_TEST);gl.depthMask(true);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
   fr.forEach((u,i)=>{gl.bindBuffer(gl.UNIFORM_BUFFER,ub[i]);gl.bufferSubData(gl.UNIFORM_BUFFER,0,u)});
   if(nb&&bot>top){gl.enable(gl.SCISSOR_TEST);gl.scissor(0,cv.height-bot,cv.width,bot-top);gl.bindBuffer(gl.UNIFORM_BUFFER,sb);gl.bufferSubData(gl.UNIFORM_BUFFER,0,beads);gl.bindBufferBase(gl.UNIFORM_BUFFER,0,ub[0]);gl.disable(gl.DEPTH_TEST);gl.useProgram(ps);gl.drawArraysInstanced(gl.TRIANGLES,0,6,nb);gl.enable(gl.DEPTH_TEST);gl.useProgram(pb);gl.drawArraysInstanced(gl.TRIANGLES,0,6,nb)}
   gl.disable(gl.DEPTH_TEST);gl.enable(gl.SCISSOR_TEST);
   metals.forEach((m,i)=>{const[x,y,w,h]=m;gl.useProgram(pm);gl.bindBufferBase(gl.UNIFORM_BUFFER,0,ub[i+1]);gl.scissor(x,cv.height-y-h,w,h);gl.drawArrays(gl.TRIANGLES,0,3)})}
   if(t){t.x.clearRect(0,0,w,h);t.x.drawImage(g,0,g.height-h,w,h,0,0,w,h)}}}};

/* ---- the silk behind, as a small picture the metal can reflect and the glass can bend ---- */
const SW=128,SH=192,sc=document.createElement('canvas');sc.width=SW;sc.height=SH;const s2=sc.getContext('2d',{alpha:false});let silkNew=false,silkLive=false,silkPaint=0,silkVer=0;
const WORLD=!!window.WORLD,WA=5.8e6,KQ=+(/[?&]k=([\d.]+)/.exec(location.search)||[])[1]||2;
/* phones, and ?3d=1&card=b&v=2 anywhere: the page-tall picture cut into a few short canvases that lie in the page, so the page scrolls them with the text.
   Only those at the window are kept and drawn, each at up to 2.5 pixels a CSS pixel; one that has left the window is laid where the reader is going. */
const V2=WORLD&&root.classList.contains('cb')&&!!window.BEADV2,KV=+(/[?&]k=([\d.]+)/.exec(location.search)||[])[1]||2.5;
const coarse=!!window.TOUCH||matchMedia('(pointer:coarse)').matches,maxA=coarse?1.6e6:5e6,QMAX=innerWidth>899?7:6,QS=V2?coarse?[1,1,1,.9,.8,.7,.6,.5]:[1,1,1,.9,.8,.8,.8,.8]:[1,1,1,.85,.72,.6,.5,.5],QKEY=V2?'ceo:qstepv2':WORLD?'ceo:qstep3d':'ceo:qstep',lvl0=innerWidth>899?2:1;
/* slower than this at the last step, the still pictures come back: 24 a second on phones */
const FLOOR=V2&&coarse?41.7:90;
let qStep=0;try{const v=+sessionStorage.getItem(QKEY);if(v>0&&v<=QMAX)qStep=v|0}catch(e){}
let copyMul=qStep>=1?2:1,capped=0,qMed=0,qLong=0;
const applyStep=(s,save=true)=>{const prev=qStep;qStep=clamp(s|0,0,QMAX);copyMul=qStep>=1?2:1;lvl=qStep>=7?0:qStep>=2?Math.max(0,lvl0-1):lvl0;q=QS[qStep];
 if(save)try{sessionStorage.setItem(QKEY,String(qStep))}catch(e){}
 window.__quality={step:qStep,median:qMed,long:qLong};
 if(qStep!==prev||!save&&qStep>0)window.dispatchEvent(new CustomEvent('ceo:quality',{detail:{step:qStep}}))};
const paint=(img,w,h)=>{const o=parseFloat(getComputedStyle($('.sitebg')).opacity)||.7,k=dark(),r=Math.max(innerWidth/w,innerHeight/h),dw=w*r/innerWidth*SW,dh=h*r/innerHeight*SH;s2.globalAlpha=1;s2.fillStyle=k?'#08080b':'#f6f3ec';s2.fillRect(0,0,SW,SH);s2.globalAlpha=o;s2.drawImage(img,(SW-dw)/2,(SH-dh)/2,dw,dh);silkNew=true};
let stillNo=0,silkAt=0;const still=()=>{const no=++stillNo,im=new Image(),u=getComputedStyle($('.sitebg')).backgroundImage.match(/url\("?([^")]+)/);if(!u)return;im.onload=()=>{if(!silkLive&&no===stillNo){paint(im,im.width,im.height);need=true}};im.src=u[1]};
window.__onSilk=c=>{const now=performance.now();silkAt=now;if(!silkLive||now-silkPaint>=(coarse?100:50)*copyMul){silkLive=true;silkPaint=now;paint(c,c.width,c.height)}};

/* ---- where everything is on the page ---- */
const slot=$('.slot'),bar=$('.bar'),pin=$('.pin'),stack=$('.stack'),marks=[...document.querySelectorAll('.stack li')],sl=[...document.querySelectorAll('[data-f]')],sheet=$('.both>.wrap'),trail=$('.trail>.wrap'),stops=[...document.querySelectorAll('.stop')],pre=$('.pre'),forge=$('.hang'),tray=$('.tray'),well=$('.well'),box=$('.gl'),mainEl=$('main');
let pc=document.createElement('canvas');pin.append(pc);const p2=V2?null:pc.getContext('2d');if(V2)cv.style.display='none';
/* v=2: the short canvases. j is the place of each down the page, e says it is empty; TS is their height, a multiple of 4 so that the cuts fall on whole pixels */
let TL=[],TS=0,pt=null,tc=null,vq=1,drawn=0;
/* One scene at a time. While a clothes scene is in the window and no bead or big metal moves there, the metal keeps its last picture (yields);
   while beads or the big metal are at work in the window, the clothes scenes wait (own). A canvas laid at a new place is always drawn. */
let yields=false,own=false,barKey='';
const others=()=>!!(window.__invA?.live?.()||window.__invB?.live?.()||window.__cloth?.live()),wake=()=>{window.__invA?.kick?.();window.__invB?.kick?.();window.__cloth?.kick()};
const lay=vh=>{const ts=Math.ceil(vh/12)*4,n=Math.ceil(vh/ts)+2,w=Math.round(W*K),h=ts*K;if(!pt)pt=be.to(pc);
 while(TL.length<n){const c=document.createElement('canvas');c.style.cssText='position:absolute;left:0;top:-9999px';box.append(c);TL.push(Object.assign(be.to(c),{j:-9}))}
 for(const t of TL){if(ts!==TS){t.j=-9;t.c.style.top='-9999px'}t.e=0;if(t.c.width!==w||t.c.height!==h){t.c.width=w;t.c.height=h}t.k='';/* new sizes clear the picture, and a new width moves the beads */t.c.style.width=W+'px';t.c.style.height=ts+'px'}TS=ts};
/* another back end needs new canvases: one canvas takes one kind of picture only */
const unlay=()=>{TL.forEach(t=>{t.c.width=0;t.c.height=0;t.c.remove()});TL=[];TS=0;if(pt){pc.width=0;pc.height=0;const n=pc.cloneNode();pc.replaceWith(n);pc=n;pt=null}};
let G=null,started=false,cl=false,act=null;/* cl: the closet is part of the show; act: how far it has come */
/* the tallest the window gets, so nothing jumps when a phone folds its address bar */
const tall=document.createElement('div');tall.style.cssText='position:fixed;left:0;top:0;width:0;height:100vh;height:100lvh;visibility:hidden;pointer-events:none';document.body.append(tall);
const VH=()=>Math.max(tall.offsetHeight||0,innerHeight);
/* the lines of text a bead can pass behind; also asked again when the table is moved sideways or the words change */
const veils=()=>{const y0=scrollY;G.veil=[];const g=document.createRange();for(const[q,k]of VSEL)if(LIM[k])for(const e of document.querySelectorAll(q)){const w=document.createTreeWalker(e,4);while(w.nextNode()){if(!w.currentNode.data.trim())continue;
 if(CNT){const p=w.currentNode.parentElement;if(p?.closest('.sr'))continue;if(p?.tagName==='B'&&p.closest('.cnt')){const c=p.getBoundingClientRect();if(c.width>=2){const v=[c.left,c.top+y0,c.right,c.bottom+y0,k];for(let j=Math.floor((v[1]-64)/64);j<=(v[3]+64)/64;j++)(G.veil[j]??=[]).push(v)}continue}}
 g.selectNodeContents(w.currentNode);
 for(const c of g.getClientRects()){if(c.width<2)continue;const v=[c.left,c.top+y0,c.right,c.bottom+y0,k];for(let j=Math.floor((v[1]-64)/64);j<=(v[3]+64)/64;j++)(G.veil[j]??=[]).push(v)}}}};
const measure=()=>{const y0=scrollY,h=slot.getBoundingClientRect(),c=stack.getBoundingClientRect(),d=c.width/D.rows[0],r=d/2,rows=D.rows.length;
 G={hx:h.left+h.width/2,hy:h.top+y0+h.height/2,hw:h.width,hh:h.height,u:Math.min(h.height*.235,h.width*.235),px:c.left+c.width/2,pb:c.bottom+y0,r,bh:bar.offsetHeight,ph:c.height,sec:sl.map(s=>[s.getBoundingClientRect().top+y0,+s.dataset.f])};{const m=mainEl.getBoundingClientRect();G.m0=m.top+y0;G.mh=m.height}
 G.slots=R.map(b=>{const off=b.n===D.rows[0]||b.n===D.rows[1]?0:(b.row%2?-.25:.25);return[G.px+(b.col-(b.n-1)/2+off)*d,G.pb-r-b.row*d*.8661]});
 const vh=VH();G.s0=8;G.s1=G.s0+vh*.075;G.s2=Math.max(G.pb-vh*(wide()?.62:.54),G.s1+vh*.3);
 /* the career line: rows of beads at each company */
 const big=wide(),nodes=stops.map(s=>s.querySelector('.node').getBoundingClientRect()),n0=nodes[0],dt=pre.querySelector('dt').getBoundingClientRect(),pr=pre.getBoundingClientRect(),e=big?19:11.6,per=big?8:3;
 G.lx=n0.left+n0.width/2;const w=well.getBoundingClientRect(),td=w.width/D.units;G.tb=w.bottom+y0;G.tt=tray.getBoundingClientRect().top+y0;G.wl=w.left;G.wr=w.right;G.td=td;
 G.side={};for(const s of['a','b'])G.side[s]=D.side[s].place.map(([u,row,col])=>[w.left+(u+.5+col+(row%2)*.5)*td,G.tb-td/2-row*td*.8661]);
 G.top=sheet.getBoundingClientRect().bottom+y0;G.end=trail.getBoundingClientRect().bottom+y0;G.hb=$('.ht').getBoundingClientRect().bottom+y0;G.tr=e/2;G.cr=big?7.4:5.4;
 G.t0=Math.max(G.top-vh,G.tb-G.bh);G.p0=Math.min(G.t0,G.tb-vh*.3);
 G.at=SPL.map((n,g)=>{const w=g===5,q=w?G.cr*2:e,c=w?10:per,ny=w?dt.top+y0+dt.height/2:nodes[g].top+y0+18,by=w?ny-14:big?Math.max(ny+24,stops[g].querySelector('.cnt').getBoundingClientRect().bottom+y0+4):ny+24,x0=w?big?dt.left+q/2:pr.right-q*(c+.5)+q/2:big?G.lx-36-q*(c+.5)+q/2:G.lx-q*(c+.5)/2+q/2,ty=w?big?dt.bottom+y0+q/2+3:ny-q*.43:by+4+(big?0:-1)+q/2,rows=Math.ceil(n/c);
  if(!w)stops[g].style.setProperty('--bh',Math.round(rows*q*.8661+16)+'px');
  return{ny,by,n,s:Array.from({length:n},(_,k)=>{const r=Math.floor(k/c);return[x0+(k%c)*q+(r%2)*q/2,ty+r*q*.8661]})}});
 const f=forge.getBoundingClientRect(),fy=f.top+y0;G.fu=Math.min(f.height*.31,f.width*.225);G.fx=f.left+f.width/2;G.fy=fy+f.height/2+G.fu*.31;G.fb=[Math.min(f.left,G.fx-G.fu*2.8),fy,Math.max(f.right,G.fx+G.fu*2.9),fy+f.height+(big?60:38)];
 /* where each part of the show starts; on a very tall window the page may end first */
 G.y2=Math.min(G.tb-vh*.84,G.t0-60);G.c0=Math.min(G.fy-vh*1.12,root.scrollHeight-vh*1.4);G.c1=Math.min(G.fy-vh*.6,root.scrollHeight-vh-30);/* from where to where the page winds the beads onto the hanger */
 G.cl=null;if(cl){const C=G.cl=window.__closet.plan(G,root.clientWidth,$('#invtry .wrap').getBoundingClientRect().top+y0);G.fb=[Math.min(G.fb[0],C.x0-C.u*.4),Math.min(G.fb[1],C.y0-C.u*.5),Math.max(G.fb[2],C.x1+C.u*.5),Math.max(G.fb[3],C.y1+30)];/* room for the ball too */
  C.g=hung(C,{y:0,z:0,sway:0,up:1},true).gold;const hy=C.my-C.rail+1.283*C.u;G.c0=Math.min(C.top-vh*.98,root.scrollHeight-vh*1.5);G.c1=Math.min(hy-vh*.42,C.my-C.rail-vh*.2,root.scrollHeight-vh-30);/* the ball lands when the floor is in the window, also in a low one */C.land=clamp((C.y1+14-vh-G.c0)/(G.c1-G.c0),.546,.68)}thread();
 G.s2=G.pb-vh*.6;veils();if(started)replace()};

/* the way to the hanger: down the career line, in a bow to the tip of the hook, then along the wire. The lowest beads of the page go first and end up furthest in. */
let BOW=[],bowL=0;
const thread=()=>{const u=G.fu,C=G.cl,tip=C?window.__closet.seen(C,C.cx-C.w,C.top):[G.fx+HW[0][0]*u,G.fy-HW[0][1]*u],A=[G.lx,G.end-40],d=Math.max(60,(tip[1]-A[1])*.62),b=[A,[A[0],A[1]+d],[tip[0],tip[1]+Math.min(150,u*1.5)],tip];BOW=[];bowL=0;
 for(let i=0;i<=40;i++){const t=i/40,q=1-t,x=b[0][0]*q*q*q+3*b[1][0]*q*q*t+3*b[2][0]*q*t*t+b[3][0]*t*t*t,y=b[0][1]*q*q*q+3*b[1][1]*q*q*t+3*b[2][1]*q*t*t+b[3][1]*t*t*t;if(i)bowL+=Math.hypot(x-BOW[i-1][0],y-BOW[i-1][1]);BOW.push([x,y,bowL])}
 const sy=i=>G.at[R[i].g].s[R[i].k][1],o=Array.from({length:N-1},(_,i)=>i).sort((a,b)=>sy(a)-sy(b)||a-b);hang=[];o.forEach((i,k)=>{hang[i]=k});hang[N-1]=N-1;if(C)edges(C)};
/* or the frame of the closet: one thread down its left side, along the floor, up the right side and back over the top to the middle; another beside it along the top from the left.
   Every bead has a place; the thread is pulled in as one piece. The gold ball comes last, along the top to the far corner. */
let CB=[],CR=0,CL=0;
const edges=C=>{const w=C.w,h=C.floor-C.top,n=N-1,l1=2*h+3*w,n1=Math.round(n*l1/(l1+w)),n2=n-n1;CL=l1;CR=Math.min(RP*C.u,(l1+w)/n*.56);CB=[];
 for(let k=0;k<n1;k++)CB.push([0,(k+.5)/n1*l1]);for(let k=0;k<n2;k++)CB.push([1,(k+.5)/n2*w]);CB.sort((a,b)=>a[1]-b[1])};
const edge=(C,t,d)=>{const w=C.w,h=C.floor-C.top,x0=C.cx-w;if(t)return[x0+Math.min(d,2*w),C.top];
 return d<h?[x0,C.top+d]:d<h+2*w?[x0+d-h,C.floor]:d<2*h+2*w?[C.cx+w,C.floor-(d-h-2*w)]:[C.cx+w-(d-2*h-2*w),C.top]};
const laid=(i,A)=>{const C=G.cl,K=window.__closet,a=G.at[R[i].g].s[R[i].k],r0=R[i].g===5?G.cr:G.tr,gold=i===N-1,[t,d]=gold?[1,2*C.w]:CB[hang[i]],q=gold?A.top:A.q,F=gold&&A.fall?K.ball(C,A):null,R0=F?F[2]:gold?.27*C.u:CR,s=d+(q-1)*(CL+bowL*.9);let p;
 if(s>=0&&gold){/* on the top edge, then over the corner: closet.js */if(F)p=[F[0],F[1],0,R0];else{const[x]=edge(C,1,s),q=K.seen(C,x,C.top-(R0+C.bar)*sm(s/40));p=[q[0],q[1],0,R0*q[2]]}}
 else if(s>=0){const q=K.seen(C,...edge(C,t,s));p=[q[0],q[1],0,R0]}
 else{const e=(t?-1:1)*CR*1.02*clamp(-s/50,0,1)*(gold?0:1);let x,y;if(s<-bowL){x=G.lx-e;y=BOW[0][1]+s+bowL}else{const l=s+bowL;let j=1;while(j<40&&BOW[j][2]<l)j++;const A=BOW[j-1],B=BOW[j],h=B[2]-A[2]||1,v=(l-A[2])/h;x=mix(A[0],B[0],v)-(B[1]-A[1])/h*e;y=mix(A[1],B[1],v)+(B[0]-A[0])/h*e}
  const n=clamp(1+s/120,0,1);if(n){const T=K.seen(C,C.cx-C.w,C.top);x+=(T[0]-BOW[40][0])*n;y+=(T[1]-BOW[40][1])*n}p=[x,y,0,R0]}
 const on=s-Math.max(d-(CL+bowL*.9),a[1]-BOW[0][1]-bowL),c=sm(on/90);if(c<1)p=[mix(a[0],p[0],c),mix(a[1],p[1],c),Math.sin(c*Math.PI)*12,mix(r0,p[3],c)];return p};
/* how far each part of the closet has come when the page has come as far as p, and where the hanger is then. It is there before the closet: it stands on what will be the floor, across the rail as
   clothes hang, and the beads draw the frame round it. There is one gold ball: it falls, holds the door, and goes into the hanger when the door is open. Then the hanger rises behind the rail
   (y: in units, up is less; z: how far behind), the open side of the hook goes over it, and it drops onto it and swings itself out */
const ACROSS=.84,acts=(p,C)=>{p=p<C.land?p/C.land*.546:1-(1-p)/(1-C.land)*.454;const f=(a,b)=>clamp((p-a)/(b-a),0,1),t=f(.875,1),g=(a,b)=>sm((t-a)/(b-a)),w=clamp((t-.84)/.16,0,1),low=(C.rail+C.rr+C.H-C.bar)/C.u-2.27*.95,y=low*(1-g(0,.5))-.34*(g(.1,.5)-g(.68,.86));return{q:f(0,.33),melt:f(.31,.39),lines:f(.35,.49),top:f(0,.42),fall:f(.45,.64),yarn:f(.545,.66),open:sm(f(.65,.79)),in:f(.795,.875),t,y,z:-.42*(g(.02,.3)-g(.48,.72)),up:(low-y)/low,sway:Math.sin(w*Math.PI*2)*.10*(1-w)}};
/* the hanger of the closet as it is drawn now: its middle, its unit, how it is turned (rx, ry, and vw: from above, without the shade on a wall, swung in its own plane); gold: the bead in it;
   box: what it takes of the page; n: how near it is */
let pv=0,rz=0;
const hung=(C,A,still)=>{const o=rx,v=ry,K=window.__closet;ry=ACROSS+(still?0:(v-tl*.7)*.07);rx=0;pv=K.TILT;rz=still?0:-tl*.8+A.sway;const a=K.at(C,C.hx,C.rail+C.rr-A.y*C.u,A.z*C.u),u=C.u*.95*a[2],top=sway([0,1.338],0,0,0,u),h={x:a[0]-top[0],y:a[1]-top[1],u,rx,ry,vw:[pv,.9,rz,0],z:A.z,up:A.up},b=sway([0,-.3],.2,h.x,h.y,u);h.n=a[3]-top[2];h.gold=[b[0],b[1],b[3]];h.in=b[2]/u;
 const P=[[-1.76,-.95],[1.76,-.95],[-.5,1.5],[.5,1.5],[-1.76,-.6],[1.76,-.6]].map(q=>sway(q,0,h.x,h.y,u));h.box=[Math.min(...P.map(q=>q[0]))-4,Math.min(...P.map(q=>q[1]))-4,Math.max(...P.map(q=>q[0]))+4,Math.max(...P.map(q=>q[1]))+8];rx=o;ry=v;pv=rz=0;return h};
/* the other way round: what is seen in the direction x, y, z lies there for the hanger h */
const into=(h,x,y,z)=>{const[p,,w]=h.vw,t=(a,b,q)=>[a*Math.cos(q)+b*Math.sin(q),b*Math.cos(q)-a*Math.sin(q)];[y,z]=t(y,z,p);[z,x]=t(z,x,h.ry);[y,z]=t(y,z,h.rx);[x,y]=t(x,y,w);return[x,y,z]};
/* a ball seen at x, y with the size r, as the hanger h counts: its place at the depth z, and how it is turned */
const inside=(h,[x,y,r,k,a,n])=>{const z=mix(Math.min(4,(n-h.n)/h.u),h.in,sm((k-.3)/.7)),s=9/(9-z)*h.u;return[[...into(h,(x-h.x)/s,(h.y-y)/s,z),r/s],[...into(h,0,0,1),a]]};
/* bead i when the thread has been pulled in as far as q (0 to 1), in page pixels: x, y, z, r */
const wound=(i,q)=>{const g=R[i].g,a=G.at[g].s[R[i].k],r0=g===5?G.cr:G.tr,u=G.fu,gold=i===N-1,k=hang[i],[d,w]=gold?[HL,0]:HD[k],go=(q-1)*(HL*u+bowL*.9),s=(gold?0:d*u)+go+(gold?HL*.16*u*q:0);let p;
 if(s>=0&&!gold)p=sway(onWire(s/u,w),RP,G.fx,G.fy,u);
 else{const R0=(gold?F[5].g[3]:RP)*u,e=ZIG*u*w;let x,y;if(s>=0){x=BOW[40][0];y=BOW[40][1]}else if(s<-bowL){x=G.lx-e;y=BOW[0][1]+s+bowL}else{const l=s+bowL;let j=1;while(j<40&&BOW[j][2]<l)j++;const A=BOW[j-1],B=BOW[j],h=B[2]-A[2]||1,t=(l-A[2])/h;x=mix(A[0],B[0],t)-(B[1]-A[1])/h*e;y=mix(A[1],B[1],t)+(B[0]-A[0])/h*e}
  /* near the hook it takes on the sway of the metal */
  const n=clamp(1+s/60,0,1);if(n){const T=sway(onWire(0,w),RP,G.fx,G.fy,u),f=onWire(0,w);x+=(T[0]-G.fx-f[0]*u)*n;y+=(T[1]-G.fy+f[1]*u)*n}p=[x,y,0,R0]}
 if(gold){const v=sm((q-.62)/.38);if(v>0){const T=letter(i,5,G.fx,G.fy,u);p=[mix(p[0],T[0],v),mix(p[1],T[1],v)-Math.sin(v*Math.PI)*u*.5,mix(p[2],T[2],v)+Math.sin(v*Math.PI)*u*.3,mix(p[3],T[3],v)]}}
 /* out of the company's pile when the thread comes past it */
 const on=s-Math.max((gold?0:d*u)-(HL*u+bowL*.9),a[1]-BOW[0][1]-bowL),c=sm(on/90);if(c<1)p=[mix(a[0],p[0],c),mix(a[1],p[1],c),p[2]*c+Math.sin(c*Math.PI)*12,mix(r0,p[3],c)];return p};

/* ---- state ---- */
const st={from:0,to:0,m:0,rest:0},ez=t=>t*t*(3-2*t);
let W=0,H=0,K=0,CH=0,CT=0,SCR=0,OY=0,yv=0,movedAt=0,downAt=-1e9,flowAt=-1e9,flowOn=false,q=1,lvl=lvl0,ph=scrollY,need=true,run=0,rx=0,ry=0,mxp=0,mxs=0,ptr=null,okF=[],pinFrom=0,pinTo=0,pinM=0,vs=0,vf=0,lastY=scrollY,gate=1,barAt=0,barSig='',barHad=false;
const pos=new Float32Array(N*8),NB=new Float32Array(36);
const poke=(x,y)=>{ptr=[x,y,performance.now()]};
addEventListener('pointermove',e=>{mxp=e.pointerType==='mouse'?e.clientX/innerWidth-.5:0;poke(e.clientX,e.clientY)},{passive:true});
/* passive, so a finger that pushes the beads still scrolls the page */
for(const e of['touchstart','touchmove'])addEventListener(e,v=>{const t=v.touches[0];if(t)poke(t.clientX,t.clientY)},{passive:true});
for(const e of['touchend','touchcancel','pointerleave'])addEventListener(e,()=>{ptr=null},{passive:true});
const NB0=[0,0,0,0],UN=[0,1,2,3].map(()=>new Float32Array(76)),CV0=()=>cv;
/* layout of the 304 bytes: size(4) look(4) place(4) form(4) gold(4) round beads(9x4) spare */
const fill=(i,o)=>{const cv=tc||CV0();const u=UN[i];u.set([cv.width,cv.height,dark()?1:0,lvl,rx,ry,K,run,o.x*K,(CT-o.y)*K,o.u*K,o.m,o.a,o.b,o.ra,o.rb,...o.g,o.br,o.gold,RP,0],0);u.set(o.n||NB,24);u[60]=o.vb??cv.height-(yv+H-OY)*K;u[61]=H*K;u.set(o.rl||NB0,64)/* how the gold ball is turned: axis, angle */;u.set(o.vw||NB0,68);return u};
const metal=(x,y,u,A,B,m,br)=>{const a=F[A],b=F[B],t=ez(m),hop=Math.sin(m*Math.PI),n=new Float32Array(36);
 for(let k=0;k<9;k++){const g=k*2.4+m*2.6+k*k*.31,Q=k?(.75+(k%3)*.34)*Math.max(0,hop)**.7:0,w=k?.13+((k*7)%5)*.045:.5,h=Math.min(1,hop*1.5);n.set([Math.cos(g)*Q,Math.sin(g)*Q*.92,k?Math.sin(g*1.7+k)*.45*hop:0,m>0?w*h-.35*(1-h):-1],k*4)}
 return{x,y,u,m,a:A,b:br>0?PL[A]:B,ra:a.r,rb:b.r,g:[0,1,2,3].map(k=>a.g[k]+(b.g[k]-a.g[k])*t+(k===2?hop*1.25:k===1?hop*.25:0)),br,gold:1,n}};
const rect=(l,t,r,b)=>{const cv=tc||CV0(),x0=clamp(Math.floor(l*K),0,cv.width),x1=clamp(Math.ceil(r*K),0,cv.width),y0=clamp(Math.floor(t*K),0,cv.height),y1=clamp(Math.ceil(b*K),0,cv.height);return x1>x0&&y1>y0?[x0,y0,x1-x0,y1-y0]:null};
/* a bead of the letters, on the page, with the sway of the metal */
const letter=(i,f,x,y,u)=>sway(PT[f][i],i===N-1?F[f].g[3]:RP,x,y,u),sway=([a,b],rr,x,y,u)=>{const cy=Math.cos(ry),sy=Math.sin(ry),cx=Math.cos(rx),sx=Math.sin(rx);if(rz){const c=Math.cos(rz),q=Math.sin(rz);[a,b]=[a*c-b*q,a*q+b*c]}let Y=cx*b;const z1=sx*b,X=cy*a+sy*z1;let z=-sy*a+cy*z1;if(pv){const c=Math.cos(pv),q=Math.sin(pv);[Y,z]=[c*Y-q*z,q*Y+c*z]}const s=9/(9-z);return[x+X*s*u,y-Y*s*u,z*u,rr*s*u]};

/* ---- the show: who sends the balls where. The scroll only starts each part; after that they fall in their own time ---- */
const B=window.BEAD_PHYSICS(N),{HID,AIR,DROP,KEEP,TUBE,PULL,FLOW}=B,GL_=new Float32Array(N),GT=new Float32Array(N),gm=new Float32Array(N).fill(1);
/* [selector, kind]; LIM[kind]=[lowest bead brightness in light, highest in dark]; kinds 1 and 2 have a solid plate without ?card */
const CARD=root.classList.contains('cb')?'b':root.classList.contains('ca')?'a':'',VSEL=[['.ht',1],['#bs',2],['.nts',2],['.when',3],['.sl .cnt',3],['.sb',3],['.pre',3],['.trail h2',3],['.bins',3],['.say',3],...(CARD==='b'?[['.one',3],['.stack ol b',3],['.both h2',3],['.both .ld',3],['.fs h3',3],['.per',3],['.unit',3],['.eq',3],['.sign',3]]:[])],CNT=CARD!=='a'/* the numbers count along with the beads, on every page but the one with plates of kind a */,
 LIM=CARD==='a'?{1:[.05,1],2:[.05,1],3:[.76,.29]}:CARD==='b'?{1:[.62,.46],2:[.62,.46],3:[.74,.30]}:{3:[.87,.22]},lo=new Float32Array(N),hi=new Float32Array(N).fill(1),sh=new Float32Array(N).fill(1);/* sh: a bead on its way sinks out of sight before it comes to a line of text */
/* only where letters are: a bead beside or between the lines keeps its full light */
const tame=(i,dt)=>{if(i===N-1&&G.cl&&zone===4&&act?.top>.9){sh[i]=hi[i]=1;lo[i]=0;return}/* on the closet, far from any text */let tl=0,th=1,hard=false,ts=1;const x=B.X[i],y=B.Y[i],r=B.R[i]+2,dk=dark(),near=B.S[i]===KEEP||B.S[i]===DROP?0:12,fly=B.S[i]===KEEP||B.S[i]===DROP&&B.C[i]>.3||B.S[i]===TUBE&&Math.abs(x-G.lx)<16?-1:9+Math.hypot(B.VX[i],B.VY[i])*.06;
 for(const v of G.veil[Math.floor(y/64)]||[]){const m=LIM[v[4]],dx=Math.max(v[0]-x,x-v[2],0),dy=Math.max(v[1]-y,y-v[3],0);
  if(fly>0&&dx<r+fly&&dy<r+fly)ts=0;if(dx<r+near&&dy<r+near){if(dk)th=Math.min(th,m[1]);else tl=Math.max(tl,m[0]);if(dx<r&&dy<r)hard=true}}
 const k=hard?1:Math.min(1,dt*10);sh[i]+=(ts-sh[i])*Math.min(1,dt*(ts?7:hard?40:24));lo[i]+=(tl-lo[i])*k;hi[i]+=(th-hi[i])*k};
const todo=new Uint8Array(N),wait=new Float32Array(N),dest=new Uint8Array(N);
let zone=-1,hb=0,homing=false,ht=0,tr=0,tt=0,side='a',hold=0,flipped=false,hp=0,hm=1,wp=0,picked=null,cntOn=false;started=true;
const grp=SPL.map(()=>0),cntB=CNT?SPL.map((_,g)=>document.querySelector(`.cnt[data-cnt="${g}"] b`)):[],cntV=SPL.map(()=>-1);
/* the numbers are written after the frame's reads, all at once */
let cntDue=false;const setCnt=(g,v)=>{if(!cntB[g])return;const n=clamp(v|0,0,SPL[g]);if(cntV[g]===n)return;cntV[g]=n;if(!cntDue){cntDue=true;queueMicrotask(()=>{cntDue=false;cntB.forEach((b,j)=>{if(b&&b.textContent!==String(cntV[j]))b.textContent=cntV[j]})})}};
/* a bead counts once its place is the company's own: one still resting on the tray does not */
const doneOf=g=>{let c=0;const at=G.at[g].s;for(let i=0;i<N;i++){if(R[i].g!==g||todo[i]||B.S[i]!==KEEP&&!(B.S[i]===DROP&&B.C[i]>.1))continue;const p=at[R[i].k];if(Math.abs(B.TX[i]-p[0])<1&&Math.abs(B.TY[i]-p[1])<1)c++}return c};
const syncCnt=(y,vh)=>{if(!cntOn)return;if(zone>3){for(let g=0;g<SPL.length;g++)setCnt(g,SPL[g]);return}
 if(zone<3){for(let g=0;g<SPL.length;g++)setCnt(g,0);return}
 G.at.forEach((_,g)=>setCnt(g,grp[g]===2?SPL[g]:!grp[g]?0:doneOf(g)))};
/* paper gets the full numbers, whatever the beads are doing */
addEventListener('beforeprint',()=>{if(cntOn)cntB.forEach((b,g)=>{if(b)b.textContent=SPL[g]})});addEventListener('afterprint',()=>{if(cntOn)cntB.forEach((b,g)=>{if(b)b.textContent=Math.max(0,cntV[g])})});
const kick=(i,x,y)=>{B.VX[i]+=x;B.VY[i]+=y};
const inView=(i,y,vh)=>B.S[i]!==HID&&B.Y[i]-y>G.bh-B.R[i]*2&&B.Y[i]-y<vh+B.R[i]*2;
const lane=i=>mix(G.wl+10,G.wr-10,rnd(i+950));
const allKeep=()=>{for(let i=0;i<N;i++)if(B.S[i]!==KEEP)return false;return true};
const put1=(i,p,r)=>B.keep(i,p[0],p[1],r),later=(i,t,s)=>{todo[i]=t;wait[i]=s};
const settle=k=>{todo.fill(0);for(let i=0;i<N;i++)k===1?put1(i,G.slots[i],G.r):k===2?put1(i,G.side[side][i],G.td/2):put1(i,G.at[R[i].g].s[R[i].k],R[i].g===5?G.cr:G.tr)};
/* the page moved or changed size: resting balls go with their places */
const replace=()=>{B.g=wide()?1500:1150;B.lx=G.lx;B.tw=wide()?13:9;B.vt=wide()?620:460;B.fv=wide()?250:180;
 for(let i=0;i<N;i++){if(B.S[i]!==KEEP&&B.S[i]!==DROP)continue;const tray=zone===2||zone===3&&(!grp[R[i].g]||todo[i]===3),p=zone===1?G.slots[i]:tray?G.side[side][i]:zone===3?G.at[R[i].g].s[R[i].k]:null;if(!p)continue;const dx=p[0]-B.TX[i],dy=p[1]-B.TY[i];if(Math.abs(dx)+Math.abs(dy)>.01){B.X[i]+=dx;B.Y[i]+=dy;B.TX[i]=p[0];B.TY[i]=p[1];B.RT[i]=zone===1?G.r:tray?G.td/2:R[i].g===5?G.cr:G.tr}}};
/* the career line: a ball that reaches its number drops into its company's place, or out of the end into the open */
B.gate=i=>{if(dest[i]===1){B.S[i]=PULL;B.T[i]=0;B.VX[i]=(rnd(i+500)-.5)*(wide()?1300:760);B.VY[i]*=.55+rnd(i+510)*.5;B.VZ[i]=(rnd(i+520)-.4)*700}
 else{const{g,k}=R[i],p=G.at[g].s[k];B.TX[i]=p[0];B.TY[i]=p[1];B.S[i]=DROP;B.T[i]=9;B.TF[i]=0;B.C[i]=.02;B.VY[i]*=.6}};
const boxOf=i=>{if(zone!==3)return null;const g=R[i].g;if(g===5||!grp[g]||todo[i]===3)return null;/* still on the tray */const a=G.at[g],r=B.R[i];return wide()?[a.s[0][0]-14,G.lx+12,a.by+r]:[G.lx-25+r,G.lx+27-r,a.ny+18+r]};
const roll=(i,y,to,up)=>{dest[i]=to;B.UP[i]=up?1:0;const g=R[i].g,s=G.at[g].s[R[i].k];B.TY[i]=to?G.end+B.R[i]:up?s[1]+B.R[i]*2:G.at[g].by;B.S[i]=TUBE;B.T[i]=0;B.VY[i]=up?-500:Math.max(B.VY[i],240)};
const spawn=(i,x,y,r)=>{B.X[i]=x;B.Y[i]=y;B.Z[i]=0;B.VX[i]=B.VZ[i]=0;B.VY[i]=0;B.R[i]=B.RT[i]=r};
/* beads in the open while somebody reads: one in ten; the others wait where they are, or out of sight */
const few=i=>i!==N-1&&(i*37)%N<N*(zone===1?.35:.1);
/* the letters burst: every ball leaves from its own place, away from the middle, some towards the reader; most of them shrink away at once */
const burst=()=>{for(let i=0;i<N;i++){const A=letter(order[i],0,G.hx,G.hy,G.u),dx=A[0]-G.hx,dy=A[1]-G.hy,l=Math.hypot(dx,dy)+1,v=(wide()?620:430)*(.5+rnd(i+600)*1.1);
  spawn(i,A[0],A[1],A[3]);B.Z[i]=A[2];B.VX[i]=dx/l*v+(rnd(i+610)-.5)*260;B.VY[i]=dy/l*v*.8-(wide()?520:430)*(.5+rnd(i+620));B.VZ[i]=(rnd(i+630)-.35)*(wide()?900:600);B.RT[i]=few(i)?G.r*(.8+rnd(i+640)*.5):0;B.S[i]=AIR;B.T[i]=0}};
const begin=(i,y,vh)=>{const c=todo[i],top=y+G.bh;todo[i]=0;
 if(c===1){const p=G.slots[i];if(!inView(i,y,vh))spawn(i,p[0]+(rnd(i+700)-.5)*G.r*9,Math.max(wide()?0:G.hb-50,top-G.r*2)-rnd(i+710)*G.r*5,G.r*.9);B.RT[i]=G.r;B.Z[i]*=.3;const d=p[1]-B.Y[i];B.toss(i,p[0],p[1],d<G.r*3?G.r*(3+rnd(i+720)*5):0,wide()?380:300)}
 else if(c===2){const p=G.side[side][i],r=G.td/2,far=!inView(i,y,vh);if(far)spawn(i,p[0]+(rnd(i+730)-.5)*G.td*7,Math.max(top-r*2,G.tb-vh*.8)-rnd(i+740)*r*8,r);B.RT[i]=r;B.Z[i]=r*2.4;B.toss(i,p[0],p[1],far?0:G.td*(1+rnd(i+750)*2.4),300)}
 else if(c===3){if(!inView(i,y,vh))spawn(i,G.lx+(rnd(i+760)-.5)*8,Math.max(G.top-46,top-30),R[i].g===5?G.cr:G.tr);B.RT[i]=R[i].g===5?G.cr:G.tr;roll(i,y,0,false)}
 else if(c===4){if(!inView(i,y,vh)){if(G.end-y<G.bh){spawn(i,G.lx+rnd(i+770)*G.fu*2,top-30,G.tr);B.S[i]=TUBE;B.gate((dest[i]=1,i));B.VY[i]=500;return}spawn(i,G.lx+(rnd(i+780)-.5)*8,Math.max(G.top-46,top-30),G.tr)}roll(i,y,1,false)}
 else if(c===6){const r=G.td/2;if(!inView(i,y,vh))spawn(i,lane(i),Math.max(top-r-rnd(i+940)*40,G.tb+r),r);B.TX[i]=lane(i);B.RT[i]=r;B.S[i]=FLOW;B.T[i]=0;B.C[i]=0;B.VY[i]=Math.max(B.VY[i],120)}
 else if(c===5)roll(i,y,0,true)};
const enter=(z,y,vh)=>{const from=zone;zone=z;if(from===2&&z===3){for(let i=0;i<N;i++)if(todo[i]!==2)todo[i]=0}else todo.fill(0);
 if(z!==2&&picked)window.__pick?.(null);
 if(cntOn){if(z===4)for(let g=0;g<SPL.length;g++)setCnt(g,SPL[g]);else if(z<3||from!==4)for(let g=0;g<SPL.length;g++)setCnt(g,0)}
 if(z===0){if(from>0){homing=true;ht=0;for(let i=0;i<N;i++){if(!inView(i,y,vh))spawn(i,G.hx+(rnd(i+800)-.5)*W*.8,y+vh+30+rnd(i+810)*200,G.r);B.S[i]=PULL;B.T[i]=0}}else B.S.fill(HID)}
 else if(z===1){tr=0;tt=9;if(from===0&&!homing){if(G.hy-y+G.hh/2>G.bh)burst();else B.S.fill(HID)}
  else if(from===0);else if(from===2&&G.pb-y>G.bh){tr=D.rows.length;for(let i=0;i<N;i++)later(i,1,(1-i/N)*.9+rnd(i+820)*.2)}else{tr=D.rows.length;settle(1)}homing=false}
 else if(z===2){hold=0;if(from>3||from<0&&G.tb-y<vh*.6||G.tb-y<G.bh){flipped=true;settle(2)}else{side='a';flipped=false;window.__side?.('a');const n=D.side.a.count,at=[0,1.2],len=[1.3,2],c=[0,0];for(let i=0;i<N;i++){const b=D.side.a.bin[i];later(i,2,at[b]+c[b]++/n[b]*len[b])}}}
 else if(z===3){if(from===4){hp=0;settle(3);grp.fill(2)}
  else{grp.fill(0);/* the tray keeps its beads until it has left the window; a few roll on ahead of the reader */if(from===2&&G.tb-y>G.bh){for(let i=0;i<N;i++)if(few(i)&&!todo[i])later(i,6,rnd(i+930)*2.4)}else{todo.fill(0);B.S.fill(HID)}}}
 else{hp=0;ht=0;hm=1;todo.fill(0);/* those still on their way to a company go on from where they are */for(let i=0;i<N;i++)if(B.S[i]===HID)put1(i,G.at[R[i].g].s[R[i].k],R[i].g===5?G.cr:G.tr)}};
/* a flick dies away in about half a second more: will it have carried the reader past this part? Then the part is shown finished */
const past=(top,bot,y,vh)=>{if(Math.abs(vf)<700)return false;const l=clamp(y+vf*.45,0,root.scrollHeight-vh);return vf>0?bot-l<G.bh+20:top-l>vh-20};
/* one step of the show; true while anything still moves */
const direct=(dt,y,vh)=>{let ts=1,go=false;
 const plain=st.from===0&&st.to===0&&okF[6],up=zone>0?1:0,gone=G.hy-y+G.hh/2<G.bh;
 let z=hb<1&&!gone||up&&ph<(G.s0+G.s1)/2?0:ph<G.y2-(zone===2?60:0)?1:ph<G.p0-(zone===3?60:0)?2:ph<G.c0-(zone===4?60:0)?3:4;
 if(!okF[7]&&z===4)z=3;if(!plain&&z===1&&zone<=0&&!gone)z=0;
 /* the pile finishes before it pours on, as long as the reader can still see it */
 if(zone===1&&z===2&&G.pb-y>vh*.2&&!(tr>=D.rows.length&&allKeep())){z=1;ts=1.5}
 if(z!==zone&&!(homing&&z===1&&ht<.5))enter(z,y,vh);
 if(zone===1){B.floor=G.pb;B.wl=G.px-G.r*14.2;B.wr=G.px+G.r*14.2;
  if(tr<D.rows.length?G.pb-y<G.bh||past(G.slots[N-1][1],G.pb,y,vh):past(G.slots[N-1][1],G.pb,y,vh)&&!allKeep()){tr=D.rows.length;settle(1)}
  if(tr<D.rows.length){go=G.pb-y<vh*1.03;if(go){if(G.pb-y<vh*.42)ts=1.7;tt+=dt*ts;const iv=tr<2?.42:.56;if(tt>=iv||tr===0){tt=0;let i=0;for(let r=0;r<tr;r++)i+=D.rows[r];const n=D.rows[tr];for(let k=0;k<n;k++)later(i+k,1,rnd(i+k+850)*iv*.95);tr++}}}
  for(let i=0;i<N;i++)if(B.S[i]===AIR&&(B.Y[i]-y>vh+50||B.Y[i]>G.top||B.R[i]<.5))B.S[i]=HID;
  marks.forEach((m,j)=>{let c=0;const a=j?D.ends[j-1]:0;for(let i=a;i<D.ends[j];i++)if(B.S[i]===KEEP||B.S[i]===DROP&&B.C[i]>.1)c++;const on=c>=(D.ends[j]-a)*.7;if(m.classList.contains('on')!==on)m.classList.toggle('on',on)})}
 else marks.forEach(m=>m.classList.toggle('on',zone>1));
 if(zone===2){B.floor=G.tb;B.wl=-1e9;B.wr=1e9;if(past(G.tb-G.td*8,G.tb,y,vh)&&!allKeep())settle(2);if(!flipped&&allKeep()){go=true;if((hold+=dt)>1.9){flipped=true;window.__side?.('b')}}}
 if(zone===3){B.floor=G.tb;B.wl=-1e9;B.wr=1e9;
  /* on the way: beads not yet called rain past the reader while the page moves down, then wait below the window */
  const pour=performance.now()-downAt<400;B.fs=Math.max(0,vs);
  for(let i=0;i<N;i++){if(grp[R[i].g])continue;const s=B.S[i],Y=B.Y[i]-y;
   if(G.tb-y<G.bh){if(todo[i]===2)todo[i]=0;if(s===KEEP||s===DROP){B.S[i]=HID;continue}}
   if(s===FLOW&&(Y>vh+40||Y<G.bh-140||B.Y[i]>G.end-30))B.S[i]=HID;
   else if(s===HID&&few(i)&&!todo[i]&&pour&&y+G.bh>G.tb-40&&y+vh*.5<G.end)later(i,6,rnd(i+960+(run*7|0))*3)}
  G.at.forEach((a,g)=>{const low=a.s[a.n-1][1]+20-y,sl=a.ny-y;
   if(grp[g]<2&&vf>0&&sl<vh*1.3&&past(a.ny,low+y,y,vh)){grp[g]=2;for(let i=0;i<N;i++)if(R[i].g===g){todo[i]=0;put1(i,a.s[R[i].k],g===5?G.cr:G.tr)}if(cntOn)setCnt(g,SPL[g])}
   if(!grp[g]&&sl<vh*(g===5?.86:.8)){grp[g]=1;const h=low<G.bh;for(let i=0;i<N;i++)if(R[i].g===g){if(h)put1(i,a.s[R[i].k],g===5?G.cr:G.tr);else later(i,3,(a.n-1-R[i].k)*(wide()?.034:.042)+rnd(i+860)*.03)}}
   else if(grp[g]===1&&(low<G.bh||sl>vh*1.1)){const back=sl>vh;grp[g]=back?0:2;for(let i=0;i<N;i++)if(R[i].g===g){todo[i]=0;if(back)B.S[i]=HID;else put1(i,a.s[R[i].k],g===5?G.cr:G.tr)}if(cntOn)setCnt(g,back?0:SPL[g])}
   if(cntOn){if(grp[g]===1){const c=doneOf(g);if(c>cntV[g])setCnt(g,c)}else if(!grp[g])setCnt(g,0)}})}
 if(zone===4){/* the page itself winds the beads on: as far as it has come, and back again */
  const p=vf>0&&past(G.fb[1],G.fb[3],y,vh)/* a flick back up unwinds it */||G.fb[3]-y<G.bh?1:clamp((ph-G.c0)/(G.c1-G.c0),0,1),q=clamp(p/.8,0,1);wp=p;ht+=dt;
  if(G.cl){const C=G.cl,K=window.__closet,A=acts(p,C),was=act;act=A;if(was&&was.t<.84&&A.t>=.84)tlv+=3;A.p=p;A.h=hung(C,A);hp=A.in>=1?p>=1?5:4:0;hm=0;wp=A.q*.9;const e=ht>.45?1:1-Math.exp(-dt*11);if(ht<=.45)go=true;
   for(let i=0;i<N;i++){if(i===N-1?hp:A.melt>=1){B.S[i]=HID;continue}const L=laid(i,A);if(i===N-1){A.at=null;if(A.fall>.2){/* from here on the ball belongs to the picture of the hanger: lit as it, seen in it, before or behind its wire */
     const g=A.h.gold,b=K.ball(C,A),d=K.ball(C,{fall:1,yarn:1,open:1}),f=K.ball(C,{fall:.5,yarn:1,open:0}),e=K.ball(C,{fall:1,yarn:1,open:0}),o=C.u*.2,l=A.in>0?K.enter(C,b,g,A.in):b,up=(f[1]-e[1])/o;
     A.at=[l[0],l[1],l[2],A.in,A.in>0?(g[0]-l[0])/o-up*(1-A.in):(g[0]-d[0])/o+(A.fall<.5?(f[1]-l[1])/o:-up*(1-(1-(A.fall-.5)*2)**2)),b[3]];B.S[i]=HID;continue}}
    else if(i!==N-1)L[3]*=1-.55*sm(A.melt);
    if(B.S[i]===HID||e===1){B.X[i]=L[0];B.Y[i]=L[1];B.Z[i]=L[2];B.R[i]=L[3]}else{B.X[i]+=(L[0]-B.X[i])*e;B.Y[i]+=(L[1]-B.Y[i])*e;B.Z[i]+=(L[2]-B.Z[i])*e;B.R[i]+=(L[3]-B.R[i])*e}B.S[i]=PULL;B.T[i]=0;B.VX[i]=B.VY[i]=B.VZ[i]=0;B.RT[i]=B.R[i]}}
  else{hp=p>=1?5:p>.8?4:0;hm=1-sm((p-.8)/.2);
  if(hp>=5)B.S.fill(HID);else{const e=ht>.45?1:1-Math.exp(-dt*11);if(ht<=.45)go=true;
   for(let i=0;i<N;i++){const A=wound(i,q);if(B.S[i]===HID||e===1){B.X[i]=A[0];B.Y[i]=A[1];B.Z[i]=A[2];B.R[i]=A[3]}else{B.X[i]+=(A[0]-B.X[i])*e;B.Y[i]+=(A[1]-B.Y[i])*e;B.Z[i]+=(A[2]-B.Z[i])*e;B.R[i]+=(A[3]-B.R[i])*e}B.S[i]=PULL;B.T[i]=0;B.VX[i]=B.VY[i]=B.VZ[i]=0;B.RT[i]=B.R[i]}}}}
 else if(!homing)B.hit=1;
 if(homing){go=true;ht+=dt;B.pk=ht<.9?70:420;B.pc=ht<.9?11:38;B.hit=ht<.8?1:0;for(let i=0;i<N;i++){const A=letter(order[i],0,G.hx,G.hy,G.u);B.TX[i]=A[0];B.TY[i]=A[1];B.TZ[i]=A[2];B.RT[i]=A[3];B.T[i]=9}if(ht>1.5){homing=false;B.S.fill(HID)}}
 for(let i=0;i<N;i++){if(todo[i]){go=true;if((wait[i]-=dt*ts)<=0)begin(i,y,vh)}
  const d=GT[i]-GL_[i];if(d){GL_[i]=Math.abs(d)<.01?GT[i]:GL_[i]+d*Math.min(1,dt*9);go=true}
  if(i<D.glass){const w=zone<=0||zone===1&&B.S[i]===AIR||wp>.45&&zone===4?0:1,e=w-gm[i];if(e)gm[i]=Math.abs(e)<.01?w:gm[i]+e*Math.min(1,dt*4)}}
 B.box=boxOf;const fresh=ptr&&performance.now()-ptr[2]<260;B.ptr=fresh&&zone>0&&!homing?[ptr[0],ptr[1]+y,wide()?92:62,wide()?15000:11000]:null;
 return zone===4?go:B.step(dt*ts)||go};
/* the table asks: a year or an account lights its own months and makes them jump */
addEventListener('beads:pick',e=>{const k=e.detail;picked=k;const set=k&&D.pick[k];for(let i=0;i<N;i++){const on=set?set[i]==='1':false;GT[i]=set?on?1:-1:0;if(on&&zone===2&&B.S[i]===KEEP)B.toss(i,B.TX[i],B.TY[i],G.td*(.8+rnd(i+910)*2.6))}need=true});
addEventListener('beads:side',e=>{const s=e.detail;if(s===side)return;side=s;flipped=true;if(zone!==2)return;const c={};for(let i=0;i<N;i++){const b=D.side[s].bin[i];c[b]=(c[b]||0)+1;later(i,2,(b?.35:0)+c[b]/D.side[s].count[b]*(b?1.1:.5))}need=true});

/* gold.js takes the gold bead on its way down the page: the hanger is drawn without it until it comes home */
const away=()=>zone===4&&!!window.__gold?.away,told=()=>{const a=away();if(window.__gold)window.__gold.seen=a;return a},/* g: where the gold ball is while it is not yet at home, or 0 for a hanger without it */bare=(o,g)=>{if(told()||g===0)o.g[0]=99;else if(g){o.g=g[0];o.rl=g[1]}return o};
let tl=0,tlv=0;
/* there is one gold ball on the screen, never two: where the big one is now, in page px, or null. The small sign in the bar shows its own only while no other is in the window or about to come in */
let pg=1;const one=(y,hero)=>{const g=window.__gold;if(hero)return[G.hx+1.86*G.u,G.hy+.73*G.u,.17*G.u];if(g?.taken){const b=$('.at')?.getBoundingClientRect();return b?[b.left+b.width/2,b.top+b.height/2+y,b.width*.08]:null}
  if(g?.away){const p=g.place,m=$('main').getBoundingClientRect();return p?[p.x+m.left,p.y+m.top+y,p.r]:null}
  if(zone===4){if(G.cl&&act?.at&&hp<4)return act.at;if(hp>=4)return G.cl&&act?.h?act.h.gold.slice(0,3):[G.fx,G.fy+.3*G.fu,.2*G.fu]}return B.S[N-1]?[B.X[N-1],B.Y[N-1],B.R[N-1]]:null};
const small=o=>{const k=sm(pg);if(k<.02)o.g[0]=99;else o.g[3]*=k;return o};
/* 1: no other one near, 0: one is about to come in, -1: one is there, so this one is gone at once */
const clear=(y,vh,hero)=>{const o=one(y,hero),m=vh*.09+Math.min(vh*.25,Math.abs(vf)*.12);if(!o||o[1]+o[2]<y+G.bh-4-vh*.03||o[1]-o[2]>y+vh+m)return 1;return o[1]+o[2]<y+G.bh||o[1]-o[2]>y+vh?0:-1};
const frame=(dt,dry)=>{if(!root.clientWidth||!VH())return{busy:true,big:true};const vh=VH(),cw=root.clientWidth,y=scrollY;let scr=WORLD&&!V2?Math.ceil(pin.offsetHeight)+6:0,ch=WORLD?Math.max(1,Math.ceil(Math.min(G.mh,G.fb[3]-G.m0+8))):vh,ct=ch+scr,
 k=q*Math.min(KQ,2,devicePixelRatio||1,maxPx/cw,maxPx/ct,Math.sqrt(maxA/(cw*vh)),WORLD?Math.sqrt(WA/(cw*ct)):9),busy=false;
/* v=2: 2.5 at rest; a slow device goes down to 2 only while beads are in the picture. Quarters, so a cut never falls inside a pixel */
if(V2)k=Math.max(.25,Math.round(Math.min(KV,devicePixelRatio||1,maxPx/cw)*vq*4)/4);
/* in the page the picture changes size only while the page stands still; a turned phone (another width) is the one exception */
if(y!==lastY)movedAt=performance.now();if(y>lastY+.5)downAt=movedAt;
if(WORLD&&K&&cw===W&&performance.now()-movedAt<400){if(V2){if(k!==K||ch!==CH)busy=true;k=K;ch=CH}else{k=K;ch=CH;scr=SCR;ct=CT}}
if(cw!==W||vh!==H||k!==K||ch!==CH||scr!==SCR){if(cw!==W)capped=0;W=cw;H=vh;K=k;CH=ch;SCR=scr;CT=ct;
 const w=Math.round(W*K),h=Math.round(CT*K);if(V2)lay(vh);else{if(cv.width!==w)cv.width=w;if(cv.height!==h)cv.height=h;/* setting the same size again would clear it */
 cv.style.width=W+'px';cv.style.height=CT+'px'}if(WORLD)box.style.height=CH+'px';barHad=false;barSig='';measure()}
{const on=!!window.__closet?.ready&&qStep<5;if(on!==cl&&(zone!==4||!window.__closet?.ready||G.fb[3]<y||G.fb[1]>y+vh)){if(cl&&window.__closet?.ready)window.__closet.draw(G.cl,{melt:0},dark());cl=on;act=null;measure();window.__gold?.again?.()}}
vs+=((y-lastY)/Math.max(dt,.008)-vs)*Math.min(1,dt*10);/* the same, quicker; a jump is no speed, a dropped frame in a flick keeps the one it had */vf=Math.abs(y-lastY)>vh*.6?vf*(y-lastY)>0&&Math.abs(vf)>700?vf:0:vf+((y-lastY)/Math.max(dt,.008)-vf)*Math.min(1,dt*30);lastY=y;yv=y;OY=WORLD?G.m0:y;
 if(Math.abs(y-ph)>vh*2)ph=y;ph+=(y-ph)*(1-Math.exp(-dt*9));ph=clamp(ph,y-vh*.12,y+vh*.12);if(Math.abs(y-ph)<.3)ph=y;else busy=true;
 mxs+=(mxp-mxs)*Math.min(1,dt*3);rx=.07+Math.sin(run*.43)*.06;ry=Math.sin(run*.5)*.3+mxs*.5;
 /* the hanger tips when the gold bead leaves or comes back, and swings itself out */
 if(tl||tlv){const h=Math.min(dt,.033);tlv+=(-tl*46-tlv*3.4)*h;tl+=tlv*h;if(Math.abs(tl)+Math.abs(tlv)<.004)tl=tlv=0;busy=true;if(zone===4){rx+=tl;ry+=tl*.7}}
 const cuts=[],us=[UN[0]],mets=[];let zs=null;const put=(o,c)=>{if(!c||us.length>3)return;us.push(fill(us.length,o));cuts.push(c)};
 /* 1. the opening: runs through its six forms at rest, goes back to RM once the reader moves */
 const idle=y<G.s0,all=okF.filter(Boolean).length>=LAY;if(!idle&&G.hy-y+G.hh/2<G.bh){st.from=st.to=0;st.m=0;gate=1}
 if(st.to!==st.from){if(!idle&&st.to!==0&&st.m<.5&&st.from===0){st.m=1-st.m;st.from=st.to;st.to=0}st.m+=dt/1.35*(idle?1:3);busy=true;if(st.m>=1){st.from=st.to;st.m=0;st.rest=0}}
 else if(!idle){if(st.from){st.to=0;st.m=0;busy=true}}
 else if((st.rest+=dt)>2.8+(st.from?0:1)&&all){st.to=(st.from+1)%6;st.m=0;busy=true}
 const plain=st.from===0&&st.to===0&&okF[6];
 /* a reader who moves while the metal is in another form sees it come back first, then break */
 if(!plain)gate=0;else if(gate<1){gate=idle?1:Math.min(1,gate+dt/.8);busy=true}
 const P=mix(Math.min(ph,G.s0),ph,sm(gate)),bw=plain?clamp((P-G.s0)/(G.s1-G.s0),0,1):0,gone=G.hy-y+G.hh/2<G.bh;
 if(zone>0||homing)hb=1;else if(gone)hb=1;else if(hb!==bw){hb+=clamp(bw-hb,-dt*2.2,dt*2.2);busy=true}if(!plain&&!gone&&zone===0&&!homing)hb=0;const b=hb;
 const hx=G.hx,hy=G.hy-y,heroOn=hy+G.hh/2>G.bh&&zone===0&&!homing;
 if(heroOn&&V2)mets.push([hx,G.hy,G.u,st.from,st.to,st.to===st.from?0:st.m,b,hx-G.hw/2,G.hy-G.hh/2,hx+G.hw/2,G.hy+G.hh/2]);
 else if(heroOn)put(metal(hx,G.hy-OY,G.u,st.from,st.to,st.to===st.from?0:st.m,b),rect(hx-G.hw/2,WORLD?G.hy-OY-G.hh/2:Math.max(G.bh,hy-G.hh/2),hx+G.hw/2,G.hy-OY+G.hh/2));
 /* 2 to 6. the beads: see direct() */
 let nb=0,forgeOn=false;
 if(direct(dt,y,vh))busy=true;
 if(G.cl){const C=G.cl,A=zone===4?act:null,K=window.__closet;if(A&&C.y1-y>0&&C.y0-y<vh+80){A.ball=A.in<.7?A.at:null;A.h=hung(C,A);K.draw(C,A,dark(),V2?vq:1)}else if(!A)K.draw(C,{melt:0},dark())}
 /* ?card=b: the plates thin out while beads are on their way in the window; one class, written only when it changes */
 if(CARD==='b'){let mv=false;for(let i=0;i<N&&!mv;i++){const s=B.S[i];mv=s!==HID&&s!==KEEP&&inView(i,y,vh)}const t=performance.now();if(mv)flowAt=t;const on=t-flowAt<400;if(on!==flowOn){flowOn=on;root.classList.toggle('flow',on)}}
 if(zone===4&&(hp>=4||G.cl&&act)&&G.fb[3]-y>G.bh&&G.fb[1]-y<H){forgeOn=true;const A=G.cl&&act;if(A){const h=A.h=hung(G.cl,A),l=G.fb[0],q=G.fb[2],o=rx,v=ry;rx=h.rx;ry=h.ry;const g=hp<4?A.at?inside(h,A.at):0:null;if(V2)mets.push([h.x,h.y,h.u,5,5,0,0,l,G.fb[1],q,G.fb[3],h.ry,h.rx,g,h.vw]);else put(Object.assign(bare(metal(h.x,h.y-OY,h.u,5,5,0,0),g),{vw:h.vw}),rect(l,WORLD?G.fb[1]-OY:Math.max(G.bh,G.fb[1]-y),q,G.fb[3]-OY));rx=o;ry=v}
  else if(V2)mets.push([G.fx,G.fy,G.fu,5,5,0,hm,G.fb[0],G.fb[1],G.fb[2],G.fb[3]]);else put(bare(metal(G.fx,G.fy-OY,G.fu,5,5,0,hm)),rect(G.fb[0],WORLD?G.fb[1]-OY:Math.max(G.bh,G.fb[1]-y),G.fb[2],G.fb[3]-OY))}
 if((zone>0||homing)&&(G.cl?hp<5:!forgeOn)){const z=[],gone=told();for(let i=0;i<N;i++)if(B.S[i]&&!(gone&&i===N-1)){const Y=B.Y[i]-OY;if(WORLD?Y>-60&&Y<CH+60:Y>G.bh-60&&Y<H+60)z.push(i)}
  if(V2){if(z.length){nb=N;zs=z.sort((a,b)=>B.Z[a]-B.Z[b]);for(const i of z)tame(i,dt)}}
  else if(z.length){nb=N;const seen=new Set(z);z.sort((a,b)=>B.Z[a]-B.Z[b]);let n=0;for(let i=0;i<N;i++)if(!seen.has(i)){pos.set([-9e3,-9e3-n*99,0,1,0,0,0,1],n*8);n++}for(const i of z){tame(i,dt);pos.set([B.X[i]*K,(CT-B.Y[i]+OY)*K,B.Z[i]*K,B.R[i]*sh[i]*(1+Math.max(0,GL_[i])*.05)*K,i<D.glass?gm[i]:mat(i),GL_[i],lo[i],hi[i]],n*8);n++}}}
 /* the small one in the bar: drawn under the bar, then copied into its place */
 {const w=clear(y,vh,heroOn);if(pg!==Math.max(0,w)){pg=w>0?Math.min(1,pg+dt/.22):w<0?0:Math.max(0,pg-dt/.07);busy=true}}
 const go=clamp((ph-G.s1)/(vh*.3),0,1),q0=pin.getBoundingClientRect(),pw=Math.round(q0.width*K),ph0=Math.round(q0.height*K);
 if(pc.width!==pw||pc.height!==ph0){pc.width=pw;pc.height=ph0;barHad=false;barSig=''}
 let at=0;G.sec.forEach((s,i)=>{if(s[0]-y<vh*.5)at=i});if(y+innerHeight>root.scrollHeight-4)at=G.sec.length-1;const wantP=G.sec[at][1];
 if(pinTo!==pinFrom){pinM+=dt/1.35*(pinTo!==wantP?1.9:1);busy=true;if(pinM>=1){pinFrom=pinTo;pinM=0}}else if(wantP!==pinFrom&&okF[wantP]){pinTo=wantP;pinM=0;busy=true}
 if(silkNew){be.silk(sc);silkNew=false;silkVer++}
 const now=performance.now(),bm=pinTo===pinFrom?0:pinM,u=go>0&&q0.width>=40?Math.min(q0.height*.285,q0.width*.232)*sm(go):0;
 const bs=u?`${pinFrom},${pinTo},${bm},${u},${rx},${ry},${dark()?1:0},${lvl},${silkVer},${q0.left|0},${q0.top|0},${pw},${ph0},${pg.toFixed(2)}`:'';
 const doBar=!!u&&(!barHad||now-barAt>=33*copyMul&&bs!==barSig);
 let pr=null;if(V2){if(dry)return{busy,big:true};
  /* the canvases at the window, with half of one to spare above and below; each draws the part of the page it lies on */
  const y0=y-G.m0+clamp(vf*.06,-TS/2,TS/2)/* a fast page: more ahead, less behind */,j0=Math.max(0,Math.floor((y0-TS/2)/TS)),j1=Math.min(Math.ceil(CH/TS)-1,Math.floor((y0+vh+TS/2)/TS)),far=t=>t.j<j0?j0-t.j:t.j>j1?t.j-j1:0,bp=(n,a,b,c,d,e,f,g,h)=>{n*=8;pos[n]=a;pos[n+1]=b;pos[n+2]=c;pos[n+3]=d;pos[n+4]=e;pos[n+5]=f;pos[n+6]=g;pos[n+7]=h};
  for(let j=j0;j<=j1;j++)if(!TL.some(t=>t.j===j)){const t=TL.reduce((a,b)=>far(b)>far(a)?b:a);if(!far(t))break;t.j=j;t.e=0;t.k='';t.c.style.top=j*TS+'px'}
  {const h=yields,o=own;own=flowOn||(heroOn||forgeOn)&&!window.__cloth?.first();yields=!own&&others();if(yields&&!h||o&&!own)wake();else if(own&&!o)window.__cloth?.kick()}
  const look=`${dark()?1:0},${silkVer},${K},${lvl},${away()?1:0}`;
  drawn=0;for(const t of TL){tc=t.c;us.length=1;cuts.length=0;if(far(t)){if(!t.e){fill(0,{x:0,y:0,u:1,m:0,a:0,b:0,ra:0,rb:0,g:[0,0,0,0],br:0,gold:0});be.draw(us,cuts,pos,0,0,0,t);t.e=1;t.k=''}continue}
   OY=G.m0+t.j*TS;CT=TS;for(const m of mets){const o=ry,v=rx;if(m[11]!==undefined){ry=m[11];rx=m[12]}put(Object.assign(bare(metal(m[0],m[1]-OY,m[2],m[3],m[4],m[5],m[6]),m[13]),{vw:m[14]}),rect(m[7],m[8]-OY,m[9],m[10]-OY));ry=o;rx=v}
   let n=0,c=0,mv=false;if(zs){for(const i of zs){const Y=B.Y[i]-OY;if(Y>-120&&Y<TS+120){c++;if(B.S[i]!==KEEP)mv=true}}
    if(yields&&!mv&&t.k===look)continue;
    if(c){for(let i=0;i<N-c;i++)bp(n++,-9e3,-9e3-i*99,0,1,0,0,0,1);for(const i of zs){const Y=B.Y[i]-OY;if(Y>-120&&Y<TS+120)bp(n++,B.X[i]*K,(CT-Y)*K,B.Z[i]*K,B.R[i]*sh[i]*(1+Math.max(0,GL_[i])*.05)*K,i<D.glass?gm[i]:mat(i),GL_[i],lo[i],hi[i])}}}
   if(!cuts.length&&!c&&t.e)continue;fill(0,{x:0,y:0,u:1,m:0,a:0,b:0,ra:0,rb:0,g:[0,0,0,0],br:0,gold:0});be.draw(us,cuts,pos,c?N:0,0,tc.height,t);t.e=cuts.length||c?0:1;t.k=mv?'':look;drawn++}
  /* the small one in the bar has a canvas of its own: no copy out of the big picture */
  us.length=1;cuts.length=0;tc=pc;CT=q0.height;const bk=`${look},${pinFrom},${bm},${u.toFixed(1)},${pw},${ph0},${pg.toFixed(2)}`;if(doBar&&!(yields&&barHad&&bk===barKey)){barKey=bk;const o=small(metal(q0.width/2,CT/2,u,pinFrom,pinTo,bm,0));o.vb=-(H-q0.bottom)*K;put(o,rect(0,0,q0.width,CT))}
  if(cuts.length||!u&&barHad){fill(0,{x:0,y:0,u:1,m:0,a:0,b:0,ra:0,rb:0,g:[0,0,0,0],br:0,gold:0});be.draw(us,cuts,pos,0,0,0,pt);barAt=now;barSig=bs;barHad=!!cuts.length}
  tc=null;OY=G.m0;const nq=zs||qStep>4?q:1;if(nq!==vq){vq=nq;busy=true}
  return{busy,big:drawn>0&&!yields}}
 if(doBar){const s0=WORLD?(Math.round(CH*K)+1)/K:q0.top,cy=s0+q0.height/2;pr=rect(q0.left,s0,q0.right,s0+q0.height);
  if(pr){const o=small(metal(q0.left+q0.width/2,cy,u,pinFrom,pinTo,bm,0));if(WORLD)o.vb=(CT-cy)*K-(H-q0.top-q0.height/2)*K;put(o,pr)}}
 fill(0,{x:0,y:0,u:1,m:0,a:0,b:0,ra:0,rb:0,g:[0,0,0,0],br:0,gold:0});
 if(dry)return{busy,big:true};
 be.draw(us,cuts,pos,nb,WORLD?0:Math.ceil(G.bh*K),WORLD?Math.round(CH*K):cv.height);
 if(pr){p2.clearRect(0,0,pc.width,pc.height);try{p2.drawImage(cv,pr[0],pr[1],pr[2],pr[3],0,0,pc.width,pc.height)}catch(e){}barAt=now;barSig=bs;barHad=true}
 else if(!u&&barHad){p2.clearRect(0,0,pc.width,pc.height);barSig='';barHad=false}
 return{busy,big:heroOn||nb>0||forgeOn}};

/* ---- start ---- */
const late={on:false},fresh=()=>{const n=cv.cloneNode();cv.replaceWith(n);cv=n};
try{const g=GPU(late);g.catch(()=>{});be=await Promise.race([g,new Promise(r=>setTimeout(()=>{late.on=true;r(null)},4000))])}catch(e){console.info('WebGPU not used:',e.message||e);be=null;fresh()}
if(!be)try{be=GL()}catch(e){console.info('WebGL2 not used:',e.message);be=null}
if(!be)return;
applyStep(qStep,false);
const FD=[];let dead=false;
const drop=()=>{const b=be;be=null;b?.drop()},stop=()=>{dead=true;own=yields=false;window.__closet?.drop();wake();
 /* the still pictures are shown first and the last drawing fades over them, so nothing blinks */
 if(V2&&TL.length){root.classList.add('fade3d');drop();setTimeout(()=>{unlay();root.classList.remove('fade3d')},500)}else{drop();unlay()}
 root.classList.remove('live','flow');if(cntOn)for(let g=0;g<SPL.length;g++)setCnt(g,SPL[g])};
/* a lost WebGPU goes on in WebGL2; a lost WebGL2 leaves the still pictures */
const watch=b=>b.lost.then(()=>{if(b!==be)return;let n=null;if(b.name==='webgpu'){drop();unlay();fresh();try{n=GL()}catch(e){}}
 if(!n){stop();return}be=n;root.dataset.metal=n.name;FD.forEach((a,i)=>a&&n.field(i,a));silkNew=true;W=0;need=true;watch(n)});
const load=i=>{if(!okF[i]){be.field(i,FD[i]=i<6?field(F[i].p):dots(PT[i===6?0:5]));okF[i]=true;need=true}};
load(0);load(6);measure();still();s2.fillStyle=dark()?'#08080b':'#f6f3ec';s2.fillRect(0,0,SW,SH);silkNew=true;
if(WORLD&&!V2){const w=root.clientWidth,h=Math.min(G.mh,G.fb[3]-G.m0+8)+pin.offsetHeight+6;if(!/[?&]3d=2/.test(location.search)&&Math.min(maxPx/w,maxPx/h,Math.sqrt(WA/(w*h)))<1.1){stop();return}}/* too tall for this device: the still pictures stay */
if(be.check&&!await be.check().catch(()=>false)){drop();unlay();fresh();try{be=GL()}catch(e){}if(!be){stop();return}W=0;silkNew=true;FD.forEach((a,i)=>a&&be.field(i,a))}
watch(be);frame(0);if(WORLD&&be.short?.()){stop();return}/* the browser gave a smaller picture than asked: the still pictures stay */root.classList.add('live');root.dataset.metal=be.name;if(CNT){cntOn=true;syncCnt(scrollY,VH())}
let jobs=[5,7,1,2,3,4];/* the hanger first: a reader in a hurry is there in two seconds */const rest=()=>{if(!dead&&jobs.length){load(jobs.shift());setTimeout(rest,60)}else if(!dead&&qStep<5)(window.__rest||setTimeout)(()=>{if(!dead)window.__closet?.start()})};setTimeout(rest,300);
let last=0,sy=-1,info={busy:true,big:true},iv=[],probe=null,goodSince=0,upWait=20000,upAt=0,per=16.7,scene=null,again=2,low=0;
const stats=()=>{const s=iv.slice().sort((a,b)=>a-b),m=s.length,h=m>>1,med=m%2?s[h]:(s[h-1]+s[h])*.5;let lg=0;for(let i=0;i<m;i++)if(s[i]>med*1.5)lg++;return{med,lg:m?lg/m:0}};
const stepQ=(n,raw)=>{
 /* another scene costs something else: measure afresh, and test a capped device again, twice at most */
 if(zone!==scene){scene=zone;iv.length=0;probe=null;goodSince=0;if(capped&&again>0){again--;capped=0}}
 iv.push(raw);if(iv.length>45)iv.shift();
 const{med,lg}=stats();qMed=med;qLong=lg;window.__quality={step:qStep,median:med,long:lg};
 if(iv.length<45)return;
 /* A slower page tries one step at a time, each with fewer pixels or reflections. When none down to the last one helps, the device itself caps the rate (Low Power Mode): go back and leave it alone until the rate moves. */
 const go=(p,s)=>{probe=p;applyStep(s);iv.length=0;goodSince=0};
 if(probe){if(med>probe.med*.88&&med>19){if(qStep<QMAX)return go(probe,Math.min(QMAX,qStep+(V2&&med>FLOOR?2:1)));capped=med;if(med<=FLOOR)return go(null,probe.from)}probe=null}
 if(capped&&Math.abs(med-capped)>capped*.25)capped=0;
 if(med>FLOOR&&(capped||qStep===QMAX)){if(V2&&++low<2){iv.length=0;return}if(window.BEADAUTO)try{sessionStorage.setItem('ceo:still','1')}catch(e){}stop();return}low=0;
 if(!capped&&med>19&&qStep<QMAX){if(upAt&&n-upAt<5000)upWait*=3;upAt=0;return go({from:qStep,med},qStep+1)}
 /* a while without a slow frame: one step back up. Each time that fails, the next try waits three times as long. */
 if(med<17.5&&qStep>0){if(!goodSince)goodSince=n;else if(n-goodSince>=upWait){upAt=n;go(null,qStep-1)}}
 else goodSince=0};
/* About 60 a second: every frame of a 60 or 90 Hz screen, every second one at 120. `per` is the screen's own interval, `rAt` the last callback. */
let rAt=0;
const loop=n=>{if(dead)return;requestAnimationFrame(loop);if(document.hidden){last=rAt=0;goodSince=0;return}
 if(rAt)per=Math.min(per*1.02,Math.max(4,n-rAt));rAt=n;
 const hasLast=last>0,wasBig=info.big,each=Math.max(1,Math.floor(17.5/per))*per-per/2,gap=wasBig||scrollY!==sy||info.busy||need?each:Math.max(each,33);
 if(hasLast&&n-last<gap)return;
 const raw=hasLast?n-last:16,dt=Math.min(.05,raw/1000);
 last=n;sy=scrollY;run+=Math.min(.1,raw/1000);need=false;info=frame(dt);
 if(hasLast&&wasBig&&info.big)stepQ(n,raw);else goodSince=0};
requestAnimationFrame(loop);
matchMedia('(prefers-reduced-motion:reduce)').addEventListener?.('change',e=>{if(e.matches&&!dead)stop()});
addEventListener('resize',()=>{measure();need=true});new ResizeObserver(()=>{if(G){measure();need=true}}).observe($('main'));document.fonts?.ready.then(()=>{measure();need=true});
const reveil=()=>{if(G)requestAnimationFrame(veils)};for(const e of['beads:pick','beads:side'])addEventListener(e,reveil);$('#bs')?.addEventListener('scroll',reveil,{capture:true,passive:true});
new MutationObserver(()=>{reveil();if(performance.now()-silkAt>1000)silkLive=false;/* the live silk has stopped */if(!silkLive)still();need=true}).observe(root,{attributes:true,attributeFilter:['data-theme','data-lang']});
window.__metal={get be(){return be},get stopped(){return dead},get running(){return !dead&&!document.hidden&&!(V2&&yields)},get own(){return !dead&&V2&&own},get yields(){return yields},frame:dt=>dead||!be?null:frame(dt),sim:()=>({zone,B,hp,hm,wp,rowsDown:tr,homing}),/* where the gold bead is on the page, and its size: in the hanger or still on its way there */gold:()=>zone!==4?null:G.cl&&act?.at&&hp<4?act.at:hp>=4?G.cl&&act?.h?act.h.gold:[G.fx,G.fy+.3*G.fu,.2*G.fu]:B.S[N-1]?[B.X[N-1],B.Y[N-1],B.R[N-1]]:null,info:()=>({name:be?.name,lvl,q,K,G,CH,CT,OY,world:WORLD,tiles:V2?[TL.length,TL[0]?.c.width,TL[0]?.c.height,drawn,TS]:null,quality:{step:qStep,median:qMed,long:qLong}}),one:()=>({at:one(scrollY,G.hy-scrollY+G.hh/2>G.bh&&zone===0&&!homing),bar:pg,hp,zone}),tilt(v){tlv+=v*2.2;need=true},set(o){if('lvl'in o)lvl=o.lvl;if('ph'in o)ph=lastY=o.ph;if('run'in o)run=o.run;need=true}};
})();
