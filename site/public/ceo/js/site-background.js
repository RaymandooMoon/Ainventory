import{A as e,B as t,D as n,E as r,H as i,I as a,M as o,N as s,O as c,P as l,R as u,T as d,V as f,a as p,b as m,d as h,g,i as _,o as v,t as y,y as b,z as x}from"./three-shared.js";function S(e,t=0){let n=e.getContext();if(n.isContextLost())throw Error(`context lost`);let r=n.getExtension(`KHR_parallel_shader_compile`);if(!r)return!0;let i=e.info.programs??[];for(let e=t;e<i.length;e++){let t=i[e].program;if(!n.getProgramParameter(t,r.COMPLETION_STATUS_KHR))return!1;if(!n.getProgramParameter(t,n.LINK_STATUS))throw Error(`shader link failed`)}return!0}async function ee(e,t,n,r){let i;try{let a=await Promise.race([Promise.all(t),new Promise(e=>{i=setTimeout(()=>e(null),Math.max(0,6e3-(performance.now()-n)))})]);if(r())return;if(a?.includes(!1))throw Error(`compile failed`);if(!a&&!e.getContext().getExtension(`KHR_parallel_shader_compile`))throw Error(`compile timeout`)}finally{clearTimeout(i)}for(;!r()&&!S(e);){if(performance.now()-n>=3e4)throw Error(`compile timeout`);await new Promise(e=>setTimeout(e,16))}}function C(e){let t=new URLSearchParams(e);return t.get(`debug`)===`1`||t.get(`debug3d`)===`1`}function w(e){let t=[],n={base:``,snow:``},r=/* @__PURE__ */ new Set;return{enabled:e,mark(n,r){e&&!t.some(e=>e.name===n)&&t.push({name:n,ms:Math.round(r??performance.now())})},reason(t,r){e&&(n[t]=r)},fallback(t,i){let a=t+` `+i;e&&(n[t]=i),r.has(t)||(r.add(t),console.warn(`[ainvtry-3d]`,a))},format(){return e?[t.slice().sort((e,t)=>e.ms-t.ms).map(e=>e.name+` `+e.ms).join(` · `),...Object.entries(n).filter(([,e])=>e).map(e=>e.join(` `))].filter(Boolean).join(`
`):``}}}const te=w(typeof location<`u`&&C(location.search));if(te.enabled){let e=()=>{let e=performance.getEntriesByType(`navigation`)[0];te.mark(`load`,e?.loadEventStart||void 0)};document.readyState===`complete`?e():window.addEventListener(`load`,e,{once:!0}),requestAnimationFrame(()=>requestAnimationFrame(()=>{te.mark(`paint`,performance.getEntriesByName(`first-paint`)[0]?.startTime)}))}const ne={boost120:6,active60:13.5,idle30:28.5,paused:1/0};function re(){return typeof navigator>`u`?!1:(typeof navigator.hardwareConcurrency==`number`?navigator.hardwareConcurrency:8)<=2||!!navigator.connection?.saveData}function ie(e){let t=e?.now??(typeof performance<`u`?performance.now():0),n=e?.allowHighRefresh===void 0?!re():e.allowHighRefresh;return{detectedRefreshHz:n?120:60,allowHighRefresh:n,fpsTier:n?`boost120`:`active60`,budgetGuardActive:!1,budgetGuardUntilNow:0,slowFrameStreak:0,emaWorkMs:0,lastRawRafNow:0,lastCommitNow:0,lastActivityNow:t,lastHighActivityNow:t,sampleIntervals:Array(8).fill(0),sampleScratch:Array(8).fill(0),sampleCount:0,sampleCursor:0,committedFrames:0,skippedFrames:0}}function ae(e,t){if(e.lastRawRafNow>0){let n=t-e.lastRawRafNow;if(n>=3.2&&n<=45&&(e.sampleIntervals[e.sampleCursor]=n,e.sampleCursor=(e.sampleCursor+1)%8,e.sampleCount<8&&(e.sampleCount+=1),e.sampleCount>=5)){let t=e.sampleCount,n=e.sampleScratch;for(let r=0;r<t;r+=1)n[r]=e.sampleIntervals[r];for(let e=1;e<t;e+=1){let t=n[e],r=e-1;for(;r>=0&&n[r]>t;)n[r+1]=n[r],--r;n[r+1]=t}let r=n[t>>1];e.detectedRefreshHz=r<=9.8?120:r<=13.4?90:60}}return e.lastRawRafNow=t,e.detectedRefreshHz}function T(e,t,n=!1){e.lastActivityNow=t,n&&(e.lastHighActivityNow=t)}function E(e){return ne[e]}function oe(e,t,n){if(n.paused)return e.fpsTier=`paused`,`paused`;e.budgetGuardActive&&t>=e.budgetGuardUntilNow&&(e.budgetGuardActive=!1,e.slowFrameStreak=0);let r=n.boostHoldMs??650,i=n.idleHoldMs??1800;return e.allowHighRefresh&&!e.budgetGuardActive&&e.detectedRefreshHz>60&&(n.isBoostActive||t-e.lastHighActivityNow<=r)?(e.fpsTier=`boost120`,`boost120`):n.isBoostActive||n.isStandardActive||t-e.lastActivityNow<=i?(e.fpsTier=`active60`,`active60`):(e.fpsTier=`idle30`,`idle30`)}function se(e,t,n){if(n===`paused`)return!1;if(e.lastCommitNow<=0)return!0;let r=t-e.lastCommitNow;return!Number.isFinite(r)||r<0?(e.lastCommitNow=0,!0):n===`active60`&&e.detectedRefreshHz<=60?r>=4:r>=E(n)}function ce(e,t,n,r){!Number.isFinite(t)||t<0||(e.emaWorkMs=e.emaWorkMs<=0?t:e.emaWorkMs*.82+t*.18,r===`boost120`&&(t>6.8||e.emaWorkMs>5.8?(e.slowFrameStreak+=1,e.slowFrameStreak>=6&&(e.budgetGuardActive=!0,e.budgetGuardUntilNow=n+12e3,e.slowFrameStreak=0)):e.slowFrameStreak>0&&--e.slowFrameStreak))}function le(e,t){e.lastRawRafNow=0,e.lastCommitNow=0,e.slowFrameStreak=0,e.budgetGuardActive&&t>=e.budgetGuardUntilNow&&(e.budgetGuardActive=!1)}function ue(){return typeof navigator>`u`?null:navigator}function de(e=ue()){if(!e)return!1;let t=e.userAgent??``;if(/iPhone|iPad|iPod/i.test(t))return!0;let n=e.platform??``,r=typeof e.maxTouchPoints==`number`?e.maxTouchPoints:0;return(n===`MacIntel`||/Macintosh/i.test(t))&&r>1}function fe(e=ue()){if(!e||!de(e))return!1;let t=e.userAgent??``;return/AppleWebKit/i.test(t)||t.length===0}function D(e,t,n){return Math.min(n,Math.max(t,e))}function pe(e){try{let t=e.getContext(),n=t.getExtension(`WEBGL_debug_renderer_info`);if(n){let e=String(t.getParameter(n.UNMASKED_RENDERER_WEBGL)||``).trim();if(e)return e.slice(0,56)}return String(t.getParameter(t.RENDERER)||``).trim().slice(0,56)}catch{return``}}function me(e){let t=pe(e).toLowerCase();return t.includes(`swiftshader`)||t.includes(`llvmpipe`)||t.includes(`softpipe`)||t.includes(`basic render`)||t.includes(`software`)}function he(t){try{let n=t.getContext();if(!(t.capabilities.isWebGL2?n.getExtension(`EXT_color_buffer_float`)||n.getExtension(`EXT_color_buffer_half_float`):n.getExtension(`OES_texture_half_float`)&&(n.getExtension(`EXT_color_buffer_half_float`)||n.getExtension(`OES_texture_half_float_linear`))))return!1;let r=new i(4,4,{type:h,format:e,minFilter:g,magFilter:g,depthBuffer:!1,stencilBuffer:!1}),a=t.getRenderTarget();t.setRenderTarget(r);let o=n.checkFramebufferStatus(n.FRAMEBUFFER);return t.setRenderTarget(a),r.dispose(),o===n.FRAMEBUFFER_COMPLETE}catch{return!1}}const ge=`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;function _e(S,C){let{safeMode:w=!1,initialMarbleControlMode:ne=`free`,onMarbleStep:re,onFloorBounce:E,onOverlayRender:ue,onOverlayResize:de,onOverlayDispose:_e,onOverlayContextRestored:ve,onContextLostChange:O,onBootDiagnostics:k,onEarlyContextLoss:A}=C,j=!!C.reducedMotion,ye=fe(),M;try{M=w?new y({canvas:S,antialias:!1,alpha:!1,powerPreference:`default`,failIfMajorPerformanceCaveat:!1,preserveDrawingBuffer:!1}):new y({canvas:S,antialias:!0,alpha:!1,powerPreference:`default`,failIfMajorPerformanceCaveat:!1,preserveDrawingBuffer:!1})}catch(e){try{M=new y({canvas:S,antialias:!1,alpha:!1,powerPreference:`default`,failIfMajorPerformanceCaveat:!1,preserveDrawingBuffer:!1})}catch(t){let n=e instanceof Error?e.message:String(e),r=t instanceof Error?t.message:String(t);return k?.(`webgl2_init_failed:${r||n}`),null}}let be=M.getContext();if(!be||be.isContextLost())return k?.(be?`context_lost_on_init`:`gl_context_null`),M.dispose(),null;S.style.opacity=``;let xe=!!be.getExtension(`KHR_parallel_shader_compile`);M.debug.onShaderError=()=>{throw Error(`shader link failed`)};let Se=pe(M),N=me(M),Ce=w||N?1:ye?2:1.75,we=ye?.85:.9,Te=Math.min(window.devicePixelRatio||1,Ce);M.setPixelRatio(Te),M.outputColorSpace=o,M.toneMapping=0;let Ee=!w&&!N&&he(M),De=Ee?h:u,Oe=+!Ee,ke=Math.max(2,S.clientWidth||window.innerWidth||1280),P=Math.max(2,S.clientHeight||window.innerHeight||720),Ae=(e,t)=>{let n=N?.28:ye?.3:.36,r=ye?160:192,i=N||ye?256:360;return{sw:D(Math.round(e*n),r,i),sh:D(Math.round(t*n),r,i)}},{sw:je,sh:Me}=Ae(ke,P),Ne=new v(new Uint8Array([128,128,128,255]),1,1);Ne.needsUpdate=!0;let Pe=(t,n)=>new i(t,n,{type:De,format:e,minFilter:g,magFilter:g,wrapS:_,wrapT:_,depthBuffer:!1,stencilBuffer:!1}),F=Ee?Pe(je,Me):null,Fe=Ee?Pe(je,Me):null,Ie=w?null:new i(Math.max(2,Math.round(ke*Te*we)),Math.max(2,Math.round(P*Te*we)),{type:u,format:e,minFilter:g,magFilter:g,wrapS:_,wrapT:_,depthBuffer:!1,stencilBuffer:!1}),Le=e=>{if(!e)return;let t=M.getRenderTarget();M.setRenderTarget(e),Ee?M.setClearColor(0,0):M.setClearColor(8421504,.5),M.clear(!0,!1,!1),M.setRenderTarget(t)};Le(F),Le(Fe);let Re=new n(2,2),ze=new d(-1,1,1,-1,0,1),Be=new s,I=new l({uniforms:{uPrevState:{value:F?F.texture:Ne},uTexelSize:{value:new x(1/je,1/Me)},uEncodedByte:{value:Oe},uDecay:{value:.976},uAspect:{value:ke/P},uBurstPos:{value:new x(.5,.5)},uBurstStrength:{value:0},uBurstRadius:{value:.028},uMarbleWavePos:{value:new x(.5,.36)},uMarbleWaveStrength:{value:0},uMarbleWaveRadius:{value:.032}},vertexShader:ge,fragmentShader:`
  precision highp float;

  uniform sampler2D uPrevState;
  uniform vec2 uTexelSize;
  uniform float uEncodedByte; // 0.0 = HalfFloat signed, 1.0 = UnsignedByte [0..1] -> [-1..1]
  uniform float uDecay;
  uniform float uAspect;

  // Discrete Tap / Bounce / Theme-Button Circular Wave Burst
  uniform vec2 uBurstPos;
  uniform float uBurstStrength;
  uniform float uBurstRadius;

  // Rolling Glass Marble Concentric Ripple Emitter
  uniform vec2 uMarbleWavePos;
  uniform float uMarbleWaveStrength;
  uniform float uMarbleWaveRadius;

  varying vec2 vUv;

  vec4 decodeState(vec4 raw) {
    return mix(raw, raw * 2.0 - 1.0, uEncodedByte);
  }

  vec4 encodeState(vec4 val) {
    vec4 clamped = clamp(val, vec4(-1.0), vec4(1.0));
    return mix(clamped, clamped * 0.5 + 0.5, uEncodedByte);
  }

  void main() {
    vec2 uv = clamp(vUv, vec2(0.002), vec2(0.998));
    vec2 tx = uTexelSize;

    vec4 c = decodeState(texture2D(uPrevState, uv));
    float rN  = decodeState(texture2D(uPrevState, clamp(uv + vec2( 0.0,  tx.y), 0.0, 1.0))).r;
    float rS  = decodeState(texture2D(uPrevState, clamp(uv + vec2( 0.0, -tx.y), 0.0, 1.0))).r;
    float rE  = decodeState(texture2D(uPrevState, clamp(uv + vec2( tx.x,  0.0), 0.0, 1.0))).r;
    float rW  = decodeState(texture2D(uPrevState, clamp(uv + vec2(-tx.x,  0.0), 0.0, 1.0))).r;
    float rNE = decodeState(texture2D(uPrevState, clamp(uv + vec2( tx.x,  tx.y), 0.0, 1.0))).r;
    float rNW = decodeState(texture2D(uPrevState, clamp(uv + vec2(-tx.x,  tx.y), 0.0, 1.0))).r;
    float rSE = decodeState(texture2D(uPrevState, clamp(uv + vec2( tx.x, -tx.y), 0.0, 1.0))).r;
    float rSW = decodeState(texture2D(uPrevState, clamp(uv + vec2(-tx.x, -tx.y), 0.0, 1.0))).r;

    // 8-neighbor isotropic Laplacian produces mathematically round concentric waves
    float avgR = (rN + rS + rE + rW) * 0.20 + (rNE + rNW + rSE + rSW) * 0.05;
    float nextH = (avgR * 2.0 - c.g) * uDecay;
    float prevH = c.r;

    vec2 aspectScale = vec2(uAspect, 1.0);

    // 1. Crisp circular ripple burst (taps, edge bounce, Luxury<->Aurora button)
    if (uBurstStrength > 0.001) {
      float dBurst = length((vUv - uBurstPos) * aspectScale);
      float r = max(0.016, uBurstRadius);
      float dimple = -exp(-(dBurst * dBurst) / (r * r)) * 0.58;
      float burstCollarT = (dBurst - r * 1.48) / (r * 0.88);
      float collar = exp(-(burstCollarT * burstCollarT)) * 0.78;
      nextH += (dimple + collar) * uBurstStrength * 0.66;
    }

    // 2. Rolling glass marble wave injection: heavy fabric press core with taut-silk outer collar
    if (uMarbleWaveStrength > 0.001) {
      float dM = length((vUv - uMarbleWavePos) * aspectScale);
      float mr = max(0.018, uMarbleWaveRadius);
      float coreDip = -exp(-(dM * dM) / (mr * mr * 1.15)) * 0.94;
      float marbleCollarT = (dM - mr * 1.72) / (mr * 0.90);
      float ringCrest = exp(-(marbleCollarT * marbleCollarT)) * 0.62;
      nextH += (coreDip + ringCrest) * uMarbleWaveStrength * 0.54;
    }

    // Soft edge damping so waves fade invisibly at viewport borders without edge seams
    vec2 edge = min(vUv, 1.0 - vUv);
    float edgeMask = smoothstep(0.0, 0.075, min(edge.x, edge.y));
    nextH *= mix(0.92, 1.0, edgeMask);

    gl_FragColor = encodeState(vec4(nextH, prevH, 0.0, 0.0));
  }
`,depthTest:!1,depthWrite:!1});Be.add(new m(Re,I));let L=new s,Ve=new p(0),He=new p(15724008),Ue=new p(C.initialDark?0:15724008);L.background=Ue;let R=new r(42,ke/P,.1,40);R.position.set(0,0,7.6);let z=w?48:N?52:ye?72:84,We=new n(20,18,z,z),Ge=+(C.initialVariant===`aurora`),Ke=Array.from({length:14},()=>new f(.5,.36,1,0)),qe=Array.from({length:8},()=>new f(.5,.5,1,0)),Je=0,Ye=(e,t,n)=>{qe[Je].set(D(e,.01,.99),D(t,.01,.99),0,D(n,0,1)),Je=(Je+1)%8},Xe={};Ee&&(Xe.USE_FLUID_FBO=1),w&&(Xe.SAFE_MODE=1);let B=new l({defines:Xe,uniforms:{uFluidTex:{value:F?F.texture:Ne},uFluidTexel:{value:new x(1/je,1/Me)},uEncodedByte:{value:Oe},uUseFluidFbo:{value:+!!Ee},uAnalyticWaves:{value:qe},uAnalyticActive:{value:0},uTime:{value:0},uAspect:{value:ke/P},uThemeDark:{value:+!!C.initialDark},uAuthBlend:{value:+(C.initialStage===`auth`)},uSurge:{value:+(C.initialStage===`portal`)},uPointer:{value:new x(0,0)},uMarbleUv:{value:new x(.5,.36)},uMarbleRadius:{value:.031},uMarbleOpacity:{value:1},uMarbleClothPos:{value:new x(0,-.95)},uMarbleClothRadius:{value:.36},uMarbleSink:{value:1},uMarbleVel:{value:new x(0,0)},uTrailPts:{value:Ke},uTrailBounds:{value:new f(0,0,1,1)},uTrailActive:{value:0},uPrevVariant:{value:Ge},uNextVariant:{value:Ge},uVariantOrigin:{value:new x(.14,.92)},uVariantSweep:{value:2.2}},vertexShader:`
  precision highp float;

  uniform float uTime;
  uniform float uAuthBlend;
  uniform float uSurge;
  uniform vec2 uMarbleClothPos;
  uniform float uMarbleClothRadius;
  uniform float uMarbleSink;
  uniform vec2 uMarbleVel;

  varying vec2 vUv;
  varying vec2 vScreenUv;
  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  varying vec3 vTangentDir;
  varying float vFoldHeight;
  varying float vFoldCrest;
  varying float vMarblePit;

  vec3 evalSilkDisplace(vec2 basePos, float t, float energy, out float pitDepthOut) {
    vec2 p = basePos;

    vec2 d1 = normalize(vec2(0.82, 0.57));
    vec2 d2 = normalize(vec2(-0.48, 0.88));
    vec2 d3 = normalize(vec2(0.94, -0.34));
    vec2 d4 = normalize(vec2(0.35, 0.94));

    float curve = sin(p.y * 0.34 - t * 0.24) * 0.95 + cos(p.x * 0.28 + t * 0.19) * 0.55;

    float ph1 = dot(p, d1) * 0.78 + curve * 0.85 + t * 0.42;
    float ph2 = dot(p, d2) * 1.05 - curve * 0.55 - t * 0.34 + 1.2;
    float ph3 = dot(p, d3) * 1.48 + curve * 0.40 + t * 0.50 + 2.4;
    float ph4 = dot(p, d4) * 2.05 - t * 0.38 + 0.7;

    float a1 = 0.62 * energy;
    float a2 = 0.36 * energy;
    float a3 = 0.18 * energy;
    float a4 = 0.09 * energy;

    vec2 xyShift =
      d1 * (cos(ph1) * a1 * 0.46) +
      d2 * (cos(ph2) * a2 * 0.42) +
      d3 * (cos(ph3) * a3 * 0.36) +
      d4 * (cos(ph4) * a4 * 0.28);

    float zHeight =
      sin(ph1) * a1 +
      sin(ph2) * a2 +
      sin(ph3) * a3 +
      sin(ph4) * a4;

    // True 3D deep gravitational depression crater where the heavy glass marble sinks into suspended silk
    pitDepthOut = 0.0;
    if (uMarbleSink > 0.005) {
      vec2 md = basePos - uMarbleClothPos;
      float r2 = dot(md, md);
      float r = sqrt(r2 + 0.0001);
      float R = max(0.24, uMarbleClothRadius);
      float R2 = R * R;

      // 3-scale elastic membrane catenary sag: steep marble cradle + mid cushion slope + broad hammock pull
      float coreWell = exp(-r2 / (R2 * 2.15));
      float midWell = exp(-r2 / (R2 * 7.2));
      float wideSag = exp(-r2 / (R2 * 24.5));
      float press = uMarbleSink;
      float clampedPress = min(1.55, press);

      // Heavy gravity pulls local ambient silk ridges flat & taut into the depression pocket
      float ambientFlatten =
        1.0 - clamp(coreWell * 0.68 + midWell * 0.40 + wideSag * 0.16, 0.0, 0.82) * min(1.25, press);
      xyShift *= mix(1.0, ambientFlatten, 0.74);
      zHeight *= ambientFlatten;

      // Subtle outer elastic tension shoulder where stretched fabric gently rebounds outside the hammock
      float shoulderT = (r - R * 4.55) / (R * 1.85);
      float outerShoulder = exp(-(shoulderT * shoulderT)) * 0.085 * clampedPress;

      // Radial star-shaped tension pleats radiating tautly out from the sunken marble collar
      float ang = (abs(md.x) + abs(md.y) > 0.0001) ? atan(md.y, md.x) : 0.0;
      float pleatT = (r - R * 2.45) / (R * 1.95);
      float pleatRing = smoothstep(0.0, R * 0.78, r) * exp(-(pleatT * pleatT));
      float radialPleats =
        (sin(ang * 7.0 + sin(ang * 3.0) * 0.70 + t * 0.18) * 0.62 +
          cos(ang * 11.0 - 0.8) * 0.38) *
        pleatRing *
        0.175 *
        clampedPress;

      // Directional fabric bunching ahead of roll & deep elastic rebound trough trailing behind
      float velLen = length(uMarbleVel);
      float motionWave = 0.0;
      if (velLen > 0.01) {
        vec2 vDir = uMarbleVel / velLen;
        float along = dot(md, vDir) / R;
        float bowT = (r - R * 1.75) / (R * 1.05);
        float bowRidge =
          smoothstep(0.32, 1.50, along) *
          exp(-(bowT * bowT)) *
          0.16;
        float rearTrough =
          smoothstep(0.22, 2.05, -along) *
          exp(-r2 / (R2 * 11.5)) *
          0.24;
        motionWave = (bowRidge - rearTrough) * min(1.0, velLen * 0.68) * clampedPress;
      }

      // Pull surrounding silk fabric radially inward toward the heavy gravity well (pullGain <= 0.42 => det(J) >= 0.58 > 0)
      float pullGain = min(0.42, 0.31 * clampedPress);
      vec2 inwardPull = -md * (pullGain * exp(-r2 / (R2 * 10.5)));
      xyShift += inwardPull;

      float wellDepth = (coreWell * 1.72 + midWell * 1.04 + wideSag * 0.68) * press;
      zHeight += -wellDepth + outerShoulder + radialPleats + motionWave;
      pitDepthOut =
        clamp(coreWell * 0.74 + midWell * 0.52 + wideSag * 0.30, 0.0, 1.28) * min(1.35, press);
    }

    return vec3(basePos.x + xyShift.x, basePos.y + xyShift.y, zHeight);
  }

  void main() {
    vUv = uv;
    float energy = mix(1.0, 0.74, uAuthBlend);
    float t = uTime * 0.85;

    float pitDepth = 0.0;
    float pitDummy = 0.0;
    vec3 displaced = evalSilkDisplace(position.xy, t, energy, pitDepth);

    float eps = 0.075;
    vec3 px = evalSilkDisplace(position.xy + vec2(eps, 0.0), t, energy, pitDummy);
    vec3 py = evalSilkDisplace(position.xy + vec2(0.0, eps), t, energy, pitDummy);

    vec3 tang = normalize(px - displaced);
    vec3 bitang = normalize(py - displaced);
    vec3 norm = normalize(cross(tang, bitang));

    mat3 worldRot = mat3(modelMatrix);
    vNormalDir = normalize(worldRot * norm);
    vTangentDir = normalize(worldRot * tang);
    vFoldHeight = displaced.z;
    vFoldCrest = clamp((displaced.z + 0.95) / 1.85, 0.0, 1.0);
    vMarblePit = pitDepth;

    vec4 worldPosition = modelMatrix * vec4(displaced, 1.0);
    vWorldPos = worldPosition.xyz;

    vec4 clipPos = projectionMatrix * viewMatrix * worldPosition;
    vScreenUv = (clipPos.xy / max(0.0001, clipPos.w)) * 0.5 + 0.5;
    gl_Position = clipPos;
  }
`,fragmentShader:`
  precision highp float;

  uniform sampler2D uFluidTex;
  uniform vec2 uFluidTexel;
  uniform float uEncodedByte;
  uniform float uTime;
  uniform float uAspect;
  uniform float uThemeDark; // 1.0 = True OLED Dark, 0.0 = Sculptural Porcelain Light
  uniform float uAuthBlend;
  uniform float uSurge;
  uniform vec2 uPointer;

  // Rolling marble footprint for under-orb gravity depression, shadow & refracted caustic pool
  uniform vec2 uMarbleUv;
  uniform float uMarbleRadius;
  uniform float uMarbleOpacity;
  uniform float uMarbleSink;

  // C-infinity analytical wake ribbon behind the rolling marble
  uniform vec4 uTrailPts[14];
  uniform vec4 uTrailBounds; // (minU, minV, maxU, maxV) expanded by halo radius for fast GPU early-out
  uniform float uTrailActive;

  // High-precision analytical concentric ripple buffer (used whenever HalfFloat FBO is unavailable)
  uniform float uUseFluidFbo;
  uniform vec4 uAnalyticWaves[8];
  uniform float uAnalyticActive;

  // Button-Originated Radial Transition Wave (Luxury <-> Aurora)
  uniform float uPrevVariant;
  uniform float uNextVariant;
  uniform vec2 uVariantOrigin;
  uniform float uVariantSweep;

  varying vec2 vUv;
  varying vec2 vScreenUv;
  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  varying vec3 vTangentDir;
  varying float vFoldHeight;
  varying float vFoldCrest;
  varying float vMarblePit;

  vec4 decodeState(vec4 raw) {
    return mix(raw, raw * 2.0 - 1.0, uEncodedByte);
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 acesFilmic(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  float charlieSheen(float roughness, float ndh) {
    float invR = 1.0 / max(0.08, roughness);
    float cos2h = ndh * ndh;
    float sin2h = max(0.001, 1.0 - cos2h);
    return (2.0 + invR) * pow(sin2h, invR * 0.5) / 6.2831853;
  }

  // Fast C-infinity Gaussian segment-distance wake behind the rolling marble
  // Avoids expensive per-iteration erfApprox unrolling on Windows ANGLE/D3D11 FXC compilers
  void evalMarbleWake(vec2 suv, vec2 aspectScale, out float coreH, out float haloH, out vec2 grad) {
    coreH = 0.0;
    haloH = 0.0;
    grad = vec2(0.0);
#ifdef SAFE_MODE
    return;
#else
    if (uTrailActive < 0.001 || uMarbleOpacity <= 0.01) return;
    if (
      suv.x < uTrailBounds.x ||
      suv.x > uTrailBounds.z ||
      suv.y < uTrailBounds.y ||
      suv.y > uTrailBounds.w
    ) {
      return;
    }

    float sumCore = 0.0;
    float sumHalo = 0.0;
    vec2 sumGrad = vec2(0.0);

    for (int i = 0; i < 13; i++) {
      vec4 a = uTrailPts[i];
      vec4 b = uTrailPts[i + 1];
      if (a.w <= 0.001 || b.w <= 0.001) continue;
      if (a.z >= 0.995 && b.z >= 0.995) continue;

      vec2 ba = (b.xy - a.xy) * aspectScale;
      float len2 = dot(ba, ba);
      if (len2 < 0.00000025 || len2 > 0.14) continue;

      vec2 pa = (suv - a.xy) * aspectScale;
      float proj = clamp(dot(pa, ba) / len2, 0.0, 1.0);
      vec2 dVec = pa - ba * proj;
      float d2 = dot(dVec, dVec);

      float midAge = clamp(0.5 * (a.z + b.z), 0.0, 1.0);
      float midStr = 0.5 * (a.w + b.w);
      float lifeFade = pow(max(0.0001, 1.0 - midAge), 1.75);
      float segWeight = lifeFade * midStr * min(1.0, sqrt(len2) * 32.0);

      float coreR = mix(0.022, 0.044, midAge);
      float invCoreR2 = 1.0 / (coreR * coreR);
      if (d2 * invCoreR2 < 14.0) {
        float kCore = exp(-d2 * invCoreR2);
        sumCore += kCore * segWeight;
        sumGrad += (-2.0 * dVec * invCoreR2 * kCore) * segWeight;
      }

      float haloR = coreR * 2.1;
      float invHaloR2 = 1.0 / (haloR * haloR);
      if (d2 * invHaloR2 < 12.0) {
        sumHalo += exp(-d2 * invHaloR2) * segWeight * 0.52;
      }
    }

    float satK = 1.15;
    float satExp = exp(-satK * sumCore);
    coreH = (1.0 - satExp) * uTrailActive;
    haloH = (1.0 - exp(-1.10 * sumHalo)) * uTrailActive;
    grad = (satK * satExp * sumGrad * 0.0115) * uTrailActive;
#endif
  }

#ifndef USE_FLUID_FBO
  // Zero-quantization analytical concentric ripples (compiled ONLY when HalfFloat FBO is inactive)
  void evalAnalyticRipples(vec2 suv, vec2 aspectScale, out float h, out vec2 grad) {
    h = 0.0;
    grad = vec2(0.0);
    if (uAnalyticActive < 0.5) return;

    for (int i = 0; i < 8; i++) {
      vec4 w = uAnalyticWaves[i];
      float str = w.w;
      float age = w.z;
      if (str <= 0.001 || age >= 0.995) continue;

      vec2 delta = (suv - w.xy) * aspectScale;
      float dist = length(delta);
      float radius = 0.024 + age * 0.62;
      float bandW = mix(0.036, 0.095, age);
      float diff = dist - radius;
      float invW2 = 1.0 / (bandW * bandW);
      if (diff * diff * invW2 > 14.0) continue;

      float env = exp(-(diff * diff) * invW2);
      float life = pow(max(0.0001, 1.0 - age), 1.65) * smoothstep(0.0, 0.04, age);
      float amp = str * life * 0.24;
      float freq = 58.0;
      float phase = diff * freq;
      float c = cos(phase);
      float s = sin(phase);

      h += amp * env * c;
      if (dist > 0.0005) {
        float dHdr = amp * env * (-freq * s - (2.0 * diff * invW2) * c);
        grad += (delta / dist) * (dHdr * 0.0115);
      }
    }
  }
#endif

  void main() {
    vec2 suv = clamp(vScreenUv, 0.002, 0.998);
    vec2 aspectScale = vec2(uAspect, 1.0);

    // 1. Sample 2D Wave Equation FBO on HalfFloat GPUs, or analytical concentric ring waves otherwise
    float waveH = 0.0;
    vec2 rippleGrad = vec2(0.0);
#ifdef USE_FLUID_FBO
    if (uUseFluidFbo > 0.5) {
      vec4 stC = decodeState(texture2D(uFluidTex, suv));
      vec4 stL = decodeState(texture2D(uFluidTex, clamp(suv - vec2(uFluidTexel.x * 1.65, 0.0), 0.0, 1.0)));
      vec4 stR = decodeState(texture2D(uFluidTex, clamp(suv + vec2(uFluidTexel.x * 1.65, 0.0), 0.0, 1.0)));
      vec4 stD = decodeState(texture2D(uFluidTex, clamp(suv - vec2(0.0, uFluidTexel.y * 1.65), 0.0, 1.0)));
      vec4 stU = decodeState(texture2D(uFluidTex, clamp(suv + vec2(0.0, uFluidTexel.y * 1.65), 0.0, 1.0)));
      waveH = stC.r;
      rippleGrad = vec2(stR.r - stL.r, stU.r - stD.r);
    }
#else
    if (uAnalyticActive > 0.5) {
      evalAnalyticRipples(suv, aspectScale, waveH, rippleGrad);
    }
#endif

    // 2. High-resolution per-pixel deep gravitational funnel right underneath & radiating around the marble
    //    Skipped completely when hero marble is hidden (02 Architecture / 03 Specs / 04 About).
    vec2 mDelta = vec2(0.0);
    float mDist2 = 1.0;
    float mDist = 1.0;
    float mPress = 0.0;
    float mCoreDip = 0.0;
    float mMidDip = 0.0;
    float mWideDip = 0.0;
    vec2 mDimpleGrad = vec2(0.0);
    vec2 gatherGrad = vec2(0.0);

    if (uMarbleOpacity > 0.01) {
      mDelta = (suv - uMarbleUv) * aspectScale;
      mDist2 = dot(mDelta, mDelta);
      mDist = sqrt(mDist2 + 0.000001);
      mPress = uMarbleSink * uMarbleOpacity;

      float mCoreR = max(0.022, uMarbleRadius * 1.38);
      float mMidR = max(0.046, uMarbleRadius * 2.85);
      float mWideR = max(0.088, uMarbleRadius * 5.25);
      float mInvCoreR2 = 1.0 / (mCoreR * mCoreR);
      float mInvMidR2 = 1.0 / (mMidR * mMidR);
      float mInvWideR2 = 1.0 / (mWideR * mWideR);

      mCoreDip = exp(-mDist2 * mInvCoreR2) * mPress;
      mMidDip = exp(-mDist2 * mInvMidR2) * mPress;
      mWideDip = exp(-mDist2 * mInvWideR2) * mPress;

      // 3-scale concave downward funnel gradient (+dh/dxy points outward -> subtracting from N tilts N sharply into deep bowl!)
      mDimpleGrad =
        (2.0 * mDelta * mInvCoreR2 * mCoreDip) * 0.024 +
        (2.0 * mDelta * mInvMidR2 * mMidDip) * 0.036 +
        (2.0 * mDelta * mInvWideR2 * mWideDip) * 0.044;

      // Taut radial silk gather pleats pulling into the deeply sunken marble collar
      float mAng = (abs(mDelta.x) + abs(mDelta.y) > 0.0001) ? atan(mDelta.y, mDelta.x) : 0.0;
      float gatherT = (mDist - uMarbleRadius * 2.35) / max(0.030, uMarbleRadius * 1.85);
      float gatherRing =
        smoothstep(0.0, uMarbleRadius * 0.72, mDist) *
        exp(-(gatherT * gatherT));
      float gatherWave =
        sin(mAng * 8.0 + sin(mAng * 3.0) * 0.65) * 0.62 + cos(mAng * 13.0 - 0.5) * 0.38;
      vec2 mTang = vec2(-mDelta.y, mDelta.x) / mDist;
      gatherGrad = mTang * (gatherWave * gatherRing * mPress * 0.24);
    }

    // 3. Smooth C-infinity depressed cloth furrow trailing behind the rolling marble
    float trailC;
    float haloC;
    vec2 trailGrad;
    evalMarbleWake(suv, aspectScale, trailC, haloC, trailGrad);

    // Deep gravity crater + rebounding pressed-fabric furrow track
    float pitTotal = clamp(
      mCoreDip * 0.72 + mMidDip * 0.52 + mWideDip * 0.32 + vMarblePit * 0.44,
      0.0,
      1.68
    );
    float fboHeight = waveH * 1.15 - pitTotal * 0.84 - trailC * 0.56 + haloC * 0.16;
    vec2 fboVel = rippleGrad * 0.85 - trailGrad * 0.90;

    // Combine true 3D cloth normal with concentric ripples + deep 3-scale gravity funnel + pressed furrow wake
    vec2 combinedGrad =
      rippleGrad * 3.15 +
      mDimpleGrad * 3.65 +
      gatherGrad +
      (-trailGrad * 2.15);
    vec3 N = normalize(vNormalDir + vec3(-combinedGrad.x, -combinedGrad.y, 0.0));
    vec3 T = normalize(vTangentDir - N * dot(N, vTangentDir));
    vec3 B = normalize(cross(N, T));
    vec3 V = normalize(cameraPosition - vWorldPos);

    // Calm studio softbox lighting (zero gyro shift — steady fashion stage)
    vec2 lightMove = uPointer * 0.65;
    vec3 L1 = normalize(vec3(-2.6 + lightMove.x, 3.8 + lightMove.y, 4.6));
    vec3 L2 = normalize(vec3(3.4 - lightMove.x * 0.5, -2.2 - lightMove.y * 0.4, 3.8));
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);

    float ndl1 = max(dot(N, L1), 0.0);
    float ndl2 = max(dot(N, L2), 0.0);
    float ndv = max(dot(N, V), 0.001);
    float ndh1 = max(dot(N, H1), 0.0);
    float ndh2 = max(dot(N, H2), 0.0);

    float wrapDiff1 = clamp((dot(N, L1) + 0.26) / 1.26, 0.0, 1.0);
    float wrapDiff2 = clamp((dot(N, L2) + 0.22) / 1.22, 0.0, 1.0);

    float tdH1 = dot(T, H1);
    float bdH1 = dot(B, H1);
    float satinAniso1 = exp(-(tdH1 * tdH1 * 5.2 + bdH1 * bdH1 * 24.0)) * ndl1;
    float tdH2 = dot(T, H2);
    float bdH2 = dot(B, H2);
    float satinAniso2 = exp(-(tdH2 * tdH2 * 6.0 + bdH2 * bdH2 * 22.0)) * ndl2;

    float fresnelRimBase = max(0.0001, 1.0 - ndv);
    float sheen1 = charlieSheen(0.36, ndh1) * (0.14 + 0.42 * ndl1) * pow(fresnelRimBase, 1.55);
    float sheen2 = charlieSheen(0.42, ndh2) * (0.10 + 0.30 * ndl2) * pow(fresnelRimBase, 1.65);

    // Sculptural concave bowl dipole: dark shadowed upper-left inner wall vs luminous lower-right inner bowl catchlight
    float pitRimCatch = 0.0;
    float pitShadowWall = 0.0;
    if (uMarbleOpacity > 0.01) {
      vec2 lightDir2D = normalize(L1.xy);
      vec2 mDir = mDelta / mDist;
      float rimFacingLight = clamp(dot(mDir, -lightDir2D), 0.0, 1.0);
      float wallAwayFromLight = clamp(dot(mDir, lightDir2D), 0.0, 1.0);
      float pitRimT = (mDist - uMarbleRadius * 1.92) / max(0.026, uMarbleRadius * 1.38);
      float pitRimRing = exp(-(pitRimT * pitRimT)) * mPress;
      pitRimCatch =
        pitRimRing * pow(max(0.0001, rimFacingLight), 1.25) * (0.58 + 0.42 * wrapDiff1);
      float pitWallT = (mDist - uMarbleRadius * 1.68) / max(0.028, uMarbleRadius * 1.48);
      pitShadowWall =
        exp(-(pitWallT * pitWallT)) *
        pow(max(0.0001, wallAwayFromLight), 1.2) *
        mPress;
    }

    float crest = clamp(vFoldCrest + fboHeight * 0.50, 0.0, 1.0);
    float clothAO = smoothstep(0.05, 0.86, crest);
    float rippleLuminance = clamp(
      length(rippleGrad) * 3.3 + abs(waveH) * 0.95 + trailC * 0.30 + pitRimCatch * 0.85,
      0.0,
      1.0
    );

    // Organic flowing dye variation across the draped silk — visibly warps inward down the gravity funnel!
    vec2 pitDyePull = -mDelta * ((mMidDip * 0.65 + mWideDip * 0.35) * 0.95);
    vec2 dyeUv = vWorldPos.xy * 0.26 + fboVel * 0.24 + pitDyePull;
    float tDye = uTime * 0.22;
    float dye1 = 0.5 + 0.5 * sin(dyeUv.x * 1.8 + dyeUv.y * 1.2 + vFoldHeight * 0.9 + tDye);
    float dye2 = 0.5 + 0.5 * cos(dyeUv.x * 1.4 - dyeUv.y * 1.7 - vFoldHeight * 0.8 - tDye * 1.15);
    float dye3 = 0.5 + 0.5 * sin((dyeUv.x - dyeUv.y) * 1.5 + vFoldHeight * 1.1 + tDye * 0.85);

    // Evaluate ONLY active variant(s) and theme(s) so stationary frames skip 75% of dead palette ALU
    bool isTransitioningVariant = uVariantSweep < 1.99;
    bool needLuxury = isTransitioningVariant || uNextVariant < 0.5;
    bool needAurora = isTransitioningVariant || uNextVariant >= 0.5;
    bool needDark = uThemeDark > 0.005;
    bool needLight = uThemeDark < 0.995;

    float oledMask = 0.0;
    if (needDark) {
      float oledSmooth = smoothstep(
        0.22,
        0.94,
        crest * 0.68 + wrapDiff1 * 0.38 + rippleLuminance * 0.24 + pitRimCatch * 0.38
      );
      float oledFold = oledSmooth > 0.0001 ? pow(oledSmooth, 1.85) : 0.0;
      float edgeDist = length((suv - 0.5) * vec2(1.06, 1.0));
      float oledEdgeFade = 1.0 - smoothstep(0.52, 1.02, edgeDist) * 0.58;
      oledMask = oledFold * oledEdgeFade;
    }

    vec3 colLuxury = vec3(0.0);
    if (needLuxury) {
      vec3 luxDark = vec3(0.0);
      if (needDark) {
        vec3 luxDarkAlbedo = mix(vec3(0.075, 0.068, 0.155), vec3(0.22, 0.18, 0.34), smoothstep(0.25, 0.85, dye2) * 0.65);
        luxDarkAlbedo = mix(luxDarkAlbedo, vec3(0.46, 0.37, 0.25), smoothstep(0.45, 0.92, dye3) * 0.55);
        luxDark = luxDarkAlbedo * (wrapDiff1 * 0.82 + wrapDiff2 * 0.28) * oledMask;
        float luxLightMask = smoothstep(0.05, 0.75, oledMask + rippleLuminance * 0.58 + pitRimCatch * 0.62);
        luxDark += vec3(0.88, 0.76, 0.58) * (satinAniso1 * 0.54 + sheen1 * 0.26 + pitRimCatch * 0.32) * luxLightMask;
        luxDark += vec3(0.85, 0.88, 0.96) * (satinAniso2 * 0.34 + sheen2 * 0.22 + rippleLuminance * 0.30) * luxLightMask;
      }

      vec3 luxLight = vec3(0.0);
      if (needLight) {
        vec3 luxLightValley = vec3(0.62, 0.585, 0.545);
        vec3 luxLightSilk = vec3(0.92, 0.905, 0.885);
        luxLightSilk = mix(luxLightSilk, vec3(0.835, 0.815, 0.905), smoothstep(0.30, 0.86, dye2) * 0.42);
        luxLightSilk = mix(luxLightSilk, vec3(0.935, 0.865, 0.765), smoothstep(0.38, 0.90, dye3) * 0.40);
        luxLight = mix(luxLightValley, luxLightSilk, clothAO * (0.40 + 0.60 * wrapDiff1));
        luxLight -= vec3(0.135, 0.128, 0.118) * max(-fboHeight, 0.0) * 0.88;
        luxLight += vec3(0.98, 0.95, 0.90) * (satinAniso1 * 0.36 + sheen1 * 0.17 + pitRimCatch * 0.18);
        luxLight += vec3(0.96, 0.97, 1.0) * (satinAniso2 * 0.20 + rippleLuminance * 0.24);
      }

      colLuxury = mix(luxLight, luxDark, uThemeDark);
    }

    vec3 colAurora = vec3(0.0);
    if (needAurora) {
      vec3 aurDark = vec3(0.0);
      if (needDark) {
        vec3 aurBase = mix(vec3(0.06, 0.28, 0.78), vec3(0.42, 0.16, 0.78), smoothstep(0.18, 0.84, dye2));
        aurBase = mix(aurBase, vec3(0.82, 0.26, 0.38), smoothstep(0.40, 0.90, dye3) * 0.78);
        aurBase = mix(aurBase, vec3(0.88, 0.64, 0.26), smoothstep(0.50, 0.94, dye1 * 0.65 + crest * 0.35) * 0.62);
        aurDark = aurBase * (wrapDiff1 * 0.85 + wrapDiff2 * 0.28) * oledMask;
        float aurLightMask = smoothstep(0.04, 0.74, oledMask + rippleLuminance * 0.62 + pitRimCatch * 0.66);
        vec3 aurSpecTint = mix(vec3(0.56, 0.82, 1.0), vec3(1.0, 0.80, 0.58), dye3);
        aurDark += aurSpecTint * (satinAniso1 * 0.56 + sheen1 * 0.28 + pitRimCatch * 0.34) * aurLightMask;
        aurDark += mix(vec3(0.84, 0.64, 1.0), vec3(1.0, 0.74, 0.44), dye1) * (satinAniso2 * 0.36 + sheen2 * 0.24 + rippleLuminance * 0.32) * aurLightMask;
      }

      vec3 aurLight = vec3(0.0);
      if (needLight) {
        vec3 aurLightValley = vec3(0.63, 0.62, 0.75);
        vec3 aurLightSilk = vec3(0.955, 0.95, 0.975);
        aurLightSilk = mix(aurLightSilk, vec3(0.56, 0.77, 0.97), smoothstep(0.22, 0.85, dye1) * 0.52);
        aurLightSilk = mix(aurLightSilk, vec3(0.75, 0.63, 0.96), smoothstep(0.26, 0.88, dye2) * 0.48);
        aurLightSilk = mix(aurLightSilk, vec3(0.97, 0.68, 0.64), smoothstep(0.42, 0.90, dye3) * 0.46);
        aurLightSilk = mix(aurLightSilk, vec3(0.98, 0.87, 0.62), smoothstep(0.48, 0.92, crest * 0.6 + dye2 * 0.4) * 0.45);
        aurLight = mix(aurLightValley, aurLightSilk, clothAO * (0.40 + 0.60 * wrapDiff1));
        aurLight -= vec3(0.125, 0.120, 0.155) * max(-fboHeight, 0.0) * 0.84;
        aurLight += vec3(1.0, 0.98, 0.96) * (satinAniso1 * 0.38 + sheen1 * 0.18 + pitRimCatch * 0.19);
        aurLight += vec3(0.95, 0.96, 1.0) * (satinAniso2 * 0.20 + rippleLuminance * 0.25);
      }

      colAurora = mix(aurLight, aurDark, uThemeDark);
    }

    // BUTTON-ORIGINATED RADIAL SILK TRANSITION WAVE (Luxury <-> Aurora)
    float activeAurora = uNextVariant;
    vec3 col = needAurora && !needLuxury ? colAurora : colLuxury;
    if (isTransitioningVariant) {
      float distFromBtn = length((suv - uVariantOrigin) * aspectScale);
      float waveFront = 1.0 - smoothstep(uVariantSweep - 0.26, uVariantSweep + 0.04, distFromBtn);
      activeAurora = mix(uPrevVariant, uNextVariant, waveFront);
      col = mix(colLuxury, colAurora, activeAurora);

      float waveActive = smoothstep(0.01, 0.08, uVariantSweep) * (1.0 - smoothstep(1.38, 2.0, uVariantSweep));
      float ringT = (distFromBtn - uVariantSweep) / 0.062;
      float ringBand = exp(-(ringT * ringT)) * waveActive;
      vec3 ringTint = mix(vec3(0.97, 0.94, 0.90), vec3(0.90, 0.82, 0.68), uThemeDark);
      col += ringTint * ringBand * mix(0.25, 0.34, uThemeDark) * (0.40 + 0.60 * clothAO);
    }

    // DEEP GRAVITY CRADLE SHADOW + CONCAVE WALL OCCLUSION + CONTACT POCKET AO + FOCUSED GLASS CAUSTIC POOL
    if (uMarbleOpacity > 0.01) {
      float mR2 = uMarbleRadius * uMarbleRadius;

      // 1. Broad hammock bowl occlusion spanning the depressed fabric crater
      float wideBowlAO = exp(-mDist2 / (mR2 * 11.5)) * min(1.5, mPress);
      col *= 1.0 - wideBowlAO * mix(0.20, 0.28, uThemeDark);

      // 2. Sculptural shadowed upper-left inner crater slope facing away from key light
      col *= 1.0 - clamp(pitShadowWall, 0.0, 1.4) * mix(0.17, 0.26, uThemeDark);

      // 3. Deep under-marble cradle shadow slightly offset away from upper-left key light
      vec2 shadowOffset = vec2(0.0075, -0.0095);
      float dShadow = length(mDelta - shadowOffset);
      float shadowMask = exp(-(dShadow * dShadow) / (mR2 * 1.48)) * min(1.5, mPress);
      col *= 1.0 - shadowMask * mix(0.48, 0.64, uThemeDark);

      // 4. Tight deeply-compressed contact crease directly hugging the marble's sunken base
      float contactCrease = exp(-mDist2 / (mR2 * 0.84)) * min(1.5, mPress);
      col *= 1.0 - contactCrease * mix(0.30, 0.42, uThemeDark);

      // 5. Focused glass lens caustic glow projected down-right onto the curved lower inner wall of the silk pocket
      vec2 causticOffset = vec2(0.015, -0.017);
      float dCaustic = length(mDelta - causticOffset);
      float causticCore = exp(-(dCaustic * dCaustic) / (mR2 * 0.78)) * uMarbleOpacity;
      vec3 luxCaustic = mix(vec3(1.0, 0.95, 0.84), vec3(0.96, 0.82, 0.58), uThemeDark);
      vec3 aurCaustic = mix(vec3(0.68, 0.88, 1.0), vec3(0.66, 0.88, 1.0), uThemeDark);
      aurCaustic = mix(aurCaustic, vec3(0.96, 0.66, 0.90), smoothstep(-0.02, 0.03, mDelta.x - mDelta.y));
      vec3 causticTint = mix(luxCaustic, aurCaustic, activeAurora);
      col += causticTint * causticCore * mix(0.26, 0.42, uThemeDark);
    }

    // Subtle auth-stage center calm (pure #000000 OLED in dark mode!)
    float radialCenter = length((suv - vec2(0.5, 0.48)) * aspectScale);
    float centerSoft = 1.0 - smoothstep(0.18, 0.92, radialCenter);
    float authCalm = max(uAuthBlend, uSurge * 0.65);
    vec3 calmTarget = mix(vec3(0.94, 0.935, 0.928), vec3(0.0, 0.0, 0.0), uThemeDark);
    col = mix(col, calmTarget, authCalm * (0.14 + centerSoft * 0.18));

    // ACES Filmic Tone Mapping for dark mode & gentle highlight compression for light mode
    vec3 darkMapped = acesFilmic(col * 1.18);
    darkMapped *= smoothstep(0.004, 0.025, max(darkMapped.r, max(darkMapped.g, darkMapped.b)));
    vec3 lightMapped = col / (vec3(1.0) + max(col - vec3(0.92), vec3(0.0)) * 0.75);
    col = mix(lightMapped, darkMapped, uThemeDark);

    // Dither ONLY non-black pixels so OLED #000000 stays strictly 0.0
    float lum = max(col.r, max(col.g, col.b));
    float ditherMask = smoothstep(0.008, 0.04, lum);
    float grain = (hash12(gl_FragCoord.xy + fract(uTime) * 13.0) - 0.5) * 0.009 * ditherMask;
    col = clamp(col + grain, 0.0, 1.0);

    gl_FragColor = vec4(col, 1.0);
  }
`,depthWrite:!1}),Ze=new m(We,B);Ze.position.set(0,0,-.6),Ze.rotation.set(-.14,.06,0),L.add(Ze);let Qe=new s,$e=new l({uniforms:{uBackdropTex:{value:Ie?Ie.texture:Ne}},vertexShader:ge,fragmentShader:`
  precision highp float;
  uniform sampler2D uBackdropTex;
  varying vec2 vUv;
  void main() {
    gl_FragColor = texture2D(uBackdropTex, vUv);
  }
`,depthTest:!1,depthWrite:!1});Qe.add(new m(Re,$e));let V=new s,et=ke/P,tt=new d(-et,et,1,-1,-10,10);tt.position.set(0,0,5);let nt=new a(1,w||N?28:44,w||N?20:32),rt=new l({uniforms:{uBackdropTex:{value:Ie?Ie.texture:Ne},uResolution:{value:new x(ke*Te,P*Te)},uAspect:{value:et},uTime:{value:0},uThemeDark:{value:+!!C.initialDark},uMarbleRadius:{value:.031},uMarbleOpacity:{value:1},uMarbleAurora:{value:Ge},uMarbleSink:{value:1},uSafeMode:{value:+!!w}},vertexShader:`
  precision highp float;

  varying vec3 vWorldNormal;
  varying vec3 vLocalPos;

  void main() {
    vLocalPos = normalize(position);
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`,fragmentShader:`
  precision highp float;

  uniform sampler2D uBackdropTex;
  uniform vec2 uResolution;
  uniform float uAspect;
  uniform float uTime;
  uniform float uThemeDark;
  uniform float uMarbleRadius;
  uniform float uMarbleOpacity;
  uniform float uMarbleAurora; // 0.0 = Luxury Crystal, 1.0 = Aurora Prism Crystal
  uniform float uMarbleSink;
  uniform float uSafeMode; // 1.0 = Zero-FBO translucent Fresnel crystal fallback

  varying vec3 vWorldNormal;
  varying vec3 vLocalPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = vec3(0.0, 0.0, 1.0);
    float ndv = clamp(dot(N, V), 0.0, 1.0);

    vec2 screenUv = gl_FragCoord.xy / max(uResolution, vec2(1.0));

    // Real-time Snell's law spherical glass refraction + chromatic RGB dispersion
    // Aurora increases spectral dispersion slightly for a prismatic crystal orb feel
    float dispBoost = mix(1.0, 1.65, uMarbleAurora);
    vec3 I = vec3(0.0, 0.0, -1.0);
    vec3 refrR = refract(I, N, 1.0 / (1.50 - 0.032 * dispBoost));
    vec3 refrG = refract(I, N, 1.0 / 1.52);
    vec3 refrB = refract(I, N, 1.0 / (1.54 + 0.036 * dispBoost));

    // Spherical dome magnifying refraction offset in aspect-corrected screen UV (deepens as marble sinks into crater)
    float oneMinusNdv = max(0.0001, 1.0 - ndv);
    float lensCurve = mix(1.26, 2.02, pow(oneMinusNdv, 1.2)) * (1.0 + clamp(uMarbleSink, 0.0, 1.85) * 0.11);
    vec2 uvScale = vec2(1.0 / max(0.25, uAspect), 1.0) * uMarbleRadius * lensCurve;
    vec2 uvR = clamp(screenUv + refrR.xy * uvScale, vec2(0.004), vec2(0.996));
    vec2 uvG = clamp(screenUv + refrG.xy * uvScale, vec2(0.004), vec2(0.996));
    vec2 uvB = clamp(screenUv + refrB.xy * uvScale, vec2(0.004), vec2(0.996));

    vec3 refracted = uSafeMode > 0.5
      ? mix(vec3(0.86, 0.84, 0.80), vec3(0.10, 0.09, 0.11), uThemeDark)
      : vec3(
          texture2D(uBackdropTex, uvR).r,
          texture2D(uBackdropTex, uvG).g,
          texture2D(uBackdropTex, uvB).b
        );

    // Subtle rolling internal optical crystal swirl driven by real 3D quaternion vLocalPos
    float swirlA = sin(vLocalPos.x * 5.2 + vLocalPos.y * 4.1 + vLocalPos.z * 3.4);
    float swirlB = cos(vLocalPos.y * 4.8 - vLocalPos.z * 5.0 + vLocalPos.x * 2.6);
    float internalVein = smoothstep(0.35, 0.96, 0.5 + 0.5 * swirlA * swirlB);

    // Physical Schlick Fresnel: crystal clear at center, luminous glassy reflection at rim
    float fresnel = 0.04 + 0.96 * pow(oneMinusNdv, 3.35);
    float rimThin = pow(oneMinusNdv, 5.2);

    // Dual fashion-studio softbox reflections
    vec3 L1 = normalize(vec3(-0.52, 0.68, 0.72));
    vec3 L2 = normalize(vec3(0.62, -0.58, 0.58));
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);

    // Primary sharp studio window highlight + broad soft halo
    float ndh1 = max(dot(N, H1), 0.0);
    float ndh2 = max(dot(N, H2), 0.0);
    float specSharp1 = ndh1 > 0.0001 ? pow(ndh1, 140.0) : 0.0;
    float specBroad1 = ndh1 > 0.0001 ? pow(ndh1, 22.0) : 0.0;
    // Lower-right internal caustic bounce glow (light passing through sphere and focusing at back rim)
    float causticDot = max(dot(-N, normalize(vec3(-0.55, 0.65, -0.52))), 0.0);
    float causticFocus = (causticDot > 0.0001 ? pow(causticDot, 5.0) : 0.0) * (1.0 - ndv * 0.55);
    float specRim2 = ndh2 > 0.0001 ? pow(ndh2, 36.0) : 0.0;

    // --- Theme-Reactive Glass Tint & Spectral Optics ---
    // Luxury: Smoked Champagne-Obsidian Crystal (Dark) / Clear Quartz-Pearl Dewdrop (Light)
    vec3 luxGlassTint = mix(vec3(0.985, 0.975, 0.955), vec3(0.96, 0.90, 0.80), uThemeDark);
    vec3 luxRimColor = mix(vec3(0.46, 0.42, 0.37), vec3(0.96, 0.85, 0.66), uThemeDark);
    vec3 luxCausticCol = mix(vec3(1.0, 0.96, 0.86), vec3(1.0, 0.84, 0.58), uThemeDark);

    // Aurora: Prismatic Iridescent Crystal (Cyan -> Amethyst -> Rose-Gold along Fresnel & rolling axis)
    float prismPhase = N.x * 1.9 + N.y * 1.5 + internalVein * 1.4 + uTime * 0.35;
    vec3 prismIridescence = vec3(
      0.55 + 0.45 * sin(prismPhase + 0.0),
      0.58 + 0.42 * sin(prismPhase + 2.094),
      0.66 + 0.34 * sin(prismPhase + 4.188)
    );
    vec3 aurGlassTint = mix(vec3(0.95, 0.97, 1.0), vec3(0.86, 0.92, 1.0), uThemeDark);
    vec3 aurRimColor = mix(
      mix(vec3(0.38, 0.52, 0.86), prismIridescence, 0.72),
      mix(vec3(0.62, 0.88, 1.0), prismIridescence, 0.82),
      uThemeDark
    );
    vec3 aurCausticCol = mix(vec3(0.76, 0.92, 1.0), prismIridescence * 1.12, 0.65);

    vec3 glassTint = mix(luxGlassTint, aurGlassTint, uMarbleAurora);
    vec3 rimColor = mix(luxRimColor, aurRimColor, uMarbleAurora);
    vec3 causticCol = mix(luxCausticCol, aurCausticCol, uMarbleAurora);

    // Compose transparent glass body: refracted live silk + subtle crystal absorption
    vec3 bodyCol = refracted * mix(vec3(1.0), glassTint, 0.24 + fresnel * 0.34);

    // Subtle dark-mode clarity lift inside the crystal so it remains legible even over OLED #000000 valleys
    vec3 oledAmbientRim = mix(vec3(0.24, 0.20, 0.15), vec3(0.14, 0.22, 0.34), uMarbleAurora);
    bodyCol += oledAmbientRim * (0.14 + 0.32 * fresnel) * uThemeDark;

    // Gentle internal rolling crystal shimmer (reveals 3D rolling spin clearly while keeping marble transparent!)
    bodyCol += causticCol * internalVein * (0.06 + 0.14 * fresnel) * mix(0.65, 1.15, uThemeDark);

    // Lower-right focused caustic crescent inside the glass orb
    bodyCol += causticCol * causticFocus * mix(0.34, 0.56, uThemeDark);

    // Sunken-cradle rim hugging: deeper silk-pocket wrap shadow around the embedded lower perimeter
    float sinkEmbed = clamp(uMarbleSink, 0.0, 1.75);
    float rimCurve = max(0.0001, 1.0 - ndv);
    float cradleWrap =
      pow(rimCurve, 1.95) * (1.0 - smoothstep(-0.72, 0.52, N.y)) * sinkEmbed;
    float fullCollarWrap = pow(rimCurve, 3.1) * sinkEmbed * 0.45;
    bodyCol *= 1.0 - clamp(cradleWrap * mix(0.32, 0.40, uThemeDark) + fullCollarWrap * 0.24, 0.0, 0.68);

    // Delicate inner-bevel edge definition in Light mode so clear glass stands out cleanly on bright silk
    float lightBevel = smoothstep(0.08, 0.36, 1.0 - ndv) * (1.0 - uThemeDark);
    bodyCol = mix(bodyCol, bodyCol * mix(vec3(0.76, 0.74, 0.72), vec3(0.70, 0.76, 0.90), uMarbleAurora), lightBevel * 0.38);

    // Fresnel glassy reflection shell
    bodyCol = mix(bodyCol, rimColor, clamp(fresnel * mix(0.42, 0.66, uThemeDark), 0.0, 0.78));

    // Crisp studio specular glints + razor Fresnel edge gleam
    vec3 specTint = mix(vec3(1.0, 0.985, 0.96), mix(vec3(0.95, 0.98, 1.0), prismIridescence, 0.28), uMarbleAurora);
    bodyCol += specTint * (specSharp1 * 0.98 + specBroad1 * 0.24 + specRim2 * 0.26);
    bodyCol += mix(vec3(1.0, 0.96, 0.88), prismIridescence, uMarbleAurora) * rimThin * mix(0.38, 0.72, uThemeDark);

    // Anti-aliased outer sphere alpha (translucent Fresnel shell in Zero-FBO Safe Mode)
    float edgeAA = smoothstep(0.0, 0.13, ndv);
    float safeAlpha = clamp(0.32 + fresnel * 0.58 + specSharp1 * 0.65 + causticFocus * 0.28, 0.0, 0.96);
    float alpha = edgeAA * mix(1.0, safeAlpha, uSafeMode) * uMarbleOpacity;

    gl_FragColor = vec4(clamp(bodyCol, 0.0, 1.0), alpha);
  }
`,transparent:!0,depthTest:!1,depthWrite:!1}),it=new m(nt,rt);V.add(it);let at=new t,ot=new c,st=new b,ct=new t,lt=new t,ut=new t,dt=new t,ft=new x,pt=new x,mt=ke,ht=P,gt=!!C.initialExternalMarbleHidden,_t=!1,H=et,vt=+!!C.initialDark,U=vt,yt=+(C.initialStage===`auth`),bt=yt,xt=+(C.initialStage===`portal`),St=xt,Ct=Ge,wt=Ge,Tt=.14,Et=.92,W=2.2,Dt=0,Ot=0,kt=0,At=0,jt=0,Mt=0,Nt=0,Pt=0,Ft=e=>e<.78?.029:.031,G=Ft(et),K=0,It=-.28,q=It,J=0,Y=0,Lt=+!gt,Rt=j?1.24:.22,zt=j?0:4.25,Bt=0,Vt=-.95,Ht=0,Ut=0,Wt=0,Gt=0,Kt=1,qt=ne,Jt=!1,Yt=0,Xt=-.28,Zt=!1,Qt=0,$t=0,en=-.28,tn=0,nn=!1,X=!1,rn=!1,an=()=>{let e=G*2.2;return D(Math.min(It,Kt-G*2),-1+Ht+e,1-Ut-e)},on=0,Z=-.28,sn=0,cn=-.28,ln=0,un=-.28,dn=0,fn=[],Q={u:.5,v:.36,radiusNormY:G,vx:0,vy:0,speed:0,aspect:et,isGrabbing:!1,userDriven:!1,elapsed:0},pn=(e,t)=>{let n=performance.now();for(fn.push({x:e,y:t,t:n});fn.length>8;)fn.shift()},mn=()=>{if(fn.length<2)return[0,0];let e=fn[fn.length-1],t=fn[0];for(let n=fn.length-2;n>=0&&(t=fn[n],!(e.t-t.t>=45));--n);let n=(e.t-t.t)/1e3;if(n<.006||n>.25)return[0,0];let r=(e.x-t.x)/n,i=(e.y-t.y)/n;return[D(r,-3.6,3.6),D(i,-3.6,3.6)]},hn=1/60,gn=0,_n=0,vn=.5,yn=.36,bn=.55,xn=.032,Sn=.5,Cn=.36,wn=0,Tn=3.2,En=!1,Dn=!1,On=typeof document<`u`&&document.hidden,kn=!1,An=!1,jn=0,Mn=0,Nn=0,Pn=null,Fn=0,In=performance.now(),$=ie({allowHighRefresh:!N&&!ye,now:In}),Ln=e=>D(.5+e/(2*Math.max(.25,H)),.01,.99),Rn=e=>D(.5+e*.5,.01,.99),zn=(e,t)=>[Ln(e),Rn(t)],Bn=(e,t)=>1-Math.exp(-e*t),Vn=(e,t)=>[D(e,-1,1)*H,D(t,-1,1)],Hn=(e,t,n)=>{for(let e=13;e>0;--e)Ke[e].copy(Ke[e-1]);Ke[0].set(e,t,0,n)},Un=(e,t,n)=>{let r=D((n-e)/Math.max(1e-4,t-e),0,1);return r*r*(3-2*r)},Wn=(e,t,n)=>{if(ct.set(e,t,.5).unproject(R),lt.copy(R.position).applyMatrix4(st),ut.copy(ct).applyMatrix4(st),dt.subVectors(ut,lt),Math.abs(dt.z)<1e-5)return!1;let r=-lt.z/dt.z;return r<=0?!1:(n.set(lt.x+dt.x*r,lt.y+dt.y*r),!0)},Gn=(e,t,n,r)=>{let i=Math.sin(t*.34-n*.24)*.95+Math.cos(e*.28+n*.19)*.55,a=(e*.8211+t*.5708)*.78+i*.85+n*.42,o=(e*-.4789+t*.8779)*1.05-i*.55-n*.34+1.2,s=(e*.9403+t*-.3402)*1.48+i*.4+n*.5+2.4,c=(e*.349+t*.9371)*2.05-n*.38+.7;return(Math.sin(a)*.62+Math.sin(o)*.36+Math.sin(s)*.18+Math.sin(c)*.09)*r},Kn=(e,t)=>{if(En||e<=0||t<=0)return;mt=e,ht=t;let n=Math.min(window.devicePixelRatio||1,Ce);M.setPixelRatio(n),M.setSize(e,t,!1);let r=e/t;H=r,G=Ft(r),R.aspect=r,R.fov=r<.82?48:41,R.updateProjectionMatrix(),tt.left=-r,tt.right=r,tt.top=1,tt.bottom=-1,tt.updateProjectionMatrix();let i=M.getDrawingBufferSize(new x),a=Math.max(2,Math.round(i.x||e*n)),o=Math.max(2,Math.round(i.y||t*n));if(Ie){let e=Math.max(2,Math.round(a*we)),t=Math.max(2,Math.round(o*we));Ie.setSize(e,t)}I.uniforms.uAspect.value=r,B.uniforms.uAspect.value=r,B.uniforms.uMarbleRadius.value=G,rt.uniforms.uAspect.value=r,rt.uniforms.uMarbleRadius.value=G,rt.uniforms.uResolution.value.set(a,o);let s=G*2.35,c=G*2.35;if(K=D(K,-r+Wt+s,r-Gt-s),q=D(q,-1+Ht+c,1-Ut-c),Ee&&F&&Fe){let n=Ae(e,t);(Math.abs(n.sw-je)>32||Math.abs(n.sh-Me)>32)&&(je=n.sw,Me=n.sh,F.dispose(),Fe.dispose(),F=Pe(je,Me),Fe=Pe(je,Me),Le(F),Le(Fe),I.uniforms.uPrevState.value=F.texture,B.uniforms.uFluidTex.value=F.texture,I.uniforms.uTexelSize.value.set(1/je,1/Me),B.uniforms.uFluidTexel.value.set(1/je,1/Me))}de?.(e,t,M,N||w)},qn=!1,Jn=!1,Yn=e=>{if(En)return;vt+=(U-vt)*Bn(e,9),yt+=(bt-yt)*Bn(e,4.5),xt+=(St-xt)*Bn(e,3.8),kt+=(Dt-kt)*Bn(e,6),At+=(Ot-At)*Bn(e,6),Nt+=(jt-Nt)*Bn(e,9.5),Pt+=(Mt-Pt)*Bn(e,9.5),W<2.2&&(W=Math.min(2.2,W+e*2.15)),Ue.copy(He).lerp(Ve,vt);let t=K,n=q;if(!j&&!gt){let t=e;if(Zt){let n=performance.now();t=tn>0?D((n-tn)/1e3,e,.55):e,tn=n;let r=$t-K,i=en-q,a=Math.hypot(r,i);if(a>.003){let e=D(2.6+a*1.5,2.6,4.1),o=r/a*e,s=i/a*e,c=1-Math.exp(-t*18);J+=(o-J)*c,Y+=(s-Y)*c,T($,n,!0)}}else if(qt===`click`){if(Jt){let t=Yt-K,n=Xt-q,r=Math.hypot(t,n),i=8.8;J+=(t*18-J*i)*e,Y+=(n*18-Y*i)*e,r<.004&&Math.hypot(J,Y)<.02?(K=Yt,q=Xt,J=0,Y=0,Jt=!1):T($,performance.now(),!0)}else{let t=Math.exp(-e*4.5);J*=t,Y*=t,Math.hypot(J,Y)<.005&&(J=0,Y=0)}}else{let t=Math.hypot(Nt,Pt);if(t>.045){let n=(t-.045)/.955,r=Nt/t*n,i=Pt/t*n,a=3.15;J+=r*a*e,Y+=i*a*e}if(!X){let t=1-yt*.26,n=Fn*.85,r=.16,i=(Gn(Bt+r,Vt,n,t)-Gn(Bt-r,Vt,n,t))/(2*r),a=(Gn(Bt,Vt+r,n,t)-Gn(Bt,Vt-r,n,t))/(2*r),o=.26;J+=-i*o*e,Y+=-a*o*e}if(nn&&X){let t=on-K,n=Z-q,r=10.2;J+=(t*54-J*r)*e,Y+=(n*54-Y*r)*e}else{let t=Math.exp(-e*1.32);J*=t,Y*=t}}let n=Math.hypot(J,Y),r=Zt?4.2:3.5;if(n>r){let e=r/n;J*=e,Y*=e}if(Zt){let e=J*t,n=Y*t,r=Math.hypot($t-K,en-q);Math.hypot(e,n)>=r?(K=$t,q=en):(K+=e,q+=n)}else K+=J*e,q+=Y*e;let i=-H+Wt+G*2.2,a=H-Gt-G*2.2,o=-1+Ht+G*2.2,s=1-Ut-G*2.2,c=0,l=0;K<i?(K=i,c=Math.max(c,Math.abs(J)),J=Math.abs(J)*.56):K>a&&(K=a,c=Math.max(c,Math.abs(J)),J=-Math.abs(J)*.56),q<o?(q=o,l=Math.abs(Y),c=Math.max(c,l),Y=Math.abs(Y)*.56):q>s&&(q=s,c=Math.max(c,Math.abs(Y)),Y=-Math.abs(Y)*.56),l>.08&&E?.(),c>.14&&(vn=Ln(K),yn=Rn(q),bn=D(c*.68,.3,.98),xn=G*1.22,zt+=D(c*2.15,.65,2.9))}let r=K-t,i=q-n,a=Math.hypot(r,i),o=e>1e-4?a/e:0;if(a>5e-5){at.set(-i,r,0).normalize();let e=a/Math.max(.015,G*1.6);ot.setFromAxisAngle(at,e),it.quaternion.premultiply(ot)}let s=gt?0:D((1-xt*1.35)*(1-yt*.35),0,1);gt?Lt=0:Lt+=(s-Lt)*(1-Math.exp(-e*8)),re&&!j&&!gt&&Lt>.08&&St<.5&&(Q.u=Ln(K),Q.v=Rn(q),Q.radiusNormY=G,Q.vx=J,Q.vy=Y,Q.speed=Math.hypot(J,Y),Q.aspect=H,Q.isGrabbing=X,Q.userDriven=rn,Q.elapsed=Fn,re(Q));let c=Ln(K),l=Rn(q),u=0;if(o>.035&&Lt>.05){_n+=a;let e=D((o-.035)/1.35,0,1),t=G*1.45;_n>=t?(_n%=t,u=D(.32+e*.72,.32,1)):u=D(e*.3,.05,.3),Tn=4.2}let d=j?1.24:nn&&X?1.62:D(1.3-o*.14,.88,1.3);if(j)Rt=d,zt=0;else{let t=(d-Rt)*26-zt*5.4;zt+=t*e,Rt=D(Rt+zt*e,.15,1.88)}let f=e/1.55,p=0,m=1,h=1,g=0,_=0;for(let e=0;e<14;e+=1){let t=Ke[e];if(t.w>.001){if(t.z=Math.min(1,t.z+f),t.z>=1)t.w=0;else{let e=(1-t.z)*t.w;e>p&&(p=e),t.x<m&&(m=t.x),t.x>g&&(g=t.x),t.y<h&&(h=t.y),t.y>_&&(_=t.y)}}}if(o>.04&&Lt>.05){let e=D(o*.56,.18,.88),t=Ke[0],n=Math.hypot(c-t.x,l-t.y);t.w<=.001||n>=.011?(Hn(c,l,e),p=Math.max(p,e)):(t.set(c,l,0,Math.max(t.w*.92,e)),p=Math.max(p,t.w)),c<m&&(m=c),c>g&&(g=c),l<h&&(h=l),l>_&&(_=l)}let v=!gt&&Lt>.01,y=v&&p>.004;if(B.uniforms.uTrailActive.value=+!!y,y){let e=.22,t=e/Math.max(.25,H);B.uniforms.uTrailBounds.value.set(m-t,h-e,g+t,_+e)}if(!v)B.uniforms.uUseFluidFbo.value=0,B.uniforms.uAnalyticActive.value=0,gn=0,bn=0,wn=0;else if(Ee&&F&&Fe){if(B.uniforms.uUseFluidFbo.value=1,u>.001&&(Sn=c,Cn=l,wn=Math.max(wn,u)),(bn>.001||wn>.001)&&(Tn=4.5),Tn>0){Tn=Math.max(0,Tn-e),gn=Math.min(gn+e,hn*2.5),bn>.001&&gn<hn&&(gn=hn);let t=Math.min(2,Math.floor(gn/hn)),n=F,r=Fe;for(let e=0;e<t;e+=1){gn-=hn,I.uniforms.uPrevState.value=n.texture,I.uniforms.uDecay.value=.976+xt*.008,I.uniforms.uBurstPos.value.set(vn,yn),I.uniforms.uBurstStrength.value=bn,I.uniforms.uBurstRadius.value=xn,I.uniforms.uMarbleWavePos.value.set(Sn,Cn),I.uniforms.uMarbleWaveStrength.value=wn,I.uniforms.uMarbleWaveRadius.value=G*.92,M.setRenderTarget(r),M.render(Be,ze);let e=n;n=r,r=e,bn=0,wn=0}F=n,Fe=r}else gn=0,bn=0,wn=0}else{B.uniforms.uUseFluidFbo.value=0;let t=e/2.1,n=!1;for(let e=0;e<8;e+=1){let r=qe[e];r.w>.001&&(r.z=Math.min(1,r.z+t),r.z>=1?r.w=0:n=!0)}bn>.001&&(Ye(vn,yn,bn),n=!0),u>=.31&&(Ye(c,l,u*.85),n=!0),B.uniforms.uAnalyticActive.value=+!!n,bn=0}R.position.x=kt*.14,R.position.y=At*.1,R.position.z=(R.aspect<.82?8.2:7.3)+yt*.5,R.lookAt(0,0,-.4),R.updateMatrixWorld(),Ze.updateMatrixWorld();let b=.36;if(v){st.copy(Ze.matrixWorld).invert();let e=c*2-1,t=l*2-1;Wn(e,t,ft)&&(Bt=ft.x,Vt=ft.y,Wn(e,t+G*2,pt)&&(b=D(ft.distanceTo(pt),.18,.95)))}let x=v?Rt*Lt:0;if(B.uniforms.uFluidTex.value=F?F.texture:Ne,B.uniforms.uTime.value=Fn,B.uniforms.uThemeDark.value=vt,B.uniforms.uAuthBlend.value=yt,B.uniforms.uSurge.value=xt,B.uniforms.uVariantSweep.value=W,B.uniforms.uPointer.value.set(kt,At),B.uniforms.uMarbleUv.value.set(c,l),B.uniforms.uMarbleOpacity.value=v?Lt:0,B.uniforms.uMarbleClothPos.value.set(Bt,Vt),B.uniforms.uMarbleClothRadius.value=b,B.uniforms.uMarbleSink.value=x,B.uniforms.uMarbleVel.value.set(J,Y),v){Ie?(M.setRenderTarget(Ie),M.render(L,R),M.setRenderTarget(null),M.autoClear=!0,M.render(Qe,ze)):(M.setRenderTarget(null),M.autoClear=!0,M.render(L,R));let e=Math.hypot((c-Tt)*H,l-Et),t=1-Un(W-.26,W+.04,e),n=Ct+(wt-Ct)*t,r=1-D(Rt,0,1.85)*.072,i=G*2*r;it.position.set(K,q,0),it.scale.set(i,i,i),rt.uniforms.uTime.value=Fn,rt.uniforms.uThemeDark.value=vt,rt.uniforms.uMarbleOpacity.value=Lt,rt.uniforms.uMarbleAurora.value=n,rt.uniforms.uMarbleSink.value=Rt,M.autoClear=!1,M.render(V,tt),M.autoClear=!0}else M.setRenderTarget(null),M.autoClear=!0,M.render(L,R);if(ue){M.autoClear=!1,M.clearDepth();try{_t=!!ue({renderer:M,width:mt,height:ht,dt:e,elapsed:Fn,reducedMotion:j,isSoftwareGl:N||w})}finally{M.autoClear=!0}}else _t=!1},Xn=e=>{if(!(En||An)){if(qn)Jn=!0;else{qn=!0;try{Yn(e)}finally{qn=!1}if(Jn&&!En&&!An&&!On&&!kn){Jn=!1,qn=!0;try{Yn(.001)}finally{qn=!1}}}}},Zn=()=>En||j||On||kn||An,Qn=()=>{if(Nn&&=(window.cancelAnimationFrame(Nn),0),Pn){let e=M.getContext();if(typeof WebGL2RenderingContext<`u`&&e instanceof WebGL2RenderingContext)try{e.deleteSync(Pn)}catch{}Pn=null}},$n=()=>{jn&&=(window.cancelAnimationFrame(jn),0),Mn&&=(window.clearTimeout(Mn),0),Qn()},er=e=>{if(Zn())return;let t=M.getContext();if(typeof WebGL2RenderingContext<`u`&&t instanceof WebGL2RenderingContext){Qn();let n=t.fenceSync(t.SYNC_GPU_COMMANDS_COMPLETE,0);if(n){Pn=n,t.flush();let r=()=>{Nn=0,Zn()||Pn!==n?Qn():t.clientWaitSync(n,0,0)===t.TIMEOUT_EXPIRED?Nn=window.requestAnimationFrame(r):(Qn(),Mn=window.setTimeout(()=>{Mn=0,e()},Zt?16:80))};Nn=window.requestAnimationFrame(r);return}}Mn=window.setTimeout(()=>{Mn=0,e()},Zt?16:80)},tr=()=>{Zn()||(N?er(()=>{Zn()||dr(performance.now())}):jn||=window.requestAnimationFrame(dr))},nr=()=>{if(Dn){if(Zn())$.fpsTier=`paused`,$n();else if(!jn&&!Mn&&!Nn){let e=performance.now();In=e,le($,e),tr()}}},rr=!1,ir=e=>{!w&&!rr&&$.committedFrames<=5&&(rr=!0,A?.(e))},ar=e=>{e.preventDefault(),An=!0,S.style.opacity=`0`,O?.(!0),nr(),ir(`context_lost_frame_${$.committedFrames}`)},or=()=>{An=!1,Le(F),Le(Fe),gn=0,In=performance.now(),le($,In),ve?.(M),Dn?(ur(.016),S.style.opacity=``,O?.(!1),nr()):hr().catch(gr)};S.addEventListener(`webglcontextlost`,ar,!1),S.addEventListener(`webglcontextrestored`,or,!1);let sr=()=>{On=document.hidden,nr()};document.addEventListener(`visibilitychange`,sr);let cr=null,lr=0,ur=e=>{if(Dn)try{Xn(e)}catch(e){cr=e instanceof Error?e.message:String(e)}},dr=e=>{if(jn=0,Zn())return;let t=performance.now(),n=typeof e==`number`&&Number.isFinite(e)&&Math.abs(e-t)<500?e:t;if(!N){ae($,n);let e=Math.hypot(J,Y),t=nn||X||Zt||Jt||e>.08||Math.abs(zt)>.055||W<2.15||Math.abs(U-vt)>.01||Math.abs(bt-yt)>.01||Math.abs(St-xt)>.01,r=_t||e>.018||Math.abs(zt)>.015||Math.hypot(jt,Mt)>.05||Math.hypot(Dt-kt,Ot-At)>.012||Tn>.05||bn>.001,i=oe($,n,{paused:!1,isBoostActive:t,isStandardActive:r,boostHoldMs:650,idleHoldMs:1800});if(!se($,n,i)){$.skippedFrames+=1,tr();return}let a=performance.now(),o=(n-In)/1e3,s=Number.isFinite(o)?D(o,.001,.05):.016;In=n,$.lastCommitNow=n,$.committedFrames+=1,Fn+=s,ur(s),ce($,Math.max(0,performance.now()-a),n,i),tr();return}let r=(n-In)/1e3,i=Number.isFinite(r)?D(r,.001,.05):.016;In=n,$.lastCommitNow=n,$.committedFrames+=1,Fn+=i,ur(i),(nn||X||Zt||Jt||Math.hypot(J,Y)>.018||Math.hypot(Dt-kt,Ot-At)>.012)&&(Qt=n+1200),n<Qt&&tr()};Kn(ke,P),S.style.opacity=`0`;let fr=()=>{if(Dn=!0,ur(.016),M.getContext()?.isContextLost()||cr){An=!!M.getContext()?.isContextLost(),S.style.opacity=`0`,An&&(Dn=!1);let e=cr?`initial_render_error:${cr}`:`context_lost_after_first_frame`;k?.(e),O?.(!0),ir(e)}else S.style.transition=S.style.transition||`opacity 400ms ease`,S.style.opacity=``,O?.(!1),C.onFirstFrame?.(N),nr()},pr=[[Be,ze,Fe],[L,R,Ie],[L,R,null],[Qe,ze,null],[V,tt,null]],mr=0,hr=async()=>{let e=++mr,t=performance.now(),n=()=>En||An||e!==mr;C.onFirstFrame&&te.mark(`base compile`);let r=[];for(let[e,t,i]of pr){if(n())return;if(i||e!==Be&&(e!==Qe||Ie)){M.setRenderTarget(i);try{r.push(M.compileAsync(e,t).catch(()=>!1))}finally{M.setRenderTarget(null)}await new Promise(e=>window.setTimeout(e,0))}}await ee(M,r,t,n),n()||fr()},gr=()=>{En||An||M.getContext()?.isContextLost()||(S.style.opacity=``,k?.(`compile failed or timed out`),O?.(!0))};return hr().catch(gr),{setTheme(e,t=!1){U=+!!e,T($,performance.now(),!0),(t||j)&&(vt=U,ur(.001))},setStage(e){bt=+(e===`auth`),St=+(e===`portal`),T($,performance.now(),!0),j&&(yt=bt,xt=St,ur(.001))},setPaused(e){kn!==e&&(kn=e,nr())},setReducedMotion(e){let t=!!e;j!==t&&(j=t,j&&(vt=U,yt=bt,xt=St,W=2.2,Ct=wt,B.uniforms.uPrevVariant.value=wt,J=0,Y=0,Jt=!1,Zt=!1,Rt=1.24,zt=0),nr(),En||An||On||kn||ur(.001))},setVariant(e,t,n){let r=+(e===`aurora`);if(r===wt&&W>=2)return;T($,performance.now(),!0);let i=typeof t==`number`&&Number.isFinite(t)?D(t*.5+.5,.02,.98):.14,a=typeof n==`number`&&Number.isFinite(n)?D(n*.5+.5,.02,.98):.92;if(Ct=wt,wt=r,Tt=i,Et=a,B.uniforms.uPrevVariant.value=Ct,B.uniforms.uNextVariant.value=wt,B.uniforms.uVariantOrigin.value.set(i,a),j)W=2.2,Ct=r,B.uniforms.uPrevVariant.value=r,ur(.001);else{W=.01,vn=i,yn=a,bn=.92,xn=.038;let[e,t]=Vn(i*2-1,a*2-1),n=K-e,r=q-t,o=Math.hypot(n,r)||1;J+=n/o*.35,Y+=r/o*.35}},setMarbleControlMode(e){qt!==e&&(qt=e,Jt=!1,Zt=!1,nn=!1,X=!1,fn.length=0,dn=0,e===`click`&&(jt=0,Mt=0,Nt=0,Pt=0,J*=.35,Y*=.35),T($,performance.now(),!0))},launchMarbleStrike(e,t){if(gt||j||En||An)return null;let n=performance.now();T($,n,!0),Zn()||jn||Mn||Nn||nr();let[r,i]=Vn(e,t),a=G*2.2,o=D(r,-H+Wt+a,H-Gt-a),s=D(i,-1+Ht+a,1-Ut-a);Jt=!1,nn=!1,X=!1,fn.length=0,dn=0,$t=o,en=s,tn=n,Zt=!0,rn=!0;let c=o-K,l=s-q,u=Math.hypot(c,l);if(u>.004){let e=D(2.35+u*1.45,2.35,3.9);J=c/u*e,Y=l/u*e;let[t,n]=zn(K,q);vn=t,yn=n,bn=.44,xn=G*1.05,zt+=.85}let[d,f]=zn(o,s);return{u:d,v:f}},cancelMarbleStrike(){Zt=!1,tn=0},setPointer(e,t,n){let r=D(e,-1,1),i=D(t,-1,1);Dt=r,Ot=i;let[a,o]=Vn(r,i),s=a-sn,c=o-cn;if(sn=a,cn=o,on=a,Z=o,qt===`click`||Zt)return;let l=Math.hypot(s,c);if(nn){if(T($,performance.now(),!0),dn+=l,pn(a,o),l>8e-4&&(rn=!0),j&&!gt&&l>8e-4){let e=G*2.2,t=X?a:K+s,n=X?o:q+c;K=D(t,-H+Wt+e,H-Gt-e),q=D(n,-1+Ht+e,1-Ut-e),En||An||On||kn||ur(.016)}else!X&&l>8e-4&&(J=D(J+s*12.5,-3.4,3.4),Y=D(Y+c*12.5,-3.4,3.4));Zn()||jn||Mn||Nn||nr()}else if(l>.0015){let e=Math.hypot(a-K,o-q),t=G*3.4,n=e<t;if(T($,performance.now(),n||l>.018),n){rn=!0;let n=.35+.65*(1-e/t);J=D(J+s*14.5*n,-3.2,3.2),Y=D(Y+c*14.5*n,-3.2,3.2),Zn()||jn||Mn||Nn||nr()}}},setPointerDown(e,t,n){if(T($,performance.now(),!0),Zn()||jn||Mn||Nn||nr(),e&&(Zt=!1),qt===`click`){if(e&&typeof t==`number`&&typeof n==`number`){let[e,r]=Vn(t,n),i=G*2.2,a=D(e,-H+Wt+i,H-Gt-i),o=D(r,-1+Ht+i,1-Ut-i);Yt=a,Xt=o,Jt=!0,rn=!0,on=a,Z=o,sn=a,cn=o,ln=a,un=o;let[s,c]=zn(a,o);vn=s,yn=c,bn=.78,xn=.028,j&&!gt&&(K=a,q=o,J=0,Y=0,Jt=!1,En||An||On||kn||ur(.016))}nn=!1,X=!1,fn.length=0,dn=0}else if(e){if(nn=!0,fn.length=0,dn=0,typeof t==`number`&&typeof n==`number`){let[e,r]=Vn(t,n);on=e,Z=r,sn=e,cn=r,ln=e,un=r,pn(e,r),X=Math.hypot(e-K,r-q)<=G*4.6,X&&(rn=!0)}}else{if(nn){let[e,t]=mn(),n=Math.hypot(e,t);if(dn<.04&&n<.18&&!X){rn=!0;let[e,t]=zn(ln,un);vn=e,yn=t,bn=.72,xn=.026;let n=ln-K,r=un-q,i=Math.hypot(n,r);if(i>G*1.4){let e=D(i*1.35,.45,1.75);J+=n/i*e,Y+=r/i*e}}else if(n>.08){rn=!0;let n=X?.92:.72;J=D(J*(1-n)+e*n,-3.5,3.5),Y=D(Y*(1-n)+t*n,-3.5,3.5)}}nn=!1,X=!1,fn.length=0,dn=0}},pushDirectionalSwipe(e,t){if(qt===`click`||!Number.isFinite(e)||!Number.isFinite(t))return;T($,performance.now(),!0),rn=!0;let n=e*H,r=t;J=D(J+n*12,-3.4,3.4),Y=D(Y+r*12,-3.4,3.4),Zn()||jn||Mn||Nn||nr()},pushScrollImpulse(e,t){if(qt===`click`||!Number.isFinite(t)||t===0)return;T($,performance.now(),Math.abs(t)>12),rn=!0;let n=D(-t/240,-1.15,1.15);Y=D(Y+n*.95,-2.6,2.6),J=D(J+Math.sin(Fn*2.1)*Math.abs(n)*.22,-2.6,2.6)},setTilt(e,t,n,r){if(qt===`click`){jt=0,Mt=0;return}jt=D(e,-1,1),Mt=D(t,-1,1);let i=Math.hypot(jt,Mt);i>.05&&(T($,performance.now(),i>.16),Zn()||jn||Mn||Nn||nr()),i>.09&&(rn=!0)},bounceMarble(e,t,n,r,i=.85,a=.62){T($,performance.now(),!0);let o=Math.hypot(e,t)||1,s=e/o,c=t/o;X=!1,Jt=!1,Zt=!1;let l=G*2.2;K=D(K+n,-H+Wt+l,H-Gt-l),q=D(q+r,-1+Ht+l,1-Ut-l);let u=J*s+Y*c;u<0&&(J-=1.6800000000000002*u*s,Y-=1.6800000000000002*u*c);let d=J*s+Y*c;if(d<a){let e=a-d;J+=s*e,Y+=c*e}J=D(J,-3.5,3.5),Y=D(Y,-3.5,3.5);let[f,p]=zn(K,q);vn=f,yn=p,bn=D(i,.35,1.05),xn=G*1.38,zt+=D(i*2.1,.75,2.6),Tn=4.5},setPlayBounds(e){let t=!rn&&!Zt&&!Jt&&Math.abs(K)<.02&&Math.abs(q-an())<.02;typeof e.restTopWorld==`number`&&Number.isFinite(e.restTopWorld)&&(Kt=e.restTopWorld),typeof e.bottomInsetWorld==`number`&&Number.isFinite(e.bottomInsetWorld)&&(Ht=D(e.bottomInsetWorld,0,1.2)),typeof e.topInsetWorld==`number`&&Number.isFinite(e.topInsetWorld)&&(Ut=D(e.topInsetWorld,0,1.2)),typeof e.leftInsetWorld==`number`&&Number.isFinite(e.leftInsetWorld)&&(Wt=D(e.leftInsetWorld,0,Math.max(.2,H*.6))),typeof e.rightInsetWorld==`number`&&Number.isFinite(e.rightInsetWorld)&&(Gt=D(e.rightInsetWorld,0,Math.max(.2,H*.6)));let n=G*2.2;K=D(K,-H+Wt+n,H-Gt-n),q=t?an():D(q,-1+Ht+n,1-Ut-n)},setExternalMarbleHidden(e){gt!==e&&(gt=e,e&&(Lt=0,nn=!1,X=!1,Jt=!1,Zt=!1),T($,performance.now(),!0),En||An||On||kn||ur(.001))},resetHeroMarble(){let e=G*2.2;K=D(0,-H+Wt+e,H-Gt-e),q=an(),J=0,Y=0,Jt=!1,Zt=!1,nn=!1,X=!1,rn=!1,Rt=1.24,zt=0,T($,performance.now(),!0)},getMarbleSnapshot(e){return Q.u=Ln(K),Q.v=Rn(q),Q.radiusNormY=G,Q.vx=J,Q.vy=Y,Q.speed=Math.hypot(J,Y),Q.aspect=H,Q.isGrabbing=X,Q.userDriven=rn,Q.elapsed=Fn,e?Object.assign(e,Q):{...Q}},getDiagnostics(){let[e,t]=zn(K,q);try{let e=M.getContext(),t=e?e.getError():-1;t!==0&&(lr=t)}catch{}return{committedFrames:$.committedFrames,skippedFrames:$.skippedFrames,fpsTier:$.fpsTier,detectedRefreshHz:$.detectedRefreshHz,reducedMotion:j,paused:kn,isDocHidden:On,isContextLost:An,isSoftwareGl:N,isIosSafari:ye,safeMode:w,useHalfFloat:Ee,antialias:!!M.getContextAttributes?.()?.antialias,dpr:M.getPixelRatio(),canvasW:S.width,canvasH:S.height,marbleU:Number(e.toFixed(3)),marbleV:Number(t.toFixed(3)),marbleSpeed:Number(Math.hypot(J,Y).toFixed(3)),elapsed:Number(Fn.toFixed(2)),glError:lr,glRenderer:Se,parallelCompile:xe,lastError:cr}},requestRender(){T($,performance.now(),!0),j&&!En&&!An&&!On&&!kn?ur(.016):N&&Mn&&!Zn()?(window.clearTimeout(Mn),Mn=0,jn||=window.requestAnimationFrame(dr)):Zn()||jn||Mn||Nn||nr()},triggerPulse(e,t,n=.72){T($,performance.now(),!0);let r=D(e*.5+.5,.02,.98),i=D(t*.5+.5,.02,.98);vn=r,yn=i,bn=D(n,.22,1.05),xn=.026,j&&ur(.016)},triggerLoginSurge(e,t){T($,performance.now(),!0),St=1},resize:Kn,dispose(){En=!0,$n(),S.removeEventListener(`webglcontextlost`,ar),S.removeEventListener(`webglcontextrestored`,or),S.style.opacity=``,document.removeEventListener(`visibilitychange`,sr),_e?.(),F?.dispose(),Fe?.dispose(),Ie?.dispose(),Ne.dispose(),Re.dispose(),I.dispose(),We.dispose(),B.dispose(),$e.dispose(),nt.dispose(),rt.dispose(),M.dispose()}}}function ve(e,t,n){let r=Math.max(1,n.width),i=Math.max(1,n.height);return{nx:(e-n.left)/r*2-1,ny:1-(t-n.top)/i*2}}const O=(e,t,n)=>Math.max(t,Math.min(n,e)),k=(e,t,n)=>e+(t-e)*n,A=(e,t,n)=>{let r=O((n-e)/(t-e),0,1);return r*r*(3-2*r)},j=e=>{let t=Math.sin(e*127.1+311.7)*43758.5453;return t-Math.floor(t)},ye=e=>{let t=Math.floor(e),n=e-t,r=n*n*(3-2*n);return k(j(t),j(t+1),r)},M=e=>ye(e)*.62+ye(e*2.4+11.3)*.26+ye(e*5.2+27.1)*.12,be=[0,5,9,14],xe=[[.2,41,40],[.45,81,100],[.7,114,174],[1,124,203],[1.3,126,214],[1.6,132,238],[2,138,257],[2.25,142,265],[2.5,152,284],[2.75,161,303],[3,165,311]];function Se({top:e,bottom:t,right:n,lastRight:r}){let i=Math.min(t-e-4,60),a=i*74/100,o=n-a;return i<=0||o<r+12?null:{left:o,bottom:t-3,width:a,height:i}}function N(e,t,n){let r=n&&e-2<4,i=Math.min(t-e-3,r?4:1/0);return{peak:r?Math.max(0,i):n?e-2:1/0,front:i,rim:r}}function Ce({left:e,top:t,width:n,height:r},i){let a=i?.tops??[],o=Math.min(1,...a),s=(i?.bottom??0)-o;if(s<=0)return{x:e,y:t,w:n,front:r*.15,offsets:[0]};let c=e=>e<=o+s*.22,l=a.findIndex(c),u=a.findLastIndex(c),d=r*s*.15,f=a.slice(l,u+1).map(e=>Math.min(d,(e-o)*r));return{x:e+n*l/a.length,y:t+o*r,w:n*f.length/a.length,front:d,offsets:f}}const we=/* @__PURE__ */ new WeakMap;function Te(e){if(!e.complete||!e.naturalWidth)return null;if(we.has(e))return we.get(e);let t=null;try{if(new URL(e.src).origin===location.origin){let n=document.createElement(`canvas`),r=n.width=160,i=n.height=Math.round(r*e.naturalHeight/e.naturalWidth),a=n.getContext(`2d`);a.drawImage(e,0,0,r,i);let{data:o}=a.getImageData(0,0,r,i),s=Array(r).fill(1),c=0;for(let e=0;e<r*i;e++){if(o[e*4+3]<64)continue;let t=Math.floor(e/r);s[e%r]===1&&(s[e%r]=t/i),c=(t+1)/i}t={tops:s,bottom:c}}}catch{}return we.set(e,t),t}function Ee(e){return .45+.55*A(0,13,Math.abs(e))}function De(e,t,n,r){let i=10+n;for(let a of r){let r=Math.max(a.left-e,e-a.right,0),o=Math.max(a.top-t,t-a.bottom,0);if(!(r>=i||o>=i)&&(i=Math.min(i,Math.hypot(r,o)),i<=n))return 0}return A(0,10,i-n)}const Oe=.18,ke=2.2,P=1.5,Ae=1.2;function je(e){return Math.imul(e|0,1664525)+1013904223>>>0}function Me(e){return(e>>>0)/4294967296}function Ne(e,t,n=220,r=null){let i=r||{x:0,y:0};if(!Number.isFinite(e)||!Number.isFinite(t)||!Number.isFinite(n)||n<=0)return i.x=0,i.y=0,i;let a=Math.hypot(e,t);if(a<=1e-6)return i.x=0,i.y=0,i;let o=Math.tanh(a/n);return i.x=e/a*o,i.y=t/a*o,i}function Pe(e,t,n,r,i,a=null){let o=a||{value:0,velocity:0},s=Number.isFinite(e)?e:0,c=Number.isFinite(t)?t:0,l=Number.isFinite(n)?n:0;if(!Number.isFinite(i)||i<=0)return o.value=s,o.velocity=c,o;if(!Number.isFinite(r)||r<=1e-5)return o.value=l,o.velocity=0,o;let u=2/r,d=Math.exp(-u*i),f=s-l,p=(c+u*f)*i,m=(c-u*p)*d,h=l+(f+p)*d,g=l-s,_=h-l;return(g*_>0||g===0&&_!==0)&&(h=l,m=0),o.value=h,o.velocity=m,o}function F(e,t,n=null){let r=n||{yaw:0,pitch:0,eyeX:0,eyeY:0,glintX:0,glintY:0},i=Number.isFinite(e)?O(e,-1,1):0,a=Number.isFinite(t)?O(t,-1,1):0;return r.yaw=i*.26,r.pitch=a*.16,r.eyeX=i*1.3,r.eyeY=a*Ae,r.glintX=i*.5,r.glintY=a*.45,r}function Fe(e,t=ke,n=null){let r=n||{gazeX:0,gazeY:0,tilt:0};if(!Number.isFinite(e)||!Number.isFinite(t)||t<=0||e<=0||e>=t)return r.gazeX=0,r.gazeY=0,r.tilt=0,r;let i=e/t,a=0,o=0,s=0;if(i<.16){let e=A(0,.16,i);a=-.78*e,o=-.06*e,s=.05*e}else if(i<.39)a=-.78,o=-.06,s=.05;else if(i<.57){let e=A(.39,.57,i);a=k(-.78,.78,e),o=k(-.06,-.04,e),s=k(.05,-.05,e)}else if(i<.8)a=.78,o=-.04,s=-.05;else{let e=A(.8,1,i);a=k(.78,0,e),o=k(-.04,0,e),s=k(-.05,0,e)}return r.gazeX=a,r.gazeY=o,r.tilt=s,r}function Ie(e,t=P){if(!Number.isFinite(e)||!Number.isFinite(t)||t<=0||e<=0||e>=t)return 0;let n=e/t,r=A(0,.22,n)*(1-A(.78,1,n)),i=O((n-.16)/.68,0,1)*Math.PI*6;return r*(1.18+.28*Math.sin(i))}function Le({onFailure:e,canvas:t,stage:n,dock:r=null,getCapElements:i,getDockButtons:a,getGazePoint:o=null,manButton:s=null,reducedMotion:c=!1,theme:l=`dark`,level:u=3,showFlakes:d=!1,stills:f=null,onFirstFrame:p}){let m=!!c,h=!1,g=!1,_=!1,v=0,y=0,b=!1,x=!1,S=!1,ee=!0,C=1,w=0,te=0,ne=!0,re=null,ie=null,ae=null,T=0,E=0,oe=!1,se=!0,ce=!1,le=!0,ue=0,de=0,fe=0,D=1369949137,pe=(e,t)=>(D=je(D),k(e,t,Me(D))),me=!1,he=!1,ge=0,_e=0,ve=0,we=0,Le=!1,Re=0,ze=0,Be=0,I=0,L=0,Ve=0,He=0,Ue=0,R=0,z=pe(9,16),We=pe(40,70),Ge=0,Ke=``,qe=!1,Je=0,Ye=null,Xe={x:0,y:0},B={value:0,velocity:0},Ze={gazeX:0,gazeY:0,tilt:0},Qe={yaw:0,pitch:0,eyeX:0,eyeY:0,glintX:0,glintY:0},$e=e=>{let t=typeof e==`string`?{stop:0,light:1,medium:2,strong:3}[e.toLowerCase()]??+e:+e;return O(Math.round(t)||0,0,3)},V={level:$e(u),theme:l===`light`?`light`:`dark`,showFlakes:!!d,W:0,H:0,dockRect:{x:0,y:0,w:0,h:0},el:0,intro:{active:!1,t:0,dur:4.35}},et=(e=V.W)=>Math.min(devicePixelRatio||1,(e||innerWidth)<520?1.75:2),tt=()=>V.W<620?40:120,nt=[],rt=[],it=document.createElement(`canvas`);it.width=it.height=32;function at(){let e=it.getContext(`2d`);if(!e)return;e.clearRect(0,0,32,32);let t=e.createRadialGradient(16,16,0,16,16,16),n=V.theme===`light`;t.addColorStop(0,`#fff`),t.addColorStop(n?.62:.72,`#fff`),t.addColorStop(n?.82:.86,n?`rgba(214,209,202,.34)`:`rgba(255,255,255,.5)`),t.addColorStop(1,n?`rgba(200,194,186,0)`:`rgba(255,255,255,0)`),e.fillStyle=t,e.fillRect(0,0,32,32)}at();let ot=()=>V.theme===`light`?2.2:1,st={x:0,y:0,diameter:0,alpha:0};function ct(e){let t=e.x*V.W,n=e.y*V.H,r=(V.W<620?1.5:2)*(1+e.sz)*ot();return st.x=t,st.y=n,st.diameter=r,st.alpha=De(t,n,r/2,rt),st}function lt({w:e,h:t,r:n,kind:r,front:i,offsets:a=null},o){let s=.5-.5*Math.cos(Math.PI*o),c=r===`logo`?0:Math.min(n,t/2,e/2),l=c*.24,u=l+s*(e-2*l),d=Math.min(u,e-u),f=O((d-l)/Math.max(4,c*.68),0,1),p=Math.sqrt(f*(2-f)),m=c-Math.sqrt(Math.max(0,c**2-Math.max(0,c-d)**2));if(a){let e=Math.round(s*(a.length-1)),t=t=>a[O(e+t,0,a.length-1)];m=(t(-2)+2*t(-1)+3*t(0)+2*t(1)+t(2))/9}let h=1-Math.sqrt(1-O(1-(d-l)/5,0,1)**2);return{dx:u,dropY:Math.min(m,i),edge:p,tip:h}}function ut(e,t){let{front:n,rim:r,peak:i}=e.rect,{dx:a,dropY:o,edge:s,tip:c}=e.profile[t],l=Math.min(i,e.h[t]),u=e.kind===`logo`,d=u?1+2*ye(a/4+e.seed):1+l*(.22+.3*ye(a/17+e.seed)),f=r?n:o,p=c*Math.min(4,.32*e.h[e.segs/2],Math.max(0,i-l));return{dx:a,top:f-l-p-(u?.65*f*s*Math.min(1,l/3):0),bottom:Math.min(n,f+d*s*Math.min(1,l))-p}}function dt(e){e.height=Math.max(...e.h),e.sections=e.profile.map((t,n)=>ut(e,n)),e.dirty=!1}function ft(e,t){if(V.level===0)return 0;let{dx:n,edge:r}=e.profile[t],{rim:i,peak:a,tail:o,w:s}=e.rect,c=n/s,l=e.kind===`logo`?.38+.32*Math.sin(Math.PI*c):e.kind===`circle`?.76:e.kind===`dock`?1:.84,u=V.W<620&&e.kind!==`dock`,d=be[V.level]*l*(u?.65:1),f=.72+.56*M(n/23+e.seed),p=o==null?1:Ee(n-o);return(i?a:Math.min(a,d*f))*r*p}let pt=Array.from({length:300},()=>({a:0,x:0,y:0,z:0,vx:0,vy:0,vz:0,sx:1,sy:1,sz:1,rx:0,ry:0,rz:0,vr:0,landed:0})),mt=Array.from({length:380},()=>({a:0,x:0,y:0,z:0,vx:0,vy:0,size:3})),ht=Array.from({length:120},()=>({x:Math.random(),y:Math.random(),s:24+Math.random()*44,w:Math.random()*6.28,amp:10+Math.random()*18,sz:Math.random()})),gt=0,_t=0;function H(e,t,n,r,i,a,o=14){if(!m){(i>0||a>0)&&(ce=!0);for(let a=0;a<i;a++){let i=pt[gt++%300];i.a=.9+Math.random()*.45,i.x=e+(Math.random()-.5)*o,i.y=t+Math.random()*4,i.z=(Math.random()-.3)*18,i.vx=n+(Math.random()-.5)*145,i.vy=r+65+Math.random()*175,i.vz=(Math.random()-.3)*70;let a=1.6+Math.random()**1.7*3.8;i.sx=a*(.7+Math.random()*.85),i.sy=a*(.45+Math.random()*.65),i.sz=a*(.65+Math.random()*.75),i.rx=Math.random()*6.28,i.ry=Math.random()*6.28,i.rz=Math.random()*6.28,i.vr=(Math.random()-.5)*11,i.landed=0}for(let i=0;i<a;i++){let i=mt[_t++%380];i.a=.7+Math.random()*.5,i.x=e+(Math.random()-.5)*(o+8),i.y=t+Math.random()*5,i.z=(Math.random()-.3)*20,i.vx=n*.65+(Math.random()-.5)*130,i.vy=r*.55+30+Math.random()*110,i.size=2+Math.random()*3.6}}}function vt(e,t=null){let{x:n,y:r,w:i}=e.rect,a=t??n+i*.5;for(let o=0;o<=e.segs;o++){let{dx:s}=e.profile[o],c=s/i,l=n+s,u=e.h[o];if(u>.35){let n=(l-a)/Math.max(24,i*.5),s=t===null?.06:O(Math.abs(n)*.18,0,.22),d=u*(1-s);if(e.h[o]=u*s,e.cool[o]=1.1+Math.random()*.9,d>.7&&o%2==0&&!m){let e=t===null?(c-.5)*2:Math.sign(l-a||Math.random()-.5),i=t===null?65:150*(1.25-O(Math.abs(n)*.55,0,.85));H(l,-r+2,e*i,t===null?55:95,Math.min(3,Math.ceil(d/2.2)),Math.min(4,Math.ceil(d/1.4)),8)}}else e.cool[o]=.9}e.dirty=!0,se=!0}let U={growth:0,targetGrowth:0,x:0,y:0,scale:1,angle:0,angVel:0,scarfAngle:0,scarfVel:0,nodAngle:0,nodVel:0,lookY:0,targetLookY:0,armLift:0,armLiftVel:0,waveTimer:0,waveDuration:P,waveAngle:0,recoilX:0,recoilVel:0,squash:0,squashVel:0,gazeX:0,gazeY:0,gazeVelX:0,gazeVelY:0,headYaw:0,headPitch:0,headRoll:0,blink:1,leftLift:0,rightLift:0,headTilt:0,headTiltVel:0,eyeX:0,eyeY:0,glintX:0,glintY:0};function yt(){if(!f)return!1;let e=wt();return!!(f.get(V.theme,`adult`)&&(e>=3||e<.01||f.get(V.theme,`grow`)))}function bt(){let e=(a?a():[])[3];ie=e?nt.find(t=>t.el===e):null;let t=ie?.rect;if((!t||!t.w)&&e&&e.isConnected){let r=n.getBoundingClientRect(),i=e.getBoundingClientRect();i.width>0&&i.height>0&&(t={x:i.left-r.left,y:i.top-r.top,w:i.width,h:i.height})}if(!t||!t.w)return{x:V.W*.82,y:-V.H+60,scale:1};let r=V.W<520,i=r?.98:1.6;return{x:t.x+t.w*(r?.55:.72),y:-t.y+1,scale:i}}let xt={y:0,width:0,height:0};function St(e,t){let n=k(17.8,25.8,A(1,3,e));if(!ne||!ie)return xt.y=0,xt.width=n*1.65,xt.height=6,xt;let r=U.x+U.recoilX-ie.rect.x,i=0;for(;i<ie.segs&&ie.profile[i].dx<r;)i++;let a=-(ie.rect.y+U.y+ie.sections[i].top)/t;return xt.y=O(a,0,16),xt.width=n*2.24,xt.height=10,xt}function Ct(e){let t=n.querySelector?.(`.site-bottombar-tray`),r=t?.querySelector(`.site-bottombar`);if(!r)return null;let i=t.getBoundingClientRect(),a=getComputedStyle(t);if(!i.width||!i.height||a.visibility!==`visible`||+a.opacity==0)return null;let o=i.left+parseFloat(a.paddingLeft);for(let e of r.querySelectorAll(`.site-bottombar-rights, a, button`)){let t=e.getBoundingClientRect();if(!t.width||!t.height)continue;let n=getComputedStyle(e);n.visibility===`visible`&&+n.opacity>0&&(o=Math.max(o,t.right))}let s=Se({top:i.top+parseFloat(a.borderTopWidth)+parseFloat(a.paddingTop),bottom:i.bottom-parseFloat(a.borderBottomWidth)-parseFloat(a.paddingBottom),right:i.right-parseFloat(a.paddingRight),lastRight:o}),c=e.top+V.dockRect.y+V.dockRect.h;return!s||s.bottom>e.bottom||s.bottom-s.height<c?null:{x:s.left+s.width/2-e.left,y:e.top-s.bottom,scale:s.height/100}}function wt(){return ne?U.growth:ae&&x&&V.level?3:0}function Tt(){let e=ne?re:ae;e&&Object.assign(U,e),le=!0}function Et(){ne=ee,C=1,Tt(),Dt()}let W={hidden:null,left:NaN,top:NaN,width:NaN,height:NaN};function Dt(){if(!s)return;let e=!ee||!ne||!(U.growth>.3);if(W.hidden!==e&&(W.hidden=e,s.hidden=e),!e){let e=56*U.scale,t=k(62,98,A(1,3,U.growth))*U.scale,n=Math.round(U.x-e*.5),r=Math.round(-U.y-t),i=Math.round(e),a=Math.round(t);W.left!==n&&(W.left=n,s.style.left=`${n}px`),W.top!==r&&(W.top=r,s.style.top=`${r}px`),W.width!==i&&(W.width=i,s.style.width=`${i}px`),W.height!==a&&(W.height=a,s.style.height=`${a}px`)}}function Ot(){R>0&&(R=0,z=pe(9,16)),U.waveTimer=0,U.waveAngle=0,U.leftLift=U.armLift,U.headRoll-=U.headTilt,U.headTilt=U.headTiltVel=0,Ke=``,Je=0}function kt(e=P,t=`click`,n=!0){return h||m||wt()<2.5?!1:(R>0&&(R=0,z=pe(9,16)),U.waveDuration=e,U.waveTimer=e,U.waveAngle=0,U.leftLift=U.armLift,U.headRoll-=U.headTilt,U.headTilt=U.headTiltVel=0,Ke=t,n&&(Ge=4),X(),!0)}function At(e,t=.65,n=!0){if(m||U.growth<.25)return;Ot();let r=n?1:-1,i=U.growth;if(i<1.5){let n=r*O(e*.0135,3.8,7.6)*(.75+.4*t);U.angVel=O(U.angVel-n,-10.5,10.5),U.squashVel+=3.2}else if(i<2.5){let t=r*O(e*.0075,2.1,4.4);U.angVel=O(U.angVel-t,-7.2,7.2),U.scarfVel+=t*1.15,U.squashVel+=2}else{let t=r*O(e*.0042,1.1,2.6);U.angVel=O(U.angVel-t,-4.5,4.5),U.recoilVel+=r*32,U.scarfVel+=t*1.5,U.armLiftVel+=4.5,U.squashVel+=1.2}}function jt(e){m||U.growth<.35||(U.nodVel+=4.2,U.targetLookY=e<U.x?-.28:.22)}function Mt(e){if(h||m||!g||document.hidden||!ee||!ne||(X(),Ot(),E=1.4,oe=e===3&&U.growth>=2.5,e===3))return;qe=!1;let t=(a?a():[])[e];if(!t)return;let r=nt.find(e=>e.el===t),i;if(r&&r.rect.w>0)i=r.rect.x+r.rect.w*.5;else if(t.isConnected){let e=n.getBoundingClientRect(),r=t.getBoundingClientRect();i=r.left-e.left+r.width*.5}else return;jt(i)}function Nt(e,t,n=600){if(h||m||!g||document.hidden)return;X(),E=0;let r=(a?a():[])[e],i=r?nt.find(e=>e.el===r):null;if(i&&vt(i,t??null),e===3&&ee&&ne&&U.growth>=.4){let e=qe&&U.growth>=2.5;qe=!1,T=.6;let r=U.growth>=2.5,i=t==null||t<=U.x;At(n,r?.9:.65,i),e&&(Je=.9),H(r?U.x-36.4*U.scale:U.x-(U.growth<1.5?25:27)*U.scale,r?U.y+53.5*U.scale:U.y+(U.growth<1.5?35:46)*U.scale,r?-95:-45,75,10,14,10)}}function Pt(e){if(h||m||!g||document.hidden||!e)return;X();let t=nt.find(t=>t.el===e);t&&vt(t)}function Ft(e){if(!h&&(V.level=$e(e),Rt(),V.intro.active=!1,se=!0,X(),x&&(U.targetGrowth=V.level,(m||!ee)&&(U.growth=V.level)),m)){for(let e of nt){e.cool.fill(0);for(let t=0;t<=e.segs;t++)e.h[t]=ft(e,t);e.dirty=!0}se=!1,Dt(),le=!0,Qt()}}function G(e){h||(X(),V.theme=e===`light`?`light`:`dark`,at(),Z?.applyTheme?.(),m&&(le=!0,Qt()))}function K(){E=0,T=0,qe=!1,Je=0,R=0,Ke=``,Ve=0,He=0,Ue=0,U.angle=0,U.angVel=0,U.scarfAngle=0,U.scarfVel=0,U.nodAngle=0,U.nodVel=0,U.lookY=0,U.targetLookY=0,U.armLift=0,U.armLiftVel=0,U.waveTimer=0,U.waveDuration=P,U.waveAngle=0,U.recoilX=0,U.recoilVel=0,U.squash=0,U.squashVel=0,U.gazeX=0,U.gazeY=0,U.gazeVelX=0,U.gazeVelY=0,U.headRoll=0,U.blink=1,U.leftLift=0,U.rightLift=0,U.headYaw=0,U.headPitch=0,U.headTilt=0,U.headTiltVel=0,U.eyeX=0,U.eyeY=0,U.glintX=0,U.glintY=0}function It(e){h||ee===e||(ee=e,T=0,e||(K(),V.intro.active&&Y(),x&&(U.growth=U.targetGrowth=V.level)),m||!g?Et():Dt(),m?Qt():X())}function q(e){h||(X(),V.showFlakes=!!e)}function J(e){if(h)return;let t=!!e;if(t!==m){if(m=t,m){Ge=0,nn(!1),Et(),he=!1,Le=!1,V.intro.active=!1,V.intro.t=0,K();for(let e of pt)e.a=0,e.landed=0;for(let e of mt)e.a=0;ce=!1,x&&(U.growth=U.targetGrowth=V.level);for(let e of nt){e.cool.fill(0);for(let t=0;t<=e.segs;t++)e.h[t]=ft(e,t);e.dirty=!0}se=!1,Dt(),le=!0,Qt()}else g&&(we=0,z=pe(9,16),We=pe(40,70),X())}}function Y(){if(!h){X(),x=!0,V.intro.active=!1,U.growth=U.targetGrowth=V.level;for(let e of nt){e.cool.fill(0);for(let t=0;t<=e.segs;t++)e.h[t]=ft(e,t);e.dirty=!0}se=!m,!S&&!m&&wt()>=2.5&&(S=!0,kt(P,`first`,!1)),Dt(),le=!0,m&&Qt()}}function Lt(){h||(X(),x=!0,m?Y():V.level===0?(V.intro.active=!1,V.intro.t=0,U.targetGrowth=0,se=!0,le=!0):(S=V.level===3,V.intro.active=!0,V.intro.t=0,U.growth=.05,U.targetGrowth=.1,U.waveTimer=0,U.waveAngle=0,se=!0,le=!0))}function Rt(){if(!h)try{Ut()}catch{e(`layout error`)}}function zt(e,t,r){let i=t.getBoundingClientRect(),a=parseFloat(getComputedStyle(t,`::after`).left);e.rect.tail=i.left-r.left-e.rect.x+a;let o=0;for(let t=0;t<=e.segs;t++)o=Math.max(o,ft(e,t));let s=parseFloat(getComputedStyle(e.el).borderTopWidth);n.style.setProperty(`--snow-gap`,o+8+s+`px`),n.style.setProperty(`--snow-entry`,`0px`);let c=t.getBoundingClientRect(),l=c.left-r.left-1,u=c.right-r.left+1,d=c.top-r.top-1,f=c.bottom-r.top+7;rt.push({left:l,right:u,top:d,bottom:f}),Bt(l,d,u,f)}function Bt(e,t,r,i){let a=(e,t)=>e+`px `+t+`px`,o=a(e,t),s=[o,a(r,t),a(r,i),a(e,i),o];n.style.setProperty(`--snow-clip`,`polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, `+s.join(`, `)+`)`)}function Vt(){if(h||V.showFlakes)return;n.style.removeProperty?.(`--snow-clip`);let e=n.getBoundingClientRect(),t=n.querySelector?.(`.site-hud-panel, .site-live-app-stage[data-hidden="false"] .site-live-app-phone`);if(t!==pn&&(mn?.disconnect(),pn=t,t&&mn?.observe(t)),!t)return;let r=t.getBoundingClientRect();r.width&&r.height&&Bt(r.left-e.left-1,r.top-e.top-13,r.right-e.left+1,r.bottom-e.top-12)}function Ht(){for(let e of[`--snow-gap`,`--snow-entry`,`--snow-clip`])n.style.removeProperty?.(e)}function Ut(){se=!1;let e=n.getBoundingClientRect();if(de=e.left,fe=e.top,V.W=e.width,V.H=e.height,r){let t=r.getBoundingClientRect();V.dockRect={x:t.left-e.left,y:t.top-e.top,w:t.width,h:t.height}}let t=i&&i()||[],a=/* @__PURE__ */ new Map;for(let e of nt)a.set(e.el,e);let o=/* @__PURE__ */ new Set,s=[];rt.length=0;let c=n.querySelector?.(`.site-view--home`),l=c&&getComputedStyle(c).transform,u=l&&l!==`none`?new DOMMatrixReadOnly(l).m42:0,d=(t,n=0)=>!t.width||!t.height?1/0:(rt.push({left:t.left-e.left,right:t.right-e.left,top:t.top-e.top-n,bottom:t.bottom-e.top-n}),t.top-e.top-n);for(let e of n.querySelectorAll?.(`.site-landing-title, .site-hero-title, .site-hero-eyebrow, .site-hero-subtitle, .site-hero-tech, .site-hero-inception, .site-bottombar, .site-hero-motion-strip`)??[])d(e.getBoundingClientRect(),c?.contains(e)?u:0);let f=n.querySelector?.(`.site-dock-pill-bubble`);f&&V.level||Ht(),V.showFlakes||Vt();for(let n of t){if(!n||!n.el||o.has(n.el)||!n.el.isConnected)continue;let t=n.el,r=n.kind,i=t.getBoundingClientRect();if(i.width<=0||i.height<=0||t.hidden)continue;let l=getComputedStyle(t);if(l.display===`none`||l.visibility===`hidden`||l.visibility===`collapse`||parseFloat(l.opacity)===0)continue;o.add(t);let p=parseFloat(l.borderTopLeftRadius)||0,h=c?.contains(t)?u:0,g=1/0;for(let e of t.childNodes??[])if(e!==f){if(e instanceof Element){if(!e.textContent.trim()&&!e.matches(`svg, img`)&&!e.querySelector(`svg, img`))continue;g=Math.min(g,d(e.getBoundingClientRect(),h))}else if(e.nodeType===Node.TEXT_NODE&&e.textContent.trim()){let t=document.createRange();t.selectNodeContents(e),g=Math.min(g,d(t.getBoundingClientRect(),h))}}let _=i.top-e.top-h,v=N(_,g,!!t.closest?.(`.site-topbar`)),y={x:i.left-e.left,y:_,w:i.width,h:i.height,r:p,kind:r,...v};if(r===`logo`){let n=t.querySelector(`.site-logo-img.is-visible`);if(!n)continue;let r=n.getBoundingClientRect();if(!r.width||!r.height)continue;let i=Ce(r,Te(n));Object.assign(y,i,{x:i.x-e.left,y:i.y-e.top,peak:Math.max(0,i.y-e.top-2),rim:!1})}let b=a.get(t);if(b&&b.kind===r)b.rect=y,b.dirty=!0,a.delete(t);else{let e=ue++,n=r===`logo`?60:r===`circle`?24:44;b={el:t,idx:e,kind:r,segs:n,rect:y,h:new Float32Array(n+1),cool:new Float32Array(n+1),seed:e*7.31+1.7,dirty:!0,mesh:null},Z?.createCapMesh?.(b)}b.profile=Array.from({length:b.segs+1},(e,t)=>lt(y,t/b.segs)),V.level&&f?.parentElement===t&&zt(b,f,e);for(let e=0;e<=b.segs;e++){let t=ft(b,e);b.h[e]=m?t:Math.min(t,b.h[e]),(b.cool[e]>0||t-b.h[e]>.02)&&(se=!0)}s.push(b)}for(let e of a.values())Z?.disposeCapMesh?.(e);nt.length=0,nt.push(...s),re=bt(),ae=Ct(e),Tt(),Dt(),V.W>0&&V.H>0&&(Z?.resize?.(V.W,V.H),cn?.resize(V.W,V.H)),b&&(m||!V.showFlakes)&&Qt(),b&&!V.showFlakes&&Kt()&&!he&&!Le?nn(!0):X()}function Wt(e,t,n){let r=null,i=null,a=null,o=null,s=null,c=null,l=null,u=null,d=null,f=null,p=null,h=null,g=null,_=null,v=null,y=[];function b(){let e=/* @__PURE__ */ new Set,t=/* @__PURE__ */ new Set,n=/* @__PURE__ */ new Set,m=t=>{t&&!e.has(t)&&(e.add(t),t.dispose())},b=e=>{e&&!n.has(e)&&(n.add(e),e.dispose())},x=e=>{if(e&&!t.has(e)){t.add(e);for(let t of[`map`,`bumpMap`,`normalMap`,`roughnessMap`,`metalnessMap`,`emissiveMap`,`alphaMap`,`envMap`])e[t]&&b(e[t]);e.dispose()}};a?.dispose(),b(i?.environment),i&&i.traverse(e=>{e.geometry&&m(e.geometry),Array.isArray(e.material)?e.material.forEach(x):e.material&&x(e.material)});for(let e of[u,d,f,p,h,g,_,v,...y])x(e);for(let e of[s,c,l])b(e);i&&(i.environment=null),o?.shadow?.map&&(o.shadow.map.dispose(),o.shadow.map=null),o?.shadow?.mapPass&&(o.shadow.mapPass.dispose(),o.shadow.mapPass=null),i&&i.clear(),r&&=(r.dispose(),null)}try{r=new e.WebGLRenderer({canvas:t,context:n,alpha:!0,antialias:!0}),r.debug.onShaderError=()=>{throw Error(`shader link failed`)},r.setPixelRatio(et(V.W||innerWidth)),r.toneMapping=e.ACESFilmicToneMapping,r.toneMappingExposure=1.06,i=new e.Scene;let x=new e.OrthographicCamera(0,1,0,-1,-500,500);i.environment=e.createLightweightStudioCubeEnvMap();let S=new e.HemisphereLight(16185855,7308980,.5);o=new e.DirectionalLight(16774888,2.6);let ee=new e.Vector3(-330,330,250).multiplyScalar(.78);o.position.copy(ee),r.shadowMap.enabled=!0,r.shadowMap.type=e.VSMShadowMap,o.castShadow=!0;let w=(V.W||innerWidth)<520,re=e=>{o.shadow.mapSize.setScalar(e?512:1024),o.shadow.radius=e?4.5:9,o.shadow.blurSamples=e?8:14,o.shadow.map&&(o.shadow.map.dispose(),o.shadow.map=null),o.shadow.mapPass&&(o.shadow.mapPass.dispose(),o.shadow.mapPass=null),le=!0};re(w),o.shadow.bias=-6e-4,o.shadow.normalBias=1.2,o.shadow.intensity=.72,Object.assign(o.shadow.camera,{left:-110,right:110,top:120,bottom:-120,near:120,far:720}),i.add(o.target);let ae=new e.DirectionalLight(12768757,.85);ae.position.set(240,160,180),i.add(S,o,ae),s=(()=>{let t=/* @__PURE__ */ new Uint8Array(16384);for(let e=0;e<4096;e++){let n=165+Math.random()*90;t.set([n,n,n,255],e*4)}let n=new e.DataTexture(t,64,64);return n.wrapS=n.wrapT=e.RepeatWrapping,n.needsUpdate=!0,n})(),u=new e.MeshPhysicalMaterial({color:16185596,roughness:.86,metalness:0,bumpMap:s,bumpScale:.65,sheen:.45,sheenColor:new e.Color(16777215),sheenRoughness:.65,emissive:new e.Color(4873602),emissiveIntensity:.07}),d=new e.MeshBasicMaterial({vertexColors:!0,toneMapped:!1,transparent:!0,depthWrite:!1});function T(t){let n=(t.segs+1)*8,r=new e.BufferGeometry;r.setAttribute(`position`,new e.BufferAttribute(new Float32Array(n*3),3)),r.setAttribute(`color`,new e.BufferAttribute(new Float32Array(n*4),4));let a=[];for(let e=0;e<t.segs;e++)for(let t=0;t<7;t++){let n=e*8+t;a.push(n,n+8,n+1,n+1,n+8,n+8+1)}r.setIndex(a),t.mesh=new e.Mesh(r,d),t.mesh.frustumCulled=!1,i.add(t.mesh),t.dirty=!0}function oe(e){e.mesh&&=(i.remove(e.mesh),e.mesh.geometry.dispose(),null)}let se=new e.Color(16777215),ce=new e.Color(14476530),ue=new e.Color(15330286),de=new e.Color(6708308);function fe(e){let{x:t,y:n}=e.rect,r=V.theme===`light`,{position:i,color:a}=e.mesh.geometry.attributes,o=e===ie;e.mesh.position.z=o?74:8,e.mesh.renderOrder=+!!o,dt(e);for(let s=0;s<=e.segs;s++){let{dx:c,top:l,bottom:u}=e.sections[s],d=u-l,f=r?Math.min(1,d/4):0,p=Math.min(.75,d/4),m=(e,r,o,l=1)=>{let u=s*8+e;i.setXYZ(u,t+c,-n-r,0),a.setXYZW(u,o.r,o.g,o.b,l)};m(0,u+4*f,de,0),m(1,u+1.5*f,de,.07*f),m(2,u,de,.18*f),m(3,u,r?ue:ce),m(4,u-p,r?ue:ce),m(5,u-d*(r?.34:.75),se),m(6,l+p,se),m(7,l,r&&!o?ue:se)}e.mesh.visible=e.height>=.12,i.needsUpdate=a.needsUpdate=!0}let D=new e.Group;i.add(D);let pe=new e.Group;D.add(pe);let me=[{lo:[13.4,17.8],hd:[36.6,18.6],neck:24.5},{lo:[16.4,21.6],hd:[48,20.2],neck:33},{lo:[19.4,25.8],hd:[60,21.6],neck:41.6}],he=(e,t,n)=>{let r=Math.max(n-Math.abs(e-t),0)/n;return Math.min(e,t)-r*r*n*.25},ge=(e,t,n)=>{let r=(e,r)=>Math.hypot(t,n-e)-r;return he(r(e.lo[0],e.lo[1]),r(e.hd[0],e.hd[1]-1.8),3.4)},_e=me.map(e=>{let t=e.neck+3.5,n=[];for(let r=0;r<=40;r++){let i=t*r/40,a=0,o=40;for(let t=0;t<26;t++){let t=(a+o)/2;ge(e,t,i)<0?a=t:o=t}n.push({y:i,r:(a+o)/2})}for(let t of n){let n=.05,r=ge(e,t.r+n,t.y)-ge(e,t.r-n,t.y),i=ge(e,t.r,t.y+n)-ge(e,t.r,t.y-n),a=Math.hypot(r,i)||1;r/=a,i/=a;let o=0;for(let n of[3,7,12]){let a=t.r+r*n,s=t.y+i*n;o+=O(Math.min(ge(e,a,s),s+1.5)/n,0,1)/3}t.ao=o}return n}),ve=(e,t,n)=>{let r=Math.floor(e),i=Math.floor(t),a=Math.floor(n),o=e=>e*e*(3-2*e),s=o(e-r),c=o(t-i),l=o(n-a),u=(e,t,n)=>j(e*1.7+t*57.3+n*113.9);return k(k(k(u(r,i,a),u(r+1,i,a),s),k(u(r,i+1,a),u(r+1,i+1,a),s),c),k(k(u(r,i,a+1),u(r+1,i,a+1),s),k(u(r,i+1,a+1),u(r+1,i+1,a+1),s),c),l)-.5},ye={uShade:{value:new e.Color(9414351)},uShadeAmt:{value:.3},uRim:{value:new e.Color(16768164)},uRimAmt:{value:.8},uCool:{value:new e.Color(10468592)},uCoolAmt:{value:.25},uLight:{value:!1},uSpark:{value:1},uTime:{value:0}};f=((t=1)=>{let n=new e.MeshPhysicalMaterial({color:16251389,roughness:.78,metalness:0,vertexColors:!0,sheen:.5,sheenRoughness:.5,sheenColor:new e.Color(15266047),envMapIntensity:.55});return n.onBeforeCompile=e=>{Object.assign(e.uniforms,ye),e.vertexShader=e.vertexShader.replace(`#include <common>`,`#include <common>
varying vec3 vObj;`).replace(`#include <begin_vertex>`,`#include <begin_vertex>
vObj = position * `+t.toFixed(3)+`;`),e.fragmentShader=e.fragmentShader.replace(`#include <common>`,`#include <common>
          varying vec3 vObj;
          uniform bool uLight; uniform vec3 uShade, uRim, uCool; uniform float uShadeAmt, uRimAmt, uCoolAmt, uSpark, uTime;
          float h31(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
          float vn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
            return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
                       mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
          float snowH(vec3 p){ return vn(p * .30) * 1.25 + vn(p * .85 + 7.) * .34 + vn(p * 2.3 + 19.) * .07; }`).replace(`#include <normal_fragment_maps>`,`#include <normal_fragment_maps>
          { float e = .25; float h0 = snowH(vObj);
            vec3 g = vec3(snowH(vObj + vec3(e,0,0)) - h0, snowH(vObj + vec3(0,e,0)) - h0, snowH(vObj + vec3(0,0,e)) - h0) / e;
            normal = normalize(normal - (normalMatrixF * g) * .42); }`).replace(`#include <opaque_fragment>`,`
          { vec3 V = normalize(vViewPosition);
            #ifdef IS_ORTHO_SNOW
            V = vec3(0., 0., 1.);
            #endif
            float fr = pow(1. - clamp(dot(normal, V), 0., 1.), 1.7);
            float lum = dot(outgoingLight, vec3(.3, .59, .11));
            outgoingLight += uShade * uShadeAmt * (1. - smoothstep(.12, .85, lum)) * vColor.g;
            outgoingLight += uRim * uRimAmt * fr * smoothstep(-.1, .8, dot(normal, normalize(vec3(.86, .34, -.2))));
            outgoingLight += uCool * uCoolAmt * fr * smoothstep(-.2, .9, dot(normal, normalize(vec3(-.9, .1, -.1))));
            vec3 c = floor(vObj * 1.55); float r = h31(c + 3.);
            vec3 q = fract(vObj * 1.55) - .5;
            float tw = .55 + .45 * sin(uTime * 1.6 + r * 900.);
            outgoingLight += uSpark * vec3(1., .98, .94) * step(.965, r) * smoothstep(.42, .05, length(q)) * tw * smoothstep(.2, .7, lum) * .8; }
          #include <opaque_fragment>`).replace(`#include <tonemapping_fragment>`,`if (uLight) {
            // Preserve the modelling and grain but keep the shaded side warm.
            float lightness = dot(gl_FragColor.rgb, vec3(.3, .59, .11));
            vec3 mid = vec3(.896, .880, .855);
            gl_FragColor.rgb = mix(uShade, mid, smoothstep(.06, .62, lightness));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.), smoothstep(.62, 1.25, lightness));
          } else {
            #include <tonemapping_fragment>
          }`).replace(`varying vec3 vObj;`,`#define IS_ORTHO_SNOW
uniform mat3 normalMatrix;
#define normalMatrixF normalMatrix
varying vec3 vObj;`)},n})(),p=new e.MeshPhysicalMaterial({color:15318889,metalness:1,roughness:.34,clearcoat:.35,clearcoatRoughness:.25,envMapIntensity:2.9});let M=(()=>{let e=document.createElement(`canvas`);e.width=e.height=128;let t=e.getContext(`2d`);t.fillStyle=`#4a4a4a`,t.fillRect(0,0,128,128);for(let e=0;e<2;e++)for(let n=-1;n<5;n++)for(let r=-1;r<=1;r+=2){let i=32+e*64+r*14,a=n*32+16;t.save(),t.translate(i,a),t.rotate(r*-.5);let o=t.createRadialGradient(-3,-4,1,0,0,22);o.addColorStop(0,`#ffffff`),o.addColorStop(.6,`#cfcfcf`),o.addColorStop(1,`#6a6a6a`),t.fillStyle=o,t.beginPath(),t.ellipse(0,0,11,21,0,0,6.29),t.fill(),t.restore()}return e})(),be=(t,n,r)=>{let i=new e.CanvasTexture(M);return i.wrapS=i.wrapT=e.RepeatWrapping,i.repeat.set(t,n),i.anisotropy=4,r&&(i.colorSpace=e.SRGBColorSpace),i},xe=(t,n)=>new e.MeshPhysicalMaterial({color:6711148,map:be(t,n,!0),bumpMap:be(t,n),bumpScale:2.2,vertexColors:!0,roughness:.95,sheen:1,sheenRoughness:.45,sheenColor:new e.Color(9408662),envMapIntensity:.6}),Se=(e,t)=>{let n=xe(e,t);return y.push(n),n},N=(e,t=!0)=>(e.castShadow=!0,e.receiveShadow=t,e),Ce=(t,n,r,i,a)=>{let o=[],s=[],c=[],l=[];for(let e=0;e<=n;e++)for(let a=0;a<=t;a++){let u=a/t,d=e/n;if(o.push(...r(u,d)),s.push(u,d),c.push(...i?i(u,d):[1,1,1]),a<t&&e<n){let n=e*(t+1)+a;l.push(n,n+1,n+t+1,n+1,n+t+2,n+t+1)}}let u=new e.BufferGeometry;return u.setAttribute(`position`,new e.Float32BufferAttribute(o,3)),u.setAttribute(`uv`,new e.Float32BufferAttribute(s,2)),u.setAttribute(`color`,new e.Float32BufferAttribute(c,3)),u.setIndex(l),a||we(u,o,l,t,n),u.computeVertexNormals(),Te(u,t,n),u};function we(e,t,n,r,i){let a=Math.floor(i*.5)*(r+1),o=[0,0,0],s=e=>[t[e*3],t[e*3+1],t[e*3+2]];for(let e=0;e<r;e++)s(a+e).forEach((e,t)=>o[t]+=e/r);e.computeVertexNormals();let c=e.attributes.normal,l=0;for(let e=1;e<r;e++){let t=s(a+e);l+=c.getX(a+e)*(t[0]-o[0])+c.getY(a+e)*(t[1]-o[1])+c.getZ(a+e)*(t[2]-o[2])}if(l<0){for(let e=0;e<n.length;e+=3){let t=n[e];n[e]=n[e+1],n[e+1]=t}e.setIndex(n)}}function Te(e,t,n){let r=e.attributes.position,i=e.attributes.normal;for(let e=0;e<=n;e++){let n=e*(t+1),a=n+t;if(Math.abs(r.getX(n)-r.getX(a))+Math.abs(r.getY(n)-r.getY(a))+Math.abs(r.getZ(n)-r.getZ(a))>.001)return;let o=i.getX(n)+i.getX(a),s=i.getY(n)+i.getY(a),c=i.getZ(n)+i.getZ(a),l=Math.hypot(o,s,c)||1;i.setXYZ(n,o/l,s/l,c/l),i.setXYZ(a,o/l,s/l,c/l)}}let Ee=e=>[k(.52,1,e),k(.59,1,e),k(.76,1,e)],De=[],Oe=Ce(64,40,(e,t)=>{let n=e*Math.PI*2;return De.push(ve(Math.cos(n)*1.2+9,t*3,Math.sin(n)*1.2+5)*1.5),[Math.sin(n),t,Math.cos(n)]}),ke=N(new e.Mesh(Oe,f));pe.add(ke);let P=Array.from({length:41},()=>({y:0,r:0})),Ae={hdY:0,hdR:0,neck:0},je=-1;function Me(e){if(Math.abs(e-je)<.0015)return;je=e;let t=O(e,1,3)-1,n=Math.min(1,Math.floor(t)),r=A(0,1,t-n),i=_e[n],a=_e[n+1],o=me[n],s=me[n+1];Ae.hdY=k(o.hd[0],s.hd[0],r),Ae.hdR=k(o.hd[1],s.hd[1],r),Ae.neck=k(o.neck,s.neck,r);let c=Oe.attributes.position,l=Oe.attributes.color;for(let e=0;e<=40;e++){let t=k(i[e].y,a[e].y,r),n=k(i[e].r,a[e].r,r),o=Ee(k(i[e].ao,a[e].ao,r)**1.1);P[e].y=t,P[e].r=n;for(let r=0;r<=64;r++){let i=e*65+r,a=r/64*Math.PI*2,s=n+De[i===e*65+64?e*65:i];c.setXYZ(i,Math.sin(a)*s,t,Math.cos(a)*s),l.setXYZ(i,...o)}}c.needsUpdate=l.needsUpdate=!0,Oe.computeVertexNormals(),Te(Oe,64,40),Oe.attributes.normal.needsUpdate=!0,Oe.computeBoundingSphere()}function Ne(e){let t=P[40].y,n=O(e/t,0,1)*40,r=Math.min(39,Math.floor(n));return k(P[r].r,P[r+1].r,n-r)}c=(()=>{let t=document.createElement(`canvas`);t.width=t.height=64;let n=t.getContext(`2d`),r=n.createRadialGradient(32,32,2,32,32,32);return r.addColorStop(0,`rgba(255,255,255,1)`),r.addColorStop(.5,`rgba(255,255,255,.5)`),r.addColorStop(1,`rgba(255,255,255,0)`),n.fillStyle=r,n.fillRect(0,0,64,64),new e.CanvasTexture(t)})();let Pe=new e.Mesh(new e.PlaneGeometry(1,1),new e.MeshBasicMaterial({map:c,color:2699587,toneMapped:!1,transparent:!0,opacity:.12,depthWrite:!1}));Pe.renderOrder=2,D.add(Pe);let F=new e.Group;pe.add(F);let Fe=1.03,Ie=.975,Le=(e,t)=>Math.sqrt(Math.max(0,1-(e/(15*Fe))**2-(t/(15*Ie))**2))*15,Re=Ce(60,38,(e,t)=>{let n=e*Math.PI*2,r=(t-.5)*Math.PI,i=Math.cos(r),a=Math.sin(n)*i,o=Math.sin(r),s=Math.cos(n)*i,c=A(.45,.9,s),l=15+ve(a*1.6+5,o*1.6+3,s*1.6+9)*.95*(1-c);return[a*l*Fe,o*l*Ie,s*l]},(e,t)=>Ee(A(.06,.34,t)));F.add(N(new e.Mesh(Re,f))),h=new e.MeshPhysicalMaterial({color:723984,roughness:.12,clearcoat:1,clearcoatRoughness:.02,envMapIntensity:1.3}),g=new e.MeshBasicMaterial({color:16777215,toneMapped:!1});let ze=[];for(let t=-1;t<=1;t+=2){let n=t*6.9,r=-.3,i=new e.Group;i.position.set(n,r,Le(n,r)-.3),i.rotation.set(.02,t*.42,0);let a=new e.Mesh(new e.SphereGeometry(1,28,20),h);a.scale.set(2.4,2.5,1.5),i.add(a);let o=new e.Mesh(new e.SphereGeometry(.66,14,10),g);o.position.set(-.72-t*.25,.95,1.22),o.scale.z=.5;let s=new e.Mesh(new e.SphereGeometry(.34,10,8),g);s.position.set(.8-t*.25,-.95,1.22),s.scale.z=.5,i.add(o,s),F.add(i),ze.push({group:i,side:t,g1:o,g2:s})}let Be=Array.from({length:9},(t,n)=>{let r=k(-1.75,1.75,n/8),i=-4.75+.8*(r/1.75)**2;return new e.Vector3(r,i,Le(r,i)+.1)});F.add(new e.Mesh(new e.TubeGeometry(new e.CatmullRomCurve3(Be),24,.3,10,!1),h));for(let t of[Be[0],Be[8]]){let n=new e.Mesh(new e.SphereGeometry(.3,10,8),h);n.position.copy(t),F.add(n)}_=new e.MeshBasicMaterial({map:c,color:15242606,transparent:!0,opacity:.2,depthWrite:!1});for(let t=-1;t<=1;t+=2){let n=t*9.6,r=-4.4,i=new e.Mesh(new e.PlaneGeometry(6.2,4.4),_);i.position.set(n,r,Le(n,r)+.9),i.rotation.y=t*.62,i.rotation.x=.28,F.add(i)}let I=new e.Group;I.position.set(0,15*Ie-.6,0),F.add(I);let L=[new e.Vector3(0,-1,0),new e.Vector3(0,1.5,0),new e.Vector3(0,3.6,0)];for(let t=0;t<=12;t++){let n=k(-1.25,3.35,t/12);L.push(new e.Vector3(Math.cos(n)*3.9,8.6+Math.sin(n)*3.9,0))}let Ve=new e.CatmullRomCurve3(L,!1,`centripetal`);I.add(N(new e.Mesh(new e.TubeGeometry(Ve,72,.98,16,!1),p)));let He=new e.Mesh(new e.SphereGeometry(1.35,18,14),p);He.position.copy(L[L.length-1]),I.add(He);let Ue=N(new e.Mesh(new e.CylinderGeometry(1.7,2.1,1.7,28),p));Ue.position.y=.7,I.add(Ue);let R=N(new e.Mesh(new e.LatheGeometry([[3.5,-1.4],[3.5,.5],[3.3,.95],[2.7,1.3],[1.5,1.6],[0,1.7]].map(t=>new e.Vector2(t[0],t[1])),40),p));R.geometry.rotateX(Math.PI/2),pe.add(R);let z=new e.Group;pe.add(z);let We=16.6,Ge=4.7,Ke=6.7,qe=(e,t)=>Math.sign(e)*Math.abs(e)**+t,Je=Ce(112,30,(e,t)=>{let n=e*Math.PI*2,r=t*Math.PI*2,i=Math.cos(r),a=Math.sin(r),o=ve(Math.cos(n)*1.7+2.1,3,Math.sin(n)*1.7),s=Math.max(0,i),c=(Math.exp(-(((a-.28-o*.35)/.13)**2))+Math.exp(-(((a+.36+o*.4)/.13)**2)))*.85*s,l=We+qe(i,.72)*Ge-c+o*.7;return[Math.sin(n)*l,qe(a,.8)*Ke*(1+o*.1)+Math.sin(n+2.4)*.5+o*.6,Math.cos(n)*l]},(e,t)=>{let n=Math.cos(t*Math.PI*2),r=Math.sin(t*Math.PI*2),i=k(.5,1,A(-.6,.4,n))*k(.72,1,A(-1,-.35,r));return[i,i,i]},!0);{let e=Je.attributes.uv;for(let t=0;t<e.count;t++)e.setXY(t,e.getY(t),e.getX(t))}let Ye=N(new e.Mesh(Je,Se(6,15)));z.add(Ye);let Xe=[1,1,1];function B(t,n,r,i){let a=[],o=[],s=[],c=[],l=(e,n,r,i)=>{let l=a.length/3;for(let u=0;u<=n;u++)for(let d=0;d<=e;d++){let f=r(d/e,u/n);if(a.push(f[0],f[1],f[2]),o.push(f[1]/t+.5,f[0]*1),s.push(...i(f)),d<e&&u<n){let t=l+u*(e+1)+d;c.push(t,t+e+1,t+1,t+1,t+e+1,t+e+2)}}};l(24,40,(e,r)=>{let i=e*Math.PI*2,a=Math.cos(i),o=Math.sin(i),s=Math.sign(a)*Math.abs(a)**.55*t*.5,c=Math.sign(o)*Math.abs(o)**.75*n*.5,l=A(1,.965,r);return[r,s,c*k(.35,1,l)]},()=>Xe);for(let e=0;e<9;e++){let n=k(-.44,.44,e/8)*t,r=.86+.28*j(e*3.7+t);l(8,7,(t,i)=>{let a=t*Math.PI*2,o=.7*Math.sqrt(Math.max(0,1-(Math.max(0,i-.72)/.28)**2))*(.8+.35*i);return[.985+1*i*r,n+Math.cos(a)*o+(j(e+9)-.5)*i*1.1,Math.sin(a)*o]},()=>Xe)}let u=new e.BufferGeometry;u.setAttribute(`position`,new e.Float32BufferAttribute(a.slice(),3)),u.setAttribute(`uv`,new e.Float32BufferAttribute(o,2)),u.setAttribute(`color`,new e.Float32BufferAttribute(s,3)),u.setIndex(c),u.setAttribute(`normal`,new e.BufferAttribute(new Float32Array(a.length),3));let d=N(new e.Mesh(u,i));return d.frustumCulled=!1,z.add(d),{mesh:d,geo:u,P:a,width:t,thick:n,fr:r}}let Ze=B(13.2,3.1,6.2,Se(2.5,5.2));l=(()=>{let t=document.createElement(`canvas`);t.width=512,t.height=208;let n=t.getContext(`2d`);n.fillStyle=`#f6f3ec`,n.fillRect(0,0,512,208),n.fillStyle=`rgba(120,110,90,.10)`;for(let e=0;e<208;e+=6)n.fillRect(0,e,512,2);n.strokeStyle=`#b98f3e`,n.lineWidth=7,n.setLineDash([20,12]),n.strokeRect(15,15,482,178),n.setLineDash([]),n.fillStyle=`#15161a`,n.textAlign=`center`,n.textBaseline=`middle`,n.font=`800 118px "Helvetica Neue",Arial,"Segoe UI",sans-serif`,n.fillText(`iNVTRY`,256,110,440);let r=new e.CanvasTexture(t);return r.colorSpace=e.SRGBColorSpace,r.anisotropy=8,r})();let Qe=new e.PlaneGeometry(1,1,10,4),$e=Qe.attributes.position.array.slice(),rt=new e.Mesh(Qe,new e.MeshStandardMaterial({map:l,roughness:.7,envMapIntensity:.5,side:e.DoubleSide}));rt.receiveShadow=!0,rt.frustumCulled=!1,z.add(rt);let at=/* @__PURE__ */ new Float32Array(25),st=/* @__PURE__ */ new Float32Array(25),lt=/* @__PURE__ */ new Float32Array(25),ut=0,ft=Ze.thick*.5;function gt(e,t,n,r,i,a,o,s){let c=r+e.fr;ut=s;let l=R.position.y-s,u=R.position.x,d=R.scale.x;for(let r=0;r<=24;r++){let f=r/24,p=i*A(0,.3,f)+a*f*f;if(r===0)st[0]=t,lt[0]=n;else{let e=c/24;st[r]=st[r-1]+Math.sin(p)*e,lt[r]=lt[r-1]-Math.cos(p)*e}let m=st[r],h=lt[r],g=Ne(s+h),_=O(Math.abs(h)/Ke,0,1),v=We+Ge*(1-_**2.4)**.42,y=Math.sqrt(Math.max(9,g*g-m*m));_<1&&(y=Math.max(y,Math.sqrt(Math.max(9,v*v-m*m))+.1));let b=A(12.5,9,Math.abs(m-u))*A(9,5,Math.abs(h-l))*d;at[r]=y+e.thick*.5+o+b*2.2+f*f*Math.abs(a)*2}for(let e=0;e<24;e++)for(let e=2;e<24;e++)at[e]=Math.max(at[e],(at[e-1]+at[e+1])*.5-.03);for(let e=0;e<3;e++)for(let e=2;e<24;e++)at[e]=Math.max(at[e],at[e]*.5+(at[e-1]+at[e+1])*.25);return at[0]=at[2]-5,at[1]=at[2]-.9,c}function _t(e,t,n,r,i){let a=O(e/t,0,.9999)*24,o=Math.min(23,Math.floor(a)),s=a-o,c=st[o+1]-st[o],l=lt[o+1]-lt[o],u=Math.hypot(c,l)||1,d=-l/u,f=c/u,p=k(st[o],st[o+1],s),m=k(at[o],at[o+1],s),h=O(-p/Math.max(9,m),-.62,.62);i[0]=p+d*n*.97-h*r,i[1]=k(lt[o],lt[o+1],s)+f*n,i[2]=m+h*n-n*n*.018+r;let g=Ne(ut+i[1]);i[2]=Math.max(i[2],Math.sqrt(Math.max(0,g*g-i[0]*i[0]))+.9+ft+r);let _=Math.hypot(i[0]-R.position.x,ut+i[1]-R.position.y),v=A(7.5,4.2,_)*R.scale.x;return v>0&&(i[2]=Math.max(i[2],k(i[2],R.position.z+2.3+ft+r,v))),i}let H=[0,0,0];function vt(e,t,n){let r=e.geo.attributes.position.array,i=e.P;for(let a=0;a<i.length;a+=3){let o=i[a];_t(o<=1?o*t:t+(o-1)*e.fr,n,i[a+1],i[a+2],H),r[a]=H[0],r[a+1]=H[1],r[a+2]=H[2]}e.geo.attributes.position.needsUpdate=!0,e.geo.computeVertexNormals()}let yt=[15.5,-4.6],bt=t=>{let n=new e.Group,r=new e.CatmullRomCurve3([[-3,1],[3,.4],[9,-1.8],[14.2,-6],[17.6,-11.6]].map(n=>new e.Vector3(t*n[0],n[1],0)),!1,`centripetal`);n.add(N(new e.Mesh(new e.TubeGeometry(r,30,1.12,12,!1),p)));let i=N(new e.Mesh(new e.CapsuleGeometry(1.72,3,8,18),p)),a=r.getPoint(1),o=r.getTangent(1);return i.position.copy(a).addScaledVector(o,.8),i.quaternion.setFromUnitVectors(new e.Vector3(0,1,0),o),n.add(i),pe.add(n),n},xt=bt(-1),Ct=bt(1),Tt=new e.IcosahedronGeometry(1,0);{let e=Tt.attributes.position;for(let t=0;t<e.count;t++){let n=e.getX(t),r=e.getY(t),i=e.getZ(t),a=.78+.44*j(n*13.1+r*29.7+i*47.3);e.setXYZ(t,n*a,r*a,i*a)}Tt.computeVertexNormals()}let Et=new e.InstancedMesh(Tt,u,300);Et.frustumCulled=!1,i.add(Et);let W=new e.Object3D;u.onBeforeCompile=e=>{e.uniforms.uLight=ye.uLight,e.fragmentShader=`uniform bool uLight;
`+e.fragmentShader.replace(`#include <tonemapping_fragment>`,`if (uLight) {
          gl_FragColor.rgb = mix(diffuse, emissive, smoothstep(.3, 1., -normal.y));
        } else {
          #include <tonemapping_fragment>
        }`)};let Dt=new e.BufferGeometry,Ot=new e.BufferAttribute(/* @__PURE__ */ new Float32Array(900),3);Dt.setAttribute(`position`,Ot);let kt=new e.Points(Dt,new e.PointsMaterial({map:c,color:6708308,size:13,sizeAttenuation:!1,transparent:!0,opacity:.18,toneMapped:!1,depthWrite:!1}));kt.frustumCulled=!1,i.add(kt);let At=new e.BufferGeometry,jt=/* @__PURE__ */ new Float32Array(1500);At.setAttribute(`position`,new e.BufferAttribute(jt,3));let Mt=new e.BufferAttribute(/* @__PURE__ */ new Float32Array(500),1),Nt=new e.BufferAttribute((/* @__PURE__ */ new Float32Array(2e3)).fill(1),4);At.setAttribute(`diameter`,Mt),At.setAttribute(`color`,Nt);let Pt=new e.CanvasTexture(it);Pt.colorSpace=e.SRGBColorSpace,v=new e.PointsMaterial({map:Pt,size:1,vertexColors:!0,sizeAttenuation:!1,transparent:!0,toneMapped:!1,depthWrite:!1}),v.onBeforeCompile=e=>{e.vertexShader=`attribute float diameter;
`+e.vertexShader.replace(`gl_PointSize = size;`,`gl_PointSize = size * diameter;`)};let Ft=new e.Points(At,v);Ft.frustumCulled=!1,i.add(Ft);function G(e){ye.uLight.value=e,f.color.setHex(e?15986924:15133685),f.envMapIntensity=e?.34:.26,ye.uShade.value.setHex(e?12170156:8362704),ye.uShadeAmt.value=.2,ye.uRimAmt.value=e?.16:1.5,ye.uCoolAmt.value=e?0:.3;for(let t of y)t.color.setHex(e?7303285:8816525)}function K(){let e=V.theme===`light`;u.color.setHex(e?16777215:16185596),u.emissive.setHex(e?15330286:4544120),u.emissiveIntensity=e?1:.07,kt.visible=e,G(e),Pe.material.color.setHex(e?6708308:2107708),Pt.needsUpdate=!0,v.opacity=e?.98:.85,S.color.setHex(e?16777215:16054271),S.groundColor.setHex(e?14276307:8096168),ae.color.setHex(e?16775925:12768757),ae.intensity=e?.65:.57;for(let e of nt)e.dirty=!0}function It(e,t){let n=et(e);r.setPixelRatio(n),r.setSize(e,t,!1);let i=e<520;i!==w&&(w=i,re(i)),x.left=0,x.right=e,x.top=0,x.bottom=-t,x.updateProjectionMatrix()}let q=/* @__PURE__ */ new Map;D.traverse(({material:e})=>{e&&q.set(e,{opacity:e.opacity,transparent:e.transparent})});let J=1,Y=0;r.shadowMap.autoUpdate=!1;function Lt(){for(let e of nt)e.dirty&&e.mesh&&fe(e);let e=wt();if(D.visible=e>.02&&C>0,J!==C){J=C,D.scale.setScalar(k(.8,1,C)),o.shadow.intensity=.72*C;for(let[e,t]of q){let n=t.transparent||C<1;e.transparent!==n&&(e.transparent=n,e.needsUpdate=!0),e.opacity=t.opacity*C}le=!0}if(D.visible){ye.uTime.value=V.el,Me(e);let t=A(0,.9,e),n=U.scale*k(.16,1,t),r=k(.7,1,t),i=k(1.25,1,t),a=1-O(U.squash,-.18,.22);D.position.set(U.x+U.recoilX,U.y,18);let s=.66*Math.tanh(U.angle/.66);pe.position.y=(-.6+k(13,19,A(1,3,e))*(1-Math.cos(s)))*n,pe.scale.set(n*i*(1+(1-a)*.5),n*r*a,n),pe.rotation.set(.09,-.1+Math.sin(V.el*.8)*.035*te,s);let c=St(e,n*D.scale.x);Pe.scale.set(c.width*n,c.height*n,1),Pe.position.set(0,c.y*n,ne?60:-40),o.target.position.set(U.x,U.y+45*U.scale,18),o.position.copy(o.target.position).add(ee);let l=Ae.hdR/15;F.position.set(-U.angVel*.12,Ae.hdY+Math.sin(V.el*1.6)*.18*te,0),F.scale.setScalar(l),F.rotation.set(U.headPitch-.02,U.headYaw,U.headRoll);let u=U.blink,d=k(1.16,1,A(1,3,e));for(let e of ze){let t=e.side,n=t*6.9+U.eyeX,r=-.3-U.eyeY;e.group.position.set(n,r,Le(n,r)-.3),e.group.rotation.set(.02+U.eyeY/15,t*.42+U.eyeX/15,0),e.group.scale.set(d,Math.max(.08,u)*d,1);let i=-.72-t*.25+U.glintX,a=.95-U.glintY,o=Math.hypot(i/1.72,a/1.8);o>1&&(i/=o,a/=o),e.g1.position.set(i,a,Math.sqrt(Math.max(.2,1-(i/2.4)**2-(a/2.5)**2))*1.38);let s=.8-t*.25+U.glintX*.8,c=-.95-U.glintY*.8,l=Math.hypot(s/1.92,c/2.02);l>1&&(s/=l,c/=l),e.g2.position.set(s,c,Math.sqrt(Math.max(.2,1-(s/2.4)**2-(c/2.5)**2))*1.38)}I.scale.setScalar(k(.6,.78,A(1,2,e))*k(1,1.18,A(2,3,e)));let f=A(2,3,e),p=A(1.2,1.9,e);R.visible=p>.02;let m=k(19.5,25.8,f),h=k(-1.6,-1.2,f),g=Ne(m),_=Math.sqrt(Math.max(1,g*g-h*h));R.scale.setScalar(Math.max(.001,p*k(.86,1,f))),R.position.set(h,m,_-.1),R.rotation.set(-Math.atan2(Ne(m-1)-Ne(m+1),2),h/_,0);let v=A(1.12,1.9,e);if(z.visible=v>.02,z.visible){let e=k(.91,1,f);z.position.set(0,Ae.neck,0),z.scale.set(k(.78,1,v),v,k(.78,1,v)),Ye.scale.set(e,k(.84,1,f),e);let t=Math.sin(V.el*2.1)*.03*te,n=k(17.5,29.5,f),r=O(-U.scarfVel*.14,-.7,.7),i=gt(Ze,k(8.6,10.4,f),k(4.8,5.9,f),n,.1+U.scarfAngle*.8+t,r,.15,Ae.neck);if(vt(Ze,n,i),rt.visible=f>.25,rt.visible){let e=Qe.attributes.position.array,t=A(.25,.9,f);for(let r=0;r<e.length;r+=3)_t(n*.83-$e[r+1]*4*t,i,$e[r]*9.8*t,Ze.thick*.5+.35,H),e[r]=H[0],e[r+1]=H[1],e[r+2]=H[2];Qe.attributes.position.needsUpdate=!0,Qe.computeVertexNormals()}}let y=A(2.1,2.95,e);xt.visible=Ct.visible=y>.02;for(let[e,t]of[[xt,-1],[Ct,1]])e.position.set(t*(yt[0]-9*(1-y)),Ae.neck+yt[1],0),e.scale.setScalar(k(.3,1,y));xt.rotation.z=-U.leftLift,Ct.rotation.z=U.rightLift}let t=0;for(let e=0;e<300;e++){let n=pt[e];if(n.a>.01){let e=Math.min(1,n.a*2.2);W.position.set(n.x,n.y,n.z+14),kt.visible&&e>.3&&Ot.setXYZ(t++,n.x,n.y-1,n.z+8),W.rotation.set(n.rx,n.ry,n.rz),W.scale.set(n.sx*e,n.sy*e,n.sz*e)}else W.scale.set(0,0,0);W.updateMatrix(),Et.setMatrixAt(e,W.matrix)}Et.instanceMatrix.needsUpdate=!0,Dt.setDrawRange(0,t),Ot.needsUpdate=t>0;let n=m||!V.showFlakes?0:Math.round(tt()*[0,.28,.62,1][V.level]);for(let e=0;e<n;e++){let{x:t,y:n,diameter:r,alpha:i}=ct(ht[e]);Nt.setW(e,i),Mt.setX(e,r),jt[e*3]=t,jt[e*3+1]=-n,jt[e*3+2]=52}let a=n;for(let e of mt)e.a<=.02||(Nt.setW(a,Math.min(1,e.a)),Mt.setX(a,e.size*ot()),At.attributes.position.setXYZ(a++,e.x,e.y,e.z+22));Nt.needsUpdate=Mt.needsUpdate=!0,At.setDrawRange(0,a),At.attributes.position.needsUpdate=!0,r.shadowMap.needsUpdate=le||D.visible&&(E>0||V.intro.active||!Kt()||!(Y++&1)),le=!1,r.render(i,x)}return a=e.snowWarmup(r,i,x,q,new e.Mesh(At,d),Ye.material,rt),{isWebGL:!0,compile:a.compile,resize:It,applyTheme:K,render:Lt,createCapMesh:T,disposeCapMesh:oe,dispose:b,info:()=>r?{triangles:r.info.render.triangles,calls:r.info.render.calls}:{triangles:0,calls:0}}}catch(e){throw b(),e}}function Gt(){let e=t.getContext(`2d`);if(!e)return null;let n=et(V.W||innerWidth),r=(t,n,r,i,a)=>{typeof e.roundRect==`function`?e.roundRect(t,n,r,i,a):e.rect(t,n,r,i)};function i(e,r){n=et(e),t.width=Math.max(1,Math.round(e*n)),t.height=Math.max(1,Math.round(r*n))}function a(){e.shadowColor=`rgba(102,92,84,.18)`,e.shadowBlur=3*n,e.shadowOffsetY=n}function o(t,n,r){let i=e.createLinearGradient(0,t,0,n);return i.addColorStop(0,`#fff`),r&&i.addColorStop(.66,`#fff`),i.addColorStop(1,r?`#e9ebee`:`#dce4f2`),i}function s(t,n){let{x:r,y:i}=t.rect;if(t.dirty&&dt(t),t.height<.12)return;e.save(),e.beginPath();let s=0;for(let n=0;n<=t.segs;n++){let{dx:a,top:o}=t.sections[n];n?e.lineTo(r+a,i+o):e.moveTo(r+a,i+o)}for(let n=t.segs;n>=0;n--){let{dx:a,bottom:o}=t.sections[n];e.lineTo(r+a,i+o),s=Math.max(s,o)}e.closePath(),n&&a(),e.fillStyle=o(i-t.height,i+s,n),e.fill(),n&&t!==ie&&(e.shadowColor=`transparent`,e.strokeStyle=`rgba(102,92,84,.09)`,e.lineWidth=.75,e.lineJoin=`round`,e.stroke()),e.restore()}function c(t,n){let r=f.get(V.theme,`adult`),i=(t,r,i)=>{e.globalAlpha=n*i,e.drawImage(t,r*269,0,269,339,-84.0625/2,-105.9375,84.0625,105.9375)},a=U.scale*k(.8,1,C),o=.66*Math.tanh(U.angle/.66),s=1-O(U.squash,-.18,.22);e.save(),e.imageSmoothingQuality=`high`,e.translate(U.x+U.recoilX,-U.y),e.scale(a,a),e.beginPath(),e.rect(-60,-120,120,120),e.clip(),e.translate(0,-k(13,19,A(1,3,t))*(1-Math.cos(o))),e.rotate(-o),e.scale(1+(1-s)*.5,s);let c=A(2.1,2.95,t);if(c>.02)for(let n=-1;n<=1;n+=2)e.save(),e.translate(n*(15.5-9*(1-c)),-36.3+k(8.6,0,A(2,3,t))),e.rotate(-n*(n<0?U.leftLift:U.rightLift)),e.scale(k(.3,1,c),k(.3,1,c)),e.translate(-n*15.5,36.3),i(r,n<0?1:2,1),e.restore();if(t>=3)i(r,0,1);else{let n=f.get(V.theme,`grow`),a=0;for(;a<xe.length-2&&xe[a+1][0]<=t;)a++;let o=xe[a],s=xe[a+1],c=O((t-o[0])/(s[0]-o[0]),0,1),l=Math.min(1,t/o[0]),u=(t,n,r,a)=>{e.save(),e.scale(k(o[1],s[1],c)/t[1]*l,k(o[2],s[2],c)/t[2]*l),i(n,r,a),e.restore()};u(o,n,a,1),c>0&&u(s,a<9?n:r,a<9?a+1:0,c)}e.restore()}function l(){e.setTransform(n,0,0,n,0,0),e.clearRect(0,0,V.W,V.H);let t=V.theme===`light`,i=wt(),l=U.scale*k(.8,1,C)*k(.16,1,A(0,.9,i)),u=m&&yt()?1:yt()?w:0;i>.05&&C>0&&u>0&&c(i,C*u);for(let e of nt)s(e,t);if(i>.05&&C>0&&u>0){let n=St(i,l);e.save(),e.translate(U.x+U.recoilX,-U.y-n.y*l),e.scale(n.width*l/2,n.height*l/2),e.globalAlpha=C*u*.12;let r=e.createRadialGradient(0,0,0,0,0,1);r.addColorStop(0,t?`#665c54`:`#20293c`),r.addColorStop(1,t?`rgba(102,92,84,0)`:`rgba(32,41,60,0)`),e.fillStyle=r,e.fillRect(-1,-1,2,2),e.restore()}e.save(),t&&a();for(let n of pt)n.a<=.02||(e.save(),e.globalAlpha=Math.min(1,n.a),e.translate(n.x,-n.y),e.rotate(n.rz),e.fillStyle=o(-n.sy,n.sy,t),e.beginPath(),r(-n.sx,-n.sy,n.sx*2,n.sy*2,Math.min(n.sx,n.sy)*.65),e.fill(),e.restore());e.restore();for(let n of mt){if(n.a<=.02)continue;let r=n.size*ot();e.globalAlpha=Math.min(1,n.a)*(t?.98:.85),e.drawImage(it,n.x-r/2,-n.y-r/2,r,r)}let d=m||!V.showFlakes?0:Math.round(tt()*[0,.28,.62,1][V.level]);for(let n=0;n<d;n++){let{x:r,y:i,diameter:a,alpha:o}=ct(ht[n]);o&&(e.globalAlpha=o*(t?.98:.85),e.drawImage(it,r-a/2,i-a/2,a,a))}e.globalAlpha=1}return{isWebGL:!1,resize:i,applyTheme(){},render:l,createCapMesh(e){},disposeCapMesh(e){},dispose(){t.width=t.height=0},info:()=>({triangles:0,calls:0})}}function Kt(){return!(ne!==ee||C<1||w<1&&!Z?.isWebGL&&yt()||V.showFlakes&&V.level>0||V.intro.active||E>0||T>0||U.waveTimer>0||Je>0||R>0||U.blink<1||!me&&Le&&ne&&wt()>.05||se||ce||Math.abs(U.targetGrowth-U.growth)>.005||Math.abs(U.angle)>.004||Math.abs(U.angVel)>.01||Math.abs(U.scarfAngle)>.004||Math.abs(U.scarfVel)>.01||Math.abs(U.nodAngle)>.004||Math.abs(U.nodVel)>.01||Math.abs(U.lookY)>.004||Math.abs(U.targetLookY)>.004||Math.abs(U.armLift)>.004||Math.abs(U.armLiftVel)>.01||Math.abs(U.recoilX)>.05||Math.abs(U.recoilVel)>.1||Math.abs(U.squash)>.004||Math.abs(U.squashVel)>.01||Math.abs(U.gazeX-Ve)>.004||Math.abs(U.gazeVelX)>.01||Math.abs(U.gazeY-He)>.004||Math.abs(U.gazeVelY)>.01||Math.abs(U.headTilt-Ue)>.003||Math.abs(U.headTiltVel)>.01)}function qt(e){if(me)return he&&(ve+=e),he&&ve<=5;if(!o||!ne||!ee)return Le=!1,!1;if(we-=e,L+=e,we<=1e-9){we=.05;let e=o();Le=!!(e&&Number.isFinite(e.x)&&Number.isFinite(e.y)),Le&&(Re=e.x,ze=e.y,Math.hypot(e.x-Be,e.y-I)>8&&(Be=e.x,I=e.y,L=0))}return Le}function Jt(e){let t=k(k(36,47.4,A(1,2,e)),59.4,A(2,3,e)),n=U.scale*k(.16,1,A(0,.9,e)),r=.66*Math.tanh(U.angle/.66),i=de+U.x+U.recoilX-Math.sin(r)*t*n,a=fe-U.y-Math.cos(r)*t*n;Ne((me?ge:Re)-i,(me?_e:ze)-a,220,Xe),Ve=Xe.x,He=Xe.y}function Yt(e,t){z-=e,t&&(We-=e),t&&We<=0?(We=pe(40,70),z=Math.max(z,3),kt(P,`idle`,!1)):(z<=0&&(z=pe(9,16),R=1e-6),R<=0||(R+=e,Fe(R,ke,Ze),Ve=Ze.gazeX,He=Ze.gazeY,Ue=Ze.tilt,R>=2.2&&(R=0)))}function Xt(e){let t=wt(),n=t>.05&&qt(e);Ve=He=Ue=0,t>=1.5&&(!n||n&&!me&&L>3)&&!V.intro.active&&E<=0&&T<=0&&Je<=0&&U.waveTimer<=0&&ne===ee&&C>=1?Yt(e,t>=2.5):R=0,n&&R<=0&&U.waveTimer<=0&&Jt(t);let r=!!f&&!Z?.isWebGL;te=r?0:Math.min(1,te+e/1.2),r&&(Ve=He=Ue=0),Pe(U.gazeX,U.gazeVelX,Ve,Oe,e,B),U.gazeX=B.value,U.gazeVelX=B.velocity,Pe(U.gazeY,U.gazeVelY,He,Oe,e,B),U.gazeY=B.value,U.gazeVelY=B.velocity,Pe(U.headTilt,U.headTiltVel,Ue,Oe,e,B),U.headTilt=B.value,U.headTiltVel=B.velocity,F(U.gazeX,U.gazeY,Qe),U.headYaw=O(U.lookY+Qe.yaw,-.38,.38),U.headPitch=O(U.nodAngle+Qe.pitch,-.22,.16+.08*A(2,3,t)),U.eyeX=Qe.eyeX,U.eyeY=U.headPitch>.16?Math.min(Qe.eyeY,Math.max(0,Ae-(U.headPitch-.16)*15)):Qe.eyeY,U.glintX=Qe.glintX,U.glintY=Qe.glintY,U.headRoll=Math.sin(V.el*1.1)*.022*te-U.angVel*.012+U.headTilt;let i=V.el%4.3;U.blink=i<.16&&te>=1?Math.abs(i/.08-1):1;let a=Math.sin(V.el*1.4)*.03-U.angVel*.02;U.leftLift=U.armLift+U.waveAngle-a,U.rightLift=U.armLift*.12+a}function Zt(e){if(V.el+=e,ne===ee?C=Math.min(1,C+e/.18):(C=Math.max(0,C-e/.18),C||(ne=ee,Tt())),w<1&&yt()&&(w=Math.min(1,w+e/.2)),V.intro.active){V.intro.t+=e;let t=V.intro.t,n=V.level;n<=0?(V.intro.active=!1,U.targetGrowth=0):t<.75?U.targetGrowth=k(.1,1,A(0,.75,t)):n<=1?(U.targetGrowth=1,V.intro.active=!1):t<2.05?U.targetGrowth=k(1,2,A(.85,2.05,t)):n<=2?(U.targetGrowth=2,V.intro.active=!1):t<3.35?U.targetGrowth=k(2,3,A(2.15,3.35,t)):(U.targetGrowth=3,U.waveTimer<=0&&t<3.55&&E<=0&&T<=0&&(U.waveDuration=1.05,U.waveTimer=1.05,Ke=`intro`,U.nodVel+=3.2),t>=V.intro.dur&&(V.intro.active=!1,U.targetGrowth=V.level))}let t=!1;for(let n of nt){let r=!1;for(let i=0;i<=n.segs;i++){if(n.cool[i]>0){n.cool[i]-=e,t=!0;continue}let a=ft(n,i)-n.h[i];if(Math.abs(a)>.02){let o=a>0?V.intro.active?1.4:.34:.95;n.h[i]+=a*Math.min(1,e*o),r=!0,t=!0}}r&&(n.dirty=!0)}se=t;let n=V.intro.active?4.2:2.1;U.growth+=(U.targetGrowth-U.growth)*Math.min(1,e*n),!S&&wt()>=2.5&&!V.intro.active&&(S=!0,E<=0&&T<=0&&kt(P,`first`,!1));let r=U.growth,i=r<1.5?26:r<2.5?52:80,a=r<1.5?2.4:r<2.5?4.3:6.4;U.angVel+=(-i*U.angle-a*U.angVel)*e,U.angle+=U.angVel*e;let o=-38*(U.scarfAngle+U.angle*.85)-3.6*U.scarfVel-U.angVel*5.2;U.scarfVel+=o*e,U.scarfAngle=O(U.scarfAngle+U.scarfVel*e,-1.15,1.15),U.nodVel+=(-55*U.nodAngle-7.5*U.nodVel)*e,U.nodAngle+=U.nodVel*e,U.targetLookY*=Math.max(0,1-e*1.4),U.lookY+=(U.targetLookY-U.lookY)*Math.min(1,e*6),e>0&&E<=0&&(qe=!1),T>0&&(T=Math.max(0,T-e)),Ge>0&&(Ge=Math.max(0,Ge-e)),E>0&&(E=Math.max(0,E-e),E===0&&(qe=!1)),U.armLiftVel+=(68*((oe&&E>0?1.2:0)-U.armLift)-9.5*U.armLiftVel)*e,U.armLift=O(U.armLift+U.armLiftVel*e,-.15,1.5),U.recoilVel+=(-90*U.recoilX-11*U.recoilVel)*e,U.recoilX+=U.recoilVel*e,U.squashVel+=(-110*U.squash-12*U.squashVel)*e,U.squash+=U.squashVel*e,Je>0&&(Je=Math.max(0,Je-e),Je===0&&E<=0&&ne===ee&&kt(P,`click`,!0)),U.waveTimer>0?(U.waveTimer=Math.max(0,U.waveTimer-e),U.waveAngle=U.waveTimer>0?Ie(U.waveDuration-U.waveTimer,U.waveDuration):0,U.waveTimer===0&&(Ke=``)):U.waveAngle=0,Xt(e),Dt();let s=!1,c=-V.dockRect.y,l=Math.exp(-1.2*e);for(let t=0;t<300;t++){let n=pt[t];n.a<=0||(n.landed||(n.vy-=580*e,n.vx*=l,n.x+=n.vx*e,n.y+=n.vy*e,n.z+=n.vz*e,n.rx+=n.vr*e,n.ry+=n.vr*.7*e,n.rz+=n.vr*.5*e,n.x>=V.dockRect.x+8&&n.x<=V.dockRect.x+V.dockRect.w-8&&n.vy<0&&n.y<=c+2&&n.y>=c-18?(n.y=c+2,Math.abs(n.vy)>95?(n.vy=-n.vy*.22,n.vx*=.5):(n.vy=0,n.vx=0,n.landed=1)):n.y<-V.H+4&&(n.y=-V.H+4,n.vy=0,n.vx*=.3,n.landed=1)),n.a-=e*(n.landed?.75:.38),n.a>.01&&(s=!0))}let u=Math.exp(-3.4*e);for(let t=0;t<380;t++){let n=mt[t];n.a<=0||(n.vy-=130*e,n.vx*=u,n.vy*=Math.exp(-1.5*e),n.x+=(n.vx+Math.sin(V.el*2+t)*8)*e,n.y+=n.vy*e,n.a-=e*.72,n.a>.02&&(s=!0))}if(ce=s,!m&&V.showFlakes&&V.level>0&&V.H>0){let t=[0,.75,1,1.25][V.level],n=tt();for(let r=0;r<n;r++){let n=ht[r];n.x+=Math.sin(V.el*.9+n.w)*n.amp*e/Math.max(1,V.W),n.y+=n.s*t*e/Math.max(1,V.H),n.y>1.03&&(n.y=-.03,n.x=Math.random()),n.x<-.02?n.x=1.02:n.x>1.02&&(n.x=-.02)}}}function Qt(){if(g&&!document.hidden&&Z&&!h){try{Z.render(),cn?.render()}catch{e(`render error`);return}b||(b=!0,p?.())}}function $t(){Ye!==null&&(clearTimeout(Ye),Ye=null)}function en(){if($t(),h||m||!g||document.hidden||V.showFlakes)return;let e=wt();if(e<=.05)return;let t=me&&he&&ve<=5;if(!t&&(e<1.5||!me&&Le))return;let n=t?Math.max(.05,5-ve+.02):Math.min(Math.max(.1,z),e>=2.5?Math.max(.1,We):1/0);Number.isFinite(n)&&(Ye=setTimeout(()=>{Ye=null,h||m||!g||document.hidden||V.showFlakes||(t?me&&he&&(ve=5.02):(z=Math.max(0,z-n),wt()>=2.5&&(We=Math.max(0,We-n))),X())},Math.round(n*1e3)))}function tn(e){if(!_||h)return;if(v=requestAnimationFrame(tn),document.hidden){nn(!1);return}let t=Kt()?31.5:15.5;if(y&&e-y<t)return;let n=y?Math.min(.045,Math.max(0,(e-y)/1e3)):0;y=e,Zt(n),Qt(),!V.showFlakes&&Kt()&&nn(!0)}function nn(e=!1){(!e||_||Ye===null)&&(_=!1,v&&=(cancelAnimationFrame(v),0),e?en():$t())}function X(){h||m||!g||document.hidden||($t(),_||(_=!0,y=0,v=requestAnimationFrame(tn)))}function rn(){h||(g=!0,m?Qt():X())}function an(){g=!1,clearTimeout(ln),cn?.dispose(),cn=null,Et(),T=0,E=0,qe=!1,Je=0,R=0,he=!1,nn(!1)}let on=n.getBoundingClientRect();de=on.left,fe=on.top,V.W=on.width,V.H=on.height;let Z=Gt();if(!Z)return null;let sn=null,cn=null,ln=0;async function un(e,t,n){let r=performance.now();sn=Wt(e,t.canvas,t),await sn.compile(n,r)}function dn(){if(!h&&sn){sn.resize(V.W,V.H);for(let e of nt)sn.createCapMesh(e);sn.applyTheme(),le=!0,sn.render(),cn=Z,Z=sn,sn=null,ln=window.setTimeout(()=>{cn?.dispose(),cn=null},500)}}function fn(){clearTimeout(ln);let e=sn||(Z.isWebGL?Z:null);sn=null;try{Z.isWebGL&&(Z=cn||Gt(),cn=null,Z.resize(V.W,V.H),Z.render())}finally{for(let e of nt)e.mesh=null;e?.dispose()}}let Q=n.querySelector?.(`.site-stage`),pn=null,mn=typeof ResizeObserver>`u`?null:new ResizeObserver(Vt),hn=typeof MutationObserver>`u`?null:new MutationObserver(Vt);function gn(e){e.target.matches(`.site-view--home`)&&(e.animationName===`siteRise`||e.animationName===`siteFadeUp`)&&Rt()}function _n(e){e.target.matches?.(`.site-brand-pill .site-logo-img.is-visible`)&&Rt()}n.addEventListener(`load`,_n,!0),Q&&(Q.addEventListener(`animationend`,gn),Q.addEventListener(`animationcancel`,gn),hn?.observe(Q,{childList:!0}),Q.addEventListener(`animationend`,Vt)),Ut();for(let e of nt){let t=m?1:.85;for(let n=0;n<=e.segs;n++)e.h[n]=ft(e,n)*t;e.dirty=!0}Dt(),f&&(f.onReady=()=>{h||(m?Qt():X())});function vn(e){if(h||m||!g||document.hidden||e.pointerType!==`mouse`)return;let t=e.clientX,n=e.clientY;Number.isFinite(t)&&Number.isFinite(n)&&(me&&he&&t===ge&&n===_e||(me=!0,he=!0,ge=t,_e=n,ve=0,X()))}function yn(e){h||e.pointerType!==`mouse`||e.relatedTarget===null&&he&&(he=!1,g&&!m&&!document.hidden&&X())}function bn(e){h||e.pointerType!==`mouse`||he&&(he=!1,g&&!m&&!document.hidden&&X())}function xn(){!h&&he&&(he=!1,g&&!m&&!document.hidden&&X())}function Sn(e){h||m||!g||document.hidden||(e.pointerType===`touch`&&(me=!1,he=!1,we=0),X())}function Cn(e){h||m||!g||document.hidden||e.pointerType===`mouse`&&(!ee||!ne||wt()<2.5||V.intro.active||E>0||T>0||Je>0||U.waveTimer>0||Ge>0||kt(P,`hover`,!0))}function wn(){if(h||m||!g||document.hidden||!ee||!ne||wt()<2.5||E>0||Je>0)return;let e=U.waveTimer>0&&Ke===`hover`;Ge>0&&!e||(qe=!0,!V.intro.active&&U.waveTimer<=0&&kt(P,`click`,!0))}n.addEventListener(`pointerdown`,Sn,!0),addEventListener(`resize`,Rt),addEventListener(`pointermove`,vn,{passive:!0}),addEventListener(`pointerout`,yn,{passive:!0}),addEventListener(`blur`,xn,{passive:!0}),document.documentElement?.addEventListener(`pointerleave`,bn,{passive:!0}),s?.addEventListener(`pointerenter`,Cn,{passive:!0}),s?.addEventListener(`click`,wn);let Tn=typeof ResizeObserver<`u`?new ResizeObserver(Rt):null;Tn&&(n&&Tn.observe(n),r&&r!==n&&Tn.observe(r));function En(){h||(h=!0,f&&(f.onReady=null),Ht(),an(),n.removeEventListener(`pointerdown`,Sn,!0),removeEventListener(`resize`,Rt),removeEventListener(`pointermove`,vn),removeEventListener(`pointerout`,yn),removeEventListener(`blur`,xn),document.documentElement?.removeEventListener(`pointerleave`,bn),s?.removeEventListener(`pointerenter`,Cn),s?.removeEventListener(`click`,wn),Tn?.disconnect(),hn?.disconnect(),mn?.disconnect(),n.removeEventListener(`load`,_n,!0),Q?.removeEventListener(`animationend`,gn),Q?.removeEventListener(`animationcancel`,gn),Q?.removeEventListener(`animationend`,Vt),clearTimeout(ln),$t(),cn?.dispose(),sn?.dispose(),Z?.dispose?.(),Z=null,nt.length=0,s&&W.hidden!==!0&&(W.hidden=!0,s.hidden=!0))}function Dn(t){return(...n)=>{try{t(...n)}catch{e(`interaction error`)}}}return{prepare3d:un,swap:dn,fallback:fn,busy:()=>!b||V.intro.active||E>0||T>0||Je>0||Ke===`hover`||Ke===`click`,hitDock:Dn(Nt),expectHit:Dn(Mt),shake:Dn(Pt),setTheme:G,setLevel:Ft,setManVisible:It,setShowFlakes:q,setReducedMotion:J,playIntro:Lt,showAdult:Y,start:rn,stop:an,measure:Rt,dispose:En,info:()=>Z?.info?.()??{triangles:0,calls:0},debug:{man:U,state:V,caps:nt,advance(e,t=1/60){if(g&&!h&&!document.hidden&&!m&&t>0&&Number.isFinite(e)){for(let n=0;n*t<e;n++)Zt(Math.min(t,e-n*t));le=!0,Qt()}}}}}const Re=Date.parse(`2027-01-02T00:00:00+09:00`);function ze(e){if(typeof e!=`number`||!Number.isFinite(e))return 0;switch(e){case 71:case 77:case 85:return 1;case 73:return 2;case 75:case 86:return 3;default:return 0}}function Be({nowMs:e=Date.now(),weatherCode:t}={}){return Number.isFinite(e)&&e<Re?3:ze(t)}const I=document.documentElement,L=document.querySelector(`.sitebg`),[Ve,He]=[...L.querySelectorAll(`canvas`)],Ue=matchMedia(`(prefers-color-scheme:dark)`),R=()=>I.dataset.theme?I.dataset.theme===`dark`:Ue.matches;(()=>{let e=_e(Ve,{initialDark:R(),initialStage:`intro`,initialVariant:`luxury`,reducedMotion:!1,initialExternalMarbleHidden:!0,initialMarbleControlMode:`click`,onFirstFrame:()=>L.classList.add(`silk`),onOverlayRender:()=>(window.__onSilk?.(Ve),!1),onContextLostChange:e=>L.classList.toggle(`silk`,!e),onBootDiagnostics:()=>L.classList.remove(`silk`)}),t=Le({onFailure:()=>{He.hidden=!0},canvas:He,stage:L,dock:null,getCapElements:()=>[],getDockButtons:()=>[],manButton:null,reducedMotion:!1,theme:R()?`dark`:`light`,level:Be(),showFlakes:!0,onFirstFrame:()=>L.classList.add(`snow`)});t?.setManVisible(!1);let n=()=>{e?.resize(L.clientWidth,L.clientHeight),t?.measure()},r=()=>{e?.setTheme(R()),t?.setTheme(R()?`dark`:`light`)},i=()=>{document.hidden?t?.stop():(t?.setLevel(Be()),t?.start())};new ResizeObserver(n).observe(L),new MutationObserver(r).observe(I,{attributes:!0,attributeFilter:[`data-theme`]}),Ue.addEventListener(`change`,r),document.addEventListener(`visibilitychange`,i),addEventListener(`pointermove`,t=>{let n=ve(t.clientX,t.clientY,L.getBoundingClientRect());n&&e?.setPointer(n.nx,n.ny,0)},{passive:!0}),i(),window.__sitebg={ctrl:e,flakes:t}})();