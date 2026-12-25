(()=>{function Xf(i,e=0){let t=i.getContext();if(t.isContextLost())throw new Error("context lost");let n=t.getExtension("KHR_parallel_shader_compile");if(!n)return!0;let r=i.info.programs??[];for(let s=e;s<r.length;s++){let a=r[s].program;if(!t.getProgramParameter(a,n.COMPLETION_STATUS_KHR))return!1;if(!t.getProgramParameter(a,t.LINK_STATUS))throw new Error("shader link failed")}return!0}async function Fh(i,e,t,n){let r;try{let s=await Promise.race([Promise.all(e),new Promise(a=>{r=setTimeout(()=>a(null),Math.max(0,6e3-(performance.now()-t)))})]);if(n())return;if(s?.includes(!1))throw new Error("compile failed");if(!s&&!i.getContext().getExtension("KHR_parallel_shader_compile"))throw new Error("compile timeout")}finally{clearTimeout(r)}for(;!n()&&!Xf(i);){if(performance.now()-t>=3e4)throw new Error("compile timeout");await new Promise(s=>setTimeout(s,16))}}function qf(i){let e=new URLSearchParams(i);return e.get("debug")==="1"||e.get("debug3d")==="1"}function Yf(i){let e=[],t={base:"",snow:""},n=new Set;return{enabled:i,mark(r,s){!i||e.some(a=>a.name===r)||e.push({name:r,ms:Math.round(s??performance.now())})},reason(r,s){i&&(t[r]=s)},fallback(r,s){let a=r+" "+s;i&&(t[r]=s),!n.has(r)&&(n.add(r),console.warn("[ainvtry-3d]",a))},format(){return i?[e.slice().sort((r,s)=>r.ms-s.ms).map(r=>r.name+" "+r.ms).join(" \xB7 "),...Object.entries(t).filter(([,r])=>r).map(r=>r.join(" "))].filter(Boolean).join(`
`):""}}}var Da=Yf(typeof location<"u"&&qf(location.search));if(Da.enabled){let i=()=>{let e=performance.getEntriesByType("navigation")[0];Da.mark("load",e?.loadEventStart||void 0)};document.readyState==="complete"?i():window.addEventListener("load",i,{once:!0}),requestAnimationFrame(()=>requestAnimationFrame(()=>{Da.mark("paint",performance.getEntriesByName("first-paint")[0]?.startTime)}))}var id=0,hu=1,rd=2;var eo=1,sd=2,ya=3,Ts=0,Fi=1,Ir=2,Bs=0,Ma=1,du=2,fu=3,pu=4,ad=5;var ks=100,od=101,ld=102,cd=103,ud=104,hd=200,dd=201,fd=202,pd=203,mu=204,gu=205,md=206,gd=207,xd=208,vd=209,_d=210,yd=211,Md=212,Sd=213,bd=214,jo=0,el=1,tl=2,da=3,nl=4,il=5,rl=6,sl=7,xu=0,wd=1,Td=2,hr=0,vu=1,_u=2,yu=3,Mu=4,Su=5,bu=6,wu=7;var Tu=300,zs=301,Sa=302,Pl=303,Il=304,al=1e3,Ii=1001,ol=1002,oi=1003,Ad=1004;var to=1005;var Hn=1006,Ll=1007;var Zr=1008;var yi=1009,Au=1010,Eu=1011,ba=1012,Dl=1013,_r=1014,yr=1015,Hi=1016,Nl=1017,Fl=1018,Vs=1020,Ru=35902,Cu=35899,Pu=1021,Iu=1022,Ui=1023,Xr=1026,Jr=1027,Lu=1028,Ul=1029,As=1030,Ol=1031;var Bl=1033,no=33776,io=33777,ro=33778,so=33779,kl=35840,zl=35841,Vl=35842,Gl=35843,Hl=36196,Wl=37492,Xl=37496,ql=37488,Yl=37489,ao=37490,Zl=37491,Jl=37808,Kl=37809,$l=37810,Ql=37811,jl=37812,ec=37813,tc=37814,nc=37815,ic=37816,rc=37817,sc=37818,ac=37819,oc=37820,lc=37821,cc=36492,uc=36494,hc=36495,dc=36283,fc=36284,oo=36285,pc=36286;var ka=2300,ll=2301,$o=2302,su=2303,au=2400,ou=2401,lu=2402;var Ed=3200;var Du=0,Rd=1,Kr="",Ci="srgb",za="srgb-linear",Va="linear",xn="srgb";var Qo=7680;var Cd=519,Pd=512,Id=513,Ld=514,Nu=515,Dd=516,Nd=517,Fu=518,Uu=519,Fd=35044;var Ou="300 es",lr=2e3,Ga=2001;function Zf(i){for(let e=i.length-1;e>=0;--e)if(i[e]>=65535)return!0;return!1}function Jf(i){return ArrayBuffer.isView(i)&&!(i instanceof DataView)}function Ha(i){return document.createElementNS("http://www.w3.org/1999/xhtml",i)}function Ud(){let i=Ha("canvas");return i.style.display="block",i}var Uh={},fa=null;function Bu(...i){let e="THREE."+i.shift();fa?fa("log",e,...i):console.log(e,...i)}function Od(i){let e=i[0];if(typeof e=="string"&&e.startsWith("TSL:")){let t=i[1];t&&t.isStackTrace?i[0]+=" "+t.getLocation():i[1]='Stack trace not available. Enable "THREE.Node.captureStackTrace" to capture stack traces.'}return i}function bt(...i){i=Od(i);let e="THREE."+i.shift();if(fa)fa("warn",e,...i);else{let t=i[0];t&&t.isStackTrace?console.warn(t.getError(e)):console.warn(e,...i)}}function Ct(...i){i=Od(i);let e="THREE."+i.shift();if(fa)fa("error",e,...i);else{let t=i[0];t&&t.isStackTrace?console.error(t.getError(e)):console.error(e,...i)}}function Ba(...i){let e=i.join(" ");e in Uh||(Uh[e]=!0,bt(...i))}function Bd(i,e,t){return new Promise(function(n,r){function s(){switch(i.clientWaitSync(e,i.SYNC_FLUSH_COMMANDS_BIT,0)){case i.WAIT_FAILED:r();break;case i.TIMEOUT_EXPIRED:setTimeout(s,t);break;default:n()}}setTimeout(s,t)})}var kd={[jo]:jo,[tl]:rl,[nl]:nl,[da]:il,[el]:el,[rl]:tl,[sl]:sl,[il]:da},Pr=class{addEventListener(e,t){this._listeners===void 0&&(this._listeners={});let n=this._listeners;n[e]===void 0&&(n[e]=[]),n[e].indexOf(t)===-1&&n[e].push(t)}hasEventListener(e,t){let n=this._listeners;return n===void 0?!1:n[e]!==void 0&&n[e].indexOf(t)!==-1}removeEventListener(e,t){let n=this._listeners;if(n===void 0)return;let r=n[e];if(r!==void 0){let s=r.indexOf(t);s!==-1&&r.splice(s,1)}}dispatchEvent(e){let t=this._listeners;if(t===void 0)return;let n=t[e.type];if(n!==void 0){e.target=this;let r=n.slice(0);for(let s=0,a=r.length;s<a;s++)r[s].call(this,e);e.target=null}}},vi=["00","01","02","03","04","05","06","07","08","09","0a","0b","0c","0d","0e","0f","10","11","12","13","14","15","16","17","18","19","1a","1b","1c","1d","1e","1f","20","21","22","23","24","25","26","27","28","29","2a","2b","2c","2d","2e","2f","30","31","32","33","34","35","36","37","38","39","3a","3b","3c","3d","3e","3f","40","41","42","43","44","45","46","47","48","49","4a","4b","4c","4d","4e","4f","50","51","52","53","54","55","56","57","58","59","5a","5b","5c","5d","5e","5f","60","61","62","63","64","65","66","67","68","69","6a","6b","6c","6d","6e","6f","70","71","72","73","74","75","76","77","78","79","7a","7b","7c","7d","7e","7f","80","81","82","83","84","85","86","87","88","89","8a","8b","8c","8d","8e","8f","90","91","92","93","94","95","96","97","98","99","9a","9b","9c","9d","9e","9f","a0","a1","a2","a3","a4","a5","a6","a7","a8","a9","aa","ab","ac","ad","ae","af","b0","b1","b2","b3","b4","b5","b6","b7","b8","b9","ba","bb","bc","bd","be","bf","c0","c1","c2","c3","c4","c5","c6","c7","c8","c9","ca","cb","cc","cd","ce","cf","d0","d1","d2","d3","d4","d5","d6","d7","d8","d9","da","db","dc","dd","de","df","e0","e1","e2","e3","e4","e5","e6","e7","e8","e9","ea","eb","ec","ed","ee","ef","f0","f1","f2","f3","f4","f5","f6","f7","f8","f9","fa","fb","fc","fd","fe","ff"];var Bc=Math.PI/180,cl=180/Math.PI;function lo(){let i=Math.random()*4294967295|0,e=Math.random()*4294967295|0,t=Math.random()*4294967295|0,n=Math.random()*4294967295|0;return(vi[i&255]+vi[i>>8&255]+vi[i>>16&255]+vi[i>>24&255]+"-"+vi[e&255]+vi[e>>8&255]+"-"+vi[e>>16&15|64]+vi[e>>24&255]+"-"+vi[t&63|128]+vi[t>>8&255]+"-"+vi[t>>16&255]+vi[t>>24&255]+vi[n&255]+vi[n>>8&255]+vi[n>>16&255]+vi[n>>24&255]).toLowerCase()}function sn(i,e,t){return Math.max(e,Math.min(t,i))}function Kf(i,e){return(i%e+e)%e}function kc(i,e,t){return(1-t)*i+t*e}function zd(i){return Math.pow(2,Math.floor(Math.log(i)/Math.LN2))}function ku(i){switch(i.constructor){case Uint32Array:return 4294967295;case Uint16Array:return 65535;case Uint8Array:case Uint8ClampedArray:return 255;case Int32Array:return 2147483647;case Int16Array:return 32767;case Int8Array:return 127;default:return}}function $f(i,e){if(e.constructor===Float32Array)return i;let t=ku(e);if(t===void 0)throw new Error("THREE.MathUtils: Invalid component type.");return Math.max(i/t,-1)}function Qf(i,e){if(e.constructor===Float32Array)return i;let t=ku(e);if(t===void 0)throw new Error("THREE.MathUtils: Invalid component type.");return Math.round(i*t)}var Dt=class{static{this.prototype.isVector2=!0}constructor(e=0,t=0){this.x=e,this.y=t}get width(){return this.x}set width(e){this.x=e}get height(){return this.y}set height(e){this.y=e}set(e,t){return this.x=e,this.y=t,this}setScalar(e){return this.x=e,this.y=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;default:throw new Error("THREE.Vector2: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;default:throw new Error("THREE.Vector2: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y)}copy(e){return this.x=e.x,this.y=e.y,this}add(e){return this.x+=e.x,this.y+=e.y,this}addScalar(e){return this.x+=e,this.y+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this}subScalar(e){return this.x-=e,this.y-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this}multiply(e){return this.x*=e.x,this.y*=e.y,this}multiplyScalar(e){return this.x*=e,this.y*=e,this}divide(e){return this.x/=e.x,this.y/=e.y,this}divideScalar(e){return this.multiplyScalar(1/e)}applyMatrix3(e){let t=this.x,n=this.y,r=e.elements;return this.x=r[0]*t+r[3]*n+r[6],this.y=r[1]*t+r[4]*n+r[7],this}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this}clamp(e,t){return this.x=sn(this.x,e.x,t.x),this.y=sn(this.y,e.y,t.y),this}clampScalar(e,t){return this.x=sn(this.x,e,t),this.y=sn(this.y,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(sn(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this}negate(){return this.x=-this.x,this.y=-this.y,this}dot(e){return this.x*e.x+this.y*e.y}cross(e){return this.x*e.y-this.y*e.x}lengthSq(){return this.x*this.x+this.y*this.y}length(){return Math.sqrt(this.x*this.x+this.y*this.y)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)}normalize(){return this.divideScalar(this.length()||1)}angle(){return Math.atan2(-this.y,-this.x)+Math.PI}angleTo(e){let t=Math.sqrt(this.lengthSq()*e.lengthSq());if(t===0)return Math.PI/2;let n=this.dot(e)/t;return Math.acos(sn(n,-1,1))}distanceTo(e){return Math.sqrt(this.distanceToSquared(e))}distanceToSquared(e){let t=this.x-e.x,n=this.y-e.y;return t*t+n*n}manhattanDistanceTo(e){return Math.abs(this.x-e.x)+Math.abs(this.y-e.y)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this}equals(e){return e.x===this.x&&e.y===this.y}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this}rotateAround(e,t){let n=Math.cos(t),r=Math.sin(t),s=this.x-e.x,a=this.y-e.y;return this.x=s*n-a*r+e.x,this.y=s*r+a*n+e.y,this}random(){return this.x=Math.random(),this.y=Math.random(),this}*[Symbol.iterator](){yield this.x,yield this.y}},cr=class{constructor(e=0,t=0,n=0,r=1){this.isQuaternion=!0,this._x=e,this._y=t,this._z=n,this._w=r}static slerpFlat(e,t,n,r,s,a,o){let l=n[r+0],c=n[r+1],d=n[r+2],g=n[r+3],f=s[a+0],h=s[a+1],v=s[a+2],M=s[a+3];if(g!==M||l!==f||c!==h||d!==v){let m=l*f+c*h+d*v+g*M;m<0&&(f=-f,h=-h,v=-v,M=-M,m=-m);let p=1-o;if(m<.9995){let w=Math.acos(m),C=Math.sin(w);p=Math.sin(p*w)/C,o=Math.sin(o*w)/C,l=l*p+f*o,c=c*p+h*o,d=d*p+v*o,g=g*p+M*o}else{l=l*p+f*o,c=c*p+h*o,d=d*p+v*o,g=g*p+M*o;let w=1/Math.sqrt(l*l+c*c+d*d+g*g);l*=w,c*=w,d*=w,g*=w}}e[t]=l,e[t+1]=c,e[t+2]=d,e[t+3]=g}static multiplyQuaternionsFlat(e,t,n,r,s,a){let o=n[r],l=n[r+1],c=n[r+2],d=n[r+3],g=s[a],f=s[a+1],h=s[a+2],v=s[a+3];return e[t]=o*v+d*g+l*h-c*f,e[t+1]=l*v+d*f+c*g-o*h,e[t+2]=c*v+d*h+o*f-l*g,e[t+3]=d*v-o*g-l*f-c*h,e}get x(){return this._x}set x(e){this._x=e,this._onChangeCallback()}get y(){return this._y}set y(e){this._y=e,this._onChangeCallback()}get z(){return this._z}set z(e){this._z=e,this._onChangeCallback()}get w(){return this._w}set w(e){this._w=e,this._onChangeCallback()}set(e,t,n,r){return this._x=e,this._y=t,this._z=n,this._w=r,this._onChangeCallback(),this}clone(){return new this.constructor(this._x,this._y,this._z,this._w)}copy(e){return this._x=e.x,this._y=e.y,this._z=e.z,this._w=e.w,this._onChangeCallback(),this}setFromEuler(e,t=!0){let n=e._x,r=e._y,s=e._z,a=e._order,o=Math.cos,l=Math.sin,c=o(n/2),d=o(r/2),g=o(s/2),f=l(n/2),h=l(r/2),v=l(s/2);switch(a){case"XYZ":this._x=f*d*g+c*h*v,this._y=c*h*g-f*d*v,this._z=c*d*v+f*h*g,this._w=c*d*g-f*h*v;break;case"YXZ":this._x=f*d*g+c*h*v,this._y=c*h*g-f*d*v,this._z=c*d*v-f*h*g,this._w=c*d*g+f*h*v;break;case"ZXY":this._x=f*d*g-c*h*v,this._y=c*h*g+f*d*v,this._z=c*d*v+f*h*g,this._w=c*d*g-f*h*v;break;case"ZYX":this._x=f*d*g-c*h*v,this._y=c*h*g+f*d*v,this._z=c*d*v-f*h*g,this._w=c*d*g+f*h*v;break;case"YZX":this._x=f*d*g+c*h*v,this._y=c*h*g+f*d*v,this._z=c*d*v-f*h*g,this._w=c*d*g-f*h*v;break;case"XZY":this._x=f*d*g-c*h*v,this._y=c*h*g-f*d*v,this._z=c*d*v+f*h*g,this._w=c*d*g+f*h*v;break;default:bt("Quaternion: .setFromEuler() encountered an unknown order: "+a)}return t===!0&&this._onChangeCallback(),this}setFromAxisAngle(e,t){let n=t/2,r=Math.sin(n);return this._x=e.x*r,this._y=e.y*r,this._z=e.z*r,this._w=Math.cos(n),this._onChangeCallback(),this}setFromRotationMatrix(e){let t=e.elements,n=t[0],r=t[4],s=t[8],a=t[1],o=t[5],l=t[9],c=t[2],d=t[6],g=t[10],f=n+o+g;if(f>0){let h=.5/Math.sqrt(f+1);this._w=.25/h,this._x=(d-l)*h,this._y=(s-c)*h,this._z=(a-r)*h}else if(n>o&&n>g){let h=2*Math.sqrt(1+n-o-g);this._w=(d-l)/h,this._x=.25*h,this._y=(r+a)/h,this._z=(s+c)/h}else if(o>g){let h=2*Math.sqrt(1+o-n-g);this._w=(s-c)/h,this._x=(r+a)/h,this._y=.25*h,this._z=(l+d)/h}else{let h=2*Math.sqrt(1+g-n-o);this._w=(a-r)/h,this._x=(s+c)/h,this._y=(l+d)/h,this._z=.25*h}return this._onChangeCallback(),this}setFromUnitVectors(e,t){let n=e.dot(t)+1;return n<1e-8?(n=0,Math.abs(e.x)>Math.abs(e.z)?(this._x=-e.y,this._y=e.x,this._z=0,this._w=n):(this._x=0,this._y=-e.z,this._z=e.y,this._w=n)):(this._x=e.y*t.z-e.z*t.y,this._y=e.z*t.x-e.x*t.z,this._z=e.x*t.y-e.y*t.x,this._w=n),this.normalize()}angleTo(e){return 2*Math.acos(Math.abs(sn(this.dot(e),-1,1)))}rotateTowards(e,t){let n=this.angleTo(e);if(n===0)return this;let r=Math.min(1,t/n);return this.slerp(e,r),this}identity(){return this.set(0,0,0,1)}invert(){return this.conjugate()}conjugate(){return this._x*=-1,this._y*=-1,this._z*=-1,this._onChangeCallback(),this}dot(e){return this._x*e._x+this._y*e._y+this._z*e._z+this._w*e._w}lengthSq(){return this._x*this._x+this._y*this._y+this._z*this._z+this._w*this._w}length(){return Math.sqrt(this._x*this._x+this._y*this._y+this._z*this._z+this._w*this._w)}normalize(){let e=this.length();return e===0?(this._x=0,this._y=0,this._z=0,this._w=1):(e=1/e,this._x=this._x*e,this._y=this._y*e,this._z=this._z*e,this._w=this._w*e),this._onChangeCallback(),this}multiply(e){return this.multiplyQuaternions(this,e)}premultiply(e){return this.multiplyQuaternions(e,this)}multiplyQuaternions(e,t){let n=e._x,r=e._y,s=e._z,a=e._w,o=t._x,l=t._y,c=t._z,d=t._w;return this._x=n*d+a*o+r*c-s*l,this._y=r*d+a*l+s*o-n*c,this._z=s*d+a*c+n*l-r*o,this._w=a*d-n*o-r*l-s*c,this._onChangeCallback(),this}slerp(e,t){let n=e._x,r=e._y,s=e._z,a=e._w,o=this.dot(e);o<0&&(n=-n,r=-r,s=-s,a=-a,o=-o);let l=1-t;if(o<.9995){let c=Math.acos(o),d=Math.sin(c);l=Math.sin(l*c)/d,t=Math.sin(t*c)/d,this._x=this._x*l+n*t,this._y=this._y*l+r*t,this._z=this._z*l+s*t,this._w=this._w*l+a*t,this._onChangeCallback()}else this._x=this._x*l+n*t,this._y=this._y*l+r*t,this._z=this._z*l+s*t,this._w=this._w*l+a*t,this.normalize();return this}slerpQuaternions(e,t,n){return this.copy(e).slerp(t,n)}random(){let e=2*Math.PI*Math.random(),t=2*Math.PI*Math.random(),n=Math.random(),r=Math.sqrt(1-n),s=Math.sqrt(n);return this.set(r*Math.sin(e),r*Math.cos(e),s*Math.sin(t),s*Math.cos(t))}equals(e){return e._x===this._x&&e._y===this._y&&e._z===this._z&&e._w===this._w}fromArray(e,t=0){return this._x=e[t],this._y=e[t+1],this._z=e[t+2],this._w=e[t+3],this._onChangeCallback(),this}toArray(e=[],t=0){return e[t]=this._x,e[t+1]=this._y,e[t+2]=this._z,e[t+3]=this._w,e}fromBufferAttribute(e,t){return this._x=e.getX(t),this._y=e.getY(t),this._z=e.getZ(t),this._w=e.getW(t),this._onChangeCallback(),this}toJSON(){return this.toArray()}_onChange(e){return this._onChangeCallback=e,this}_onChangeCallback(){}*[Symbol.iterator](){yield this._x,yield this._y,yield this._z,yield this._w}},J=class{static{this.prototype.isVector3=!0}constructor(e=0,t=0,n=0){this.x=e,this.y=t,this.z=n}set(e,t,n){return n===void 0&&(n=this.z),this.x=e,this.y=t,this.z=n,this}setScalar(e){return this.x=e,this.y=e,this.z=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setZ(e){return this.z=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;case 2:this.z=t;break;default:throw new Error("THREE.Vector3: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;case 2:return this.z;default:throw new Error("THREE.Vector3: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y,this.z)}copy(e){return this.x=e.x,this.y=e.y,this.z=e.z,this}add(e){return this.x+=e.x,this.y+=e.y,this.z+=e.z,this}addScalar(e){return this.x+=e,this.y+=e,this.z+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this.z=e.z+t.z,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this.z+=e.z*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this.z-=e.z,this}subScalar(e){return this.x-=e,this.y-=e,this.z-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this.z=e.z-t.z,this}multiply(e){return this.x*=e.x,this.y*=e.y,this.z*=e.z,this}multiplyScalar(e){return this.x*=e,this.y*=e,this.z*=e,this}multiplyVectors(e,t){return this.x=e.x*t.x,this.y=e.y*t.y,this.z=e.z*t.z,this}applyEuler(e){return this.applyQuaternion(Oh.setFromEuler(e))}applyAxisAngle(e,t){return this.applyQuaternion(Oh.setFromAxisAngle(e,t))}applyMatrix3(e){let t=this.x,n=this.y,r=this.z,s=e.elements;return this.x=s[0]*t+s[3]*n+s[6]*r,this.y=s[1]*t+s[4]*n+s[7]*r,this.z=s[2]*t+s[5]*n+s[8]*r,this}applyNormalMatrix(e){return this.applyMatrix3(e).normalize()}applyMatrix4(e){let t=this.x,n=this.y,r=this.z,s=e.elements,a=1/(s[3]*t+s[7]*n+s[11]*r+s[15]);return this.x=(s[0]*t+s[4]*n+s[8]*r+s[12])*a,this.y=(s[1]*t+s[5]*n+s[9]*r+s[13])*a,this.z=(s[2]*t+s[6]*n+s[10]*r+s[14])*a,this}applyQuaternion(e){let t=this.x,n=this.y,r=this.z,s=e.x,a=e.y,o=e.z,l=e.w,c=2*(a*r-o*n),d=2*(o*t-s*r),g=2*(s*n-a*t);return this.x=t+l*c+a*g-o*d,this.y=n+l*d+o*c-s*g,this.z=r+l*g+s*d-a*c,this}project(e){return this.applyMatrix4(e.matrixWorldInverse).applyMatrix4(e.projectionMatrix)}unproject(e){return this.applyMatrix4(e.projectionMatrixInverse).applyMatrix4(e.matrixWorld)}transformDirection(e){let t=this.x,n=this.y,r=this.z,s=e.elements;return this.x=s[0]*t+s[4]*n+s[8]*r,this.y=s[1]*t+s[5]*n+s[9]*r,this.z=s[2]*t+s[6]*n+s[10]*r,this.normalize()}divide(e){return this.x/=e.x,this.y/=e.y,this.z/=e.z,this}divideScalar(e){return this.multiplyScalar(1/e)}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this.z=Math.min(this.z,e.z),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this.z=Math.max(this.z,e.z),this}clamp(e,t){return this.x=sn(this.x,e.x,t.x),this.y=sn(this.y,e.y,t.y),this.z=sn(this.z,e.z,t.z),this}clampScalar(e,t){return this.x=sn(this.x,e,t),this.y=sn(this.y,e,t),this.z=sn(this.z,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(sn(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this.z=Math.floor(this.z),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this.z=Math.ceil(this.z),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this.z=Math.round(this.z),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this.z=Math.trunc(this.z),this}negate(){return this.x=-this.x,this.y=-this.y,this.z=-this.z,this}dot(e){return this.x*e.x+this.y*e.y+this.z*e.z}lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z}length(){return Math.sqrt(this.x*this.x+this.y*this.y+this.z*this.z)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)+Math.abs(this.z)}normalize(){return this.divideScalar(this.length()||1)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this.z+=(e.z-this.z)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this.z=e.z+(t.z-e.z)*n,this}cross(e){return this.crossVectors(this,e)}crossVectors(e,t){let n=e.x,r=e.y,s=e.z,a=t.x,o=t.y,l=t.z;return this.x=r*l-s*o,this.y=s*a-n*l,this.z=n*o-r*a,this}projectOnVector(e){let t=e.lengthSq();if(t===0)return this.set(0,0,0);let n=e.dot(this)/t;return this.copy(e).multiplyScalar(n)}projectOnPlane(e){return zc.copy(this).projectOnVector(e),this.sub(zc)}reflect(e){return this.sub(zc.copy(e).multiplyScalar(2*this.dot(e)))}angleTo(e){let t=Math.sqrt(this.lengthSq()*e.lengthSq());if(t===0)return Math.PI/2;let n=this.dot(e)/t;return Math.acos(sn(n,-1,1))}distanceTo(e){return Math.sqrt(this.distanceToSquared(e))}distanceToSquared(e){let t=this.x-e.x,n=this.y-e.y,r=this.z-e.z;return t*t+n*n+r*r}manhattanDistanceTo(e){return Math.abs(this.x-e.x)+Math.abs(this.y-e.y)+Math.abs(this.z-e.z)}setFromSpherical(e){return this.setFromSphericalCoords(e.radius,e.phi,e.theta)}setFromSphericalCoords(e,t,n){let r=Math.sin(t)*e;return this.x=r*Math.sin(n),this.y=Math.cos(t)*e,this.z=r*Math.cos(n),this}setFromCylindrical(e){return this.setFromCylindricalCoords(e.radius,e.theta,e.y)}setFromCylindricalCoords(e,t,n){return this.x=e*Math.sin(t),this.y=n,this.z=e*Math.cos(t),this}setFromMatrixPosition(e){let t=e.elements;return this.x=t[12],this.y=t[13],this.z=t[14],this}setFromMatrixScale(e){let t=this.setFromMatrixColumn(e,0).length(),n=this.setFromMatrixColumn(e,1).length(),r=this.setFromMatrixColumn(e,2).length();return this.x=t,this.y=n,this.z=r,this}setFromMatrixColumn(e,t){return this.fromArray(e.elements,t*4)}setFromMatrix3Column(e,t){return this.fromArray(e.elements,t*3)}setFromEuler(e){return this.x=e._x,this.y=e._y,this.z=e._z,this}setFromColor(e){return this.x=e.r,this.y=e.g,this.z=e.b,this}equals(e){return e.x===this.x&&e.y===this.y&&e.z===this.z}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this.z=e[t+2],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e[t+2]=this.z,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this.z=e.getZ(t),this}random(){return this.x=Math.random(),this.y=Math.random(),this.z=Math.random(),this}randomDirection(){let e=Math.random()*Math.PI*2,t=Math.random()*2-1,n=Math.sqrt(1-t*t);return this.x=n*Math.cos(e),this.y=t,this.z=n*Math.sin(e),this}*[Symbol.iterator](){yield this.x,yield this.y,yield this.z}},zc=new J,Oh=new cr,Nt=class{static{this.prototype.isMatrix3=!0}constructor(e,t,n,r,s,a,o,l,c){this.elements=[1,0,0,0,1,0,0,0,1],e!==void 0&&this.set(e,t,n,r,s,a,o,l,c)}set(e,t,n,r,s,a,o,l,c){let d=this.elements;return d[0]=e,d[1]=r,d[2]=o,d[3]=t,d[4]=s,d[5]=l,d[6]=n,d[7]=a,d[8]=c,this}identity(){return this.set(1,0,0,0,1,0,0,0,1),this}copy(e){let t=this.elements,n=e.elements;return t[0]=n[0],t[1]=n[1],t[2]=n[2],t[3]=n[3],t[4]=n[4],t[5]=n[5],t[6]=n[6],t[7]=n[7],t[8]=n[8],this}extractBasis(e,t,n){return e.setFromMatrix3Column(this,0),t.setFromMatrix3Column(this,1),n.setFromMatrix3Column(this,2),this}setFromMatrix4(e){let t=e.elements;return this.set(t[0],t[4],t[8],t[1],t[5],t[9],t[2],t[6],t[10]),this}multiply(e){return this.multiplyMatrices(this,e)}premultiply(e){return this.multiplyMatrices(e,this)}multiplyMatrices(e,t){let n=e.elements,r=t.elements,s=this.elements,a=n[0],o=n[3],l=n[6],c=n[1],d=n[4],g=n[7],f=n[2],h=n[5],v=n[8],M=r[0],m=r[3],p=r[6],w=r[1],C=r[4],A=r[7],P=r[2],E=r[5],x=r[8];return s[0]=a*M+o*w+l*P,s[3]=a*m+o*C+l*E,s[6]=a*p+o*A+l*x,s[1]=c*M+d*w+g*P,s[4]=c*m+d*C+g*E,s[7]=c*p+d*A+g*x,s[2]=f*M+h*w+v*P,s[5]=f*m+h*C+v*E,s[8]=f*p+h*A+v*x,this}multiplyScalar(e){let t=this.elements;return t[0]*=e,t[3]*=e,t[6]*=e,t[1]*=e,t[4]*=e,t[7]*=e,t[2]*=e,t[5]*=e,t[8]*=e,this}determinant(){let e=this.elements,t=e[0],n=e[1],r=e[2],s=e[3],a=e[4],o=e[5],l=e[6],c=e[7],d=e[8];return t*a*d-t*o*c-n*s*d+n*o*l+r*s*c-r*a*l}invert(){let e=this.elements,t=e[0],n=e[1],r=e[2],s=e[3],a=e[4],o=e[5],l=e[6],c=e[7],d=e[8],g=d*a-o*c,f=o*l-d*s,h=c*s-a*l,v=t*g+n*f+r*h;if(v===0)return this.set(0,0,0,0,0,0,0,0,0);let M=1/v;return e[0]=g*M,e[1]=(r*c-d*n)*M,e[2]=(o*n-r*a)*M,e[3]=f*M,e[4]=(d*t-r*l)*M,e[5]=(r*s-o*t)*M,e[6]=h*M,e[7]=(n*l-c*t)*M,e[8]=(a*t-n*s)*M,this}transpose(){let e,t=this.elements;return e=t[1],t[1]=t[3],t[3]=e,e=t[2],t[2]=t[6],t[6]=e,e=t[5],t[5]=t[7],t[7]=e,this}getNormalMatrix(e){return this.setFromMatrix4(e).invert().transpose()}transposeIntoArray(e){let t=this.elements;return e[0]=t[0],e[1]=t[3],e[2]=t[6],e[3]=t[1],e[4]=t[4],e[5]=t[7],e[6]=t[2],e[7]=t[5],e[8]=t[8],this}setUvTransform(e,t,n,r,s,a,o){let l=Math.cos(s),c=Math.sin(s);return this.set(n*l,n*c,-n*(l*a+c*o)+a+e,-r*c,r*l,-r*(-c*a+l*o)+o+t,0,0,1),this}scale(e,t){return Ba("Matrix3: .scale() is deprecated. Use .makeScale() instead."),this.premultiply(Vc.makeScale(e,t)),this}rotate(e){return Ba("Matrix3: .rotate() is deprecated. Use .makeRotation() instead."),this.premultiply(Vc.makeRotation(-e)),this}translate(e,t){return Ba("Matrix3: .translate() is deprecated. Use .makeTranslation() instead."),this.premultiply(Vc.makeTranslation(e,t)),this}makeTranslation(e,t){return e.isVector2?this.set(1,0,e.x,0,1,e.y,0,0,1):this.set(1,0,e,0,1,t,0,0,1),this}makeRotation(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,-n,0,n,t,0,0,0,1),this}makeScale(e,t){return this.set(e,0,0,0,t,0,0,0,1),this}equals(e){let t=this.elements,n=e.elements;for(let r=0;r<9;r++)if(t[r]!==n[r])return!1;return!0}fromArray(e,t=0){for(let n=0;n<9;n++)this.elements[n]=e[n+t];return this}toArray(e=[],t=0){let n=this.elements;return e[t]=n[0],e[t+1]=n[1],e[t+2]=n[2],e[t+3]=n[3],e[t+4]=n[4],e[t+5]=n[5],e[t+6]=n[6],e[t+7]=n[7],e[t+8]=n[8],e}clone(){return new this.constructor().fromArray(this.elements)}},Vc=new Nt,Bh=new Nt().set(.4123908,.3575843,.1804808,.212639,.7151687,.0721923,.0193308,.1191948,.9505322),kh=new Nt().set(3.2409699,-1.5373832,-.4986108,-.9692436,1.8759675,.0415551,.0556301,-.203977,1.0569715);function jf(){let i={enabled:!0,workingColorSpace:za,spaces:{},convert:function(r,s,a){return this.enabled===!1||s===a||!s||!a||(this.spaces[s].transfer===xn&&(r.r=Wr(r.r),r.g=Wr(r.g),r.b=Wr(r.b)),this.spaces[s].primaries!==this.spaces[a].primaries&&(r.applyMatrix3(this.spaces[s].toXYZ),r.applyMatrix3(this.spaces[a].fromXYZ)),this.spaces[a].transfer===xn&&(r.r=ha(r.r),r.g=ha(r.g),r.b=ha(r.b))),r},workingToColorSpace:function(r,s){return this.convert(r,this.workingColorSpace,s)},colorSpaceToWorking:function(r,s){return this.convert(r,s,this.workingColorSpace)},getPrimaries:function(r){return this.spaces[r].primaries},getTransfer:function(r){return r===Kr?Va:this.spaces[r].transfer},getToneMappingMode:function(r){return this.spaces[r].outputColorSpaceConfig.toneMappingMode||"standard"},getLuminanceCoefficients:function(r,s=this.workingColorSpace){return r.fromArray(this.spaces[s].luminanceCoefficients)},define:function(r){Object.assign(this.spaces,r)},_getMatrix:function(r,s,a){return r.copy(this.spaces[a].fromXYZ).multiply(this.spaces[s].toXYZ)},_getDrawingBufferColorSpace:function(r){return this.spaces[r].outputColorSpaceConfig.drawingBufferColorSpace},_getUnpackColorSpace:function(r=this.workingColorSpace){return this.spaces[r].workingColorSpaceConfig.unpackColorSpace}},e=[.64,.33,.3,.6,.15,.06],t=[.2126,.7152,.0722],n=[.3127,.329];return i.define({[za]:{primaries:e,whitePoint:n,transfer:Va,toXYZ:Bh,fromXYZ:kh,luminanceCoefficients:t,workingColorSpaceConfig:{unpackColorSpace:Ci},outputColorSpaceConfig:{drawingBufferColorSpace:Ci}},[Ci]:{primaries:e,whitePoint:n,transfer:xn,toXYZ:Bh,fromXYZ:kh,luminanceCoefficients:t,outputColorSpaceConfig:{drawingBufferColorSpace:Ci}}}),i}var tn=jf();function Wr(i){return i<.04045?i*.0773993808:Math.pow(i*.9478672986+.0521327014,2.4)}function ha(i){return i<.0031308?i*12.92:1.055*Math.pow(i,.41666)-.055}var Qs,ul=class{static getDataURL(e,t="image/png"){if(/^data:/i.test(e.src)||typeof HTMLCanvasElement>"u")return e.src;let n;if(e instanceof HTMLCanvasElement)n=e;else{Qs===void 0&&(Qs=Ha("canvas")),Qs.width=e.width,Qs.height=e.height;let r=Qs.getContext("2d");e instanceof ImageData?r.putImageData(e,0,0):r.drawImage(e,0,0,e.width,e.height),n=Qs}return n.toDataURL(t)}static sRGBToLinear(e){if(typeof HTMLImageElement<"u"&&e instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&e instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&e instanceof ImageBitmap){let t=Ha("canvas");t.width=e.width,t.height=e.height;let n=t.getContext("2d");n.drawImage(e,0,0,e.width,e.height);let r=n.getImageData(0,0,e.width,e.height),s=r.data;for(let a=0;a<s.length;a++)s[a]=Wr(s[a]/255)*255;return n.putImageData(r,0,0),t}else if(e.data){let t=e.data.slice(0);for(let n=0;n<t.length;n++)t instanceof Uint8Array||t instanceof Uint8ClampedArray?t[n]=Math.floor(Wr(t[n]/255)*255):t[n]=Wr(t[n]);return{data:t,width:e.width,height:e.height}}else return bt("ImageUtils.sRGBToLinear(): Unsupported image type. No color space conversion applied."),e}},ep=0,pa=class{constructor(e=null){this.isTextureSource=!0,Object.defineProperty(this,"id",{value:ep++}),this.uuid=lo(),this.data=e,this.dataReady=!0,this.version=0}getSize(e){let t=this.data;return typeof HTMLVideoElement<"u"&&t instanceof HTMLVideoElement?e.set(t.videoWidth,t.videoHeight,0):typeof VideoFrame<"u"&&t instanceof VideoFrame?e.set(t.displayWidth,t.displayHeight,0):t!==null?e.set(t.width||0,t.height||0,t.depth||0):e.set(0,0,0),e}set needsUpdate(e){e===!0&&this.version++}toJSON(e){let t=e===void 0||typeof e=="string";if(!t&&e.images[this.uuid]!==void 0)return e.images[this.uuid];let n={uuid:this.uuid,url:""},r=this.data;if(r!==null){let s;if(Array.isArray(r)){s=[];for(let a=0,o=r.length;a<o;a++)r[a].isDataTexture?s.push(Gc(r[a].image)):s.push(Gc(r[a]))}else s=Gc(r);n.url=s}return t||(e.images[this.uuid]=n),n}};function Gc(i){return typeof HTMLImageElement<"u"&&i instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&i instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&i instanceof ImageBitmap?ul.getDataURL(i):i.data?{data:Array.from(i.data),width:i.width,height:i.height,type:i.data.constructor.name}:(bt("Texture: Unable to serialize Texture."),{})}var tp=0,Hc=new J,Gi=class i extends Pr{constructor(e=i.DEFAULT_IMAGE,t=i.DEFAULT_MAPPING,n=Ii,r=Ii,s=Hn,a=Zr,o=Ui,l=yi,c=i.DEFAULT_ANISOTROPY,d=Kr){super(),this.isTexture=!0,Object.defineProperty(this,"id",{value:tp++}),this.uuid=lo(),this.name="",this.source=new pa(e),this.mipmaps=[],this.mapping=t,this.channel=0,this.wrapS=n,this.wrapT=r,this.magFilter=s,this.minFilter=a,this.anisotropy=c,this.format=o,this.internalFormat=null,this.type=l,this.offset=new Dt(0,0),this.repeat=new Dt(1,1),this.center=new Dt(0,0),this.rotation=0,this.matrixAutoUpdate=!0,this.matrix=new Nt,this.generateMipmaps=!0,this.mipmapsAutoUpdate=!0,this.premultiplyAlpha=!1,this.flipY=!0,this.unpackAlignment=4,this.colorSpace=d,this.userData={},this.updateRanges=[],this.version=0,this.onUpdate=null,this.renderTarget=null,this.isRenderTargetTexture=!1,this.isArrayTexture=!!(e&&e.depth&&e.depth>1),this.pmremVersion=0,this.isPMREMTexture=!1,this.normalized=!1}get width(){return this.source.getSize(Hc).x}get height(){return this.source.getSize(Hc).y}get depth(){return this.source.getSize(Hc).z}get image(){return this.source.data}set image(e){this.source.data=e}updateMatrix(){this.matrix.setUvTransform(this.offset.x,this.offset.y,this.repeat.x,this.repeat.y,this.rotation,this.center.x,this.center.y)}addUpdateRange(e,t){this.updateRanges.push({start:e,count:t})}clearUpdateRanges(){this.updateRanges.length=0}clone(){return new this.constructor().copy(this)}copy(e){return this.name=e.name,this.source=e.source,this.mipmaps=e.mipmaps.slice(0),this.mapping=e.mapping,this.channel=e.channel,this.wrapS=e.wrapS,this.wrapT=e.wrapT,this.magFilter=e.magFilter,this.minFilter=e.minFilter,this.anisotropy=e.anisotropy,this.format=e.format,this.internalFormat=e.internalFormat,this.type=e.type,this.normalized=e.normalized,this.offset.copy(e.offset),this.repeat.copy(e.repeat),this.center.copy(e.center),this.rotation=e.rotation,this.matrixAutoUpdate=e.matrixAutoUpdate,this.matrix.copy(e.matrix),this.generateMipmaps=e.generateMipmaps,this.mipmapsAutoUpdate=e.mipmapsAutoUpdate,this.premultiplyAlpha=e.premultiplyAlpha,this.flipY=e.flipY,this.unpackAlignment=e.unpackAlignment,this.colorSpace=e.colorSpace,this.renderTarget=e.renderTarget,this.isRenderTargetTexture=e.isRenderTargetTexture,this.isPMREMTexture=e.isPMREMTexture,this.isArrayTexture=e.isArrayTexture,this.userData=JSON.parse(JSON.stringify(e.userData)),this.needsUpdate=!0,this}setValues(e){for(let t in e){let n=e[t];if(n===void 0){bt(`Texture.setValues(): parameter '${t}' has value of undefined.`);continue}let r=this[t];if(r===void 0){bt(`Texture.setValues(): property '${t}' does not exist.`);continue}r&&n&&r.isVector2&&n.isVector2||r&&n&&r.isVector3&&n.isVector3||r&&n&&r.isMatrix3&&n.isMatrix3?r.copy(n):this[t]=n}}toJSON(e){let t=e===void 0||typeof e=="string";if(!t&&e.textures[this.uuid]!==void 0)return e.textures[this.uuid];let n={metadata:{version:4.7,type:"Texture",generator:"Texture.toJSON"},uuid:this.uuid,name:this.name,image:this.source.toJSON(e).uuid,mapping:this.mapping,channel:this.channel,repeat:[this.repeat.x,this.repeat.y],offset:[this.offset.x,this.offset.y],center:[this.center.x,this.center.y],rotation:this.rotation,wrap:[this.wrapS,this.wrapT],format:this.format,internalFormat:this.internalFormat,type:this.type,normalized:this.normalized,colorSpace:this.colorSpace,minFilter:this.minFilter,magFilter:this.magFilter,anisotropy:this.anisotropy,flipY:this.flipY,generateMipmaps:this.generateMipmaps,mipmapsAutoUpdate:this.mipmapsAutoUpdate,premultiplyAlpha:this.premultiplyAlpha,unpackAlignment:this.unpackAlignment};return Object.keys(this.userData).length>0&&(n.userData=this.userData),t||(e.textures[this.uuid]=n),n}dispose(){this.dispatchEvent({type:"dispose"})}transformUv(e){if(this.mapping!==Tu)return e;if(e.applyMatrix3(this.matrix),e.x<0||e.x>1)switch(this.wrapS){case al:e.x=e.x-Math.floor(e.x);break;case Ii:e.x=e.x<0?0:1;break;case ol:Math.abs(Math.floor(e.x)%2)===1?e.x=Math.ceil(e.x)-e.x:e.x=e.x-Math.floor(e.x);break}if(e.y<0||e.y>1)switch(this.wrapT){case al:e.y=e.y-Math.floor(e.y);break;case Ii:e.y=e.y<0?0:1;break;case ol:Math.abs(Math.floor(e.y)%2)===1?e.y=Math.ceil(e.y)-e.y:e.y=e.y-Math.floor(e.y);break}return this.flipY&&(e.y=1-e.y),e}set needsUpdate(e){e===!0&&(this.version++,this.source.needsUpdate=!0)}set needsPMREMUpdate(e){e===!0&&this.pmremVersion++}};Gi.DEFAULT_IMAGE=null;Gi.DEFAULT_MAPPING=Tu;Gi.DEFAULT_ANISOTROPY=1;var Tn=class{static{this.prototype.isVector4=!0}constructor(e=0,t=0,n=0,r=1){this.x=e,this.y=t,this.z=n,this.w=r}get width(){return this.z}set width(e){this.z=e}get height(){return this.w}set height(e){this.w=e}set(e,t,n,r){return this.x=e,this.y=t,this.z=n,this.w=r,this}setScalar(e){return this.x=e,this.y=e,this.z=e,this.w=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setZ(e){return this.z=e,this}setW(e){return this.w=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;case 2:this.z=t;break;case 3:this.w=t;break;default:throw new Error("THREE.Vector4: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;case 2:return this.z;case 3:return this.w;default:throw new Error("THREE.Vector4: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y,this.z,this.w)}copy(e){return this.x=e.x,this.y=e.y,this.z=e.z,this.w=e.w!==void 0?e.w:1,this}add(e){return this.x+=e.x,this.y+=e.y,this.z+=e.z,this.w+=e.w,this}addScalar(e){return this.x+=e,this.y+=e,this.z+=e,this.w+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this.z=e.z+t.z,this.w=e.w+t.w,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this.z+=e.z*t,this.w+=e.w*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this.z-=e.z,this.w-=e.w,this}subScalar(e){return this.x-=e,this.y-=e,this.z-=e,this.w-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this.z=e.z-t.z,this.w=e.w-t.w,this}multiply(e){return this.x*=e.x,this.y*=e.y,this.z*=e.z,this.w*=e.w,this}multiplyScalar(e){return this.x*=e,this.y*=e,this.z*=e,this.w*=e,this}applyMatrix4(e){let t=this.x,n=this.y,r=this.z,s=this.w,a=e.elements;return this.x=a[0]*t+a[4]*n+a[8]*r+a[12]*s,this.y=a[1]*t+a[5]*n+a[9]*r+a[13]*s,this.z=a[2]*t+a[6]*n+a[10]*r+a[14]*s,this.w=a[3]*t+a[7]*n+a[11]*r+a[15]*s,this}divide(e){return this.x/=e.x,this.y/=e.y,this.z/=e.z,this.w/=e.w,this}divideScalar(e){return this.multiplyScalar(1/e)}setAxisAngleFromQuaternion(e){this.w=2*Math.acos(e.w);let t=Math.sqrt(1-e.w*e.w);return t<1e-4?(this.x=1,this.y=0,this.z=0):(this.x=e.x/t,this.y=e.y/t,this.z=e.z/t),this}setAxisAngleFromRotationMatrix(e){let t,n,r,s,l=e.elements,c=l[0],d=l[4],g=l[8],f=l[1],h=l[5],v=l[9],M=l[2],m=l[6],p=l[10];if(Math.abs(d-f)<.01&&Math.abs(g-M)<.01&&Math.abs(v-m)<.01){if(Math.abs(d+f)<.1&&Math.abs(g+M)<.1&&Math.abs(v+m)<.1&&Math.abs(c+h+p-3)<.1)return this.set(1,0,0,0),this;t=Math.PI;let C=(c+1)/2,A=(h+1)/2,P=(p+1)/2,E=(d+f)/4,x=(g+M)/4,b=(v+m)/4;return C>A&&C>P?C<.01?(n=0,r=.707106781,s=.707106781):(n=Math.sqrt(C),r=E/n,s=x/n):A>P?A<.01?(n=.707106781,r=0,s=.707106781):(r=Math.sqrt(A),n=E/r,s=b/r):P<.01?(n=.707106781,r=.707106781,s=0):(s=Math.sqrt(P),n=x/s,r=b/s),this.set(n,r,s,t),this}let w=Math.sqrt((m-v)*(m-v)+(g-M)*(g-M)+(f-d)*(f-d));return Math.abs(w)<.001&&(w=1),this.x=(m-v)/w,this.y=(g-M)/w,this.z=(f-d)/w,this.w=Math.acos((c+h+p-1)/2),this}setFromMatrixPosition(e){let t=e.elements;return this.x=t[12],this.y=t[13],this.z=t[14],this.w=t[15],this}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this.z=Math.min(this.z,e.z),this.w=Math.min(this.w,e.w),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this.z=Math.max(this.z,e.z),this.w=Math.max(this.w,e.w),this}clamp(e,t){return this.x=sn(this.x,e.x,t.x),this.y=sn(this.y,e.y,t.y),this.z=sn(this.z,e.z,t.z),this.w=sn(this.w,e.w,t.w),this}clampScalar(e,t){return this.x=sn(this.x,e,t),this.y=sn(this.y,e,t),this.z=sn(this.z,e,t),this.w=sn(this.w,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(sn(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this.z=Math.floor(this.z),this.w=Math.floor(this.w),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this.z=Math.ceil(this.z),this.w=Math.ceil(this.w),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this.z=Math.round(this.z),this.w=Math.round(this.w),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this.z=Math.trunc(this.z),this.w=Math.trunc(this.w),this}negate(){return this.x=-this.x,this.y=-this.y,this.z=-this.z,this.w=-this.w,this}dot(e){return this.x*e.x+this.y*e.y+this.z*e.z+this.w*e.w}lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z+this.w*this.w}length(){return Math.sqrt(this.x*this.x+this.y*this.y+this.z*this.z+this.w*this.w)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)+Math.abs(this.z)+Math.abs(this.w)}normalize(){return this.divideScalar(this.length()||1)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this.z+=(e.z-this.z)*t,this.w+=(e.w-this.w)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this.z=e.z+(t.z-e.z)*n,this.w=e.w+(t.w-e.w)*n,this}equals(e){return e.x===this.x&&e.y===this.y&&e.z===this.z&&e.w===this.w}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this.z=e[t+2],this.w=e[t+3],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e[t+2]=this.z,e[t+3]=this.w,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this.z=e.getZ(t),this.w=e.getW(t),this}random(){return this.x=Math.random(),this.y=Math.random(),this.z=Math.random(),this.w=Math.random(),this}*[Symbol.iterator](){yield this.x,yield this.y,yield this.z,yield this.w}},hl=class extends Pr{constructor(e=1,t=1,n={}){super(),n=Object.assign({generateMipmaps:!1,internalFormat:null,minFilter:Hn,depthBuffer:!0,stencilBuffer:!1,resolveColorBuffer:!0,resolveDepthBuffer:!0,resolveStencilBuffer:!0,storeMultisampledColorBuffer:!0,storeMultisampledDepthBuffer:!0,storeMultisampledStencilBuffer:!0,depthTexture:null,samples:0,count:1,depth:1,multiview:!1,useArrayDepthTexture:!1},n),this.isRenderTarget=!0,this.width=e,this.height=t,this.depth=n.depth,this.scissor=new Tn(0,0,e,t),this.scissorTest=!1,this.viewport=new Tn(0,0,e,t),this.textures=[];let r=n.count;for(let s=0;s<r;s++)this.textures[s]=new Gi({width:e,height:t,depth:n.depth}),this.textures[s].isRenderTargetTexture=!0,this.textures[s].renderTarget=this;this._setTextureOptions(n),this.depthBuffer=n.depthBuffer,this.stencilBuffer=n.stencilBuffer,this.resolveColorBuffer=n.resolveColorBuffer,this.resolveDepthBuffer=n.resolveDepthBuffer,this.resolveStencilBuffer=n.resolveStencilBuffer,this.storeMultisampledColorBuffer=n.storeMultisampledColorBuffer,this.storeMultisampledDepthBuffer=n.storeMultisampledDepthBuffer,this.storeMultisampledStencilBuffer=n.storeMultisampledStencilBuffer,this._depthTexture=null,this.depthTexture=n.depthTexture,this.samples=n.samples,this.multiview=n.multiview,this.useArrayDepthTexture=n.useArrayDepthTexture}_setTextureOptions(e={}){let t={minFilter:Hn,generateMipmaps:!1,flipY:!1,internalFormat:null};e.mapping!==void 0&&(t.mapping=e.mapping),e.wrapS!==void 0&&(t.wrapS=e.wrapS),e.wrapT!==void 0&&(t.wrapT=e.wrapT),e.wrapR!==void 0&&(t.wrapR=e.wrapR),e.magFilter!==void 0&&(t.magFilter=e.magFilter),e.minFilter!==void 0&&(t.minFilter=e.minFilter),e.format!==void 0&&(t.format=e.format),e.type!==void 0&&(t.type=e.type),e.anisotropy!==void 0&&(t.anisotropy=e.anisotropy),e.colorSpace!==void 0&&(t.colorSpace=e.colorSpace),e.flipY!==void 0&&(t.flipY=e.flipY),e.generateMipmaps!==void 0&&(t.generateMipmaps=e.generateMipmaps),e.mipmapsAutoUpdate!==void 0&&(t.mipmapsAutoUpdate=e.mipmapsAutoUpdate),e.internalFormat!==void 0&&(t.internalFormat=e.internalFormat);for(let n=0;n<this.textures.length;n++)this.textures[n].setValues(t)}get texture(){return this.textures[0]}set texture(e){this.textures[0]=e}set depthTexture(e){this._depthTexture!==null&&this._depthTexture.renderTarget===this&&(this._depthTexture.renderTarget=null),e!==null&&e.renderTarget===null&&(e.renderTarget=this),this._depthTexture=e}get depthTexture(){return this._depthTexture}setSize(e,t,n=1){if(this.width!==e||this.height!==t||this.depth!==n){this.width=e,this.height=t,this.depth=n;for(let r=0,s=this.textures.length;r<s;r++)this.textures[r].image.width=e,this.textures[r].image.height=t,this.textures[r].image.depth=n,this.textures[r].isData3DTexture!==!0&&(this.textures[r].isArrayTexture=this.textures[r].image.depth>1);this.dispose()}this.viewport.set(0,0,e,t),this.scissor.set(0,0,e,t)}clone(){return new this.constructor().copy(this)}copy(e){this.width=e.width,this.height=e.height,this.depth=e.depth,this.scissor.copy(e.scissor),this.scissorTest=e.scissorTest,this.viewport.copy(e.viewport),this.textures.length=0;for(let t=0,n=e.textures.length;t<n;t++){this.textures[t]=e.textures[t].clone(),this.textures[t].isRenderTargetTexture=!0,this.textures[t].renderTarget=this;let r=Object.assign({},e.textures[t].image);this.textures[t].source=new pa(r)}if(this.depthBuffer=e.depthBuffer,this.stencilBuffer=e.stencilBuffer,this.resolveColorBuffer=e.resolveColorBuffer,this.resolveDepthBuffer=e.resolveDepthBuffer,this.resolveStencilBuffer=e.resolveStencilBuffer,this.storeMultisampledColorBuffer=e.storeMultisampledColorBuffer,this.storeMultisampledDepthBuffer=e.storeMultisampledDepthBuffer,this.storeMultisampledStencilBuffer=e.storeMultisampledStencilBuffer,e.depthTexture!==null)if(e.depthTexture.renderTarget===e){let t=e.depthTexture.clone();t.renderTarget=null,this.depthTexture=t}else this.depthTexture=e.depthTexture;else this.depthTexture=null;return this.samples=e.samples,this.multiview=e.multiview,this.useArrayDepthTexture=e.useArrayDepthTexture,this}dispose(){this.dispatchEvent({type:"dispose"})}},fi=class extends hl{constructor(e=1,t=1,n={}){super(e,t,n),this.isWebGLRenderTarget=!0}},Wa=class extends Gi{constructor(e=null,t=1,n=1,r=1){super(null),this.isDataArrayTexture=!0,this.image={data:e,width:t,height:n,depth:r},this.magFilter=oi,this.minFilter=oi,this.wrapR=Ii,this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1,this.layerUpdates=new Set}copy(e){return super.copy(e),this.wrapR=e.wrapR,this}addLayerUpdate(e){this.layerUpdates.add(e)}clearLayerUpdates(){this.layerUpdates.clear()}};var dl=class extends Gi{constructor(e=null,t=1,n=1,r=1){super(null),this.isData3DTexture=!0,this.image={data:e,width:t,height:n,depth:r},this.magFilter=oi,this.minFilter=oi,this.wrapR=Ii,this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1}copy(e){return super.copy(e),this.wrapR=e.wrapR,this}};var Bn=class i{static{this.prototype.isMatrix4=!0}constructor(e,t,n,r,s,a,o,l,c,d,g,f,h,v,M,m){this.elements=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],e!==void 0&&this.set(e,t,n,r,s,a,o,l,c,d,g,f,h,v,M,m)}set(e,t,n,r,s,a,o,l,c,d,g,f,h,v,M,m){let p=this.elements;return p[0]=e,p[4]=t,p[8]=n,p[12]=r,p[1]=s,p[5]=a,p[9]=o,p[13]=l,p[2]=c,p[6]=d,p[10]=g,p[14]=f,p[3]=h,p[7]=v,p[11]=M,p[15]=m,this}identity(){return this.set(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1),this}clone(){return new i().fromArray(this.elements)}copy(e){let t=this.elements,n=e.elements;return t[0]=n[0],t[1]=n[1],t[2]=n[2],t[3]=n[3],t[4]=n[4],t[5]=n[5],t[6]=n[6],t[7]=n[7],t[8]=n[8],t[9]=n[9],t[10]=n[10],t[11]=n[11],t[12]=n[12],t[13]=n[13],t[14]=n[14],t[15]=n[15],this}copyPosition(e){let t=this.elements,n=e.elements;return t[12]=n[12],t[13]=n[13],t[14]=n[14],this}setFromMatrix3(e){let t=e.elements;return this.set(t[0],t[3],t[6],0,t[1],t[4],t[7],0,t[2],t[5],t[8],0,0,0,0,1),this}extractBasis(e,t,n){return this.determinantAffine()===0?(e.set(1,0,0),t.set(0,1,0),n.set(0,0,1),this):(e.setFromMatrixColumn(this,0),t.setFromMatrixColumn(this,1),n.setFromMatrixColumn(this,2),this)}makeBasis(e,t,n){return this.set(e.x,t.x,n.x,0,e.y,t.y,n.y,0,e.z,t.z,n.z,0,0,0,0,1),this}extractRotation(e){if(e.determinantAffine()===0)return this.identity();let t=this.elements,n=e.elements,r=1/js.setFromMatrixColumn(e,0).length(),s=1/js.setFromMatrixColumn(e,1).length(),a=1/js.setFromMatrixColumn(e,2).length();return t[0]=n[0]*r,t[1]=n[1]*r,t[2]=n[2]*r,t[3]=0,t[4]=n[4]*s,t[5]=n[5]*s,t[6]=n[6]*s,t[7]=0,t[8]=n[8]*a,t[9]=n[9]*a,t[10]=n[10]*a,t[11]=0,t[12]=0,t[13]=0,t[14]=0,t[15]=1,this}makeRotationFromEuler(e){let t=this.elements,n=e.x,r=e.y,s=e.z,a=Math.cos(n),o=Math.sin(n),l=Math.cos(r),c=Math.sin(r),d=Math.cos(s),g=Math.sin(s);if(e.order==="XYZ"){let f=a*d,h=a*g,v=o*d,M=o*g;t[0]=l*d,t[4]=-l*g,t[8]=c,t[1]=h+v*c,t[5]=f-M*c,t[9]=-o*l,t[2]=M-f*c,t[6]=v+h*c,t[10]=a*l}else if(e.order==="YXZ"){let f=l*d,h=l*g,v=c*d,M=c*g;t[0]=f+M*o,t[4]=v*o-h,t[8]=a*c,t[1]=a*g,t[5]=a*d,t[9]=-o,t[2]=h*o-v,t[6]=M+f*o,t[10]=a*l}else if(e.order==="ZXY"){let f=l*d,h=l*g,v=c*d,M=c*g;t[0]=f-M*o,t[4]=-a*g,t[8]=v+h*o,t[1]=h+v*o,t[5]=a*d,t[9]=M-f*o,t[2]=-a*c,t[6]=o,t[10]=a*l}else if(e.order==="ZYX"){let f=a*d,h=a*g,v=o*d,M=o*g;t[0]=l*d,t[4]=v*c-h,t[8]=f*c+M,t[1]=l*g,t[5]=M*c+f,t[9]=h*c-v,t[2]=-c,t[6]=o*l,t[10]=a*l}else if(e.order==="YZX"){let f=a*l,h=a*c,v=o*l,M=o*c;t[0]=l*d,t[4]=M-f*g,t[8]=v*g+h,t[1]=g,t[5]=a*d,t[9]=-o*d,t[2]=-c*d,t[6]=h*g+v,t[10]=f-M*g}else if(e.order==="XZY"){let f=a*l,h=a*c,v=o*l,M=o*c;t[0]=l*d,t[4]=-g,t[8]=c*d,t[1]=f*g+M,t[5]=a*d,t[9]=h*g-v,t[2]=v*g-h,t[6]=o*d,t[10]=M*g+f}return t[3]=0,t[7]=0,t[11]=0,t[12]=0,t[13]=0,t[14]=0,t[15]=1,this}makeRotationFromQuaternion(e){return this.compose(np,e,ip)}lookAt(e,t,n){let r=this.elements;return Qi.subVectors(e,t),Qi.lengthSq()===0&&(Qi.z=1),Qi.normalize(),ds.crossVectors(n,Qi),ds.lengthSq()===0&&(Math.abs(n.z)===1?Qi.x+=1e-4:Qi.z+=1e-4,Qi.normalize(),ds.crossVectors(n,Qi)),ds.normalize(),Io.crossVectors(Qi,ds),r[0]=ds.x,r[4]=Io.x,r[8]=Qi.x,r[1]=ds.y,r[5]=Io.y,r[9]=Qi.y,r[2]=ds.z,r[6]=Io.z,r[10]=Qi.z,this}multiply(e){return this.multiplyMatrices(this,e)}premultiply(e){return this.multiplyMatrices(e,this)}multiplyMatrices(e,t){let n=e.elements,r=t.elements,s=this.elements,a=n[0],o=n[4],l=n[8],c=n[12],d=n[1],g=n[5],f=n[9],h=n[13],v=n[2],M=n[6],m=n[10],p=n[14],w=n[3],C=n[7],A=n[11],P=n[15],E=r[0],x=r[4],b=r[8],H=r[12],F=r[1],U=r[5],V=r[9],K=r[13],D=r[2],X=r[6],ae=r[10],W=r[14],he=r[3],$=r[7],ce=r[11],fe=r[15];return s[0]=a*E+o*F+l*D+c*he,s[4]=a*x+o*U+l*X+c*$,s[8]=a*b+o*V+l*ae+c*ce,s[12]=a*H+o*K+l*W+c*fe,s[1]=d*E+g*F+f*D+h*he,s[5]=d*x+g*U+f*X+h*$,s[9]=d*b+g*V+f*ae+h*ce,s[13]=d*H+g*K+f*W+h*fe,s[2]=v*E+M*F+m*D+p*he,s[6]=v*x+M*U+m*X+p*$,s[10]=v*b+M*V+m*ae+p*ce,s[14]=v*H+M*K+m*W+p*fe,s[3]=w*E+C*F+A*D+P*he,s[7]=w*x+C*U+A*X+P*$,s[11]=w*b+C*V+A*ae+P*ce,s[15]=w*H+C*K+A*W+P*fe,this}multiplyScalar(e){let t=this.elements;return t[0]*=e,t[4]*=e,t[8]*=e,t[12]*=e,t[1]*=e,t[5]*=e,t[9]*=e,t[13]*=e,t[2]*=e,t[6]*=e,t[10]*=e,t[14]*=e,t[3]*=e,t[7]*=e,t[11]*=e,t[15]*=e,this}determinant(){let e=this.elements,t=e[0],n=e[4],r=e[8],s=e[12],a=e[1],o=e[5],l=e[9],c=e[13],d=e[2],g=e[6],f=e[10],h=e[14],v=e[3],M=e[7],m=e[11],p=e[15],w=l*h-c*f,C=o*h-c*g,A=o*f-l*g,P=a*h-c*d,E=a*f-l*d,x=a*g-o*d;return t*(M*w-m*C+p*A)-n*(v*w-m*P+p*E)+r*(v*C-M*P+p*x)-s*(v*A-M*E+m*x)}determinantAffine(){let e=this.elements,t=e[0],n=e[4],r=e[8],s=e[1],a=e[5],o=e[9],l=e[2],c=e[6],d=e[10];return t*(a*d-o*c)-n*(s*d-o*l)+r*(s*c-a*l)}transpose(){let e=this.elements,t;return t=e[1],e[1]=e[4],e[4]=t,t=e[2],e[2]=e[8],e[8]=t,t=e[6],e[6]=e[9],e[9]=t,t=e[3],e[3]=e[12],e[12]=t,t=e[7],e[7]=e[13],e[13]=t,t=e[11],e[11]=e[14],e[14]=t,this}setPosition(e,t,n){let r=this.elements;return e.isVector3?(r[12]=e.x,r[13]=e.y,r[14]=e.z):(r[12]=e,r[13]=t,r[14]=n),this}invert(){let e=this.elements,t=e[0],n=e[1],r=e[2],s=e[3],a=e[4],o=e[5],l=e[6],c=e[7],d=e[8],g=e[9],f=e[10],h=e[11],v=e[12],M=e[13],m=e[14],p=e[15],w=t*o-n*a,C=t*l-r*a,A=t*c-s*a,P=n*l-r*o,E=n*c-s*o,x=r*c-s*l,b=d*M-g*v,H=d*m-f*v,F=d*p-h*v,U=g*m-f*M,V=g*p-h*M,K=f*p-h*m,D=w*K-C*V+A*U+P*F-E*H+x*b;if(D===0)return this.set(0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0);let X=1/D;return e[0]=(o*K-l*V+c*U)*X,e[1]=(r*V-n*K-s*U)*X,e[2]=(M*x-m*E+p*P)*X,e[3]=(f*E-g*x-h*P)*X,e[4]=(l*F-a*K-c*H)*X,e[5]=(t*K-r*F+s*H)*X,e[6]=(m*A-v*x-p*C)*X,e[7]=(d*x-f*A+h*C)*X,e[8]=(a*V-o*F+c*b)*X,e[9]=(n*F-t*V-s*b)*X,e[10]=(v*E-M*A+p*w)*X,e[11]=(g*A-d*E-h*w)*X,e[12]=(o*H-a*U-l*b)*X,e[13]=(t*U-n*H+r*b)*X,e[14]=(M*C-v*P-m*w)*X,e[15]=(d*P-g*C+f*w)*X,this}scale(e){let t=this.elements,n=e.x,r=e.y,s=e.z;return t[0]*=n,t[4]*=r,t[8]*=s,t[1]*=n,t[5]*=r,t[9]*=s,t[2]*=n,t[6]*=r,t[10]*=s,t[3]*=n,t[7]*=r,t[11]*=s,this}getMaxScaleOnAxis(){let e=this.elements,t=e[0]*e[0]+e[1]*e[1]+e[2]*e[2],n=e[4]*e[4]+e[5]*e[5]+e[6]*e[6],r=e[8]*e[8]+e[9]*e[9]+e[10]*e[10];return Math.sqrt(Math.max(t,n,r))}makeTranslation(e,t,n){return e.isVector3?this.set(1,0,0,e.x,0,1,0,e.y,0,0,1,e.z,0,0,0,1):this.set(1,0,0,e,0,1,0,t,0,0,1,n,0,0,0,1),this}makeRotationX(e){let t=Math.cos(e),n=Math.sin(e);return this.set(1,0,0,0,0,t,-n,0,0,n,t,0,0,0,0,1),this}makeRotationY(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,0,n,0,0,1,0,0,-n,0,t,0,0,0,0,1),this}makeRotationZ(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,-n,0,0,n,t,0,0,0,0,1,0,0,0,0,1),this}makeRotationAxis(e,t){let n=Math.cos(t),r=Math.sin(t),s=1-n,a=e.x,o=e.y,l=e.z,c=s*a,d=s*o;return this.set(c*a+n,c*o-r*l,c*l+r*o,0,c*o+r*l,d*o+n,d*l-r*a,0,c*l-r*o,d*l+r*a,s*l*l+n,0,0,0,0,1),this}makeScale(e,t,n){return this.set(e,0,0,0,0,t,0,0,0,0,n,0,0,0,0,1),this}makeShear(e,t,n,r,s,a){return this.set(1,n,s,0,e,1,a,0,t,r,1,0,0,0,0,1),this}compose(e,t,n){let r=this.elements,s=t._x,a=t._y,o=t._z,l=t._w,c=s+s,d=a+a,g=o+o,f=s*c,h=s*d,v=s*g,M=a*d,m=a*g,p=o*g,w=l*c,C=l*d,A=l*g,P=n.x,E=n.y,x=n.z;return r[0]=(1-(M+p))*P,r[1]=(h+A)*P,r[2]=(v-C)*P,r[3]=0,r[4]=(h-A)*E,r[5]=(1-(f+p))*E,r[6]=(m+w)*E,r[7]=0,r[8]=(v+C)*x,r[9]=(m-w)*x,r[10]=(1-(f+M))*x,r[11]=0,r[12]=e.x,r[13]=e.y,r[14]=e.z,r[15]=1,this}decompose(e,t,n){let r=this.elements;e.x=r[12],e.y=r[13],e.z=r[14];let s=this.determinantAffine();if(s===0)return n.set(1,1,1),t.identity(),this;let a=js.set(r[0],r[1],r[2]).length(),o=js.set(r[4],r[5],r[6]).length(),l=js.set(r[8],r[9],r[10]).length();s<0&&(a=-a),mr.copy(this);let c=1/a,d=1/o,g=1/l;return mr.elements[0]*=c,mr.elements[1]*=c,mr.elements[2]*=c,mr.elements[4]*=d,mr.elements[5]*=d,mr.elements[6]*=d,mr.elements[8]*=g,mr.elements[9]*=g,mr.elements[10]*=g,t.setFromRotationMatrix(mr),n.x=a,n.y=o,n.z=l,this}makePerspective(e,t,n,r,s,a,o=lr,l=!1){let c=this.elements,d=2*s/(t-e),g=2*s/(n-r),f=(t+e)/(t-e),h=(n+r)/(n-r),v,M;if(l)v=s/(a-s),M=a*s/(a-s);else if(o===lr)v=-(a+s)/(a-s),M=-2*a*s/(a-s);else if(o===Ga)v=-a/(a-s),M=-a*s/(a-s);else throw new Error("THREE.Matrix4.makePerspective(): Invalid coordinate system: "+o);return c[0]=d,c[4]=0,c[8]=f,c[12]=0,c[1]=0,c[5]=g,c[9]=h,c[13]=0,c[2]=0,c[6]=0,c[10]=v,c[14]=M,c[3]=0,c[7]=0,c[11]=-1,c[15]=0,this}makeOrthographic(e,t,n,r,s,a,o=lr,l=!1){let c=this.elements,d=2/(t-e),g=2/(n-r),f=-(t+e)/(t-e),h=-(n+r)/(n-r),v,M;if(l)v=1/(a-s),M=a/(a-s);else if(o===lr)v=-2/(a-s),M=-(a+s)/(a-s);else if(o===Ga)v=-1/(a-s),M=-s/(a-s);else throw new Error("THREE.Matrix4.makeOrthographic(): Invalid coordinate system: "+o);return c[0]=d,c[4]=0,c[8]=0,c[12]=f,c[1]=0,c[5]=g,c[9]=0,c[13]=h,c[2]=0,c[6]=0,c[10]=v,c[14]=M,c[3]=0,c[7]=0,c[11]=0,c[15]=1,this}equals(e){let t=this.elements,n=e.elements;for(let r=0;r<16;r++)if(t[r]!==n[r])return!1;return!0}fromArray(e,t=0){for(let n=0;n<16;n++)this.elements[n]=e[n+t];return this}toArray(e=[],t=0){let n=this.elements;return e[t]=n[0],e[t+1]=n[1],e[t+2]=n[2],e[t+3]=n[3],e[t+4]=n[4],e[t+5]=n[5],e[t+6]=n[6],e[t+7]=n[7],e[t+8]=n[8],e[t+9]=n[9],e[t+10]=n[10],e[t+11]=n[11],e[t+12]=n[12],e[t+13]=n[13],e[t+14]=n[14],e[t+15]=n[15],e}},js=new J,mr=new Bn,np=new J(0,0,0),ip=new J(1,1,1),ds=new J,Io=new J,Qi=new J,zh=new Bn,Vh=new cr,vs=class i{constructor(e=0,t=0,n=0,r=i.DEFAULT_ORDER){this.isEuler=!0,this._x=e,this._y=t,this._z=n,this._order=r}get x(){return this._x}set x(e){this._x=e,this._onChangeCallback()}get y(){return this._y}set y(e){this._y=e,this._onChangeCallback()}get z(){return this._z}set z(e){this._z=e,this._onChangeCallback()}get order(){return this._order}set order(e){this._order=e,this._onChangeCallback()}set(e,t,n,r=this._order){return this._x=e,this._y=t,this._z=n,this._order=r,this._onChangeCallback(),this}clone(){return new this.constructor(this._x,this._y,this._z,this._order)}copy(e){return this._x=e._x,this._y=e._y,this._z=e._z,this._order=e._order,this._onChangeCallback(),this}setFromRotationMatrix(e,t=this._order,n=!0){let r=e.elements,s=r[0],a=r[4],o=r[8],l=r[1],c=r[5],d=r[9],g=r[2],f=r[6],h=r[10];switch(t){case"XYZ":this._y=Math.asin(sn(o,-1,1)),Math.abs(o)<.9999999?(this._x=Math.atan2(-d,h),this._z=Math.atan2(-a,s)):(this._x=Math.atan2(f,c),this._z=0);break;case"YXZ":this._x=Math.asin(-sn(d,-1,1)),Math.abs(d)<.9999999?(this._y=Math.atan2(o,h),this._z=Math.atan2(l,c)):(this._y=Math.atan2(-g,s),this._z=0);break;case"ZXY":this._x=Math.asin(sn(f,-1,1)),Math.abs(f)<.9999999?(this._y=Math.atan2(-g,h),this._z=Math.atan2(-a,c)):(this._y=0,this._z=Math.atan2(l,s));break;case"ZYX":this._y=Math.asin(-sn(g,-1,1)),Math.abs(g)<.9999999?(this._x=Math.atan2(f,h),this._z=Math.atan2(l,s)):(this._x=0,this._z=Math.atan2(-a,c));break;case"YZX":this._z=Math.asin(sn(l,-1,1)),Math.abs(l)<.9999999?(this._x=Math.atan2(-d,c),this._y=Math.atan2(-g,s)):(this._x=0,this._y=Math.atan2(o,h));break;case"XZY":this._z=Math.asin(-sn(a,-1,1)),Math.abs(a)<.9999999?(this._x=Math.atan2(f,c),this._y=Math.atan2(o,s)):(this._x=Math.atan2(-d,h),this._y=0);break;default:bt("Euler: .setFromRotationMatrix() encountered an unknown order: "+t)}return this._order=t,n===!0&&this._onChangeCallback(),this}setFromQuaternion(e,t,n){return zh.makeRotationFromQuaternion(e),this.setFromRotationMatrix(zh,t,n)}setFromVector3(e,t=this._order){return this.set(e.x,e.y,e.z,t)}reorder(e){return Vh.setFromEuler(this),this.setFromQuaternion(Vh,e)}equals(e){return e._x===this._x&&e._y===this._y&&e._z===this._z&&e._order===this._order}fromArray(e){return this._x=e[0],this._y=e[1],this._z=e[2],e[3]!==void 0&&(this._order=e[3]),this._onChangeCallback(),this}toArray(e=[],t=0){return e[t]=this._x,e[t+1]=this._y,e[t+2]=this._z,e[t+3]=this._order,e}_onChange(e){return this._onChangeCallback=e,this}_onChangeCallback(){}*[Symbol.iterator](){yield this._x,yield this._y,yield this._z,yield this._order}};vs.DEFAULT_ORDER="XYZ";var Xa=class{constructor(){this.mask=1}set(e){this.mask=(1<<e|0)>>>0}enable(e){this.mask|=1<<e|0}enableAll(){this.mask=-1}toggle(e){this.mask^=1<<e|0}disable(e){this.mask&=~(1<<e|0)}disableAll(){this.mask=0}test(e){return(this.mask&e.mask)!==0}isEnabled(e){return(this.mask&(1<<e|0))!==0}},rp=0,Gh=new J,ea=new cr,kr=new Bn,Lo=new J,Na=new J,sp=new J,ap=new cr,Hh=new J(1,0,0),Wh=new J(0,1,0),Xh=new J(0,0,1),qh={type:"added"},op={type:"removed"},ta={type:"childadded",child:null},Wc={type:"childremoved",child:null},ur=class i extends Pr{constructor(){super(),this.isObject3D=!0,Object.defineProperty(this,"id",{value:rp++}),this.uuid=lo(),this.name="",this.type="Object3D",this.parent=null,this.children=[],this.up=i.DEFAULT_UP.clone();let e=new J,t=new vs,n=new cr,r=new J(1,1,1);function s(){n.setFromEuler(t,!1)}function a(){t.setFromQuaternion(n,void 0,!1)}t._onChange(s),n._onChange(a),Object.defineProperties(this,{position:{configurable:!0,enumerable:!0,value:e},rotation:{configurable:!0,enumerable:!0,value:t},quaternion:{configurable:!0,enumerable:!0,value:n},scale:{configurable:!0,enumerable:!0,value:r},modelViewMatrix:{value:new Bn},normalMatrix:{value:new Nt}}),this.matrix=new Bn,this.matrixWorld=new Bn,this.matrixAutoUpdate=i.DEFAULT_MATRIX_AUTO_UPDATE,this.matrixWorldAutoUpdate=i.DEFAULT_MATRIX_WORLD_AUTO_UPDATE,this.matrixWorldNeedsUpdate=!1,this.layers=new Xa,this.visible=!0,this.castShadow=!1,this.receiveShadow=!1,this.frustumCulled=!0,this.renderOrder=0,this.animations=[],this.customDepthMaterial=void 0,this.customDistanceMaterial=void 0,this.static=!1,this.userData={},this.pivot=null}onBeforeShadow(){}onAfterShadow(){}onBeforeRender(){}onAfterRender(){}applyMatrix4(e){this.matrixAutoUpdate&&this.updateMatrix(),this.matrix.premultiply(e),this.matrix.decompose(this.position,this.quaternion,this.scale),this.pivot!==null&&this.position.copy(this.pivot).applyMatrix4(this.matrix).sub(this.pivot)}applyQuaternion(e){return this.quaternion.premultiply(e),this}setRotationFromAxisAngle(e,t){this.quaternion.setFromAxisAngle(e,t)}setRotationFromEuler(e){this.quaternion.setFromEuler(e,!0)}setRotationFromMatrix(e){this.quaternion.setFromRotationMatrix(e)}setRotationFromQuaternion(e){this.quaternion.copy(e)}rotateOnAxis(e,t){return ea.setFromAxisAngle(e,t),this.quaternion.multiply(ea),this}rotateOnWorldAxis(e,t){return ea.setFromAxisAngle(e,t),this.quaternion.premultiply(ea),this}rotateX(e){return this.rotateOnAxis(Hh,e)}rotateY(e){return this.rotateOnAxis(Wh,e)}rotateZ(e){return this.rotateOnAxis(Xh,e)}translateOnAxis(e,t){return Gh.copy(e).applyQuaternion(this.quaternion),this.position.add(Gh.multiplyScalar(t)),this}translateX(e){return this.translateOnAxis(Hh,e)}translateY(e){return this.translateOnAxis(Wh,e)}translateZ(e){return this.translateOnAxis(Xh,e)}localToWorld(e){return this.updateWorldMatrix(!0,!1),e.applyMatrix4(this.matrixWorld)}worldToLocal(e){return this.updateWorldMatrix(!0,!1),e.applyMatrix4(kr.copy(this.matrixWorld).invert())}lookAt(e,t,n){e.isVector3?Lo.copy(e):Lo.set(e,t,n);let r=this.parent;this.updateWorldMatrix(!0,!1),Na.setFromMatrixPosition(this.matrixWorld),this.isCamera||this.isLight?kr.lookAt(Na,Lo,this.up):kr.lookAt(Lo,Na,this.up),this.quaternion.setFromRotationMatrix(kr),r&&(kr.extractRotation(r.matrixWorld),ea.setFromRotationMatrix(kr),this.quaternion.premultiply(ea.invert()))}add(e){if(arguments.length>1){for(let t=0;t<arguments.length;t++)this.add(arguments[t]);return this}return e===this?(Ct("Object3D.add: object can't be added as a child of itself.",e),this):(e&&e.isObject3D?(e.removeFromParent(),e.parent=this,this.children.push(e),e.dispatchEvent(qh),ta.child=e,this.dispatchEvent(ta),ta.child=null):Ct("Object3D.add: object not an instance of THREE.Object3D.",e),this)}remove(e){if(arguments.length>1){for(let n=0;n<arguments.length;n++)this.remove(arguments[n]);return this}let t=this.children.indexOf(e);return t!==-1&&(e.parent=null,this.children.splice(t,1),e.dispatchEvent(op),Wc.child=e,this.dispatchEvent(Wc),Wc.child=null),this}removeFromParent(){let e=this.parent;return e!==null&&e.remove(this),this}clear(){return this.remove(...this.children)}attach(e){return this.updateWorldMatrix(!0,!1),kr.copy(this.matrixWorld).invert(),e.parent!==null&&(e.parent.updateWorldMatrix(!0,!1),kr.multiply(e.parent.matrixWorld)),e.applyMatrix4(kr),e.removeFromParent(),e.parent=this,this.children.push(e),e.updateWorldMatrix(!1,!0),e.dispatchEvent(qh),ta.child=e,this.dispatchEvent(ta),ta.child=null,this}getObjectById(e){return this.getObjectByProperty("id",e)}getObjectByName(e){return this.getObjectByProperty("name",e)}getObjectByProperty(e,t){if(this[e]===t)return this;for(let n=0,r=this.children.length;n<r;n++){let a=this.children[n].getObjectByProperty(e,t);if(a!==void 0)return a}}getObjectsByProperty(e,t,n=[]){this[e]===t&&n.push(this);let r=this.children;for(let s=0,a=r.length;s<a;s++)r[s].getObjectsByProperty(e,t,n);return n}getWorldPosition(e){return this.updateWorldMatrix(!0,!1),e.setFromMatrixPosition(this.matrixWorld)}getWorldQuaternion(e){return this.updateWorldMatrix(!0,!1),this.matrixWorld.decompose(Na,e,sp),e}getWorldScale(e){return this.updateWorldMatrix(!0,!1),this.matrixWorld.decompose(Na,ap,e),e}getWorldDirection(e){this.updateWorldMatrix(!0,!1);let t=this.matrixWorld.elements;return e.set(t[8],t[9],t[10]).normalize()}raycast(){}intersectsFrustum(){return!0}traverse(e){e(this);let t=this.children;for(let n=0,r=t.length;n<r;n++)t[n].traverse(e)}traverseVisible(e){if(this.visible===!1)return;e(this);let t=this.children;for(let n=0,r=t.length;n<r;n++)t[n].traverseVisible(e)}traverseAncestors(e){let t=this.parent;t!==null&&(e(t),t.traverseAncestors(e))}updateMatrix(){this.matrix.compose(this.position,this.quaternion,this.scale);let e=this.pivot;if(e!==null){let t=e.x,n=e.y,r=e.z,s=this.matrix.elements;s[12]+=t-s[0]*t-s[4]*n-s[8]*r,s[13]+=n-s[1]*t-s[5]*n-s[9]*r,s[14]+=r-s[2]*t-s[6]*n-s[10]*r}this.matrixWorldNeedsUpdate=!0}updateMatrixWorld(e){this.matrixAutoUpdate&&this.updateMatrix(),(this.matrixWorldNeedsUpdate||e)&&(this.matrixWorldAutoUpdate===!0&&(this.parent===null?this.matrixWorld.copy(this.matrix):this.matrixWorld.multiplyMatrices(this.parent.matrixWorld,this.matrix)),this.matrixWorldNeedsUpdate=!1,e=!0);let t=this.children;for(let n=0,r=t.length;n<r;n++)t[n].updateMatrixWorld(e)}updateWorldMatrix(e,t,n=!1){let r=this.parent;if(e===!0&&r!==null&&r.updateWorldMatrix(!0,!1),this.matrixAutoUpdate&&this.updateMatrix(),(this.matrixWorldNeedsUpdate||n)&&(this.matrixWorldAutoUpdate===!0&&(this.parent===null?this.matrixWorld.copy(this.matrix):this.matrixWorld.multiplyMatrices(this.parent.matrixWorld,this.matrix)),this.matrixWorldNeedsUpdate=!1,n=!0),t===!0){let s=this.children;for(let a=0,o=s.length;a<o;a++)s[a].updateWorldMatrix(!1,!0,n)}}toJSON(e){let t=e===void 0||typeof e=="string",n={};t&&(e={geometries:{},materials:{},textures:{},images:{},shapes:{},skeletons:{},animations:{},nodes:{}},n.metadata={version:4.7,type:"Object",generator:"Object3D.toJSON"});let r={};r.uuid=this.uuid,r.type=this.type,r.name=this.name,r.castShadow=this.castShadow,r.receiveShadow=this.receiveShadow,r.visible=this.visible,r.frustumCulled=this.frustumCulled,r.renderOrder=this.renderOrder,r.static=this.static,r.matrixAutoUpdate=this.matrixAutoUpdate,Object.keys(this.userData).length>0&&(r.userData=this.userData),r.layers=this.layers.mask,r.matrix=this.matrix.toArray(),r.up=this.up.toArray(),this.pivot!==null&&(r.pivot=this.pivot.toArray()),this.morphTargetDictionary!==void 0&&(r.morphTargetDictionary=Object.assign({},this.morphTargetDictionary)),this.morphTargetInfluences!==void 0&&(r.morphTargetInfluences=this.morphTargetInfluences.slice()),this.isInstancedMesh&&(r.type="InstancedMesh",r.count=this.count,r.instanceMatrix=this.instanceMatrix.toJSON(),this.instanceColor!==null&&(r.instanceColor=this.instanceColor.toJSON())),this.isBatchedMesh&&(r.type="BatchedMesh",r.perObjectFrustumCulled=this.perObjectFrustumCulled,r.sortObjects=this.sortObjects,r.drawRanges=this._drawRanges,r.reservedRanges=this._reservedRanges,r.geometryInfo=this._geometryInfo.map(o=>({...o,boundingBox:o.boundingBox?o.boundingBox.toJSON():void 0,boundingSphere:o.boundingSphere?o.boundingSphere.toJSON():void 0})),r.instanceInfo=this._instanceInfo.map(o=>({...o})),r.availableInstanceIds=this._availableInstanceIds.slice(),r.availableGeometryIds=this._availableGeometryIds.slice(),r.nextIndexStart=this._nextIndexStart,r.nextVertexStart=this._nextVertexStart,r.geometryCount=this._geometryCount,r.maxInstanceCount=this._maxInstanceCount,r.maxVertexCount=this._maxVertexCount,r.maxIndexCount=this._maxIndexCount,r.geometryInitialized=this._geometryInitialized,r.matricesTexture=this._matricesTexture.toJSON(e),r.indirectTexture=this._indirectTexture.toJSON(e),this._colorsTexture!==null&&(r.colorsTexture=this._colorsTexture.toJSON(e)),this.boundingSphere!==null&&(r.boundingSphere=this.boundingSphere.toJSON()),this.boundingBox!==null&&(r.boundingBox=this.boundingBox.toJSON()));function s(o,l){return o[l.uuid]===void 0&&(o[l.uuid]=l.toJSON(e)),l.uuid}if(this.isScene)this.background&&(this.background.isColor?r.background=this.background.toJSON():this.background.isTexture&&(r.background=this.background.toJSON(e).uuid)),this.environment&&this.environment.isTexture&&this.environment.isRenderTargetTexture!==!0&&(r.environment=this.environment.toJSON(e).uuid);else if(this.isMesh||this.isLine||this.isPoints){r.geometry=s(e.geometries,this.geometry);let o=this.geometry.parameters;if(o!==void 0&&o.shapes!==void 0){let l=o.shapes;if(Array.isArray(l))for(let c=0,d=l.length;c<d;c++){let g=l[c];s(e.shapes,g)}else s(e.shapes,l)}}if(this.isSkinnedMesh&&(r.bindMode=this.bindMode,r.bindMatrix=this.bindMatrix.toArray(),this.skeleton!==void 0&&(s(e.skeletons,this.skeleton),r.skeleton=this.skeleton.uuid)),this.material!==void 0)if(Array.isArray(this.material)){let o=[];for(let l=0,c=this.material.length;l<c;l++)o.push(s(e.materials,this.material[l]));r.material=o}else r.material=s(e.materials,this.material);if(this.children.length>0){r.children=[];for(let o=0;o<this.children.length;o++)r.children.push(this.children[o].toJSON(e).object)}if(this.animations.length>0){r.animations=[];for(let o=0;o<this.animations.length;o++){let l=this.animations[o];r.animations.push(s(e.animations,l))}}if(t){let o=a(e.geometries),l=a(e.materials),c=a(e.textures),d=a(e.images),g=a(e.shapes),f=a(e.skeletons),h=a(e.animations),v=a(e.nodes);o.length>0&&(n.geometries=o),l.length>0&&(n.materials=l),c.length>0&&(n.textures=c),d.length>0&&(n.images=d),g.length>0&&(n.shapes=g),f.length>0&&(n.skeletons=f),h.length>0&&(n.animations=h),v.length>0&&(n.nodes=v)}return n.object=r,n;function a(o){let l=[];for(let c in o){let d=o[c];delete d.metadata,l.push(d)}return l}}clone(e){return new this.constructor().copy(this,e)}copy(e,t=!0){if(this.name=e.name,this.up.copy(e.up),this.position.copy(e.position),this.rotation.order=e.rotation.order,this.quaternion.copy(e.quaternion),this.scale.copy(e.scale),this.pivot=e.pivot!==null?e.pivot.clone():null,this.matrix.copy(e.matrix),this.matrixWorld.copy(e.matrixWorld),this.matrixAutoUpdate=e.matrixAutoUpdate,this.matrixWorldAutoUpdate=e.matrixWorldAutoUpdate,this.matrixWorldNeedsUpdate=e.matrixWorldNeedsUpdate,this.layers.mask=e.layers.mask,this.visible=e.visible,this.castShadow=e.castShadow,this.receiveShadow=e.receiveShadow,this.frustumCulled=e.frustumCulled,this.renderOrder=e.renderOrder,this.static=e.static,this.animations=e.animations.slice(),this.userData=JSON.parse(JSON.stringify(e.userData)),t===!0)for(let n=0;n<e.children.length;n++){let r=e.children[n];this.add(r.clone())}return this}dispose(){this.dispatchEvent({type:"dispose"})}};ur.DEFAULT_UP=new J(0,1,0);ur.DEFAULT_MATRIX_AUTO_UPDATE=!0;ur.DEFAULT_MATRIX_WORLD_AUTO_UPDATE=!0;var Ns=class extends ur{constructor(){super(),this.isGroup=!0,this.type="Group"}},lp={type:"move"},ma=class{constructor(){this._targetRay=null,this._grip=null,this._hand=null}getHandSpace(){return this._hand===null&&(this._hand=new Ns,this._hand.matrixAutoUpdate=!1,this._hand.visible=!1,this._hand.joints={},this._hand.inputState={pinching:!1}),this._hand}getTargetRaySpace(){return this._targetRay===null&&(this._targetRay=new Ns,this._targetRay.matrixAutoUpdate=!1,this._targetRay.visible=!1,this._targetRay.hasLinearVelocity=!1,this._targetRay.linearVelocity=new J,this._targetRay.hasAngularVelocity=!1,this._targetRay.angularVelocity=new J),this._targetRay}getGripSpace(){return this._grip===null&&(this._grip=new Ns,this._grip.matrixAutoUpdate=!1,this._grip.visible=!1,this._grip.hasLinearVelocity=!1,this._grip.linearVelocity=new J,this._grip.hasAngularVelocity=!1,this._grip.angularVelocity=new J,this._grip.eventsEnabled=!1),this._grip}dispatchEvent(e){return this._targetRay!==null&&this._targetRay.dispatchEvent(e),this._grip!==null&&this._grip.dispatchEvent(e),this._hand!==null&&this._hand.dispatchEvent(e),this}connect(e){if(e&&e.hand){let t=this._hand;if(t)for(let n of e.hand.values())this._getHandJoint(t,n)}return this.dispatchEvent({type:"connected",data:e}),this}disconnect(e){return this.dispatchEvent({type:"disconnected",data:e}),this._targetRay!==null&&(this._targetRay.visible=!1),this._grip!==null&&(this._grip.visible=!1),this._hand!==null&&(this._hand.visible=!1),this}update(e,t,n){let r=null,s=null,a=null,o=this._targetRay,l=this._grip,c=this._hand;if(e&&t.session.visibilityState!=="visible-blurred"){if(c&&e.hand){a=!0;for(let M of e.hand.values()){let m=t.getJointPose(M,n),p=this._getHandJoint(c,M);m!==null&&(p.matrix.fromArray(m.transform.matrix),p.matrix.decompose(p.position,p.quaternion,p.scale),p.matrixWorldNeedsUpdate=!0,p.jointRadius=m.radius),p.visible=m!==null}let d=c.joints["index-finger-tip"],g=c.joints["thumb-tip"],f=d.position.distanceTo(g.position),h=.02,v=.005;c.inputState.pinching&&f>h+v?(c.inputState.pinching=!1,this.dispatchEvent({type:"pinchend",handedness:e.handedness,target:this})):!c.inputState.pinching&&f<=h-v&&(c.inputState.pinching=!0,this.dispatchEvent({type:"pinchstart",handedness:e.handedness,target:this}))}else l!==null&&e.gripSpace&&(s=t.getPose(e.gripSpace,n),s!==null&&(l.matrix.fromArray(s.transform.matrix),l.matrix.decompose(l.position,l.quaternion,l.scale),l.matrixWorldNeedsUpdate=!0,s.linearVelocity?(l.hasLinearVelocity=!0,l.linearVelocity.copy(s.linearVelocity)):l.hasLinearVelocity=!1,s.angularVelocity?(l.hasAngularVelocity=!0,l.angularVelocity.copy(s.angularVelocity)):l.hasAngularVelocity=!1,l.eventsEnabled&&l.dispatchEvent({type:"gripUpdated",data:e,target:this})));o!==null&&(r=t.getPose(e.targetRaySpace,n),r===null&&s!==null&&(r=s),r!==null&&(o.matrix.fromArray(r.transform.matrix),o.matrix.decompose(o.position,o.quaternion,o.scale),o.matrixWorldNeedsUpdate=!0,r.linearVelocity?(o.hasLinearVelocity=!0,o.linearVelocity.copy(r.linearVelocity)):o.hasLinearVelocity=!1,r.angularVelocity?(o.hasAngularVelocity=!0,o.angularVelocity.copy(r.angularVelocity)):o.hasAngularVelocity=!1,this.dispatchEvent(lp)))}return o!==null&&(o.visible=r!==null),l!==null&&(l.visible=s!==null),c!==null&&(c.visible=a!==null),this}_getHandJoint(e,t){if(e.joints[t.jointName]===void 0){let n=new Ns;n.matrixAutoUpdate=!1,n.visible=!1,e.joints[t.jointName]=n,e.add(n)}return e.joints[t.jointName]}},Vd={aliceblue:15792383,antiquewhite:16444375,aqua:65535,aquamarine:8388564,azure:15794175,beige:16119260,bisque:16770244,black:0,blanchedalmond:16772045,blue:255,blueviolet:9055202,brown:10824234,burlywood:14596231,cadetblue:6266528,chartreuse:8388352,chocolate:13789470,coral:16744272,cornflowerblue:6591981,cornsilk:16775388,crimson:14423100,cyan:65535,darkblue:139,darkcyan:35723,darkgoldenrod:12092939,darkgray:11119017,darkgreen:25600,darkgrey:11119017,darkkhaki:12433259,darkmagenta:9109643,darkolivegreen:5597999,darkorange:16747520,darkorchid:10040012,darkred:9109504,darksalmon:15308410,darkseagreen:9419919,darkslateblue:4734347,darkslategray:3100495,darkslategrey:3100495,darkturquoise:52945,darkviolet:9699539,deeppink:16716947,deepskyblue:49151,dimgray:6908265,dimgrey:6908265,dodgerblue:2003199,firebrick:11674146,floralwhite:16775920,forestgreen:2263842,fuchsia:16711935,gainsboro:14474460,ghostwhite:16316671,gold:16766720,goldenrod:14329120,gray:8421504,green:32768,greenyellow:11403055,grey:8421504,honeydew:15794160,hotpink:16738740,indianred:13458524,indigo:4915330,ivory:16777200,khaki:15787660,lavender:15132410,lavenderblush:16773365,lawngreen:8190976,lemonchiffon:16775885,lightblue:11393254,lightcoral:15761536,lightcyan:14745599,lightgoldenrodyellow:16448210,lightgray:13882323,lightgreen:9498256,lightgrey:13882323,lightpink:16758465,lightsalmon:16752762,lightseagreen:2142890,lightskyblue:8900346,lightslategray:7833753,lightslategrey:7833753,lightsteelblue:11584734,lightyellow:16777184,lime:65280,limegreen:3329330,linen:16445670,magenta:16711935,maroon:8388608,mediumaquamarine:6737322,mediumblue:205,mediumorchid:12211667,mediumpurple:9662683,mediumseagreen:3978097,mediumslateblue:8087790,mediumspringgreen:64154,mediumturquoise:4772300,mediumvioletred:13047173,midnightblue:1644912,mintcream:16121850,mistyrose:16770273,moccasin:16770229,navajowhite:16768685,navy:128,oldlace:16643558,olive:8421376,olivedrab:7048739,orange:16753920,orangered:16729344,orchid:14315734,palegoldenrod:15657130,palegreen:10025880,paleturquoise:11529966,palevioletred:14381203,papayawhip:16773077,peachpuff:16767673,peru:13468991,pink:16761035,plum:14524637,powderblue:11591910,purple:8388736,rebeccapurple:6697881,red:16711680,rosybrown:12357519,royalblue:4286945,saddlebrown:9127187,salmon:16416882,sandybrown:16032864,seagreen:3050327,seashell:16774638,sienna:10506797,silver:12632256,skyblue:8900331,slateblue:6970061,slategray:7372944,slategrey:7372944,snow:16775930,springgreen:65407,steelblue:4620980,tan:13808780,teal:32896,thistle:14204888,tomato:16737095,turquoise:4251856,violet:15631086,wheat:16113331,white:16777215,whitesmoke:16119285,yellow:16776960,yellowgreen:10145074},fs={h:0,s:0,l:0},Do={h:0,s:0,l:0};function Xc(i,e,t){return t<0&&(t+=1),t>1&&(t-=1),t<1/6?i+(e-i)*6*t:t<1/2?e:t<2/3?i+(e-i)*6*(2/3-t):i}var $t=class{constructor(e,t,n){return this.isColor=!0,this.r=1,this.g=1,this.b=1,this.set(e,t,n)}set(e,t,n){if(t===void 0&&n===void 0){let r=e;r&&r.isColor?this.copy(r):typeof r=="number"?this.setHex(r):typeof r=="string"&&this.setStyle(r)}else this.setRGB(e,t,n);return this}setScalar(e){return this.r=e,this.g=e,this.b=e,this}setHex(e,t=Ci){return e=Math.floor(e),this.r=(e>>16&255)/255,this.g=(e>>8&255)/255,this.b=(e&255)/255,tn.colorSpaceToWorking(this,t),this}setRGB(e,t,n,r=tn.workingColorSpace){return this.r=e,this.g=t,this.b=n,tn.colorSpaceToWorking(this,r),this}setHSL(e,t,n,r=tn.workingColorSpace){if(e=Kf(e,1),t=sn(t,0,1),n=sn(n,0,1),t===0)this.r=this.g=this.b=n;else{let s=n<=.5?n*(1+t):n+t-n*t,a=2*n-s;this.r=Xc(a,s,e+1/3),this.g=Xc(a,s,e),this.b=Xc(a,s,e-1/3)}return tn.colorSpaceToWorking(this,r),this}setStyle(e,t=Ci){function n(s){s!==void 0&&parseFloat(s)<1&&bt("Color: Alpha component of "+e+" will be ignored.")}let r;if(r=/^(\w+)\(([^\)]*)\)/.exec(e)){let s,a=r[1],o=r[2];switch(a){case"rgb":case"rgba":if(s=/^\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(o))return n(s[4]),this.setRGB(Math.min(255,parseInt(s[1],10))/255,Math.min(255,parseInt(s[2],10))/255,Math.min(255,parseInt(s[3],10))/255,t);if(s=/^\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(o))return n(s[4]),this.setRGB(Math.min(100,parseFloat(s[1]))/100,Math.min(100,parseFloat(s[2]))/100,Math.min(100,parseFloat(s[3]))/100,t);break;case"hsl":case"hsla":if(s=/^\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(o))return n(s[4]),this.setHSL(parseFloat(s[1])/360,parseFloat(s[2])/100,parseFloat(s[3])/100,t);break;default:bt("Color: Unknown color model "+e)}}else if(r=/^\#([A-Fa-f\d]+)$/.exec(e)){let s=r[1],a=s.length;if(a===3)return this.setRGB(parseInt(s.charAt(0),16)/15,parseInt(s.charAt(1),16)/15,parseInt(s.charAt(2),16)/15,t);if(a===6)return this.setHex(parseInt(s,16),t);bt("Color: Invalid hex color "+e)}else if(e&&e.length>0)return this.setColorName(e,t);return this}setColorName(e,t=Ci){let n=Vd[e.toLowerCase()];return n!==void 0?this.setHex(n,t):bt("Color: Unknown color "+e),this}clone(){return new this.constructor(this.r,this.g,this.b)}copy(e){return this.r=e.r,this.g=e.g,this.b=e.b,this}copySRGBToLinear(e){return this.r=Wr(e.r),this.g=Wr(e.g),this.b=Wr(e.b),this}copyLinearToSRGB(e){return this.r=ha(e.r),this.g=ha(e.g),this.b=ha(e.b),this}convertSRGBToLinear(){return this.copySRGBToLinear(this),this}convertLinearToSRGB(){return this.copyLinearToSRGB(this),this}getHex(e=Ci){return tn.workingToColorSpace(_i.copy(this),e),Math.round(sn(_i.r*255,0,255))*65536+Math.round(sn(_i.g*255,0,255))*256+Math.round(sn(_i.b*255,0,255))}getHexString(e=Ci){return("000000"+this.getHex(e).toString(16)).slice(-6)}getHSL(e,t=tn.workingColorSpace){tn.workingToColorSpace(_i.copy(this),t);let n=_i.r,r=_i.g,s=_i.b,a=Math.max(n,r,s),o=Math.min(n,r,s),l,c,d=(o+a)/2;if(o===a)l=0,c=0;else{let g=a-o;switch(c=d<=.5?g/(a+o):g/(2-a-o),a){case n:l=(r-s)/g+(r<s?6:0);break;case r:l=(s-n)/g+2;break;case s:l=(n-r)/g+4;break}l/=6}return e.h=l,e.s=c,e.l=d,e}getRGB(e,t=tn.workingColorSpace){return tn.workingToColorSpace(_i.copy(this),t),e.r=_i.r,e.g=_i.g,e.b=_i.b,e}getStyle(e=Ci){tn.workingToColorSpace(_i.copy(this),e);let t=_i.r,n=_i.g,r=_i.b;return e!==Ci?`color(${e} ${t.toFixed(3)} ${n.toFixed(3)} ${r.toFixed(3)})`:`rgb(${Math.round(t*255)},${Math.round(n*255)},${Math.round(r*255)})`}offsetHSL(e,t,n){return this.getHSL(fs),this.setHSL(fs.h+e,fs.s+t,fs.l+n)}add(e){return this.r+=e.r,this.g+=e.g,this.b+=e.b,this}addColors(e,t){return this.r=e.r+t.r,this.g=e.g+t.g,this.b=e.b+t.b,this}addScalar(e){return this.r+=e,this.g+=e,this.b+=e,this}sub(e){return this.r=Math.max(0,this.r-e.r),this.g=Math.max(0,this.g-e.g),this.b=Math.max(0,this.b-e.b),this}multiply(e){return this.r*=e.r,this.g*=e.g,this.b*=e.b,this}multiplyScalar(e){return this.r*=e,this.g*=e,this.b*=e,this}lerp(e,t){return this.r+=(e.r-this.r)*t,this.g+=(e.g-this.g)*t,this.b+=(e.b-this.b)*t,this}lerpColors(e,t,n){return this.r=e.r+(t.r-e.r)*n,this.g=e.g+(t.g-e.g)*n,this.b=e.b+(t.b-e.b)*n,this}lerpHSL(e,t){this.getHSL(fs),e.getHSL(Do);let n=kc(fs.h,Do.h,t),r=kc(fs.s,Do.s,t),s=kc(fs.l,Do.l,t);return this.setHSL(n,r,s),this}setFromVector3(e){return this.r=e.x,this.g=e.y,this.b=e.z,this}applyMatrix3(e){let t=this.r,n=this.g,r=this.b,s=e.elements;return this.r=s[0]*t+s[3]*n+s[6]*r,this.g=s[1]*t+s[4]*n+s[7]*r,this.b=s[2]*t+s[5]*n+s[8]*r,this}equals(e){return e.r===this.r&&e.g===this.g&&e.b===this.b}fromArray(e,t=0){return this.r=e[t],this.g=e[t+1],this.b=e[t+2],this}toArray(e=[],t=0){return e[t]=this.r,e[t+1]=this.g,e[t+2]=this.b,e}fromBufferAttribute(e,t){return this.r=e.getX(t),this.g=e.getY(t),this.b=e.getZ(t),this}toJSON(){return this.getHex()}*[Symbol.iterator](){yield this.r,yield this.g,yield this.b}},_i=new $t;$t.NAMES=Vd;var _s=class extends ur{constructor(){super(),this.isScene=!0,this.type="Scene",this.background=null,this.environment=null,this.fog=null,this.backgroundBlurriness=0,this.backgroundIntensity=1,this.backgroundRotation=new vs,this.environmentIntensity=1,this.environmentRotation=new vs,this.overrideMaterial=null,typeof __THREE_DEVTOOLS__<"u"&&__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}copy(e,t){return super.copy(e,t),this.background=e.background!==null?e.background.clone():null,this.environment=e.environment!==null?e.environment.clone():null,this.fog=e.fog!==null?e.fog.clone():null,this.backgroundBlurriness=e.backgroundBlurriness,this.backgroundIntensity=e.backgroundIntensity,this.backgroundRotation.copy(e.backgroundRotation),this.environmentIntensity=e.environmentIntensity,this.environmentRotation.copy(e.environmentRotation),this.overrideMaterial=e.overrideMaterial!==null?e.overrideMaterial.clone():null,this.matrixAutoUpdate=e.matrixAutoUpdate,this}toJSON(e){let t=super.toJSON(e);return this.fog!==null&&(t.object.fog=this.fog.toJSON()),t.object.backgroundBlurriness=this.backgroundBlurriness,t.object.backgroundIntensity=this.backgroundIntensity,t.object.backgroundRotation=this.backgroundRotation.toArray(),t.object.environmentIntensity=this.environmentIntensity,t.object.environmentRotation=this.environmentRotation.toArray(),t}},gr=new J,zr=new J,qc=new J,Vr=new J,na=new J,ia=new J,Yh=new J,Yc=new J,Zc=new J,Jc=new J,Kc=new Tn,$c=new Tn,Qc=new Tn,xs=class i{constructor(e=new J,t=new J,n=new J){this.a=e,this.b=t,this.c=n}static getNormal(e,t,n,r){r.subVectors(n,t),gr.subVectors(e,t),r.cross(gr);let s=r.lengthSq();return s>0?r.multiplyScalar(1/Math.sqrt(s)):r.set(0,0,0)}static getBarycoord(e,t,n,r,s){gr.subVectors(r,t),zr.subVectors(n,t),qc.subVectors(e,t);let a=gr.dot(gr),o=gr.dot(zr),l=gr.dot(qc),c=zr.dot(zr),d=zr.dot(qc),g=a*c-o*o;if(g===0)return s.set(0,0,0),null;let f=1/g,h=(c*l-o*d)*f,v=(a*d-o*l)*f;return s.set(1-h-v,v,h)}static containsPoint(e,t,n,r){return this.getBarycoord(e,t,n,r,Vr)===null?!1:Vr.x>=0&&Vr.y>=0&&Vr.x+Vr.y<=1}static getInterpolation(e,t,n,r,s,a,o,l){return this.getBarycoord(e,t,n,r,Vr)===null?(l.x=0,l.y=0,"z"in l&&(l.z=0),"w"in l&&(l.w=0),null):(l.setScalar(0),l.addScaledVector(s,Vr.x),l.addScaledVector(a,Vr.y),l.addScaledVector(o,Vr.z),l)}static getInterpolatedAttribute(e,t,n,r,s,a){return Kc.setScalar(0),$c.setScalar(0),Qc.setScalar(0),Kc.fromBufferAttribute(e,t),$c.fromBufferAttribute(e,n),Qc.fromBufferAttribute(e,r),a.setScalar(0),a.addScaledVector(Kc,s.x),a.addScaledVector($c,s.y),a.addScaledVector(Qc,s.z),a}static isFrontFacing(e,t,n,r){return gr.subVectors(n,t),zr.subVectors(e,t),gr.cross(zr).dot(r)<0}set(e,t,n){return this.a.copy(e),this.b.copy(t),this.c.copy(n),this}setFromPointsAndIndices(e,t,n,r){return this.a.copy(e[t]),this.b.copy(e[n]),this.c.copy(e[r]),this}setFromAttributeAndIndices(e,t,n,r){return this.a.fromBufferAttribute(e,t),this.b.fromBufferAttribute(e,n),this.c.fromBufferAttribute(e,r),this}clone(){return new this.constructor().copy(this)}copy(e){return this.a.copy(e.a),this.b.copy(e.b),this.c.copy(e.c),this}getArea(){return gr.subVectors(this.c,this.b),zr.subVectors(this.a,this.b),gr.cross(zr).length()*.5}getMidpoint(e){return e.addVectors(this.a,this.b).add(this.c).multiplyScalar(1/3)}getNormal(e){return i.getNormal(this.a,this.b,this.c,e)}getPlane(e){return e.setFromCoplanarPoints(this.a,this.b,this.c)}getBarycoord(e,t){return i.getBarycoord(e,this.a,this.b,this.c,t)}getInterpolation(e,t,n,r,s){return i.getInterpolation(e,this.a,this.b,this.c,t,n,r,s)}containsPoint(e){return i.containsPoint(e,this.a,this.b,this.c)}isFrontFacing(e){return i.isFrontFacing(this.a,this.b,this.c,e)}intersectsBox(e){return e.intersectsTriangle(this)}closestPointToPoint(e,t){let n=this.a,r=this.b,s=this.c,a,o;na.subVectors(r,n),ia.subVectors(s,n),Yc.subVectors(e,n);let l=na.dot(Yc),c=ia.dot(Yc);if(l<=0&&c<=0)return t.copy(n);Zc.subVectors(e,r);let d=na.dot(Zc),g=ia.dot(Zc);if(d>=0&&g<=d)return t.copy(r);let f=l*g-d*c;if(f<=0&&l>=0&&d<=0&&l-d>0)return a=l/(l-d),t.copy(n).addScaledVector(na,a);Jc.subVectors(e,s);let h=na.dot(Jc),v=ia.dot(Jc);if(v>=0&&h<=v)return t.copy(s);let M=h*c-l*v;if(M<=0&&c>=0&&v<=0)return o=c/(c-v),t.copy(n).addScaledVector(ia,o);let m=d*v-h*g;if(m<=0&&g-d>=0&&h-v>=0)return Yh.subVectors(s,r),o=(g-d)/(g-d+(h-v)),t.copy(r).addScaledVector(Yh,o);let p=1/(m+M+f);return a=M*p,o=f*p,t.copy(n).addScaledVector(na,a).addScaledVector(ia,o)}equals(e){return e.a.equals(this.a)&&e.b.equals(this.b)&&e.c.equals(this.c)}},ys=class{constructor(e=new J(1/0,1/0,1/0),t=new J(-1/0,-1/0,-1/0)){this.isBox3=!0,this.min=e,this.max=t}set(e,t){return this.min.copy(e),this.max.copy(t),this}setFromArray(e){this.makeEmpty();for(let t=0,n=e.length;t<n;t+=3)this.expandByPoint(xr.fromArray(e,t));return this}setFromBufferAttribute(e){this.makeEmpty();for(let t=0,n=e.count;t<n;t++)this.expandByPoint(xr.fromBufferAttribute(e,t));return this}setFromPoints(e){this.makeEmpty();for(let t=0,n=e.length;t<n;t++)this.expandByPoint(e[t]);return this}setFromCenterAndSize(e,t){let n=xr.copy(t).multiplyScalar(.5);return this.min.copy(e).sub(n),this.max.copy(e).add(n),this}setFromObject(e,t=!1){return this.makeEmpty(),this.expandByObject(e,t)}clone(){return new this.constructor().copy(this)}copy(e){return this.min.copy(e.min),this.max.copy(e.max),this}makeEmpty(){return this.min.x=this.min.y=this.min.z=1/0,this.max.x=this.max.y=this.max.z=-1/0,this}isEmpty(){return this.max.x<this.min.x||this.max.y<this.min.y||this.max.z<this.min.z}getCenter(e){return this.isEmpty()?e.set(0,0,0):e.addVectors(this.min,this.max).multiplyScalar(.5)}getSize(e){return this.isEmpty()?e.set(0,0,0):e.subVectors(this.max,this.min)}expandByPoint(e){return this.min.min(e),this.max.max(e),this}expandByVector(e){return this.min.sub(e),this.max.add(e),this}expandByScalar(e){return this.min.addScalar(-e),this.max.addScalar(e),this}expandByObject(e,t=!1){e.updateWorldMatrix(!1,!1);let n=e.geometry;if(n!==void 0){let s=n.getAttribute("position");if(t===!0&&s!==void 0&&e.isInstancedMesh!==!0&&e.isBatchedMesh!==!0)for(let a=0,o=s.count;a<o;a++)e.isMesh===!0?e.getVertexPosition(a,xr):xr.fromBufferAttribute(s,a),xr.applyMatrix4(e.matrixWorld),this.expandByPoint(xr);else e.boundingBox!==void 0?(e.boundingBox===null&&e.computeBoundingBox(),No.copy(e.boundingBox)):(n.boundingBox===null&&n.computeBoundingBox(),No.copy(n.boundingBox)),No.applyMatrix4(e.matrixWorld),this.union(No)}let r=e.children;for(let s=0,a=r.length;s<a;s++)this.expandByObject(r[s],t);return this}containsPoint(e){return e.x>=this.min.x&&e.x<=this.max.x&&e.y>=this.min.y&&e.y<=this.max.y&&e.z>=this.min.z&&e.z<=this.max.z}containsBox(e){return this.min.x<=e.min.x&&e.max.x<=this.max.x&&this.min.y<=e.min.y&&e.max.y<=this.max.y&&this.min.z<=e.min.z&&e.max.z<=this.max.z}getParameter(e,t){return t.set((e.x-this.min.x)/(this.max.x-this.min.x),(e.y-this.min.y)/(this.max.y-this.min.y),(e.z-this.min.z)/(this.max.z-this.min.z))}intersectsBox(e){return e.max.x>=this.min.x&&e.min.x<=this.max.x&&e.max.y>=this.min.y&&e.min.y<=this.max.y&&e.max.z>=this.min.z&&e.min.z<=this.max.z}intersectsSphere(e){return this.clampPoint(e.center,xr),xr.distanceToSquared(e.center)<=e.radius*e.radius}intersectsPlane(e){let t,n;return e.normal.x>0?(t=e.normal.x*this.min.x,n=e.normal.x*this.max.x):(t=e.normal.x*this.max.x,n=e.normal.x*this.min.x),e.normal.y>0?(t+=e.normal.y*this.min.y,n+=e.normal.y*this.max.y):(t+=e.normal.y*this.max.y,n+=e.normal.y*this.min.y),e.normal.z>0?(t+=e.normal.z*this.min.z,n+=e.normal.z*this.max.z):(t+=e.normal.z*this.max.z,n+=e.normal.z*this.min.z),t<=-e.constant&&n>=-e.constant}intersectsTriangle(e){if(this.isEmpty())return!1;this.getCenter(Fa),Fo.subVectors(this.max,Fa),ra.subVectors(e.a,Fa),sa.subVectors(e.b,Fa),aa.subVectors(e.c,Fa),ps.subVectors(sa,ra),ms.subVectors(aa,sa),Ps.subVectors(ra,aa);let t=[0,-ps.z,ps.y,0,-ms.z,ms.y,0,-Ps.z,Ps.y,ps.z,0,-ps.x,ms.z,0,-ms.x,Ps.z,0,-Ps.x,-ps.y,ps.x,0,-ms.y,ms.x,0,-Ps.y,Ps.x,0];return!jc(t,ra,sa,aa,Fo)||(t=[1,0,0,0,1,0,0,0,1],!jc(t,ra,sa,aa,Fo))?!1:(Uo.crossVectors(ps,ms),t=[Uo.x,Uo.y,Uo.z],jc(t,ra,sa,aa,Fo))}clampPoint(e,t){return t.copy(e).clamp(this.min,this.max)}distanceToPoint(e){return this.clampPoint(e,xr).distanceTo(e)}getBoundingSphere(e){return this.isEmpty()?e.makeEmpty():(this.getCenter(e.center),e.radius=this.getSize(xr).length()*.5),e}intersect(e){return this.min.max(e.min),this.max.min(e.max),this.isEmpty()&&this.makeEmpty(),this}union(e){return this.min.min(e.min),this.max.max(e.max),this}applyMatrix4(e){return this.isEmpty()?this:(Gr[0].set(this.min.x,this.min.y,this.min.z).applyMatrix4(e),Gr[1].set(this.min.x,this.min.y,this.max.z).applyMatrix4(e),Gr[2].set(this.min.x,this.max.y,this.min.z).applyMatrix4(e),Gr[3].set(this.min.x,this.max.y,this.max.z).applyMatrix4(e),Gr[4].set(this.max.x,this.min.y,this.min.z).applyMatrix4(e),Gr[5].set(this.max.x,this.min.y,this.max.z).applyMatrix4(e),Gr[6].set(this.max.x,this.max.y,this.min.z).applyMatrix4(e),Gr[7].set(this.max.x,this.max.y,this.max.z).applyMatrix4(e),this.setFromPoints(Gr),this)}translate(e){return this.min.add(e),this.max.add(e),this}equals(e){return e.min.equals(this.min)&&e.max.equals(this.max)}toJSON(){return{min:this.min.toArray(),max:this.max.toArray()}}fromJSON(e){return this.min.fromArray(e.min),this.max.fromArray(e.max),this}},Gr=[new J,new J,new J,new J,new J,new J,new J,new J],xr=new J,No=new ys,ra=new J,sa=new J,aa=new J,ps=new J,ms=new J,Ps=new J,Fa=new J,Fo=new J,Uo=new J,Is=new J;function jc(i,e,t,n,r){for(let s=0,a=i.length-3;s<=a;s+=3){Is.fromArray(i,s);let o=r.x*Math.abs(Is.x)+r.y*Math.abs(Is.y)+r.z*Math.abs(Is.z),l=e.dot(Is),c=t.dot(Is),d=n.dot(Is);if(Math.max(-Math.max(l,c,d),Math.min(l,c,d))>o)return!1}return!0}var Kn=new J,Oo=new Dt,cp=0,Cr=class extends Pr{constructor(e,t,n=!1){if(super(),Array.isArray(e))throw new TypeError("THREE.BufferAttribute: array should be a Typed Array.");this.isBufferAttribute=!0,Object.defineProperty(this,"id",{value:cp++}),this.name="",this.array=e,this.itemSize=t,this.count=e!==void 0?e.length/t:0,this.normalized=n,this.usage=Fd,this.updateRanges=[],this.gpuType=yr,this.version=0,this._normalizationScale=e!==void 0?ku(e):void 0}onUploadCallback(){}set needsUpdate(e){e===!0&&this.version++}setUsage(e){return this.usage=e,this}addUpdateRange(e,t){this.updateRanges.push({start:e,count:t})}clearUpdateRanges(){this.updateRanges.length=0}copy(e){return this.name=e.name,this.array=new e.array.constructor(e.array),this.itemSize=e.itemSize,this.count=e.count,this.normalized=e.normalized,this.usage=e.usage,this.gpuType=e.gpuType,this._normalizationScale=e._normalizationScale,this}copyAt(e,t,n){e*=this.itemSize,n*=t.itemSize;for(let r=0,s=this.itemSize;r<s;r++)this.array[e+r]=t.array[n+r];return this}copyArray(e){return this.array.set(e),this}applyMatrix3(e){if(this.itemSize===2)for(let t=0,n=this.count;t<n;t++)Oo.fromBufferAttribute(this,t),Oo.applyMatrix3(e),this.setXY(t,Oo.x,Oo.y);else if(this.itemSize===3)for(let t=0,n=this.count;t<n;t++)Kn.fromBufferAttribute(this,t),Kn.applyMatrix3(e),this.setXYZ(t,Kn.x,Kn.y,Kn.z);return this}applyMatrix4(e){for(let t=0,n=this.count;t<n;t++)Kn.fromBufferAttribute(this,t),Kn.applyMatrix4(e),this.setXYZ(t,Kn.x,Kn.y,Kn.z);return this}applyNormalMatrix(e){for(let t=0,n=this.count;t<n;t++)Kn.fromBufferAttribute(this,t),Kn.applyNormalMatrix(e),this.setXYZ(t,Kn.x,Kn.y,Kn.z);return this}transformDirection(e){for(let t=0,n=this.count;t<n;t++)Kn.fromBufferAttribute(this,t),Kn.transformDirection(e),this.setXYZ(t,Kn.x,Kn.y,Kn.z);return this}set(e,t=0){return this.array.set(e,t),this}getComponent(e,t){let n=this.array[e*this.itemSize+t];return this.normalized&&(n=this._denormalize(n)),n}setComponent(e,t,n){return this.normalized&&(n=this._normalize(n)),this.array[e*this.itemSize+t]=n,this}getX(e){let t=this.array[e*this.itemSize];return this.normalized&&(t=this._denormalize(t)),t}setX(e,t){return this.normalized&&(t=this._normalize(t)),this.array[e*this.itemSize]=t,this}getY(e){let t=this.array[e*this.itemSize+1];return this.normalized&&(t=this._denormalize(t)),t}setY(e,t){return this.normalized&&(t=this._normalize(t)),this.array[e*this.itemSize+1]=t,this}getZ(e){let t=this.array[e*this.itemSize+2];return this.normalized&&(t=this._denormalize(t)),t}setZ(e,t){return this.normalized&&(t=this._normalize(t)),this.array[e*this.itemSize+2]=t,this}getW(e){let t=this.array[e*this.itemSize+3];return this.normalized&&(t=this._denormalize(t)),t}setW(e,t){return this.normalized&&(t=this._normalize(t)),this.array[e*this.itemSize+3]=t,this}setXY(e,t,n){return e*=this.itemSize,this.normalized&&(t=this._normalize(t),n=this._normalize(n)),this.array[e+0]=t,this.array[e+1]=n,this}setXYZ(e,t,n,r){return e*=this.itemSize,this.normalized&&(t=this._normalize(t),n=this._normalize(n),r=this._normalize(r)),this.array[e+0]=t,this.array[e+1]=n,this.array[e+2]=r,this}setXYZW(e,t,n,r,s){return e*=this.itemSize,this.normalized&&(t=this._normalize(t),n=this._normalize(n),r=this._normalize(r),s=this._normalize(s)),this.array[e+0]=t,this.array[e+1]=n,this.array[e+2]=r,this.array[e+3]=s,this}onUpload(e){return this.onUploadCallback=e,this}clone(){return new this.constructor(this.array,this.itemSize).copy(this)}toJSON(){let e={itemSize:this.itemSize,type:this.array.constructor.name,array:Array.from(this.array),normalized:this.normalized};return e.name=this.name,e.usage=this.usage,e.gpuType=this.gpuType,e}dispose(){this.dispatchEvent({type:"dispose"})}_denormalize(e){let t=this._normalizationScale;return t!==void 0?Math.max(e/t,-1):$f(e,this.array)}_normalize(e){let t=this._normalizationScale;return t!==void 0?Math.round(e*t):Qf(e,this.array)}};var qa=class extends Cr{constructor(e,t,n){super(new Uint16Array(e),t,n)}};var Ya=class extends Cr{constructor(e,t,n){super(new Uint32Array(e),t,n)}};var Li=class extends Cr{constructor(e,t,n){super(new Float32Array(e),t,n)}},up=new ys,Ua=new J,eu=new J,ga=class{constructor(e=new J,t=-1){this.isSphere=!0,this.center=e,this.radius=t}set(e,t){return this.center.copy(e),this.radius=t,this}setFromPoints(e,t){let n=this.center;t!==void 0?n.copy(t):up.setFromPoints(e).getCenter(n);let r=0;for(let s=0,a=e.length;s<a;s++)r=Math.max(r,n.distanceToSquared(e[s]));return this.radius=Math.sqrt(r),this}copy(e){return this.center.copy(e.center),this.radius=e.radius,this}isEmpty(){return this.radius<0}makeEmpty(){return this.center.set(0,0,0),this.radius=-1,this}containsPoint(e){return e.distanceToSquared(this.center)<=this.radius*this.radius}distanceToPoint(e){return e.distanceTo(this.center)-this.radius}intersectsSphere(e){let t=this.radius+e.radius;return e.center.distanceToSquared(this.center)<=t*t}intersectsBox(e){return e.intersectsSphere(this)}intersectsPlane(e){return Math.abs(e.distanceToPoint(this.center))<=this.radius}clampPoint(e,t){let n=this.center.distanceToSquared(e);return t.copy(e),n>this.radius*this.radius&&(t.sub(this.center).normalize(),t.multiplyScalar(this.radius).add(this.center)),t}getBoundingBox(e){return this.isEmpty()?(e.makeEmpty(),e):(e.set(this.center,this.center),e.expandByScalar(this.radius),e)}applyMatrix4(e){return this.center.applyMatrix4(e),this.radius=this.radius*e.getMaxScaleOnAxis(),this}translate(e){return this.center.add(e),this}expandByPoint(e){if(this.isEmpty())return this.center.copy(e),this.radius=0,this;Ua.subVectors(e,this.center);let t=Ua.lengthSq();if(t>this.radius*this.radius){let n=Math.sqrt(t),r=(n-this.radius)*.5;this.center.addScaledVector(Ua,r/n),this.radius+=r}return this}union(e){return e.isEmpty()?this:this.isEmpty()?(this.copy(e),this):(this.center.equals(e.center)===!0?this.radius=Math.max(this.radius,e.radius):(eu.subVectors(e.center,this.center).setLength(e.radius),this.expandByPoint(Ua.copy(e.center).add(eu)),this.expandByPoint(Ua.copy(e.center).sub(eu))),this)}equals(e){return e.center.equals(this.center)&&e.radius===this.radius}clone(){return new this.constructor().copy(this)}toJSON(){return{radius:this.radius,center:this.center.toArray()}}fromJSON(e){return this.radius=e.radius,this.center.fromArray(e.center),this}},hp=0,or=new Bn,tu=new ur,oa=new J,ji=new ys,Oa=new ys,ai=new J,qr=class i extends Pr{constructor(){super(),this.isBufferGeometry=!0,Object.defineProperty(this,"id",{value:hp++}),this.uuid=lo(),this.name="",this.type="BufferGeometry",this.index=null,this.indirect=null,this.indirectOffset=0,this.attributes={},this.morphAttributes={},this.morphTargetsRelative=!1,this.groups=[],this.boundingBox=null,this.boundingSphere=null,this.drawRange={start:0,count:1/0},this.userData={},this._transformed=!1}getIndex(){return this.index}setIndex(e){return Array.isArray(e)?this.index=new(Zf(e)?Ya:qa)(e,1):this.index=e,this}setIndirect(e,t=0){return this.indirect=e,this.indirectOffset=t,this}getIndirect(){return this.indirect}getAttribute(e){return this.attributes[e]}setAttribute(e,t){return this.attributes[e]=t,this}deleteAttribute(e){return delete this.attributes[e],this}hasAttribute(e){return this.attributes[e]!==void 0}addGroup(e,t,n=0){this.groups.push({start:e,count:t,materialIndex:n})}clearGroups(){this.groups=[]}setDrawRange(e,t){this.drawRange.start=e,this.drawRange.count=t}applyMatrix4(e){let t=this.attributes.position;t!==void 0&&(t.applyMatrix4(e),t.needsUpdate=!0);let n=this.attributes.normal;if(n!==void 0){let s=new Nt().getNormalMatrix(e);n.applyNormalMatrix(s),n.needsUpdate=!0}let r=this.attributes.tangent;return r!==void 0&&(r.transformDirection(e),r.needsUpdate=!0),this.boundingBox!==null&&this.computeBoundingBox(),this.boundingSphere!==null&&this.computeBoundingSphere(),this._transformed=!0,this}applyQuaternion(e){return or.makeRotationFromQuaternion(e),this.applyMatrix4(or),this}rotateX(e){return or.makeRotationX(e),this.applyMatrix4(or),this}rotateY(e){return or.makeRotationY(e),this.applyMatrix4(or),this}rotateZ(e){return or.makeRotationZ(e),this.applyMatrix4(or),this}translate(e,t,n){return or.makeTranslation(e,t,n),this.applyMatrix4(or),this}scale(e,t,n){return or.makeScale(e,t,n),this.applyMatrix4(or),this}lookAt(e){return tu.lookAt(e),tu.updateMatrix(),this.applyMatrix4(tu.matrix),this}center(){return this.computeBoundingBox(),this.boundingBox.getCenter(oa).negate(),this.translate(oa.x,oa.y,oa.z),this}setFromPoints(e){let t=this.getAttribute("position");if(t===void 0){let n=[];for(let r=0,s=e.length;r<s;r++){let a=e[r];n.push(a.x,a.y,a.z||0)}this.setAttribute("position",new Li(n,3))}else{let n=Math.min(e.length,t.count);for(let r=0;r<n;r++){let s=e[r];t.setXYZ(r,s.x,s.y,s.z||0)}e.length>t.count&&bt("BufferGeometry: Buffer size too small for points data. Use .dispose() and create a new geometry."),t.needsUpdate=!0}return this}computeBoundingBox(){this.boundingBox===null&&(this.boundingBox=new ys);let e=this.attributes.position,t=this.morphAttributes.position;if(e&&e.isGLBufferAttribute){Ct("BufferGeometry.computeBoundingBox(): GLBufferAttribute requires a manual bounding box.",this),this.boundingBox.set(new J(-1/0,-1/0,-1/0),new J(1/0,1/0,1/0));return}if(e!==void 0){if(this.boundingBox.setFromBufferAttribute(e),t)for(let n=0,r=t.length;n<r;n++){let s=t[n];ji.setFromBufferAttribute(s),this.morphTargetsRelative?(ai.addVectors(this.boundingBox.min,ji.min),this.boundingBox.expandByPoint(ai),ai.addVectors(this.boundingBox.max,ji.max),this.boundingBox.expandByPoint(ai)):(this.boundingBox.expandByPoint(ji.min),this.boundingBox.expandByPoint(ji.max))}}else this.boundingBox.makeEmpty();(isNaN(this.boundingBox.min.x)||isNaN(this.boundingBox.min.y)||isNaN(this.boundingBox.min.z))&&Ct('BufferGeometry.computeBoundingBox(): Computed min/max have NaN values. The "position" attribute is likely to have NaN values.',this)}computeBoundingSphere(){this.boundingSphere===null&&(this.boundingSphere=new ga);let e=this.attributes.position,t=this.morphAttributes.position;if(e&&e.isGLBufferAttribute){Ct("BufferGeometry.computeBoundingSphere(): GLBufferAttribute requires a manual bounding sphere.",this),this.boundingSphere.set(new J,1/0);return}if(e){let n=this.boundingSphere.center;if(ji.setFromBufferAttribute(e),t)for(let s=0,a=t.length;s<a;s++){let o=t[s];Oa.setFromBufferAttribute(o),this.morphTargetsRelative?(ai.addVectors(ji.min,Oa.min),ji.expandByPoint(ai),ai.addVectors(ji.max,Oa.max),ji.expandByPoint(ai)):(ji.expandByPoint(Oa.min),ji.expandByPoint(Oa.max))}ji.getCenter(n);let r=0;for(let s=0,a=e.count;s<a;s++)ai.fromBufferAttribute(e,s),r=Math.max(r,n.distanceToSquared(ai));if(t)for(let s=0,a=t.length;s<a;s++){let o=t[s],l=this.morphTargetsRelative;for(let c=0,d=o.count;c<d;c++)ai.fromBufferAttribute(o,c),l&&(oa.fromBufferAttribute(e,c),ai.add(oa)),r=Math.max(r,n.distanceToSquared(ai))}this.boundingSphere.radius=Math.sqrt(r),isNaN(this.boundingSphere.radius)&&Ct('BufferGeometry.computeBoundingSphere(): Computed radius is NaN. The "position" attribute is likely to have NaN values.',this)}}computeTangents(){let e=this.index,t=this.attributes;if(e===null||t.position===void 0||t.normal===void 0||t.uv===void 0){Ct("BufferGeometry: .computeTangents() failed. Missing required attributes (index, position, normal or uv)");return}let n=t.position,r=t.normal,s=t.uv,a=this.getAttribute("tangent");(a===void 0||a.count!==n.count)&&(a=new Cr(new Float32Array(4*n.count),4),this.setAttribute("tangent",a));let o=[],l=[],c=new Uint8Array(n.count);for(let H=0;H<n.count;H++)o[H]=new J,l[H]=new J;let d=new J,g=new J,f=new J,h=new Dt,v=new Dt,M=new Dt,m=new J,p=new J;function w(H,F,U){c[H]=c[F]=c[U]=1,d.fromBufferAttribute(n,H),g.fromBufferAttribute(n,F),f.fromBufferAttribute(n,U),h.fromBufferAttribute(s,H),v.fromBufferAttribute(s,F),M.fromBufferAttribute(s,U),g.sub(d),f.sub(d),v.sub(h),M.sub(h);let V=1/(v.x*M.y-M.x*v.y);isFinite(V)&&(m.copy(g).multiplyScalar(M.y).addScaledVector(f,-v.y).multiplyScalar(V),p.copy(f).multiplyScalar(v.x).addScaledVector(g,-M.x).multiplyScalar(V),o[H].add(m),o[F].add(m),o[U].add(m),l[H].add(p),l[F].add(p),l[U].add(p))}let C=this.groups;C.length===0&&(C=[{start:0,count:e.count}]);for(let H=0,F=C.length;H<F;++H){let U=C[H],V=U.start,K=U.count;for(let D=V,X=V+K;D<X;D+=3)w(e.getX(D+0),e.getX(D+1),e.getX(D+2))}let A=new J,P=new J,E=new J,x=new J;function b(H){E.fromBufferAttribute(r,H),x.copy(E);let F=o[H];A.copy(F),A.sub(E.multiplyScalar(E.dot(F))).normalize(),P.crossVectors(x,F);let V=P.dot(l[H])<0?-1:1;a.setXYZW(H,A.x,A.y,A.z,V)}for(let H=0,F=n.count;H<F;++H)c[H]&&b(H);this._transformed=!0}computeVertexNormals(){let e=this.index,t=this.getAttribute("position");if(t!==void 0){let n=this.getAttribute("normal");if(n===void 0||n.count!==t.count)n=new Cr(new Float32Array(t.count*3),3),this.setAttribute("normal",n);else for(let f=0,h=n.count;f<h;f++)n.setXYZ(f,0,0,0);let r=new J,s=new J,a=new J,o=new J,l=new J,c=new J,d=new J,g=new J;if(e)for(let f=0,h=e.count;f<h;f+=3){let v=e.getX(f+0),M=e.getX(f+1),m=e.getX(f+2);r.fromBufferAttribute(t,v),s.fromBufferAttribute(t,M),a.fromBufferAttribute(t,m),d.subVectors(a,s),g.subVectors(r,s),d.cross(g),o.fromBufferAttribute(n,v),l.fromBufferAttribute(n,M),c.fromBufferAttribute(n,m),o.add(d),l.add(d),c.add(d),n.setXYZ(v,o.x,o.y,o.z),n.setXYZ(M,l.x,l.y,l.z),n.setXYZ(m,c.x,c.y,c.z)}else for(let f=0,h=t.count;f<h;f+=3)r.fromBufferAttribute(t,f+0),s.fromBufferAttribute(t,f+1),a.fromBufferAttribute(t,f+2),d.subVectors(a,s),g.subVectors(r,s),d.cross(g),n.setXYZ(f+0,d.x,d.y,d.z),n.setXYZ(f+1,d.x,d.y,d.z),n.setXYZ(f+2,d.x,d.y,d.z);this.normalizeNormals(),n.needsUpdate=!0}}normalizeNormals(){let e=this.attributes.normal;for(let t=0,n=e.count;t<n;t++)ai.fromBufferAttribute(e,t),ai.normalize(),e.setXYZ(t,ai.x,ai.y,ai.z)}toNonIndexed(){function e(o,l){let c=o.array,d=o.itemSize,g=o.normalized,f=new c.constructor(l.length*d),h=0,v=0;for(let M=0,m=l.length;M<m;M++){o.isInterleavedBufferAttribute?h=l[M]*o.data.stride+o.offset:h=l[M]*d;for(let p=0;p<d;p++)f[v++]=c[h++]}return new Cr(f,d,g)}if(this.index===null)return bt("BufferGeometry.toNonIndexed(): BufferGeometry is already non-indexed."),this;let t=new i,n=this.index.array,r=this.attributes;for(let o in r){let l=r[o],c=e(l,n);t.setAttribute(o,c)}let s=this.morphAttributes;for(let o in s){let l=[],c=s[o];for(let d=0,g=c.length;d<g;d++){let f=c[d],h=e(f,n);l.push(h)}t.morphAttributes[o]=l}t.morphTargetsRelative=this.morphTargetsRelative;let a=this.groups;for(let o=0,l=a.length;o<l;o++){let c=a[o];t.addGroup(c.start,c.count,c.materialIndex)}return t}toJSON(){let e={metadata:{version:4.7,type:"BufferGeometry",generator:"BufferGeometry.toJSON"}};if(e.uuid=this.uuid,e.type=this.parameters!==void 0&&this._transformed===!0?"BufferGeometry":this.type,e.name=this.name,Object.keys(this.userData).length>0&&(e.userData=this.userData),this.parameters!==void 0&&this._transformed!==!0){let l=this.parameters;for(let c in l)l[c]!==void 0&&(e[c]=l[c]);return e}e.data={attributes:{}};let t=this.index;t!==null&&(e.data.index={type:t.array.constructor.name,array:Array.prototype.slice.call(t.array)});let n=this.attributes;for(let l in n){let c=n[l];e.data.attributes[l]=c.toJSON(e.data)}let r={},s=!1;for(let l in this.morphAttributes){let c=this.morphAttributes[l],d=[];for(let g=0,f=c.length;g<f;g++){let h=c[g];d.push(h.toJSON(e.data))}d.length>0&&(r[l]=d,s=!0)}s&&(e.data.morphAttributes=r,e.data.morphTargetsRelative=this.morphTargetsRelative);let a=this.groups;a.length>0&&(e.data.groups=JSON.parse(JSON.stringify(a)));let o=this.boundingSphere;return o!==null&&(e.data.boundingSphere=o.toJSON()),e}clone(){return new this.constructor().copy(this)}copy(e){this.index=null,this.attributes={},this.morphAttributes={},this.groups=[],this.boundingBox=null,this.boundingSphere=null;let t={};this.name=e.name;let n=e.index;n!==null&&this.setIndex(n.clone());let r=e.attributes;for(let c in r){let d=r[c];this.setAttribute(c,d.clone(t))}let s=e.morphAttributes;for(let c in s){let d=[],g=s[c];for(let f=0,h=g.length;f<h;f++)d.push(g[f].clone(t));this.morphAttributes[c]=d}this.morphTargetsRelative=e.morphTargetsRelative;let a=e.groups;for(let c=0,d=a.length;c<d;c++){let g=a[c];this.addGroup(g.start,g.count,g.materialIndex)}let o=e.boundingBox;o!==null&&(this.boundingBox=o.clone());let l=e.boundingSphere;return l!==null&&(this.boundingSphere=l.clone()),this.drawRange.start=e.drawRange.start,this.drawRange.count=e.drawRange.count,this.userData=e.userData,this._transformed=e._transformed,this}dispose(){this.dispatchEvent({type:"dispose"})}};var nu=new J,dp=new J,fp=new Nt,vr=class{constructor(e=new J(1,0,0),t=0){this.isPlane=!0,this.normal=e,this.constant=t}set(e,t){return this.normal.copy(e),this.constant=t,this}setComponents(e,t,n,r){return this.normal.set(e,t,n),this.constant=r,this}setFromNormalAndCoplanarPoint(e,t){return this.normal.copy(e),this.constant=-t.dot(this.normal),this}setFromCoplanarPoints(e,t,n){let r=nu.subVectors(n,t).cross(dp.subVectors(e,t)).normalize();return this.setFromNormalAndCoplanarPoint(r,e),this}copy(e){return this.normal.copy(e.normal),this.constant=e.constant,this}normalize(){let e=1/this.normal.length();return this.normal.multiplyScalar(e),this.constant*=e,this}negate(){return this.constant*=-1,this.normal.negate(),this}distanceToPoint(e){return this.normal.dot(e)+this.constant}distanceToSphere(e){return this.distanceToPoint(e.center)-e.radius}projectPoint(e,t){return t.copy(e).addScaledVector(this.normal,-this.distanceToPoint(e))}intersectLine(e,t,n=!0){let r=e.delta(nu),s=this.normal.dot(r);if(s===0)return this.distanceToPoint(e.start)===0?t.copy(e.start):null;let a=-(e.start.dot(this.normal)+this.constant)/s;return n===!0&&(a<0||a>1)?null:t.copy(e.start).addScaledVector(r,a)}intersectsLine(e){let t=this.distanceToPoint(e.start),n=this.distanceToPoint(e.end);return t<0&&n>0||n<0&&t>0}intersectsBox(e){return e.intersectsPlane(this)}intersectsSphere(e){return e.intersectsPlane(this)}coplanarPoint(e){return e.copy(this.normal).multiplyScalar(-this.constant)}applyMatrix4(e,t){let n=t||fp.getNormalMatrix(e),r=this.coplanarPoint(nu).applyMatrix4(e),s=this.normal.applyMatrix3(n).normalize();return this.constant=-r.dot(s),this}translate(e){return this.constant-=e.dot(this.normal),this}equals(e){return e.normal.equals(this.normal)&&e.constant===this.constant}clone(){return new this.constructor().copy(this)}toJSON(){return{normal:this.normal.toArray(),constant:this.constant}}fromJSON(e){return this.normal.fromArray(e.normal),this.constant=e.constant,this}},pp=0,Fs=class extends Pr{constructor(){super(),this.isMaterial=!0,Object.defineProperty(this,"id",{value:pp++}),this.uuid=lo(),this.name="",this.type="Material",this.blending=Ma,this.side=Ts,this.vertexColors=!1,this.opacity=1,this.transparent=!1,this.alphaHash=!1,this.blendSrc=mu,this.blendDst=gu,this.blendEquation=ks,this.blendSrcAlpha=null,this.blendDstAlpha=null,this.blendEquationAlpha=null,this.blendColor=new $t(0,0,0),this.blendAlpha=0,this.depthFunc=da,this.depthTest=!0,this.depthWrite=!0,this.stencilWriteMask=255,this.stencilFunc=Cd,this.stencilRef=0,this.stencilFuncMask=255,this.stencilFail=Qo,this.stencilZFail=Qo,this.stencilZPass=Qo,this.stencilWrite=!1,this.clippingPlanes=null,this.clipIntersection=!1,this.clipShadows=!1,this.shadowSide=null,this.colorWrite=!0,this.precision=null,this.polygonOffset=!1,this.polygonOffsetFactor=0,this.polygonOffsetUnits=0,this.dithering=!1,this.alphaToCoverage=!1,this.premultipliedAlpha=!1,this.forceSinglePass=!1,this.allowOverride=!0,this.visible=!0,this.toneMapped=!0,this.userData={},this.version=0,this._alphaTest=0}get alphaTest(){return this._alphaTest}set alphaTest(e){this._alphaTest>0!=e>0&&this.version++,this._alphaTest=e}onBeforeRender(){}onBeforeCompile(){}customProgramCacheKey(){return this.onBeforeCompile.toString()}setValues(e){if(e!==void 0)for(let t in e){let n=e[t];if(n===void 0){bt(`Material: parameter '${t}' has value of undefined.`);continue}let r=this[t];if(r===void 0){bt(`Material: '${t}' is not a property of THREE.${this.type}.`);continue}r&&r.isColor?r.set(n):r&&r.isVector2&&n&&n.isVector2||r&&r.isEuler&&n&&n.isEuler||r&&r.isVector3&&n&&n.isVector3?r.copy(n):this[t]=n}}toJSON(e){let t=e===void 0||typeof e=="string";t&&(e={textures:{},images:{}});let n={metadata:{version:4.7,type:"Material",generator:"Material.toJSON"}};n.uuid=this.uuid,n.type=this.type,n.blending=this.blending,n.side=this.side,n.shadowSide=this.shadowSide,n.vertexColors=this.vertexColors,n.opacity=this.opacity,n.transparent=this.transparent,n.blendSrc=this.blendSrc,n.blendDst=this.blendDst,n.blendEquation=this.blendEquation,n.blendSrcAlpha=this.blendSrcAlpha,n.blendDstAlpha=this.blendDstAlpha,n.blendEquationAlpha=this.blendEquationAlpha,n.blendColor=this.blendColor.getHex(),n.blendAlpha=this.blendAlpha,n.depthFunc=this.depthFunc,n.depthTest=this.depthTest,n.depthWrite=this.depthWrite,n.colorWrite=this.colorWrite,n.clipIntersection=this.clipIntersection,n.clipShadows=this.clipShadows,n.stencilWriteMask=this.stencilWriteMask,n.stencilFunc=this.stencilFunc,n.stencilRef=this.stencilRef,n.stencilFuncMask=this.stencilFuncMask,n.stencilFail=this.stencilFail,n.stencilZFail=this.stencilZFail,n.stencilZPass=this.stencilZPass,n.stencilWrite=this.stencilWrite,n.polygonOffset=this.polygonOffset,n.polygonOffsetFactor=this.polygonOffsetFactor,n.polygonOffsetUnits=this.polygonOffsetUnits,n.dithering=this.dithering,n.alphaTest=this.alphaTest,n.alphaHash=this.alphaHash,n.alphaToCoverage=this.alphaToCoverage,n.premultipliedAlpha=this.premultipliedAlpha,n.forceSinglePass=this.forceSinglePass,n.allowOverride=this.allowOverride,n.visible=this.visible,n.toneMapped=this.toneMapped,n.name=this.name,this.color&&this.color.isColor&&(n.color=this.color.getHex()),this.roughness!==void 0&&(n.roughness=this.roughness),this.metalness!==void 0&&(n.metalness=this.metalness),this.sheen!==void 0&&(n.sheen=this.sheen),this.sheenColor&&this.sheenColor.isColor&&(n.sheenColor=this.sheenColor.getHex()),this.sheenRoughness!==void 0&&(n.sheenRoughness=this.sheenRoughness),this.emissive&&this.emissive.isColor&&(n.emissive=this.emissive.getHex()),this.emissiveIntensity!==void 0&&(n.emissiveIntensity=this.emissiveIntensity),this.specular&&this.specular.isColor&&(n.specular=this.specular.getHex()),this.specularIntensity!==void 0&&(n.specularIntensity=this.specularIntensity),this.specularColor&&this.specularColor.isColor&&(n.specularColor=this.specularColor.getHex()),this.shininess!==void 0&&(n.shininess=this.shininess),this.clearcoat!==void 0&&(n.clearcoat=this.clearcoat),this.clearcoatRoughness!==void 0&&(n.clearcoatRoughness=this.clearcoatRoughness),this.diffuseRoughness!==void 0&&(n.diffuseRoughness=this.diffuseRoughness),this.diffuseRoughnessMap&&this.diffuseRoughnessMap.isTexture&&(n.diffuseRoughnessMap=this.diffuseRoughnessMap.toJSON(e).uuid),this.clearcoatMap&&this.clearcoatMap.isTexture&&(n.clearcoatMap=this.clearcoatMap.toJSON(e).uuid),this.clearcoatRoughnessMap&&this.clearcoatRoughnessMap.isTexture&&(n.clearcoatRoughnessMap=this.clearcoatRoughnessMap.toJSON(e).uuid),this.clearcoatNormalMap&&this.clearcoatNormalMap.isTexture&&(n.clearcoatNormalMap=this.clearcoatNormalMap.toJSON(e).uuid,n.clearcoatNormalScale=this.clearcoatNormalScale.toArray()),this.sheenColorMap&&this.sheenColorMap.isTexture&&(n.sheenColorMap=this.sheenColorMap.toJSON(e).uuid),this.sheenRoughnessMap&&this.sheenRoughnessMap.isTexture&&(n.sheenRoughnessMap=this.sheenRoughnessMap.toJSON(e).uuid),this.dispersion!==void 0&&(n.dispersion=this.dispersion),this.retroreflectivity!==void 0&&(n.retroreflectivity=this.retroreflectivity),this.iridescence!==void 0&&(n.iridescence=this.iridescence),this.iridescenceIOR!==void 0&&(n.iridescenceIOR=this.iridescenceIOR),this.iridescenceThicknessMinimum!==void 0&&(n.iridescenceThicknessMinimum=this.iridescenceThicknessMinimum),this.iridescenceThicknessMaximum!==void 0&&(n.iridescenceThicknessMaximum=this.iridescenceThicknessMaximum),this.iridescenceMap&&this.iridescenceMap.isTexture&&(n.iridescenceMap=this.iridescenceMap.toJSON(e).uuid),this.iridescenceThicknessMap&&this.iridescenceThicknessMap.isTexture&&(n.iridescenceThicknessMap=this.iridescenceThicknessMap.toJSON(e).uuid),this.anisotropy!==void 0&&(n.anisotropy=this.anisotropy),this.anisotropyRotation!==void 0&&(n.anisotropyRotation=this.anisotropyRotation),this.anisotropyMap&&this.anisotropyMap.isTexture&&(n.anisotropyMap=this.anisotropyMap.toJSON(e).uuid),this.map&&this.map.isTexture&&(n.map=this.map.toJSON(e).uuid),this.matcap&&this.matcap.isTexture&&(n.matcap=this.matcap.toJSON(e).uuid),this.alphaMap&&this.alphaMap.isTexture&&(n.alphaMap=this.alphaMap.toJSON(e).uuid),this.lightMap&&this.lightMap.isTexture&&(n.lightMap=this.lightMap.toJSON(e).uuid,n.lightMapIntensity=this.lightMapIntensity),this.aoMap&&this.aoMap.isTexture&&(n.aoMap=this.aoMap.toJSON(e).uuid,n.aoMapIntensity=this.aoMapIntensity),this.bumpMap&&this.bumpMap.isTexture&&(n.bumpMap=this.bumpMap.toJSON(e).uuid,n.bumpScale=this.bumpScale),this.normalMap&&this.normalMap.isTexture&&(n.normalMap=this.normalMap.toJSON(e).uuid,n.normalMapType=this.normalMapType,n.normalScale=this.normalScale.toArray()),this.displacementMap&&this.displacementMap.isTexture&&(n.displacementMap=this.displacementMap.toJSON(e).uuid,n.displacementScale=this.displacementScale,n.displacementBias=this.displacementBias),this.roughnessMap&&this.roughnessMap.isTexture&&(n.roughnessMap=this.roughnessMap.toJSON(e).uuid),this.metalnessMap&&this.metalnessMap.isTexture&&(n.metalnessMap=this.metalnessMap.toJSON(e).uuid),this.emissiveMap&&this.emissiveMap.isTexture&&(n.emissiveMap=this.emissiveMap.toJSON(e).uuid),this.specularMap&&this.specularMap.isTexture&&(n.specularMap=this.specularMap.toJSON(e).uuid),this.specularIntensityMap&&this.specularIntensityMap.isTexture&&(n.specularIntensityMap=this.specularIntensityMap.toJSON(e).uuid),this.specularColorMap&&this.specularColorMap.isTexture&&(n.specularColorMap=this.specularColorMap.toJSON(e).uuid),this.envMap&&this.envMap.isTexture&&(n.envMap=this.envMap.toJSON(e).uuid,this.combine!==void 0&&(n.combine=this.combine)),this.envMapRotation!==void 0&&(n.envMapRotation=this.envMapRotation.toArray()),this.envMapIntensity!==void 0&&(n.envMapIntensity=this.envMapIntensity),this.reflectivity!==void 0&&(n.reflectivity=this.reflectivity),this.refractionRatio!==void 0&&(n.refractionRatio=this.refractionRatio),this.gradientMap&&this.gradientMap.isTexture&&(n.gradientMap=this.gradientMap.toJSON(e).uuid),this.transmission!==void 0&&(n.transmission=this.transmission),this.transmissionMap&&this.transmissionMap.isTexture&&(n.transmissionMap=this.transmissionMap.toJSON(e).uuid),this.thickness!==void 0&&(n.thickness=this.thickness),this.thicknessMap&&this.thicknessMap.isTexture&&(n.thicknessMap=this.thicknessMap.toJSON(e).uuid),this.attenuationDistance!==void 0&&(n.attenuationDistance=this.attenuationDistance),this.attenuationColor!==void 0&&(n.attenuationColor=this.attenuationColor.getHex()),this.size!==void 0&&(n.size=this.size),this.sizeAttenuation!==void 0&&(n.sizeAttenuation=this.sizeAttenuation),Array.isArray(this.clippingPlanes)&&this.clippingPlanes.length>0&&(n.clippingPlanes=this.clippingPlanes.map(s=>s.toJSON())),this.rotation!==void 0&&(n.rotation=this.rotation),this.depthPacking!==void 0&&(n.depthPacking=this.depthPacking),this.linewidth!==void 0&&(n.linewidth=this.linewidth),this.linecap!==void 0&&(n.linecap=this.linecap),this.linejoin!==void 0&&(n.linejoin=this.linejoin),this.dashSize!==void 0&&(n.dashSize=this.dashSize),this.gapSize!==void 0&&(n.gapSize=this.gapSize),this.scale!==void 0&&(n.scale=this.scale),this.wireframe!==void 0&&(n.wireframe=this.wireframe),this.wireframeLinewidth!==void 0&&(n.wireframeLinewidth=this.wireframeLinewidth),this.wireframeLinecap!==void 0&&(n.wireframeLinecap=this.wireframeLinecap),this.wireframeLinejoin!==void 0&&(n.wireframeLinejoin=this.wireframeLinejoin),this.flatShading!==void 0&&(n.flatShading=this.flatShading),this.fog!==void 0&&(n.fog=this.fog),Object.keys(this.userData).length>0&&(n.userData=this.userData);function r(s){let a=[];for(let o in s){let l=s[o];delete l.metadata,a.push(l)}return a}if(t){let s=r(e.textures),a=r(e.images);s.length>0&&(n.textures=s),a.length>0&&(n.images=a)}return n}fromJSON(e,t){if(e.uuid!==void 0&&(this.uuid=e.uuid),e.name!==void 0&&(this.name=e.name),e.color!==void 0&&this.color!==void 0&&this.color.setHex(e.color),e.roughness!==void 0&&(this.roughness=e.roughness),e.metalness!==void 0&&(this.metalness=e.metalness),e.sheen!==void 0&&(this.sheen=e.sheen),e.sheenColor!==void 0&&(this.sheenColor=new $t().setHex(e.sheenColor)),e.sheenRoughness!==void 0&&(this.sheenRoughness=e.sheenRoughness),e.emissive!==void 0&&this.emissive!==void 0&&this.emissive.setHex(e.emissive),e.specular!==void 0&&this.specular!==void 0&&this.specular.setHex(e.specular),e.specularIntensity!==void 0&&(this.specularIntensity=e.specularIntensity),e.specularColor!==void 0&&this.specularColor!==void 0&&this.specularColor.setHex(e.specularColor),e.shininess!==void 0&&(this.shininess=e.shininess),e.clearcoat!==void 0&&(this.clearcoat=e.clearcoat),e.clearcoatRoughness!==void 0&&(this.clearcoatRoughness=e.clearcoatRoughness),e.diffuseRoughness!==void 0&&(this.diffuseRoughness=e.diffuseRoughness),e.dispersion!==void 0&&(this.dispersion=e.dispersion),e.retroreflectivity!==void 0&&(this.retroreflectivity=e.retroreflectivity),e.iridescence!==void 0&&(this.iridescence=e.iridescence),e.iridescenceIOR!==void 0&&(this.iridescenceIOR=e.iridescenceIOR),e.iridescenceThicknessMinimum!==void 0&&(this.iridescenceThicknessMinimum=e.iridescenceThicknessMinimum),e.iridescenceThicknessMaximum!==void 0&&(this.iridescenceThicknessMaximum=e.iridescenceThicknessMaximum),e.iridescenceThicknessRange!==void 0&&(this.iridescenceThicknessMinimum=e.iridescenceThicknessRange[0],this.iridescenceThicknessMaximum=e.iridescenceThicknessRange[1]),e.transmission!==void 0&&(this.transmission=e.transmission),e.thickness!==void 0&&(this.thickness=e.thickness),e.attenuationDistance!==void 0&&(this.attenuationDistance=e.attenuationDistance),e.attenuationColor!==void 0&&this.attenuationColor!==void 0&&this.attenuationColor.setHex(e.attenuationColor),e.anisotropy!==void 0&&(this.anisotropy=e.anisotropy),e.anisotropyRotation!==void 0&&(this.anisotropyRotation=e.anisotropyRotation),e.fog!==void 0&&(this.fog=e.fog),e.flatShading!==void 0&&(this.flatShading=e.flatShading),e.blending!==void 0&&(this.blending=e.blending),e.combine!==void 0&&(this.combine=e.combine),e.side!==void 0&&(this.side=e.side),e.shadowSide!==void 0&&(this.shadowSide=e.shadowSide),e.opacity!==void 0&&(this.opacity=e.opacity),e.transparent!==void 0&&(this.transparent=e.transparent),e.alphaTest!==void 0&&(this.alphaTest=e.alphaTest),e.alphaHash!==void 0&&(this.alphaHash=e.alphaHash),e.depthFunc!==void 0&&(this.depthFunc=e.depthFunc),e.depthTest!==void 0&&(this.depthTest=e.depthTest),e.depthWrite!==void 0&&(this.depthWrite=e.depthWrite),e.colorWrite!==void 0&&(this.colorWrite=e.colorWrite),e.clippingPlanes!==void 0&&(this.clippingPlanes=e.clippingPlanes.map(n=>new vr().fromJSON(n))),e.clipIntersection!==void 0&&(this.clipIntersection=e.clipIntersection),e.clipShadows!==void 0&&(this.clipShadows=e.clipShadows),e.depthPacking!==void 0&&(this.depthPacking=e.depthPacking),e.blendSrc!==void 0&&(this.blendSrc=e.blendSrc),e.blendDst!==void 0&&(this.blendDst=e.blendDst),e.blendEquation!==void 0&&(this.blendEquation=e.blendEquation),e.blendSrcAlpha!==void 0&&(this.blendSrcAlpha=e.blendSrcAlpha),e.blendDstAlpha!==void 0&&(this.blendDstAlpha=e.blendDstAlpha),e.blendEquationAlpha!==void 0&&(this.blendEquationAlpha=e.blendEquationAlpha),e.blendColor!==void 0&&this.blendColor!==void 0&&this.blendColor.setHex(e.blendColor),e.blendAlpha!==void 0&&(this.blendAlpha=e.blendAlpha),e.stencilWriteMask!==void 0&&(this.stencilWriteMask=e.stencilWriteMask),e.stencilFunc!==void 0&&(this.stencilFunc=e.stencilFunc),e.stencilRef!==void 0&&(this.stencilRef=e.stencilRef),e.stencilFuncMask!==void 0&&(this.stencilFuncMask=e.stencilFuncMask),e.stencilFail!==void 0&&(this.stencilFail=e.stencilFail),e.stencilZFail!==void 0&&(this.stencilZFail=e.stencilZFail),e.stencilZPass!==void 0&&(this.stencilZPass=e.stencilZPass),e.stencilWrite!==void 0&&(this.stencilWrite=e.stencilWrite),e.wireframe!==void 0&&(this.wireframe=e.wireframe),e.wireframeLinewidth!==void 0&&(this.wireframeLinewidth=e.wireframeLinewidth),e.wireframeLinecap!==void 0&&(this.wireframeLinecap=e.wireframeLinecap),e.wireframeLinejoin!==void 0&&(this.wireframeLinejoin=e.wireframeLinejoin),e.rotation!==void 0&&(this.rotation=e.rotation),e.linewidth!==void 0&&(this.linewidth=e.linewidth),e.linecap!==void 0&&(this.linecap=e.linecap),e.linejoin!==void 0&&(this.linejoin=e.linejoin),e.dashSize!==void 0&&(this.dashSize=e.dashSize),e.gapSize!==void 0&&(this.gapSize=e.gapSize),e.scale!==void 0&&(this.scale=e.scale),e.polygonOffset!==void 0&&(this.polygonOffset=e.polygonOffset),e.polygonOffsetFactor!==void 0&&(this.polygonOffsetFactor=e.polygonOffsetFactor),e.polygonOffsetUnits!==void 0&&(this.polygonOffsetUnits=e.polygonOffsetUnits),e.dithering!==void 0&&(this.dithering=e.dithering),e.alphaToCoverage!==void 0&&(this.alphaToCoverage=e.alphaToCoverage),e.premultipliedAlpha!==void 0&&(this.premultipliedAlpha=e.premultipliedAlpha),e.forceSinglePass!==void 0&&(this.forceSinglePass=e.forceSinglePass),e.allowOverride!==void 0&&(this.allowOverride=e.allowOverride),e.visible!==void 0&&(this.visible=e.visible),e.toneMapped!==void 0&&(this.toneMapped=e.toneMapped),e.userData!==void 0&&(this.userData=e.userData),e.vertexColors!==void 0&&(typeof e.vertexColors=="number"?this.vertexColors=e.vertexColors>0:this.vertexColors=e.vertexColors),e.size!==void 0&&(this.size=e.size),e.sizeAttenuation!==void 0&&(this.sizeAttenuation=e.sizeAttenuation),e.map!==void 0&&(this.map=t[e.map]||null),e.matcap!==void 0&&(this.matcap=t[e.matcap]||null),e.alphaMap!==void 0&&(this.alphaMap=t[e.alphaMap]||null),e.bumpMap!==void 0&&(this.bumpMap=t[e.bumpMap]||null),e.bumpScale!==void 0&&(this.bumpScale=e.bumpScale),e.normalMap!==void 0&&(this.normalMap=t[e.normalMap]||null),e.normalMapType!==void 0&&(this.normalMapType=e.normalMapType),e.normalScale!==void 0){let n=e.normalScale;Array.isArray(n)===!1&&(n=[n,n]),this.normalScale=new Dt().fromArray(n)}return e.displacementMap!==void 0&&(this.displacementMap=t[e.displacementMap]||null),e.displacementScale!==void 0&&(this.displacementScale=e.displacementScale),e.displacementBias!==void 0&&(this.displacementBias=e.displacementBias),e.roughnessMap!==void 0&&(this.roughnessMap=t[e.roughnessMap]||null),e.metalnessMap!==void 0&&(this.metalnessMap=t[e.metalnessMap]||null),e.emissiveMap!==void 0&&(this.emissiveMap=t[e.emissiveMap]||null),e.emissiveIntensity!==void 0&&(this.emissiveIntensity=e.emissiveIntensity),e.specularMap!==void 0&&(this.specularMap=t[e.specularMap]||null),e.specularIntensityMap!==void 0&&(this.specularIntensityMap=t[e.specularIntensityMap]||null),e.specularColorMap!==void 0&&(this.specularColorMap=t[e.specularColorMap]||null),e.envMap!==void 0&&(this.envMap=t[e.envMap]||null),e.envMapRotation!==void 0&&this.envMapRotation.fromArray(e.envMapRotation),e.envMapIntensity!==void 0&&(this.envMapIntensity=e.envMapIntensity),e.reflectivity!==void 0&&(this.reflectivity=e.reflectivity),e.refractionRatio!==void 0&&(this.refractionRatio=e.refractionRatio),e.lightMap!==void 0&&(this.lightMap=t[e.lightMap]||null),e.lightMapIntensity!==void 0&&(this.lightMapIntensity=e.lightMapIntensity),e.aoMap!==void 0&&(this.aoMap=t[e.aoMap]||null),e.aoMapIntensity!==void 0&&(this.aoMapIntensity=e.aoMapIntensity),e.gradientMap!==void 0&&(this.gradientMap=t[e.gradientMap]||null),e.clearcoatMap!==void 0&&(this.clearcoatMap=t[e.clearcoatMap]||null),e.clearcoatRoughnessMap!==void 0&&(this.clearcoatRoughnessMap=t[e.clearcoatRoughnessMap]||null),e.clearcoatNormalMap!==void 0&&(this.clearcoatNormalMap=t[e.clearcoatNormalMap]||null),e.clearcoatNormalScale!==void 0&&(this.clearcoatNormalScale=new Dt().fromArray(e.clearcoatNormalScale)),e.diffuseRoughnessMap!==void 0&&(this.diffuseRoughnessMap=t[e.diffuseRoughnessMap]||null),e.iridescenceMap!==void 0&&(this.iridescenceMap=t[e.iridescenceMap]||null),e.iridescenceThicknessMap!==void 0&&(this.iridescenceThicknessMap=t[e.iridescenceThicknessMap]||null),e.transmissionMap!==void 0&&(this.transmissionMap=t[e.transmissionMap]||null),e.thicknessMap!==void 0&&(this.thicknessMap=t[e.thicknessMap]||null),e.anisotropyMap!==void 0&&(this.anisotropyMap=t[e.anisotropyMap]||null),e.sheenColorMap!==void 0&&(this.sheenColorMap=t[e.sheenColorMap]||null),e.sheenRoughnessMap!==void 0&&(this.sheenRoughnessMap=t[e.sheenRoughnessMap]||null),this}clone(){return new this.constructor().copy(this)}copy(e){this.name=e.name,this.blending=e.blending,this.side=e.side,this.vertexColors=e.vertexColors,this.opacity=e.opacity,this.transparent=e.transparent,this.blendSrc=e.blendSrc,this.blendDst=e.blendDst,this.blendEquation=e.blendEquation,this.blendSrcAlpha=e.blendSrcAlpha,this.blendDstAlpha=e.blendDstAlpha,this.blendEquationAlpha=e.blendEquationAlpha,this.blendColor.copy(e.blendColor),this.blendAlpha=e.blendAlpha,this.depthFunc=e.depthFunc,this.depthTest=e.depthTest,this.depthWrite=e.depthWrite,this.stencilWriteMask=e.stencilWriteMask,this.stencilFunc=e.stencilFunc,this.stencilRef=e.stencilRef,this.stencilFuncMask=e.stencilFuncMask,this.stencilFail=e.stencilFail,this.stencilZFail=e.stencilZFail,this.stencilZPass=e.stencilZPass,this.stencilWrite=e.stencilWrite;let t=e.clippingPlanes,n=null;if(t!==null){let r=t.length;n=new Array(r);for(let s=0;s!==r;++s)n[s]=t[s].clone()}return this.clippingPlanes=n,this.clipIntersection=e.clipIntersection,this.clipShadows=e.clipShadows,this.shadowSide=e.shadowSide,this.colorWrite=e.colorWrite,this.precision=e.precision,this.polygonOffset=e.polygonOffset,this.polygonOffsetFactor=e.polygonOffsetFactor,this.polygonOffsetUnits=e.polygonOffsetUnits,this.dithering=e.dithering,this.alphaTest=e.alphaTest,this.alphaHash=e.alphaHash,this.alphaToCoverage=e.alphaToCoverage,this.premultipliedAlpha=e.premultipliedAlpha,this.forceSinglePass=e.forceSinglePass,this.allowOverride=e.allowOverride,this.visible=e.visible,this.toneMapped=e.toneMapped,this.userData=JSON.parse(JSON.stringify(e.userData)),this}dispose(){this.dispatchEvent({type:"dispose"})}set needsUpdate(e){e===!0&&this.version++}};var Hr=new J,iu=new J,Bo=new J,ko=new J,fl=class{constructor(e=new J,t=new J(0,0,-1)){this.origin=e,this.direction=t}set(e,t){return this.origin.copy(e),this.direction.copy(t),this}copy(e){return this.origin.copy(e.origin),this.direction.copy(e.direction),this}at(e,t){return t.copy(this.origin).addScaledVector(this.direction,e)}lookAt(e){return this.direction.copy(e).sub(this.origin).normalize(),this}recast(e){return this.origin.copy(this.at(e,Hr)),this}closestPointToPoint(e,t){t.subVectors(e,this.origin);let n=t.dot(this.direction);return n<0?t.copy(this.origin):t.copy(this.origin).addScaledVector(this.direction,n)}distanceToPoint(e){return Math.sqrt(this.distanceSqToPoint(e))}distanceSqToPoint(e){let t=Hr.subVectors(e,this.origin).dot(this.direction);return t<0?this.origin.distanceToSquared(e):(Hr.copy(this.origin).addScaledVector(this.direction,t),Hr.distanceToSquared(e))}distanceSqToSegment(e,t,n,r){iu.copy(e).add(t).multiplyScalar(.5),Bo.copy(t).sub(e).normalize(),ko.copy(this.origin).sub(iu);let s=e.distanceTo(t)*.5,a=-this.direction.dot(Bo),o=ko.dot(this.direction),l=-ko.dot(Bo),c=ko.lengthSq(),d=Math.abs(1-a*a),g,f,h,v;if(d>0)if(g=a*l-o,f=a*o-l,v=s*d,g>=0)if(f>=-v)if(f<=v){let M=1/d;g*=M,f*=M,h=g*(g+a*f+2*o)+f*(a*g+f+2*l)+c}else f=s,g=Math.max(0,-(a*f+o)),h=-g*g+f*(f+2*l)+c;else f=-s,g=Math.max(0,-(a*f+o)),h=-g*g+f*(f+2*l)+c;else f<=-v?(g=Math.max(0,-(-a*s+o)),f=g>0?-s:Math.min(Math.max(-s,-l),s),h=-g*g+f*(f+2*l)+c):f<=v?(g=0,f=Math.min(Math.max(-s,-l),s),h=f*(f+2*l)+c):(g=Math.max(0,-(a*s+o)),f=g>0?s:Math.min(Math.max(-s,-l),s),h=-g*g+f*(f+2*l)+c);else f=a>0?-s:s,g=Math.max(0,-(a*f+o)),h=-g*g+f*(f+2*l)+c;return n&&n.copy(this.origin).addScaledVector(this.direction,g),r&&r.copy(iu).addScaledVector(Bo,f),h}intersectSphere(e,t){if(e.radius<0)return null;Hr.subVectors(e.center,this.origin);let n=Hr.dot(this.direction),r=Hr.dot(Hr)-n*n,s=e.radius*e.radius;if(r>s)return null;let a=Math.sqrt(s-r),o=n-a,l=n+a;return l<0?null:o<0?this.at(l,t):this.at(o,t)}intersectsSphere(e){return e.radius<0?!1:this.distanceSqToPoint(e.center)<=e.radius*e.radius}distanceToPlane(e){let t=e.normal.dot(this.direction);if(t===0)return e.distanceToPoint(this.origin)===0?0:null;let n=-(this.origin.dot(e.normal)+e.constant)/t;return n>=0?n:null}intersectPlane(e,t){let n=this.distanceToPlane(e);return n===null?null:this.at(n,t)}intersectsPlane(e){let t=e.distanceToPoint(this.origin);return t===0||e.normal.dot(this.direction)*t<0}intersectBox(e,t){let n,r,s,a,o,l,c=1/this.direction.x,d=1/this.direction.y,g=1/this.direction.z,f=this.origin;return c>=0?(n=(e.min.x-f.x)*c,r=(e.max.x-f.x)*c):(n=(e.max.x-f.x)*c,r=(e.min.x-f.x)*c),d>=0?(s=(e.min.y-f.y)*d,a=(e.max.y-f.y)*d):(s=(e.max.y-f.y)*d,a=(e.min.y-f.y)*d),n>a||s>r||((s>n||isNaN(n))&&(n=s),(a<r||isNaN(r))&&(r=a),g>=0?(o=(e.min.z-f.z)*g,l=(e.max.z-f.z)*g):(o=(e.max.z-f.z)*g,l=(e.min.z-f.z)*g),n>l||o>r)||((o>n||n!==n)&&(n=o),(l<r||r!==r)&&(r=l),r<0)?null:this.at(n>=0?n:r,t)}intersectsBox(e){return this.intersectBox(e,Hr)!==null}intersectTriangle(e,t,n,r,s){let a=this.origin,o=this.direction,l=o.x,c=o.y,d=o.z,g=e.x-a.x,f=e.y-a.y,h=e.z-a.z,v=t.x-a.x,M=t.y-a.y,m=t.z-a.z,p=n.x-a.x,w=n.y-a.y,C=n.z-a.z,A=Math.abs(l),P=Math.abs(c),E=Math.abs(d),x,b,H,F,U,V,K,D,X,ae,W,he;if(A>=P&&A>=E?(H=l,V=g,X=v,he=p,l>=0?(x=c,b=d,F=f,U=h,K=M,D=m,ae=w,W=C):(x=d,b=c,F=h,U=f,K=m,D=M,ae=C,W=w)):P>=E?(H=c,V=f,X=M,he=w,c>=0?(x=d,b=l,F=h,U=g,K=m,D=v,ae=C,W=p):(x=l,b=d,F=g,U=h,K=v,D=m,ae=p,W=C)):(H=d,V=h,X=m,he=C,d>=0?(x=l,b=c,F=g,U=f,K=v,D=M,ae=p,W=w):(x=c,b=l,F=f,U=g,K=M,D=v,ae=w,W=p)),H===0)return null;let $=x/H,ce=b/H,fe=1/H,qe=F-$*V,it=U-ce*V,te=K-$*X,Te=D-ce*X,Ve=ae-$*he,at=W-ce*he,Ue=Ve*Te-at*te,ht=qe*at-it*Ve,Wt=te*it-Te*qe;if(r){if(Ue<0||ht<0||Wt<0)return null}else if((Ue<0||ht<0||Wt<0)&&(Ue>0||ht>0||Wt>0))return null;let dt=Ue+ht+Wt;if(dt===0)return null;let nn=fe*(Ue*V+ht*X+Wt*he);return(dt>0?nn<0:nn>0)?null:this.at(nn/dt,s)}applyMatrix4(e){return this.origin.applyMatrix4(e),this.direction.transformDirection(e),this}equals(e){return e.origin.equals(this.origin)&&e.direction.equals(this.direction)}clone(){return new this.constructor().copy(this)}},pl=class extends Fs{constructor(e){super(),this.isMeshBasicMaterial=!0,this.type="MeshBasicMaterial",this.color=new $t(16777215),this.map=null,this.lightMap=null,this.lightMapIntensity=1,this.aoMap=null,this.aoMapIntensity=1,this.specularMap=null,this.alphaMap=null,this.envMap=null,this.envMapRotation=new vs,this.combine=xu,this.reflectivity=1,this.refractionRatio=.98,this.wireframe=!1,this.wireframeLinewidth=1,this.wireframeLinecap="round",this.wireframeLinejoin="round",this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.color.copy(e.color),this.map=e.map,this.lightMap=e.lightMap,this.lightMapIntensity=e.lightMapIntensity,this.aoMap=e.aoMap,this.aoMapIntensity=e.aoMapIntensity,this.specularMap=e.specularMap,this.alphaMap=e.alphaMap,this.envMap=e.envMap,this.envMapRotation.copy(e.envMapRotation),this.combine=e.combine,this.reflectivity=e.reflectivity,this.refractionRatio=e.refractionRatio,this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this.wireframeLinecap=e.wireframeLinecap,this.wireframeLinejoin=e.wireframeLinejoin,this.fog=e.fog,this}},Zh=new Bn,Ls=new fl,zo=new ga,Jh=new J,Vo=new J,Go=new J,Ho=new J,ru=new J,Wo=new J,Kh=new J,Xo=new J,Di=class extends ur{constructor(e=new qr,t=new pl){super(),this.isMesh=!0,this.type="Mesh",this.geometry=e,this.material=t,this.morphTargetDictionary=void 0,this.morphTargetInfluences=void 0,this.count=1,this.updateMorphTargets()}copy(e,t){return super.copy(e,t),e.morphTargetInfluences!==void 0?this.morphTargetInfluences=e.morphTargetInfluences.slice():this.morphTargetInfluences=void 0,e.morphTargetDictionary!==void 0?this.morphTargetDictionary=Object.assign({},e.morphTargetDictionary):this.morphTargetDictionary=void 0,this.material=Array.isArray(e.material)?e.material.slice():e.material,this.geometry=e.geometry,this}updateMorphTargets(){let t=this.geometry.morphAttributes,n=Object.keys(t);if(n.length>0){let r=t[n[0]];if(r!==void 0){this.morphTargetInfluences=[],this.morphTargetDictionary={};for(let s=0,a=r.length;s<a;s++){let o=r[s].name||String(s);this.morphTargetInfluences.push(0),this.morphTargetDictionary[o]=s}}}}getVertexPosition(e,t){let n=this.geometry,r=n.attributes.position,s=n.morphAttributes.position,a=n.morphTargetsRelative;t.fromBufferAttribute(r,e);let o=this.morphTargetInfluences;if(s&&o){Wo.set(0,0,0);for(let l=0,c=s.length;l<c;l++){let d=o[l],g=s[l];d!==0&&(ru.fromBufferAttribute(g,e),a?Wo.addScaledVector(ru,d):Wo.addScaledVector(ru.sub(t),d))}t.add(Wo)}return t}intersectsFrustum(e){return e.intersectsObject(this)}raycast(e,t){let n=this.geometry,r=this.material,s=this.matrixWorld;r!==void 0&&(n.boundingSphere===null&&n.computeBoundingSphere(),zo.copy(n.boundingSphere),zo.applyMatrix4(s),Ls.copy(e.ray).recast(e.near),!(zo.containsPoint(Ls.origin)===!1&&(Ls.intersectSphere(zo,Jh)===null||Ls.origin.distanceToSquared(Jh)>(e.far-e.near)**2))&&(Zh.copy(s).invert(),Ls.copy(e.ray).applyMatrix4(Zh),!(n.boundingBox!==null&&Ls.intersectsBox(n.boundingBox)===!1)&&this._computeIntersections(e,t,Ls)))}_computeIntersections(e,t,n){let r,s=this.geometry,a=this.material,o=s.index,l=s.attributes.position,c=s.attributes.uv,d=s.attributes.uv1,g=s.attributes.normal,f=s.groups,h=s.drawRange;if(o!==null)if(Array.isArray(a))for(let v=0,M=f.length;v<M;v++){let m=f[v],p=a[m.materialIndex],w=Math.max(m.start,h.start),C=Math.min(o.count,Math.min(m.start+m.count,h.start+h.count));for(let A=w,P=C;A<P;A+=3){let E=o.getX(A),x=o.getX(A+1),b=o.getX(A+2);r=qo(this,p,e,n,c,d,g,E,x,b),r&&(r.faceIndex=Math.floor(A/3),r.face.materialIndex=m.materialIndex,t.push(r))}}else{let v=Math.max(0,h.start),M=Math.min(o.count,h.start+h.count);for(let m=v,p=M;m<p;m+=3){let w=o.getX(m),C=o.getX(m+1),A=o.getX(m+2);r=qo(this,a,e,n,c,d,g,w,C,A),r&&(r.faceIndex=Math.floor(m/3),t.push(r))}}else if(l!==void 0)if(Array.isArray(a))for(let v=0,M=f.length;v<M;v++){let m=f[v],p=a[m.materialIndex],w=Math.max(m.start,h.start),C=Math.min(l.count,Math.min(m.start+m.count,h.start+h.count));for(let A=w,P=C;A<P;A+=3){let E=A,x=A+1,b=A+2;r=qo(this,p,e,n,c,d,g,E,x,b),r&&(r.faceIndex=Math.floor(A/3),r.face.materialIndex=m.materialIndex,t.push(r))}}else{let v=Math.max(0,h.start),M=Math.min(l.count,h.start+h.count);for(let m=v,p=M;m<p;m+=3){let w=m,C=m+1,A=m+2;r=qo(this,a,e,n,c,d,g,w,C,A),r&&(r.faceIndex=Math.floor(m/3),t.push(r))}}}};function mp(i,e,t,n,r,s,a,o){let l;if(e.side===Fi?l=n.intersectTriangle(a,s,r,!0,o):l=n.intersectTriangle(r,s,a,e.side===Ts,o),l===null)return null;Xo.copy(o),Xo.applyMatrix4(i.matrixWorld);let c=t.ray.origin.distanceTo(Xo);return c<t.near||c>t.far?null:{distance:c,point:Xo.clone(),object:i}}function qo(i,e,t,n,r,s,a,o,l,c){i.getVertexPosition(o,Vo),i.getVertexPosition(l,Go),i.getVertexPosition(c,Ho);let d=mp(i,e,t,n,Vo,Go,Ho,Kh);if(d){let g=new J;xs.getBarycoord(Kh,Vo,Go,Ho,g),r&&(d.uv=xs.getInterpolatedAttribute(r,o,l,c,g,new Dt)),s&&(d.uv1=xs.getInterpolatedAttribute(s,o,l,c,g,new Dt)),a&&(d.normal=xs.getInterpolatedAttribute(a,o,l,c,g,new J),d.normal.dot(n.direction)>0&&d.normal.multiplyScalar(-1));let f={a:o,b:l,c,normal:new J,materialIndex:0};xs.getNormal(Vo,Go,Ho,f.normal),d.face=f,d.barycoord=g}return d}var xa=class extends Gi{constructor(e=null,t=1,n=1,r,s,a,o,l,c=oi,d=oi,g,f){super(null,a,o,l,c,d,r,s,g,f),this.isDataTexture=!0,this.image={data:e,width:t,height:n},this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1}};var Ds=new ga,gp=new Dt(.5,.5),Yo=new J,Us=class{constructor(e=new vr,t=new vr,n=new vr,r=new vr,s=new vr,a=new vr){this.planes=[e,t,n,r,s,a]}set(e,t,n,r,s,a){let o=this.planes;return o[0].copy(e),o[1].copy(t),o[2].copy(n),o[3].copy(r),o[4].copy(s),o[5].copy(a),this}copy(e){let t=this.planes;for(let n=0;n<6;n++)t[n].copy(e.planes[n]);return this}setFromProjectionMatrix(e,t=lr,n=!1){let r=this.planes,s=e.elements,a=s[0],o=s[1],l=s[2],c=s[3],d=s[4],g=s[5],f=s[6],h=s[7],v=s[8],M=s[9],m=s[10],p=s[11],w=s[12],C=s[13],A=s[14],P=s[15];if(r[0].setComponents(c-a,h-d,p-v,P-w).normalize(),r[1].setComponents(c+a,h+d,p+v,P+w).normalize(),r[2].setComponents(c+o,h+g,p+M,P+C).normalize(),r[3].setComponents(c-o,h-g,p-M,P-C).normalize(),n)r[4].setComponents(l,f,m,A).normalize(),r[5].setComponents(c-l,h-f,p-m,P-A).normalize();else if(r[4].setComponents(c-l,h-f,p-m,P-A).normalize(),t===lr)r[5].setComponents(c+l,h+f,p+m,P+A).normalize();else if(t===Ga)r[5].setComponents(l,f,m,A).normalize();else throw new Error("THREE.Frustum.setFromProjectionMatrix(): Invalid coordinate system: "+t);return this}intersectsObject(e){if(e.boundingSphere!==void 0)e.boundingSphere===null&&e.computeBoundingSphere(),Ds.copy(e.boundingSphere).applyMatrix4(e.matrixWorld);else{let t=e.geometry;t.boundingSphere===null&&t.computeBoundingSphere(),Ds.copy(t.boundingSphere).applyMatrix4(e.matrixWorld)}return this.intersectsSphere(Ds)}intersectsSprite(e){Ds.center.set(0,0,0);let t=gp.distanceTo(e.center);return Ds.radius=.7071067811865476+t,Ds.applyMatrix4(e.matrixWorld),this.intersectsSphere(Ds)}intersectsSphere(e){let t=this.planes,n=e.center,r=-e.radius;for(let s=0;s<6;s++)if(t[s].distanceToPoint(n)<r)return!1;return!0}intersectsBox(e){let t=this.planes;for(let n=0;n<6;n++){let r=t[n];if(Yo.x=r.normal.x>0?e.max.x:e.min.x,Yo.y=r.normal.y>0?e.max.y:e.min.y,Yo.z=r.normal.z>0?e.max.z:e.min.z,r.distanceToPoint(Yo)<0)return!1}return!0}containsPoint(e){let t=this.planes;for(let n=0;n<6;n++)if(t[n].distanceToPoint(e)<0)return!1;return!0}clone(){return new this.constructor().copy(this)}},$h=new Bn,ml=class i{constructor(){this.coordinateSystem=lr,this._frustums=[],this._count=0}setFromArrayCamera(e){let t=e.cameras,n=this._frustums;for(let r=0;r<t.length;r++){let s=t[r];$h.multiplyMatrices(s.projectionMatrix,s.matrixWorldInverse),n[r]===void 0&&(n[r]=new Us),n[r].setFromProjectionMatrix($h,s.coordinateSystem,s.reversedDepth)}return this._count=t.length,this}getFrustum(e){return this._frustums[e]}intersectsObject(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsObject(e))return!0;return!1}intersectsSprite(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsSprite(e))return!0;return!1}intersectsSphere(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsSphere(e))return!0;return!1}intersectsBox(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsBox(e))return!0;return!1}containsPoint(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].containsPoint(e))return!0;return!1}copy(e){this.coordinateSystem=e.coordinateSystem;let t=this._frustums,n=e._frustums;for(let r=0;r<e._count;r++)t[r]===void 0&&(t[r]=new Us),t[r].copy(n[r]);return this._count=e._count,this}clone(){return new i().copy(this)}};var Za=class extends Gi{constructor(e=[],t=zs,n,r,s,a,o,l,c,d){super(e,t,n,r,s,a,o,l,c,d),this.isCubeTexture=!0,this.flipY=!1}get images(){return this.image}set images(e){this.image=e}};var Yr=class extends Gi{constructor(e,t,n=_r,r,s,a,o=oi,l=oi,c,d=Xr,g=1){if(d!==Xr&&d!==Jr)throw new Error("THREE.DepthTexture: format must be either THREE.DepthFormat or THREE.DepthStencilFormat");let f={width:e,height:t,depth:g};super(f,r,s,a,o,l,d,n,c),this.isDepthTexture=!0,this.flipY=!1,this.generateMipmaps=!1,this.compareFunction=null}copy(e){return super.copy(e),this.source=new pa(Object.assign({},e.image)),this.compareFunction=e.compareFunction,this}toJSON(e){let t=super.toJSON(e);return t.compareFunction=this.compareFunction,t}},Ja=class extends Yr{constructor(e,t=_r,n=zs,r,s,a=oi,o=oi,l,c=Xr){let d={width:e,height:e,depth:1},g=[d,d,d,d,d,d];super(e,e,t,n,r,s,a,o,l,c),this.image=g,this.isCubeDepthTexture=!0,this.isCubeTexture=!0}get images(){return this.image}set images(e){this.image=e}},Ka=class extends Gi{constructor(e=null){super(),this.sourceTexture=e,this.isExternalTexture=!0}copy(e){return super.copy(e),this.sourceTexture=e.sourceTexture,this}},va=class i extends qr{constructor(e=1,t=1,n=1,r=1,s=1,a=1){super(),this.type="BoxGeometry",this.parameters={width:e,height:t,depth:n,widthSegments:r,heightSegments:s,depthSegments:a};let o=this;r=Math.floor(r),s=Math.floor(s),a=Math.floor(a);let l=[],c=[],d=[],g=[],f=0,h=0;v("z","y","x",-1,-1,n,t,e,a,s,0),v("z","y","x",1,-1,n,t,-e,a,s,1),v("x","z","y",1,1,e,n,t,r,a,2),v("x","z","y",1,-1,e,n,-t,r,a,3),v("x","y","z",1,-1,e,t,n,r,s,4),v("x","y","z",-1,-1,e,t,-n,r,s,5),this.setIndex(l),this.setAttribute("position",new Li(c,3)),this.setAttribute("normal",new Li(d,3)),this.setAttribute("uv",new Li(g,2));function v(M,m,p,w,C,A,P,E,x,b,H){let F=A/x,U=P/b,V=A/2,K=P/2,D=E/2,X=x+1,ae=b+1,W=0,he=0,$=new J;for(let ce=0;ce<ae;ce++){let fe=ce*U-K;for(let qe=0;qe<X;qe++){let it=qe*F-V;$[M]=it*w,$[m]=fe*C,$[p]=D,c.push($.x,$.y,$.z),$[M]=0,$[m]=0,$[p]=E>0?1:-1,d.push($.x,$.y,$.z),g.push(qe/x),g.push(1-ce/b),W+=1}}for(let ce=0;ce<b;ce++)for(let fe=0;fe<x;fe++){let qe=f+fe+X*ce,it=f+fe+X*(ce+1),te=f+(fe+1)+X*(ce+1),Te=f+(fe+1)+X*ce;l.push(qe,it,Te),l.push(it,te,Te),he+=6}o.addGroup(h,he,H),h+=he,f+=W}}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new i(e.width,e.height,e.depth,e.widthSegments,e.heightSegments,e.depthSegments)}};var Ms=class i extends qr{constructor(e=1,t=1,n=1,r=1){super(),this.type="PlaneGeometry",this.parameters={width:e,height:t,widthSegments:n,heightSegments:r};let s=e/2,a=t/2,o=Math.floor(n),l=Math.floor(r),c=o+1,d=l+1,g=e/o,f=t/l,h=[],v=[],M=[],m=[];for(let p=0;p<d;p++){let w=p*f-a;for(let C=0;C<c;C++){let A=C*g-s;v.push(A,-w,0),M.push(0,0,1),m.push(C/o),m.push(1-p/l)}}for(let p=0;p<l;p++)for(let w=0;w<o;w++){let C=w+c*p,A=w+c*(p+1),P=w+1+c*(p+1),E=w+1+c*p;h.push(C,A,E),h.push(A,P,E)}this.setIndex(h),this.setAttribute("position",new Li(v,3)),this.setAttribute("normal",new Li(M,3)),this.setAttribute("uv",new Li(m,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new i(e.width,e.height,e.widthSegments,e.heightSegments)}};var $a=class i extends qr{constructor(e=1,t=32,n=16,r=0,s=Math.PI*2,a=0,o=Math.PI){super(),this.type="SphereGeometry",this.parameters={radius:e,widthSegments:t,heightSegments:n,phiStart:r,phiLength:s,thetaStart:a,thetaLength:o},t=Math.max(3,Math.floor(t)),n=Math.max(2,Math.floor(n));let l=Math.min(a+o,Math.PI),c=0,d=[],g=new J,f=new J,h=[],v=[],M=[],m=[];for(let p=0;p<=n;p++){let w=[],C=p/n,A=a+C*o,P=e*Math.cos(A),E=Math.sqrt(e*e-P*P),x=0;p===0&&a===0?x=.5/t:p===n&&l===Math.PI&&(x=-.5/t);for(let b=0;b<=t;b++){let H=b/t,F=r+H*s;g.x=-E*Math.cos(F),g.y=P,g.z=E*Math.sin(F),v.push(g.x,g.y,g.z),f.copy(g).normalize(),M.push(f.x,f.y,f.z),m.push(H+x,1-C),w.push(c++)}d.push(w)}for(let p=0;p<n;p++)for(let w=0;w<t;w++){let C=d[p][w+1],A=d[p][w],P=d[p+1][w],E=d[p+1][w+1];(p!==0||a>0)&&h.push(C,A,E),(p!==n-1||l<Math.PI)&&h.push(A,P,E)}this.setIndex(h),this.setAttribute("position",new Li(v,3)),this.setAttribute("normal",new Li(M,3)),this.setAttribute("uv",new Li(m,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new i(e.radius,e.widthSegments,e.heightSegments,e.phiStart,e.phiLength,e.thetaStart,e.thetaLength)}};function Gs(i){let e={};for(let t in i){e[t]={};for(let n in i[t]){let r=i[t][n];if(Qh(r))r.isRenderTargetTexture?(bt("UniformsUtils: Textures of render targets cannot be cloned via cloneUniforms() or mergeUniforms()."),e[t][n]=null):e[t][n]=r.clone();else if(Array.isArray(r))if(Qh(r[0])){let s=[];for(let a=0,o=r.length;a<o;a++)s[a]=r[a].clone();e[t][n]=s}else e[t][n]=r.slice();else e[t][n]=r}}return e}function Mi(i){let e={};for(let t=0;t<i.length;t++){let n=Gs(i[t]);for(let r in n)e[r]=n[r]}return e}function Qh(i){return i&&(i.isColor||i.isMatrix3||i.isMatrix4||i.isVector2||i.isVector3||i.isVector4||i.isTexture||i.isQuaternion)}function xp(i){let e=[];for(let t=0;t<i.length;t++)e.push(i[t].clone());return e}function zu(i){let e=i.getRenderTarget();return e===null?i.outputColorSpace:e.isXRRenderTarget===!0?e.texture.colorSpace:tn.workingColorSpace}var Gd={clone:Gs,merge:Mi},vp=`void main() {
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`,_p=`void main() {
	gl_FragColor = vec4( 1.0, 0.0, 0.0, 1.0 );
}`,Ni=class extends Fs{constructor(e){super(),this.isShaderMaterial=!0,this.type="ShaderMaterial",this.defines={},this.uniforms={},this.uniformsGroups=[],this.vertexShader=vp,this.fragmentShader=_p,this.linewidth=1,this.wireframe=!1,this.wireframeLinewidth=1,this.fog=!1,this.lights=!1,this.clipping=!1,this.forceSinglePass=!0,this.extensions={clipCullDistance:!1,multiDraw:!1},this.defaultAttributeValues={color:[1,1,1],uv:[0,0],uv1:[0,0]},this.index0AttributeName=void 0,this.uniformsNeedUpdate=!1,this.glslVersion=null,e!==void 0&&this.setValues(e)}copy(e){return super.copy(e),this.fragmentShader=e.fragmentShader,this.vertexShader=e.vertexShader,this.uniforms=Gs(e.uniforms),this.uniformsGroups=xp(e.uniformsGroups),this.defines=Object.assign({},e.defines),this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this.fog=e.fog,this.lights=e.lights,this.clipping=e.clipping,this.extensions=Object.assign({},e.extensions),this.glslVersion=e.glslVersion,this.defaultAttributeValues=Object.assign({},e.defaultAttributeValues),this.index0AttributeName=e.index0AttributeName,this.uniformsNeedUpdate=e.uniformsNeedUpdate,this}toJSON(e){let t=super.toJSON(e);t.glslVersion=this.glslVersion,t.uniforms={};for(let r in this.uniforms){let a=this.uniforms[r].value;a&&a.isTexture?t.uniforms[r]={type:"t",value:a.toJSON(e).uuid}:a&&a.isColor?t.uniforms[r]={type:"c",value:a.getHex()}:a&&a.isVector2?t.uniforms[r]={type:"v2",value:a.toArray()}:a&&a.isVector3?t.uniforms[r]={type:"v3",value:a.toArray()}:a&&a.isVector4?t.uniforms[r]={type:"v4",value:a.toArray()}:a&&a.isMatrix3?t.uniforms[r]={type:"m3",value:a.toArray()}:a&&a.isMatrix4?t.uniforms[r]={type:"m4",value:a.toArray()}:t.uniforms[r]={value:a}}Object.keys(this.defines).length>0&&(t.defines=this.defines),t.vertexShader=this.vertexShader,t.fragmentShader=this.fragmentShader,t.lights=this.lights,t.clipping=this.clipping;let n={};for(let r in this.extensions)this.extensions[r]===!0&&(n[r]=!0);return Object.keys(n).length>0&&(t.extensions=n),t}fromJSON(e,t){if(super.fromJSON(e,t),e.uniforms!==void 0)for(let n in e.uniforms){let r=e.uniforms[n];switch(this.uniforms[n]={},r.type){case"t":this.uniforms[n].value=t[r.value]||null;break;case"c":this.uniforms[n].value=new $t().setHex(r.value);break;case"v2":this.uniforms[n].value=new Dt().fromArray(r.value);break;case"v3":this.uniforms[n].value=new J().fromArray(r.value);break;case"v4":this.uniforms[n].value=new Tn().fromArray(r.value);break;case"m3":this.uniforms[n].value=new Nt().fromArray(r.value);break;case"m4":this.uniforms[n].value=new Bn().fromArray(r.value);break;default:this.uniforms[n].value=r.value}}if(e.defines!==void 0&&(this.defines=e.defines),e.vertexShader!==void 0&&(this.vertexShader=e.vertexShader),e.fragmentShader!==void 0&&(this.fragmentShader=e.fragmentShader),e.glslVersion!==void 0&&(this.glslVersion=e.glslVersion),e.extensions!==void 0)for(let n in e.extensions)this.extensions[n]=e.extensions[n];return e.lights!==void 0&&(this.lights=e.lights),e.clipping!==void 0&&(this.clipping=e.clipping),this}},gl=class extends Ni{constructor(e){super(e),this.isRawShaderMaterial=!0,this.type="RawShaderMaterial"}};var xl=class extends Fs{constructor(e){super(),this.isMeshDepthMaterial=!0,this.type="MeshDepthMaterial",this.depthPacking=Ed,this.map=null,this.alphaMap=null,this.displacementMap=null,this.displacementScale=1,this.displacementBias=0,this.wireframe=!1,this.wireframeLinewidth=1,this.setValues(e)}copy(e){return super.copy(e),this.depthPacking=e.depthPacking,this.map=e.map,this.alphaMap=e.alphaMap,this.displacementMap=e.displacementMap,this.displacementScale=e.displacementScale,this.displacementBias=e.displacementBias,this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this}},vl=class extends Fs{constructor(e){super(),this.isMeshDistanceMaterial=!0,this.type="MeshDistanceMaterial",this.map=null,this.alphaMap=null,this.displacementMap=null,this.displacementScale=1,this.displacementBias=0,this.setValues(e)}copy(e){return super.copy(e),this.map=e.map,this.alphaMap=e.alphaMap,this.displacementMap=e.displacementMap,this.displacementScale=e.displacementScale,this.displacementBias=e.displacementBias,this}};function la(i,e){return!i||i.constructor===e?i:typeof e.BYTES_PER_ELEMENT=="number"?new e(i):Array.prototype.slice.call(i)}function Zo(i){return i!==void 0&&i.inTangents!==void 0&&i.outTangents!==void 0}var Ss=class{constructor(e,t,n,r){this.parameterPositions=e,this._cachedIndex=0,this.resultBuffer=r!==void 0?r:new t.constructor(n),this.sampleValues=t,this.valueSize=n,this.settings=null,this.DefaultSettings_={}}evaluate(e){let t=this.parameterPositions,n=this._cachedIndex,r=t[n],s=t[n-1];n:{e:{let a;t:{i:if(!(e<r)){for(let o=n+2;;){if(r===void 0){if(e<s)break i;return n=t.length,this._cachedIndex=n,this.copySampleValue_(n-1)}if(n===o)break;if(s=r,r=t[++n],e<r)break e}a=t.length;break t}if(!(e>=s)){let o=t[1];e<o&&(n=2,s=o);for(let l=n-2;;){if(s===void 0)return this._cachedIndex=0,this.copySampleValue_(0);if(n===l)break;if(r=s,s=t[--n-1],e>=s)break e}a=n,n=0;break t}break n}for(;n<a;){let o=n+a>>>1;e<t[o]?a=o:n=o+1}if(r=t[n],s=t[n-1],s===void 0)return this._cachedIndex=0,this.copySampleValue_(0);if(r===void 0)return n=t.length,this._cachedIndex=n,this.copySampleValue_(n-1)}this._cachedIndex=n,this.intervalChanged_(n,s,r)}return this.interpolate_(n,s,e,r)}getSettings_(){return this.settings||this.DefaultSettings_}copySampleValue_(e){let t=this.resultBuffer,n=this.sampleValues,r=this.valueSize,s=e*r;for(let a=0;a!==r;++a)t[a]=n[s+a];return t}interpolate_(){throw new Error("THREE.Interpolant: Call to abstract method.")}intervalChanged_(){}},_l=class extends Ss{constructor(e,t,n,r){super(e,t,n,r),this._weightPrev=-0,this._offsetPrev=-0,this._weightNext=-0,this._offsetNext=-0,this.DefaultSettings_={endingStart:au,endingEnd:au}}intervalChanged_(e,t,n){let r=this.parameterPositions,s=e-2,a=e+1,o=r[s],l=r[a];if(o===void 0)switch(this.getSettings_().endingStart){case ou:s=e,o=2*t-n;break;case lu:s=r.length-2,o=t+r[s]-r[s+1];break;default:s=e,o=n}if(l===void 0)switch(this.getSettings_().endingEnd){case ou:a=e,l=2*n-t;break;case lu:a=1,l=n+r[1]-r[0];break;default:a=e-1,l=t}let c=(n-t)*.5,d=this.valueSize;this._weightPrev=c/(t-o),this._weightNext=c/(l-n),this._offsetPrev=s*d,this._offsetNext=a*d}interpolate_(e,t,n,r){let s=this.resultBuffer,a=this.sampleValues,o=this.valueSize,l=e*o,c=l-o,d=this._offsetPrev,g=this._offsetNext,f=this._weightPrev,h=this._weightNext,v=(n-t)/(r-t),M=v*v,m=M*v,p=-f*m+2*f*M-f*v,w=(1+f)*m+(-1.5-2*f)*M+(-.5+f)*v+1,C=(-1-h)*m+(1.5+h)*M+.5*v,A=h*m-h*M;for(let P=0;P!==o;++P)s[P]=p*a[d+P]+w*a[c+P]+C*a[l+P]+A*a[g+P];return s}},yl=class extends Ss{constructor(e,t,n,r){super(e,t,n,r)}interpolate_(e,t,n,r){let s=this.resultBuffer,a=this.sampleValues,o=this.valueSize,l=e*o,c=l-o,d=(n-t)/(r-t),g=1-d;for(let f=0;f!==o;++f)s[f]=a[c+f]*g+a[l+f]*d;return s}},Ml=class extends Ss{constructor(e,t,n,r){super(e,t,n,r)}interpolate_(e){return this.copySampleValue_(e-1)}},Sl=class extends Ss{interpolate_(e,t,n,r){let s=this.resultBuffer,a=this.sampleValues,o=this.valueSize,l=e*o,c=l-o,d=this.inTangents,g=this.outTangents;if(!d||!g){let v=(n-t)/(r-t),M=1-v;for(let m=0;m!==o;++m)s[m]=a[c+m]*M+a[l+m]*v;return s}let f=o*2,h=e-1;for(let v=0;v!==o;++v){let M=a[c+v],m=a[l+v],p=h*f+v*2,w=g[p],C=g[p+1],A=e*f+v*2,P=d[A],E=d[A+1],x=Mp(n,t,w,P,r);s[v]=Hd(x,M,C,E,m)}return s}};function Hd(i,e,t,n,r){let s=1-i;return s*s*s*e+3*s*s*i*t+3*s*i*i*n+i*i*i*r}function yp(i,e,t,n,r){let s=1-i;return 3*s*s*(t-e)+6*s*i*(n-t)+3*i*i*(r-n)}function Mp(i,e,t,n,r){let s=(i-e)/(r-e);for(let a=0;a<8;a++){let o=Hd(s,e,t,n,r)-i;if(Math.abs(o)<1e-10)break;let l=yp(s,e,t,n,r);if(Math.abs(l)<1e-10)break;s=Math.max(0,Math.min(1,s-o/l))}return s}var er=class{constructor(e,t,n,r){if(e===void 0)throw new Error("THREE.KeyframeTrack: track name is undefined");if(t===void 0||t.length===0)throw new Error("THREE.KeyframeTrack: no keyframes in track named "+e);this.name=e,this.times=la(t,this.TimeBufferType),this.values=la(n,this.ValueBufferType),this.setInterpolation(r||this.DefaultInterpolation)}static toJSON(e){let t=e.constructor,n;if(t.toJSON!==this.toJSON)n=t.toJSON(e);else{n={name:e.name,times:la(e.times,Array),values:la(e.values,Array)};let r=e.getInterpolation();r!==e.DefaultInterpolation&&(n.interpolation=r),Zo(e.settings)&&(n.settings={inTangents:la(e.settings.inTangents,Array),outTangents:la(e.settings.outTangents,Array)})}return n.type=e.ValueTypeName,n}InterpolantFactoryMethodDiscrete(e){return new Ml(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodLinear(e){return new yl(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodSmooth(e){return new _l(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodBezier(e){let t=new Sl(this.times,this.values,this.getValueSize(),e);return this.settings&&(t.inTangents=this.settings.inTangents,t.outTangents=this.settings.outTangents),t}setInterpolation(e){let t;switch(e){case ka:t=this.InterpolantFactoryMethodDiscrete;break;case ll:t=this.InterpolantFactoryMethodLinear;break;case $o:t=this.InterpolantFactoryMethodSmooth;break;case su:t=this.InterpolantFactoryMethodBezier;break}if(t===void 0){let n="unsupported interpolation for "+this.ValueTypeName+" keyframe track named "+this.name;if(this.createInterpolant===void 0)if(e!==this.DefaultInterpolation)this.setInterpolation(this.DefaultInterpolation);else throw new Error(n);return bt("KeyframeTrack:",n),this}return this.createInterpolant=t,this}getInterpolation(){switch(this.createInterpolant){case this.InterpolantFactoryMethodDiscrete:return ka;case this.InterpolantFactoryMethodLinear:return ll;case this.InterpolantFactoryMethodSmooth:return $o;case this.InterpolantFactoryMethodBezier:return su}}getValueSize(){return this.values.length/this.times.length}shift(e){if(e!==0){let t=this.times;for(let n=0,r=t.length;n!==r;++n)t[n]+=e;Zo(this.settings)&&(jh(this.settings.inTangents,e),jh(this.settings.outTangents,e))}return this}scale(e){if(e!==1){let t=this.times;for(let n=0,r=t.length;n!==r;++n)t[n]*=e;Zo(this.settings)&&(ed(this.settings.inTangents,e),ed(this.settings.outTangents,e))}return this}trim(e,t){let n=this.times,r=n.length,s=0,a=r-1;for(;s!==r&&n[s]<e;)++s;for(;a!==-1&&n[a]>t;)--a;if(++a,s!==0||a!==r){s>=a&&(a=Math.max(a,1),s=a-1);let o=this.getValueSize();this.times=n.slice(s,a),this.values=this.values.slice(s*o,a*o)}return this}validate(){let e=!0,t=this.getValueSize();t-Math.floor(t)!==0&&(Ct("KeyframeTrack: Invalid value size in track.",this),e=!1);let n=this.times,r=this.values,s=n.length;s===0&&(Ct("KeyframeTrack: Track is empty.",this),e=!1);let a=null;for(let o=0;o!==s;o++){let l=n[o];if(typeof l=="number"&&isNaN(l)){Ct("KeyframeTrack: Time is not a valid number.",this,o,l),e=!1;break}if(a!==null&&a>l){Ct("KeyframeTrack: Out of order keys.",this,o,l,a),e=!1;break}a=l}if(r!==void 0&&Jf(r))for(let o=0,l=r.length;o!==l;++o){let c=r[o];if(isNaN(c)){Ct("KeyframeTrack: Value is not a valid number.",this,o,c),e=!1;break}}return e}optimize(){let e=this.times.slice(),t=this.values.slice(),n=this.getValueSize(),r=this.getInterpolation()===$o,s=e.length-1,a=1;for(let o=1;o<s;++o){let l=!1,c=e[o],d=e[o+1];if(c!==d&&(o!==1||c!==e[0]))if(r)l=!0;else{let g=o*n,f=g-n,h=g+n;for(let v=0;v!==n;++v){let M=t[g+v];if(M!==t[f+v]||M!==t[h+v]){l=!0;break}}}if(l){if(o!==a){e[a]=e[o];let g=o*n,f=a*n;for(let h=0;h!==n;++h)t[f+h]=t[g+h]}++a}}if(s>0){e[a]=e[s];for(let o=s*n,l=a*n,c=0;c!==n;++c)t[l+c]=t[o+c];++a}return a!==e.length?(this.times=e.slice(0,a),this.values=t.slice(0,a*n)):(this.times=e,this.values=t),this}clone(){let e=this.times.slice(),t=this.values.slice(),n=this.constructor,r=new n(this.name,e,t);return r.createInterpolant=this.createInterpolant,Zo(this.settings)&&(r.settings={inTangents:this.settings.inTangents.slice(),outTangents:this.settings.outTangents.slice()}),r}};function jh(i,e){for(let t=0,n=i.length;t!==n;t+=2)i[t]+=e}function ed(i,e){for(let t=0,n=i.length;t!==n;t+=2)i[t]*=e}er.prototype.ValueTypeName="";er.prototype.TimeBufferType=Float32Array;er.prototype.ValueBufferType=Float32Array;er.prototype.DefaultInterpolation=ll;var bs=class extends er{constructor(e,t,n){super(e,t,n)}};bs.prototype.ValueTypeName="bool";bs.prototype.ValueBufferType=Array;bs.prototype.DefaultInterpolation=ka;bs.prototype.InterpolantFactoryMethodLinear=void 0;bs.prototype.InterpolantFactoryMethodSmooth=void 0;var bl=class extends er{constructor(e,t,n,r){super(e,t,n,r)}};bl.prototype.ValueTypeName="color";var wl=class extends er{constructor(e,t,n,r){super(e,t,n,r)}};wl.prototype.ValueTypeName="number";var Tl=class extends Ss{constructor(e,t,n,r){super(e,t,n,r)}interpolate_(e,t,n,r){let s=this.resultBuffer,a=this.sampleValues,o=this.valueSize,l=(n-t)/(r-t),c=e*o;for(let d=c+o;c!==d;c+=4)cr.slerpFlat(s,0,a,c-o,a,c,l);return s}},Qa=class extends er{constructor(e,t,n,r){super(e,t,n,r)}InterpolantFactoryMethodLinear(e){return new Tl(this.times,this.values,this.getValueSize(),e)}};Qa.prototype.ValueTypeName="quaternion";Qa.prototype.InterpolantFactoryMethodSmooth=void 0;var ws=class extends er{constructor(e,t,n){super(e,t,n)}};ws.prototype.ValueTypeName="string";ws.prototype.ValueBufferType=Array;ws.prototype.DefaultInterpolation=ka;ws.prototype.InterpolantFactoryMethodLinear=void 0;ws.prototype.InterpolantFactoryMethodSmooth=void 0;var Al=class extends er{constructor(e,t,n,r){super(e,t,n,r)}};Al.prototype.ValueTypeName="vector";var El=class{constructor(e,t,n){let r=this,s=!1,a=0,o=0,l,c=[];this.onStart=void 0,this.onLoad=e,this.onProgress=t,this.onError=n,this._abortController=null,this.itemStart=function(d){o++,s===!1&&r.onStart!==void 0&&r.onStart(d,a,o),s=!0},this.itemEnd=function(d){a++,r.onProgress!==void 0&&r.onProgress(d,a,o),a===o&&(s=!1,r.onLoad!==void 0&&r.onLoad())},this.itemError=function(d){r.onError!==void 0&&r.onError(d)},this.resolveURL=function(d){return d=d.normalize("NFC"),l?l(d):d},this.setURLModifier=function(d){return l=d,this},this.addHandler=function(d,g){return c.push(d,g),this},this.removeHandler=function(d){let g=c.indexOf(d);return g!==-1&&c.splice(g,2),this},this.getHandler=function(d){for(let g=0,f=c.length;g<f;g+=2){let h=c[g],v=c[g+1];if(h.global&&(h.lastIndex=0),h.test(d))return v}return null},this.abort=function(){return this.abortController.abort(),this._abortController=null,this}}get abortController(){return this._abortController||(this._abortController=new AbortController),this._abortController}},Wd=new El,Rl=class{constructor(e){this.manager=e!==void 0?e:Wd,this.crossOrigin="anonymous",this.withCredentials=!1,this.path="",this.resourcePath="",this.requestHeader={},this.priority="auto",this.cache="default",typeof __THREE_DEVTOOLS__<"u"&&__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}load(){}loadAsync(e,t){let n=this;return new Promise(function(r,s){n.load(e,r,t,s)})}parse(){}setCrossOrigin(e){return this.crossOrigin=e,this}setWithCredentials(e){return this.withCredentials=e,this}setPath(e){return this.path=e,this}setResourcePath(e){return this.resourcePath=e,this}setRequestHeader(e){return this.requestHeader=e,this}setPriority(e){return this.priority=e,this}setCache(e){return this.cache=e,this}abort(){return this}};Rl.DEFAULT_MATERIAL_NAME="__DEFAULT";var Jo=new J,Ko=new cr,Rr=new J,ja=class extends ur{constructor(){super(),this.isCamera=!0,this.type="Camera",this.matrixWorldInverse=new Bn,this.projectionMatrix=new Bn,this.projectionMatrixInverse=new Bn,this.coordinateSystem=lr,this._reversedDepth=!1}get reversedDepth(){return this._reversedDepth}copy(e,t){return super.copy(e,t),this.matrixWorldInverse.copy(e.matrixWorldInverse),this.projectionMatrix.copy(e.projectionMatrix),this.projectionMatrixInverse.copy(e.projectionMatrixInverse),this.coordinateSystem=e.coordinateSystem,this}getWorldDirection(e){return super.getWorldDirection(e).negate()}updateMatrixWorld(e){super.updateMatrixWorld(e),this.matrixWorld.decompose(Jo,Ko,Rr),Rr.x===1&&Rr.y===1&&Rr.z===1?this.matrixWorldInverse.copy(this.matrixWorld).invert():this.matrixWorldInverse.compose(Jo,Ko,Rr.set(1,1,1)).invert()}updateWorldMatrix(e,t,n=!1){super.updateWorldMatrix(e,t,n),this.matrixWorld.decompose(Jo,Ko,Rr),Rr.x===1&&Rr.y===1&&Rr.z===1?this.matrixWorldInverse.copy(this.matrixWorld).invert():this.matrixWorldInverse.compose(Jo,Ko,Rr.set(1,1,1)).invert()}clone(){return new this.constructor().copy(this)}},gs=new J,td=new Dt,nd=new Dt,Pi=class extends ja{constructor(e=50,t=1,n=.1,r=2e3){super(),this.isPerspectiveCamera=!0,this.type="PerspectiveCamera",this.fov=e,this.zoom=1,this.near=n,this.far=r,this.focus=10,this.aspect=t,this.view=null,this.filmGauge=35,this.filmOffset=0,this.updateProjectionMatrix()}copy(e,t){return super.copy(e,t),this.fov=e.fov,this.zoom=e.zoom,this.near=e.near,this.far=e.far,this.focus=e.focus,this.aspect=e.aspect,this.view=e.view===null?null:Object.assign({},e.view),this.filmGauge=e.filmGauge,this.filmOffset=e.filmOffset,this}setFocalLength(e){let t=.5*this.getFilmHeight()/e;this.fov=cl*2*Math.atan(t),this.updateProjectionMatrix()}getFocalLength(){let e=Math.tan(Bc*.5*this.fov);return .5*this.getFilmHeight()/e}getEffectiveFOV(){return cl*2*Math.atan(Math.tan(Bc*.5*this.fov)/this.zoom)}getFilmWidth(){return this.filmGauge*Math.min(this.aspect,1)}getFilmHeight(){return this.filmGauge/Math.max(this.aspect,1)}getViewBounds(e,t,n){gs.set(-1,-1,.5).applyMatrix4(this.projectionMatrixInverse),t.set(gs.x,gs.y).multiplyScalar(-e/gs.z),gs.set(1,1,.5).applyMatrix4(this.projectionMatrixInverse),n.set(gs.x,gs.y).multiplyScalar(-e/gs.z)}getViewSize(e,t){return this.getViewBounds(e,td,nd),t.subVectors(nd,td)}setViewOffset(e,t,n,r,s,a){this.aspect=e/t,this.view===null&&(this.view={enabled:!0,fullWidth:1,fullHeight:1,offsetX:0,offsetY:0,width:1,height:1}),this.view.enabled=!0,this.view.fullWidth=e,this.view.fullHeight=t,this.view.offsetX=n,this.view.offsetY=r,this.view.width=s,this.view.height=a,this.updateProjectionMatrix()}clearViewOffset(){this.view!==null&&(this.view.enabled=!1),this.updateProjectionMatrix()}updateProjectionMatrix(){let e=this.near,t=e*Math.tan(Bc*.5*this.fov)/this.zoom,n=2*t,r=this.aspect*n,s=-.5*r,a=this.view;if(this.view!==null&&this.view.enabled){let l=a.fullWidth,c=a.fullHeight;s+=a.offsetX*r/l,t-=a.offsetY*n/c,r*=a.width/l,n*=a.height/c}let o=this.filmOffset;o!==0&&(s+=e*o/this.getFilmWidth()),this.projectionMatrix.makePerspective(s,s+r,t,t-n,e,this.far,this.coordinateSystem,this.reversedDepth),this.projectionMatrixInverse.copy(this.projectionMatrix).invert()}toJSON(e){let t=super.toJSON(e);return t.object.fov=this.fov,t.object.zoom=this.zoom,t.object.near=this.near,t.object.far=this.far,t.object.focus=this.focus,t.object.aspect=this.aspect,this.view!==null&&(t.object.view=Object.assign({},this.view)),t.object.filmGauge=this.filmGauge,t.object.filmOffset=this.filmOffset,t}};var Os=class extends ja{constructor(e=-1,t=1,n=1,r=-1,s=.1,a=2e3){super(),this.isOrthographicCamera=!0,this.type="OrthographicCamera",this.zoom=1,this.view=null,this.left=e,this.right=t,this.top=n,this.bottom=r,this.near=s,this.far=a,this.updateProjectionMatrix()}copy(e,t){return super.copy(e,t),this.left=e.left,this.right=e.right,this.top=e.top,this.bottom=e.bottom,this.near=e.near,this.far=e.far,this.zoom=e.zoom,this.view=e.view===null?null:Object.assign({},e.view),this}setViewOffset(e,t,n,r,s,a){this.view===null&&(this.view={enabled:!0,fullWidth:1,fullHeight:1,offsetX:0,offsetY:0,width:1,height:1}),this.view.enabled=!0,this.view.fullWidth=e,this.view.fullHeight=t,this.view.offsetX=n,this.view.offsetY=r,this.view.width=s,this.view.height=a,this.updateProjectionMatrix()}clearViewOffset(){this.view!==null&&(this.view.enabled=!1),this.updateProjectionMatrix()}updateProjectionMatrix(){let e=(this.right-this.left)/(2*this.zoom),t=(this.top-this.bottom)/(2*this.zoom),n=(this.right+this.left)/2,r=(this.top+this.bottom)/2,s=n-e,a=n+e,o=r+t,l=r-t;if(this.view!==null&&this.view.enabled){let c=(this.right-this.left)/this.view.fullWidth/this.zoom,d=(this.top-this.bottom)/this.view.fullHeight/this.zoom;s+=c*this.view.offsetX,a=s+c*this.view.width,o-=d*this.view.offsetY,l=o-d*this.view.height}this.projectionMatrix.makeOrthographic(s,a,o,l,this.near,this.far,this.coordinateSystem,this.reversedDepth),this.projectionMatrixInverse.copy(this.projectionMatrix).invert()}toJSON(e){let t=super.toJSON(e);return t.object.zoom=this.zoom,t.object.left=this.left,t.object.right=this.right,t.object.top=this.top,t.object.bottom=this.bottom,t.object.near=this.near,t.object.far=this.far,this.view!==null&&(t.object.view=Object.assign({},this.view)),t}};var ca=-90,ua=1,_a=class extends ur{constructor(e,t,n){super(),this.type="CubeCamera",this.renderTarget=n,this.coordinateSystem=null,this.activeMipmapLevel=0;let r=new Pi(ca,ua,e,t);r.layers=this.layers,this.add(r);let s=new Pi(ca,ua,e,t);s.layers=this.layers,this.add(s);let a=new Pi(ca,ua,e,t);a.layers=this.layers,this.add(a);let o=new Pi(ca,ua,e,t);o.layers=this.layers,this.add(o);let l=new Pi(ca,ua,e,t);l.layers=this.layers,this.add(l);let c=new Pi(ca,ua,e,t);c.layers=this.layers,this.add(c)}updateCoordinateSystem(){let e=this.coordinateSystem,t=this.children.concat(),[n,r,s,a,o,l]=t;for(let c of t)this.remove(c);if(e===lr)n.up.set(0,1,0),n.lookAt(1,0,0),r.up.set(0,1,0),r.lookAt(-1,0,0),s.up.set(0,0,-1),s.lookAt(0,1,0),a.up.set(0,0,1),a.lookAt(0,-1,0),o.up.set(0,1,0),o.lookAt(0,0,1),l.up.set(0,1,0),l.lookAt(0,0,-1);else if(e===Ga)n.up.set(0,-1,0),n.lookAt(-1,0,0),r.up.set(0,-1,0),r.lookAt(1,0,0),s.up.set(0,0,1),s.lookAt(0,1,0),a.up.set(0,0,-1),a.lookAt(0,-1,0),o.up.set(0,-1,0),o.lookAt(0,0,1),l.up.set(0,-1,0),l.lookAt(0,0,-1);else throw new Error("THREE.CubeCamera.updateCoordinateSystem(): Invalid coordinate system: "+e);for(let c of t)this.add(c),c.updateMatrixWorld()}update(e,t){this.parent===null&&this.updateMatrixWorld();let{renderTarget:n,activeMipmapLevel:r}=this;this.coordinateSystem!==e.coordinateSystem&&(this.coordinateSystem=e.coordinateSystem,this.updateCoordinateSystem());let[s,a,o,l,c,d]=this.children,g=e.getRenderTarget(),f=e.getActiveCubeFace(),h=e.getActiveMipmapLevel(),v=e.xr.enabled;e.xr.enabled=!1;let M=n.texture.mipmapsAutoUpdate;n.texture.mipmapsAutoUpdate=!1;let m=!1;e.isWebGLRenderer===!0?m=e.state.buffers.depth.getReversed():m=e.reversedDepthBuffer,e.setRenderTarget(n,0,r),m&&e.autoClear===!1&&e.clearDepth(),e.render(t,s),e.setRenderTarget(n,1,r),m&&e.autoClear===!1&&e.clearDepth(),e.render(t,a),e.setRenderTarget(n,2,r),m&&e.autoClear===!1&&e.clearDepth(),e.render(t,o),e.setRenderTarget(n,3,r),m&&e.autoClear===!1&&e.clearDepth(),e.render(t,l),e.setRenderTarget(n,4,r),m&&e.autoClear===!1&&e.clearDepth(),e.render(t,c),n.texture.mipmapsAutoUpdate=M,e.setRenderTarget(n,5,r),m&&e.autoClear===!1&&e.clearDepth(),e.render(t,d),e.setRenderTarget(g,f,h),e.xr.enabled=v,n.texture.needsPMREMUpdate=!0}},Cl=class extends Pi{constructor(e=[]){super(),this.isArrayCamera=!0,this.isMultiViewCamera=!1,this.cameras=e,this.perCameraFrustumCulled=!1}};var Vu="\\[\\]\\.:\\/",Sp=new RegExp("["+Vu+"]","g"),Gu="[^"+Vu+"]",bp="[^"+Vu.replace("\\.","")+"]",wp=/((?:WC+[\/:])*)/.source.replace("WC",Gu),Tp=/(WCOD+)?/.source.replace("WCOD",bp),Ap=/(?:\.(WC+)(?:\[(.+)\])?)?/.source.replace("WC",Gu),Ep=/\.(WC+)(?:\[(.+)\])?/.source.replace("WC",Gu),Rp=new RegExp("^"+wp+Tp+Ap+Ep+"$"),Cp=["material","materials","bones","map"],cu=class{constructor(e,t,n){let r=n||Ln.parseTrackName(t);this._targetGroup=e,this._bindings=e.subscribe_(t,r)}getValue(e,t){this.bind();let n=this._targetGroup.nCachedObjects_,r=this._bindings[n];r!==void 0&&r.getValue(e,t)}setValue(e,t){let n=this._bindings;for(let r=this._targetGroup.nCachedObjects_,s=n.length;r!==s;++r)n[r].setValue(e,t)}bind(){let e=this._bindings;for(let t=this._targetGroup.nCachedObjects_,n=e.length;t!==n;++t)e[t].bind()}unbind(){let e=this._bindings;for(let t=this._targetGroup.nCachedObjects_,n=e.length;t!==n;++t)e[t].unbind()}},Ln=class i{constructor(e,t,n){this.path=t,this.parsedPath=n||i.parseTrackName(t),this.node=i.findNode(e,this.parsedPath.nodeName),this.rootNode=e,this.getValue=this._getValue_unbound,this.setValue=this._setValue_unbound}static create(e,t,n){return e&&e.isAnimationObjectGroup?new i.Composite(e,t,n):new i(e,t,n)}static sanitizeNodeName(e){return e.replace(/\s/g,"_").replace(Sp,"")}static parseTrackName(e){let t=Rp.exec(e);if(t===null)throw new Error("THREE.PropertyBinding: Cannot parse trackName: "+e);let n={nodeName:t[2],objectName:t[3],objectIndex:t[4],propertyName:t[5],propertyIndex:t[6]},r=n.nodeName&&n.nodeName.lastIndexOf(".");if(r!==void 0&&r!==-1){let s=n.nodeName.substring(r+1);Cp.indexOf(s)!==-1&&(n.nodeName=n.nodeName.substring(0,r),n.objectName=s)}if(n.propertyName===null||n.propertyName.length===0)throw new Error("THREE.PropertyBinding: can not parse propertyName from trackName: "+e);return n}static findNode(e,t){if(t===void 0||t===""||t==="."||t===-1||t===e.name||t===e.uuid)return e;if(e.skeleton){let n=e.skeleton.getBoneByName(t);if(n!==void 0)return n}if(e.children){let n=function(s){for(let a=0;a<s.length;a++){let o=s[a];if(o.name===t||o.uuid===t)return o;let l=n(o.children);if(l)return l}return null},r=n(e.children);if(r)return r}return null}_getValue_unavailable(){}_setValue_unavailable(){}_getValue_direct(e,t){e[t]=this.targetObject[this.propertyName]}_getValue_array(e,t){let n=this.resolvedProperty;for(let r=0,s=n.length;r!==s;++r)e[t++]=n[r]}_getValue_arrayElement(e,t){e[t]=this.resolvedProperty[this.propertyIndex]}_getValue_toArray(e,t){this.resolvedProperty.toArray(e,t)}_setValue_direct(e,t){this.targetObject[this.propertyName]=e[t]}_setValue_direct_setNeedsUpdate(e,t){this.targetObject[this.propertyName]=e[t],this.targetObject.needsUpdate=!0}_setValue_direct_setMatrixWorldNeedsUpdate(e,t){this.targetObject[this.propertyName]=e[t],this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_array(e,t){let n=this.resolvedProperty;for(let r=0,s=n.length;r!==s;++r)n[r]=e[t++]}_setValue_array_setNeedsUpdate(e,t){let n=this.resolvedProperty;for(let r=0,s=n.length;r!==s;++r)n[r]=e[t++];this.targetObject.needsUpdate=!0}_setValue_array_setMatrixWorldNeedsUpdate(e,t){let n=this.resolvedProperty;for(let r=0,s=n.length;r!==s;++r)n[r]=e[t++];this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_arrayElement(e,t){this.resolvedProperty[this.propertyIndex]=e[t]}_setValue_arrayElement_setNeedsUpdate(e,t){this.resolvedProperty[this.propertyIndex]=e[t],this.targetObject.needsUpdate=!0}_setValue_arrayElement_setMatrixWorldNeedsUpdate(e,t){this.resolvedProperty[this.propertyIndex]=e[t],this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_fromArray(e,t){this.resolvedProperty.fromArray(e,t)}_setValue_fromArray_setNeedsUpdate(e,t){this.resolvedProperty.fromArray(e,t),this.targetObject.needsUpdate=!0}_setValue_fromArray_setMatrixWorldNeedsUpdate(e,t){this.resolvedProperty.fromArray(e,t),this.targetObject.matrixWorldNeedsUpdate=!0}_getValue_unbound(e,t){this.bind(),this.getValue(e,t)}_setValue_unbound(e,t){this.bind(),this.setValue(e,t)}bind(){let e=this.node,t=this.parsedPath,n=t.objectName,r=t.propertyName,s=t.propertyIndex;if(e||(e=i.findNode(this.rootNode,t.nodeName),this.node=e),this.getValue=this._getValue_unavailable,this.setValue=this._setValue_unavailable,!e){bt("PropertyBinding: No target node found for track: "+this.path+".");return}if(n){let c=t.objectIndex;switch(n){case"materials":if(!e.material){Ct("PropertyBinding: Can not bind to material as node does not have a material.",this);return}if(!e.material.materials){Ct("PropertyBinding: Can not bind to material.materials as node.material does not have a materials array.",this);return}e=e.material.materials;break;case"bones":if(!e.skeleton){Ct("PropertyBinding: Can not bind to bones as node does not have a skeleton.",this);return}e=e.skeleton.bones;for(let d=0;d<e.length;d++)if(e[d].name===c){c=d;break}break;case"map":if("map"in e){e=e.map;break}if(!e.material){Ct("PropertyBinding: Can not bind to material as node does not have a material.",this);return}if(!e.material.map){Ct("PropertyBinding: Can not bind to material.map as node.material does not have a map.",this);return}e=e.material.map;break;default:if(e[n]===void 0){Ct("PropertyBinding: Can not bind to objectName of node undefined.",this);return}e=e[n]}if(c!==void 0){if(e[c]===void 0){Ct("PropertyBinding: Trying to bind to objectIndex of objectName, but is undefined.",this,e);return}e=e[c]}}let a=e[r];if(a===void 0){let c=t.nodeName;Ct("PropertyBinding: Trying to update property for track: "+c+"."+r+" but it wasn't found.",e);return}let o=this.Versioning.None;this.targetObject=e,e.isMaterial===!0?o=this.Versioning.NeedsUpdate:e.isObject3D===!0&&(o=this.Versioning.MatrixWorldNeedsUpdate);let l=this.BindingType.Direct;if(s!==void 0){if(r==="morphTargetInfluences"){if(!e.geometry){Ct("PropertyBinding: Can not bind to morphTargetInfluences because node does not have a geometry.",this);return}if(!e.geometry.morphAttributes){Ct("PropertyBinding: Can not bind to morphTargetInfluences because node does not have a geometry.morphAttributes.",this);return}e.morphTargetDictionary[s]!==void 0&&(s=e.morphTargetDictionary[s])}l=this.BindingType.ArrayElement,this.resolvedProperty=a,this.propertyIndex=s}else a.fromArray!==void 0&&a.toArray!==void 0?(l=this.BindingType.HasFromToArray,this.resolvedProperty=a):Array.isArray(a)?(l=this.BindingType.EntireArray,this.resolvedProperty=a):this.propertyName=r;this.getValue=this.GetterByBindingType[l],this.setValue=this.SetterByBindingTypeAndVersioning[l][o]}unbind(){this.node=null,this.getValue=this._getValue_unbound,this.setValue=this._setValue_unbound}};Ln.Composite=cu;Ln.prototype.BindingType={Direct:0,EntireArray:1,ArrayElement:2,HasFromToArray:3};Ln.prototype.Versioning={None:0,NeedsUpdate:1,MatrixWorldNeedsUpdate:2};Ln.prototype.GetterByBindingType=[Ln.prototype._getValue_direct,Ln.prototype._getValue_array,Ln.prototype._getValue_arrayElement,Ln.prototype._getValue_toArray];Ln.prototype.SetterByBindingTypeAndVersioning=[[Ln.prototype._setValue_direct,Ln.prototype._setValue_direct_setNeedsUpdate,Ln.prototype._setValue_direct_setMatrixWorldNeedsUpdate],[Ln.prototype._setValue_array,Ln.prototype._setValue_array_setNeedsUpdate,Ln.prototype._setValue_array_setMatrixWorldNeedsUpdate],[Ln.prototype._setValue_arrayElement,Ln.prototype._setValue_arrayElement_setNeedsUpdate,Ln.prototype._setValue_arrayElement_setMatrixWorldNeedsUpdate],[Ln.prototype._setValue_fromArray,Ln.prototype._setValue_fromArray_setNeedsUpdate,Ln.prototype._setValue_fromArray_setMatrixWorldNeedsUpdate]];var p_=new Float32Array(1);var uu=class{static{this.prototype.isMatrix2=!0}constructor(e,t,n,r){this.elements=[1,0,0,1],e!==void 0&&this.set(e,t,n,r)}identity(){return this.set(1,0,0,1),this}fromArray(e,t=0){for(let n=0;n<4;n++)this.elements[n]=e[n+t];return this}set(e,t,n,r){let s=this.elements;return s[0]=e,s[2]=t,s[1]=n,s[3]=r,this}};function Hu(i,e,t,n){let r=Pp(n);switch(t){case Pu:return i*e;case Lu:return i*e/r.components*r.byteLength;case Ul:return i*e/r.components*r.byteLength;case As:return i*e*2/r.components*r.byteLength;case Ol:return i*e*2/r.components*r.byteLength;case Iu:return i*e*3/r.components*r.byteLength;case Ui:return i*e*4/r.components*r.byteLength;case Bl:return i*e*4/r.components*r.byteLength;case no:case io:return Math.floor((i+3)/4)*Math.floor((e+3)/4)*8;case ro:case so:return Math.floor((i+3)/4)*Math.floor((e+3)/4)*16;case zl:case Gl:return Math.max(i,16)*Math.max(e,8)/4;case kl:case Vl:return Math.max(i,8)*Math.max(e,8)/2;case Hl:case Wl:case ql:case Yl:return Math.floor((i+3)/4)*Math.floor((e+3)/4)*8;case Xl:case ao:case Zl:return Math.floor((i+3)/4)*Math.floor((e+3)/4)*16;case Jl:return Math.floor((i+3)/4)*Math.floor((e+3)/4)*16;case Kl:return Math.floor((i+4)/5)*Math.floor((e+3)/4)*16;case $l:return Math.floor((i+4)/5)*Math.floor((e+4)/5)*16;case Ql:return Math.floor((i+5)/6)*Math.floor((e+4)/5)*16;case jl:return Math.floor((i+5)/6)*Math.floor((e+5)/6)*16;case ec:return Math.floor((i+7)/8)*Math.floor((e+4)/5)*16;case tc:return Math.floor((i+7)/8)*Math.floor((e+5)/6)*16;case nc:return Math.floor((i+7)/8)*Math.floor((e+7)/8)*16;case ic:return Math.floor((i+9)/10)*Math.floor((e+4)/5)*16;case rc:return Math.floor((i+9)/10)*Math.floor((e+5)/6)*16;case sc:return Math.floor((i+9)/10)*Math.floor((e+7)/8)*16;case ac:return Math.floor((i+9)/10)*Math.floor((e+9)/10)*16;case oc:return Math.floor((i+11)/12)*Math.floor((e+9)/10)*16;case lc:return Math.floor((i+11)/12)*Math.floor((e+11)/12)*16;case cc:case uc:case hc:return Math.ceil(i/4)*Math.ceil(e/4)*16;case dc:case fc:return Math.ceil(i/4)*Math.ceil(e/4)*8;case oo:case pc:return Math.ceil(i/4)*Math.ceil(e/4)*16}throw new Error(`Unable to determine texture byte length for ${t} format.`)}function Pp(i){switch(i){case yi:case Au:return{byteLength:1,components:1};case ba:case Eu:case Hi:return{byteLength:2,components:1};case Nl:case Fl:return{byteLength:2,components:4};case _r:case Dl:case yr:return{byteLength:4,components:1};case Ru:case Cu:return{byteLength:4,components:3}}throw new Error(`THREE.TextureUtils: Unknown texture type ${i}.`)}typeof __THREE_DEVTOOLS__<"u"&&__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("register",{detail:{revision:"187"}}));typeof window<"u"&&(window.__THREE__?bt("WARNING: Multiple instances of Three.js being imported."):window.__THREE__="187");function ff(){let i=null,e=!1,t=null,n=null;function r(s,a){n=i.requestAnimationFrame(r),t(s,a)}return{start:function(){e!==!0&&t!==null&&i!==null&&(n=i.requestAnimationFrame(r),e=!0)},stop:function(){i!==null&&i.cancelAnimationFrame(n),e=!1},setAnimationLoop:function(s){t=s},setContext:function(s){i=s}}}function Lp(i){let e=new WeakMap;function t(o,l){let c=o.array,d=o.usage,g=c.byteLength,f=i.createBuffer();i.bindBuffer(l,f),i.bufferData(l,c,d),o.onUploadCallback();let h;if(c instanceof Float32Array)h=i.FLOAT;else if(typeof Float16Array<"u"&&c instanceof Float16Array)h=i.HALF_FLOAT;else if(c instanceof Uint16Array)o.isFloat16BufferAttribute?h=i.HALF_FLOAT:h=i.UNSIGNED_SHORT;else if(c instanceof Int16Array)h=i.SHORT;else if(c instanceof Uint32Array)h=i.UNSIGNED_INT;else if(c instanceof Int32Array)h=i.INT;else if(c instanceof Int8Array)h=i.BYTE;else if(c instanceof Uint8Array)h=i.UNSIGNED_BYTE;else if(c instanceof Uint8ClampedArray)h=i.UNSIGNED_BYTE;else throw new Error("THREE.WebGLAttributes: Unsupported buffer data format: "+c);return{buffer:f,type:h,bytesPerElement:c.BYTES_PER_ELEMENT,version:o.version,size:g}}function n(o,l,c){let d=l.array,g=l.updateRanges;if(i.bindBuffer(c,o),g.length===0)i.bufferSubData(c,0,d);else{g.sort((h,v)=>h.start-v.start);let f=0;for(let h=1;h<g.length;h++){let v=g[f],M=g[h];M.start<=v.start+v.count+1?v.count=Math.max(v.count,M.start+M.count-v.start):(++f,g[f]=M)}g.length=f+1;for(let h=0,v=g.length;h<v;h++){let M=g[h];i.bufferSubData(c,M.start*d.BYTES_PER_ELEMENT,d,M.start,M.count)}l.clearUpdateRanges()}l.onUploadCallback()}function r(o){return o.isInterleavedBufferAttribute&&(o=o.data),e.get(o)}function s(o){o.isInterleavedBufferAttribute&&(o=o.data);let l=e.get(o);l&&(i.deleteBuffer(l.buffer),e.delete(o))}function a(o,l){if(o.isInterleavedBufferAttribute&&(o=o.data),o.isGLBufferAttribute){let d=e.get(o);(!d||d.version<o.version)&&e.set(o,{buffer:o.buffer,type:o.type,bytesPerElement:o.elementSize,version:o.version});return}let c=e.get(o);if(c===void 0)e.set(o,t(o,l));else if(c.version<o.version){if(c.size!==o.array.byteLength)throw new Error("THREE.WebGLAttributes: The size of the buffer attribute's array buffer does not match the original size. Resizing buffer attributes is not supported.");n(c.buffer,o,l),c.version=o.version}}return{get:r,remove:s,update:a}}var Dp=`#ifdef USE_ALPHAHASH
	if ( diffuseColor.a < getAlphaHashThreshold( vPosition ) ) discard;
#endif`,Np=`#ifdef USE_ALPHAHASH
	const float ALPHA_HASH_SCALE = 0.05;
	float hash2D( vec2 value ) {
		return fract( 1.0e4 * sin( 17.0 * value.x + 0.1 * value.y ) * ( 0.1 + abs( sin( 13.0 * value.y + value.x ) ) ) );
	}
	float hash3D( vec3 value ) {
		return hash2D( vec2( hash2D( value.xy ), value.z ) );
	}
	float getAlphaHashThreshold( vec3 position ) {
		float maxDeriv = max(
			length( dFdx( position.xyz ) ),
			length( dFdy( position.xyz ) )
		);
		float pixScale = 1.0 / ( ALPHA_HASH_SCALE * maxDeriv );
		vec2 pixScales = vec2(
			exp2( floor( log2( pixScale ) ) ),
			exp2( ceil( log2( pixScale ) ) )
		);
		vec2 alpha = vec2(
			hash3D( floor( pixScales.x * position.xyz ) ),
			hash3D( floor( pixScales.y * position.xyz ) )
		);
		float lerpFactor = fract( log2( pixScale ) );
		float x = ( 1.0 - lerpFactor ) * alpha.x + lerpFactor * alpha.y;
		float a = min( lerpFactor, 1.0 - lerpFactor );
		vec3 cases = vec3(
			x * x / ( 2.0 * a * ( 1.0 - a ) ),
			( x - 0.5 * a ) / ( 1.0 - a ),
			1.0 - ( ( 1.0 - x ) * ( 1.0 - x ) / ( 2.0 * a * ( 1.0 - a ) ) )
		);
		float threshold = ( x < ( 1.0 - a ) )
			? ( ( x < a ) ? cases.x : cases.y )
			: cases.z;
		return clamp( threshold , 1.0e-6, 1.0 );
	}
#endif`,Fp=`#ifdef USE_ALPHAMAP
	diffuseColor.a *= texture2D( alphaMap, vAlphaMapUv ).g;
#endif`,Up=`#ifdef USE_ALPHAMAP
	uniform sampler2D alphaMap;
#endif`,Op=`#ifdef USE_ALPHATEST
	#ifdef ALPHA_TO_COVERAGE
	diffuseColor.a = smoothstep( alphaTest, alphaTest + fwidth( diffuseColor.a ), diffuseColor.a );
	if ( diffuseColor.a == 0.0 ) discard;
	#else
	if ( diffuseColor.a < alphaTest ) discard;
	#endif
#endif`,Bp=`#ifdef USE_ALPHATEST
	uniform float alphaTest;
#endif`,kp=`#ifdef USE_AOMAP
	float ambientOcclusion = ( texture2D( aoMap, vAoMapUv ).r - 1.0 ) * aoMapIntensity + 1.0;
	reflectedLight.indirectDiffuse *= ambientOcclusion;
	#if defined( USE_CLEARCOAT ) 
		clearcoatSpecularIndirect *= ambientOcclusion;
	#endif
	#if defined( USE_SHEEN ) 
		sheenSpecularIndirect *= ambientOcclusion;
	#endif
	#if defined( USE_ENVMAP ) && defined( STANDARD )
		float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
		reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
	#endif
#endif`,zp=`#ifdef USE_AOMAP
	uniform sampler2D aoMap;
	uniform float aoMapIntensity;
#endif`,Vp=`#ifdef USE_BATCHING
	#if ! defined( GL_ANGLE_multi_draw )
	#define gl_DrawID _gl_DrawID
	uniform int _gl_DrawID;
	#endif
	uniform highp sampler2D batchingTexture;
	uniform highp usampler2D batchingIdTexture;
	mat4 getBatchingMatrix( const in float i ) {
		int size = textureSize( batchingTexture, 0 ).x;
		int j = int( i ) * 4;
		int x = j % size;
		int y = j / size;
		vec4 v1 = texelFetch( batchingTexture, ivec2( x, y ), 0 );
		vec4 v2 = texelFetch( batchingTexture, ivec2( x + 1, y ), 0 );
		vec4 v3 = texelFetch( batchingTexture, ivec2( x + 2, y ), 0 );
		vec4 v4 = texelFetch( batchingTexture, ivec2( x + 3, y ), 0 );
		return mat4( v1, v2, v3, v4 );
	}
	float getIndirectIndex( const in int i ) {
		int size = textureSize( batchingIdTexture, 0 ).x;
		int x = i % size;
		int y = i / size;
		return float( texelFetch( batchingIdTexture, ivec2( x, y ), 0 ).r );
	}
#endif
#ifdef USE_BATCHING_COLOR
	uniform sampler2D batchingColorTexture;
	vec4 getBatchingColor( const in float i ) {
		int size = textureSize( batchingColorTexture, 0 ).x;
		int j = int( i );
		int x = j % size;
		int y = j / size;
		return texelFetch( batchingColorTexture, ivec2( x, y ), 0 );
	}
#endif`,Gp=`#ifdef USE_BATCHING
	mat4 batchingMatrix = getBatchingMatrix( getIndirectIndex( gl_DrawID ) );
#endif`,Hp=`vec3 transformed = vec3( position );
#ifdef USE_ALPHAHASH
	vPosition = vec3( position );
#endif`,Wp=`vec3 objectNormal = vec3( normal );
#ifdef USE_TANGENT
	vec3 objectTangent = vec3( tangent.xyz );
#endif`,Xp=`float G_BlinnPhong_Implicit( ) {
	return 0.25;
}
float D_BlinnPhong( const in float shininess, const in float dotNH ) {
	return RECIPROCAL_PI * ( shininess * 0.5 + 1.0 ) * pow( dotNH, shininess );
}
vec3 BRDF_BlinnPhong( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in vec3 specularColor, const in float shininess ) {
	vec3 halfDir = normalize( lightDir + viewDir );
	float dotNH = saturate( dot( normal, halfDir ) );
	float dotVH = saturate( dot( viewDir, halfDir ) );
	vec3 F = F_Schlick( specularColor, 1.0, dotVH );
	float G = G_BlinnPhong_Implicit( );
	float D = D_BlinnPhong( shininess, dotNH );
	return F * ( G * D );
} // validated`,qp=`#ifdef USE_IRIDESCENCE
	const mat3 XYZ_TO_REC709 = mat3(
		 3.2404542, -0.9692660,  0.0556434,
		-1.5371385,  1.8760108, -0.2040259,
		-0.4985314,  0.0415560,  1.0572252
	);
	vec3 Fresnel0ToIor( vec3 fresnel0 ) {
		vec3 sqrtF0 = sqrt( fresnel0 );
		return ( vec3( 1.0 ) + sqrtF0 ) / ( vec3( 1.0 ) - sqrtF0 );
	}
	vec3 IorToFresnel0( vec3 transmittedIor, float incidentIor ) {
		return pow2( ( transmittedIor - vec3( incidentIor ) ) / ( transmittedIor + vec3( incidentIor ) ) );
	}
	float IorToFresnel0( float transmittedIor, float incidentIor ) {
		return pow2( ( transmittedIor - incidentIor ) / ( transmittedIor + incidentIor ));
	}
	vec3 evalSensitivity( float OPD, vec3 shift ) {
		float phase = 2.0 * PI * OPD * 1.0e-9;
		vec3 val = vec3( 5.4856e-13, 4.4201e-13, 5.2481e-13 );
		vec3 pos = vec3( 1.6810e+06, 1.7953e+06, 2.2084e+06 );
		vec3 var = vec3( 4.3278e+09, 9.3046e+09, 6.6121e+09 );
		vec3 xyz = val * sqrt( 2.0 * PI * var ) * cos( pos * phase + shift ) * exp( - pow2( phase ) * var );
		xyz.x += 9.7470e-14 * sqrt( 2.0 * PI * 4.5282e+09 ) * cos( 2.2399e+06 * phase + shift[ 0 ] ) * exp( - 4.5282e+09 * pow2( phase ) );
		xyz /= 1.0685e-7;
		vec3 rgb = XYZ_TO_REC709 * xyz;
		return rgb;
	}
	vec3 evalIridescence( float outsideIOR, float eta2, float cosTheta1, float thinFilmThickness, vec3 baseF0 ) {
		vec3 I;
		float iridescenceIOR = mix( outsideIOR, eta2, smoothstep( 0.0, 0.03, thinFilmThickness ) );
		float sinTheta2Sq = pow2( outsideIOR / iridescenceIOR ) * ( 1.0 - pow2( cosTheta1 ) );
		float cosTheta2Sq = 1.0 - sinTheta2Sq;
		if ( cosTheta2Sq < 0.0 ) {
			return vec3( 1.0 );
		}
		float cosTheta2 = sqrt( cosTheta2Sq );
		float R0 = IorToFresnel0( iridescenceIOR, outsideIOR );
		float R12 = F_Schlick( R0, 1.0, cosTheta1 );
		float T121 = 1.0 - R12;
		float phi12 = 0.0;
		if ( iridescenceIOR < outsideIOR ) phi12 = PI;
		float phi21 = PI - phi12;
		vec3 baseIOR = Fresnel0ToIor( clamp( baseF0, 0.0, 0.9999 ) );		vec3 R1 = IorToFresnel0( baseIOR, iridescenceIOR );
		vec3 R23 = F_Schlick( R1, 1.0, cosTheta2 );
		vec3 phi23 = vec3( 0.0 );
		if ( baseIOR[ 0 ] < iridescenceIOR ) phi23[ 0 ] = PI;
		if ( baseIOR[ 1 ] < iridescenceIOR ) phi23[ 1 ] = PI;
		if ( baseIOR[ 2 ] < iridescenceIOR ) phi23[ 2 ] = PI;
		float OPD = 2.0 * iridescenceIOR * thinFilmThickness * cosTheta2;
		vec3 phi = vec3( phi21 ) + phi23;
		vec3 R123 = clamp( R12 * R23, 1e-5, 0.9999 );
		vec3 r123 = sqrt( R123 );
		vec3 Rs = pow2( T121 ) * R23 / ( vec3( 1.0 ) - R123 );
		vec3 C0 = R12 + Rs;
		I = C0;
		vec3 Cm = Rs - T121;
		for ( int m = 1; m <= 2; ++ m ) {
			Cm *= r123;
			vec3 Sm = 2.0 * evalSensitivity( float( m ) * OPD, float( m ) * phi );
			I += Cm * Sm;
		}
		return max( I, vec3( 0.0 ) );
	}
#endif`,Yp=`#ifdef USE_BUMPMAP
	uniform sampler2D bumpMap;
	uniform float bumpScale;
	vec2 dHdxy_fwd() {
		vec2 dSTdx = dFdx( vBumpMapUv );
		vec2 dSTdy = dFdy( vBumpMapUv );
		float Hll = bumpScale * texture2D( bumpMap, vBumpMapUv ).x;
		float dBx = bumpScale * texture2D( bumpMap, vBumpMapUv + dSTdx ).x - Hll;
		float dBy = bumpScale * texture2D( bumpMap, vBumpMapUv + dSTdy ).x - Hll;
		return vec2( dBx, dBy );
	}
	vec3 perturbNormalArb( vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection ) {
		vec3 vSigmaX = normalize( dFdx( surf_pos.xyz ) );
		vec3 vSigmaY = normalize( dFdy( surf_pos.xyz ) );
		vec3 vN = surf_norm;
		vec3 R1 = cross( vSigmaY, vN );
		vec3 R2 = cross( vN, vSigmaX );
		float fDet = dot( vSigmaX, R1 ) * faceDirection;
		vec3 vGrad = sign( fDet ) * ( dHdxy.x * R1 + dHdxy.y * R2 );
		return normalize( abs( fDet ) * surf_norm - vGrad );
	}
#endif`,Zp=`#if NUM_CLIPPING_PLANES > 0
	vec4 plane;
	#ifdef ALPHA_TO_COVERAGE
		float distanceToPlane, distanceGradient;
		float clipOpacity = 1.0;
		#pragma unroll_loop_start
		for ( int i = 0; i < UNION_CLIPPING_PLANES; i ++ ) {
			plane = clippingPlanes[ i ];
			distanceToPlane = - dot( vClipPosition, plane.xyz ) + plane.w;
			distanceGradient = fwidth( distanceToPlane ) / 2.0;
			clipOpacity *= smoothstep( - distanceGradient, distanceGradient, distanceToPlane );
			if ( clipOpacity == 0.0 ) discard;
		}
		#pragma unroll_loop_end
		#if UNION_CLIPPING_PLANES < NUM_CLIPPING_PLANES
			float unionClipOpacity = 1.0;
			#pragma unroll_loop_start
			for ( int i = UNION_CLIPPING_PLANES; i < NUM_CLIPPING_PLANES; i ++ ) {
				plane = clippingPlanes[ i ];
				distanceToPlane = - dot( vClipPosition, plane.xyz ) + plane.w;
				distanceGradient = fwidth( distanceToPlane ) / 2.0;
				unionClipOpacity *= 1.0 - smoothstep( - distanceGradient, distanceGradient, distanceToPlane );
			}
			#pragma unroll_loop_end
			clipOpacity *= 1.0 - unionClipOpacity;
		#endif
		diffuseColor.a *= clipOpacity;
		if ( diffuseColor.a == 0.0 ) discard;
	#else
		#pragma unroll_loop_start
		for ( int i = 0; i < UNION_CLIPPING_PLANES; i ++ ) {
			plane = clippingPlanes[ i ];
			if ( dot( vClipPosition, plane.xyz ) > plane.w ) discard;
		}
		#pragma unroll_loop_end
		#if UNION_CLIPPING_PLANES < NUM_CLIPPING_PLANES
			bool clipped = true;
			#pragma unroll_loop_start
			for ( int i = UNION_CLIPPING_PLANES; i < NUM_CLIPPING_PLANES; i ++ ) {
				plane = clippingPlanes[ i ];
				clipped = ( dot( vClipPosition, plane.xyz ) > plane.w ) && clipped;
			}
			#pragma unroll_loop_end
			if ( clipped ) discard;
		#endif
	#endif
#endif`,Jp=`#if NUM_CLIPPING_PLANES > 0
	varying vec3 vClipPosition;
	uniform vec4 clippingPlanes[ NUM_CLIPPING_PLANES ];
#endif`,Kp=`#if NUM_CLIPPING_PLANES > 0
	varying vec3 vClipPosition;
#endif`,$p=`#if NUM_CLIPPING_PLANES > 0
	vClipPosition = - mvPosition.xyz;
#endif`,Qp=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	diffuseColor *= vColor;
#endif`,jp=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	varying vec4 vColor;
#endif`,em=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
	varying vec4 vColor;
#endif`,tm=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
	vColor = vec4( 1.0 );
#endif
#ifdef USE_COLOR_ALPHA
	vColor *= color;
#elif defined( USE_COLOR )
	vColor.rgb *= color;
#endif
#ifdef USE_INSTANCING_COLOR
	vColor.rgb *= instanceColor.rgb;
#endif
#ifdef USE_BATCHING_COLOR
	vColor *= getBatchingColor( getIndirectIndex( gl_DrawID ) );
#endif`,nm=`#define PI 3.141592653589793
#define PI2 6.283185307179586
#define PI_HALF 1.5707963267948966
#define RECIPROCAL_PI 0.3183098861837907
#define RECIPROCAL_PI2 0.15915494309189535
#define EPSILON 1e-6
#ifndef saturate
#define saturate( a ) clamp( a, 0.0, 1.0 )
#endif
#define whiteComplement( a ) ( 1.0 - saturate( a ) )
float pow2( const in float x ) { return x*x; }
vec3 pow2( const in vec3 x ) { return x*x; }
float pow3( const in float x ) { return x*x*x; }
float pow4( const in float x ) { float x2 = x*x; return x2*x2; }
float max3( const in vec3 v ) { return max( max( v.x, v.y ), v.z ); }
float average( const in vec3 v ) { return dot( v, vec3( 0.3333333 ) ); }
highp float rand( const in vec2 uv ) {
	const highp float a = 12.9898, b = 78.233, c = 43758.5453;
	highp float dt = dot( uv.xy, vec2( a,b ) ), sn = mod( dt, PI );
	return fract( sin( sn ) * c );
}
#ifdef HIGH_PRECISION
	float precisionSafeLength( vec3 v ) { return length( v ); }
#else
	float precisionSafeLength( vec3 v ) {
		float maxComponent = max3( abs( v ) );
		return length( v / maxComponent ) * maxComponent;
	}
#endif
struct IncidentLight {
	vec3 color;
	vec3 direction;
	bool visible;
};
struct ReflectedLight {
	vec3 directDiffuse;
	vec3 directSpecular;
	vec3 indirectDiffuse;
	vec3 indirectSpecular;
};
#ifdef USE_ALPHAHASH
	varying vec3 vPosition;
#endif
vec3 transformDirection( in vec3 dir, in mat4 matrix ) {
	return normalize( ( matrix * vec4( dir, 0.0 ) ).xyz );
}
#define inverseTransformDirection transformDirectionByInverseViewMatrix
vec3 transformNormalByInverseViewMatrix( in vec3 normal, in mat4 viewMatrix ) {
	return normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
}
vec3 transformDirectionByInverseViewMatrix( in vec3 dir, in mat4 viewMatrix ) {
	return normalize( ( vec4( dir, 0.0 ) * viewMatrix ).xyz );
}
bool isPerspectiveMatrix( mat4 m ) {
	return m[ 2 ][ 3 ] == - 1.0;
}
vec2 equirectUv( in vec3 dir ) {
	float u = atan( dir.z, dir.x ) * RECIPROCAL_PI2 + 0.5;
	float v = asin( clamp( dir.y, - 1.0, 1.0 ) ) * RECIPROCAL_PI + 0.5;
	return vec2( u, v );
}
vec3 BRDF_Lambert( const in vec3 diffuseColor ) {
	return RECIPROCAL_PI * diffuseColor;
}
vec3 F_Schlick( const in vec3 f0, const in float f90, const in float dotVH ) {
	float fresnel = exp2( ( - 5.55473 * dotVH - 6.98316 ) * dotVH );
	return f0 * ( 1.0 - fresnel ) + ( f90 * fresnel );
}
float F_Schlick( const in float f0, const in float f90, const in float dotVH ) {
	float fresnel = exp2( ( - 5.55473 * dotVH - 6.98316 ) * dotVH );
	return f0 * ( 1.0 - fresnel ) + ( f90 * fresnel );
} // validated`,im=`vec3 transformedNormal = objectNormal;
#ifdef USE_TANGENT
	vec3 transformedTangent = objectTangent;
#endif
#ifdef USE_BATCHING
	mat3 bm = mat3( batchingMatrix );
	transformedNormal /= vec3( dot( bm[ 0 ], bm[ 0 ] ), dot( bm[ 1 ], bm[ 1 ] ), dot( bm[ 2 ], bm[ 2 ] ) );
	transformedNormal = bm * transformedNormal;
	#ifdef USE_TANGENT
		transformedTangent = bm * transformedTangent;
	#endif
#endif
#ifdef USE_INSTANCING
	mat3 im = mat3( instanceMatrix );
	transformedNormal /= vec3( dot( im[ 0 ], im[ 0 ] ), dot( im[ 1 ], im[ 1 ] ), dot( im[ 2 ], im[ 2 ] ) );
	transformedNormal = im * transformedNormal;
	#ifdef USE_TANGENT
		transformedTangent = im * transformedTangent;
	#endif
#endif
transformedNormal = normalMatrix * transformedNormal;
#ifdef FLIP_SIDED
	transformedNormal = - transformedNormal;
#endif
#ifdef USE_TANGENT
	transformedTangent = ( modelViewMatrix * vec4( transformedTangent, 0.0 ) ).xyz;
#endif`,rm=`#ifdef USE_DISPLACEMENTMAP
	uniform sampler2D displacementMap;
	uniform float displacementScale;
	uniform float displacementBias;
#endif`,sm=`#ifdef USE_DISPLACEMENTMAP
	transformed += normalize( objectNormal ) * ( texture2D( displacementMap, vDisplacementMapUv ).x * displacementScale + displacementBias );
#endif`,am=`#ifdef USE_EMISSIVEMAP
	vec4 emissiveColor = texture2D( emissiveMap, vEmissiveMapUv );
	#ifdef DECODE_VIDEO_TEXTURE_EMISSIVE
		emissiveColor = sRGBTransferEOTF( emissiveColor );
	#endif
	totalEmissiveRadiance *= emissiveColor.rgb;
#endif`,om=`#ifdef USE_EMISSIVEMAP
	uniform sampler2D emissiveMap;
#endif`,lm="gl_FragColor = linearToOutputTexel( gl_FragColor );",cm=`vec4 LinearTransferOETF( in vec4 value ) {
	return value;
}
vec4 sRGBTransferEOTF( in vec4 value ) {
	return vec4( mix( pow( value.rgb * 0.9478672986 + vec3( 0.0521327014 ), vec3( 2.4 ) ), value.rgb * 0.0773993808, vec3( lessThanEqual( value.rgb, vec3( 0.04045 ) ) ) ), value.a );
}
vec4 sRGBTransferOETF( in vec4 value ) {
	return vec4( mix( pow( value.rgb, vec3( 0.41666 ) ) * 1.055 - vec3( 0.055 ), value.rgb * 12.92, vec3( lessThanEqual( value.rgb, vec3( 0.0031308 ) ) ) ), value.a );
}`,um=`#ifdef USE_ENVMAP
	#ifdef ENV_WORLDPOS
		vec3 cameraToFrag;
		if ( isOrthographic ) {
			cameraToFrag = normalize( vec3( - viewMatrix[ 0 ][ 2 ], - viewMatrix[ 1 ][ 2 ], - viewMatrix[ 2 ][ 2 ] ) );
		} else {
			cameraToFrag = normalize( vWorldPosition - cameraPosition );
		}
		vec3 worldNormal = transformNormalByInverseViewMatrix( normal, viewMatrix );
		#ifdef ENVMAP_MODE_REFLECTION
			vec3 reflectVec = reflect( cameraToFrag, worldNormal );
		#else
			vec3 reflectVec = refract( cameraToFrag, worldNormal, refractionRatio );
		#endif
	#else
		vec3 reflectVec = vReflect;
	#endif
	#ifdef ENVMAP_TYPE_CUBE
		vec4 envColor = textureCube( envMap, envMapRotation * reflectVec );
		#ifdef ENVMAP_BLENDING_MULTIPLY
			outgoingLight = mix( outgoingLight, outgoingLight * envColor.xyz, specularStrength * reflectivity );
		#elif defined( ENVMAP_BLENDING_MIX )
			outgoingLight = mix( outgoingLight, envColor.xyz, specularStrength * reflectivity );
		#elif defined( ENVMAP_BLENDING_ADD )
			outgoingLight += envColor.xyz * specularStrength * reflectivity;
		#endif
	#endif
#endif`,hm=`#ifdef USE_ENVMAP
	uniform float envMapIntensity;
	uniform mat3 envMapRotation;
	uniform samplerCube envMap;
	#ifdef ENVMAP_TYPE_PMREM
		float roughnessToMip( const in float roughness ) {
			float r = clamp( roughness, 0.0, 1.0 );
			return ENVMAP_MAX_LOD * r * ( 2.0 - r );
		}
	#endif
#endif`,dm=`#ifdef USE_ENVMAP
	uniform float reflectivity;
	#if defined( USE_BUMPMAP ) || defined( USE_NORMALMAP ) || defined( PHONG ) || defined( LAMBERT )
		#define ENV_WORLDPOS
	#endif
	#ifdef ENV_WORLDPOS
		varying vec3 vWorldPosition;
		uniform float refractionRatio;
	#else
		varying vec3 vReflect;
	#endif
#endif`,fm=`#ifdef USE_ENVMAP
	#if defined( USE_BUMPMAP ) || defined( USE_NORMALMAP ) || defined( PHONG ) || defined( LAMBERT )
		#define ENV_WORLDPOS
	#endif
	#ifdef ENV_WORLDPOS
		
		varying vec3 vWorldPosition;
	#else
		varying vec3 vReflect;
		uniform float refractionRatio;
	#endif
#endif`,pm=`#ifdef USE_ENVMAP
	#ifdef ENV_WORLDPOS
		vWorldPosition = worldPosition.xyz;
	#else
		vec3 cameraToVertex;
		if ( isOrthographic ) {
			cameraToVertex = normalize( vec3( - viewMatrix[ 0 ][ 2 ], - viewMatrix[ 1 ][ 2 ], - viewMatrix[ 2 ][ 2 ] ) );
		} else {
			cameraToVertex = normalize( worldPosition.xyz - cameraPosition );
		}
		vec3 worldNormal = transformNormalByInverseViewMatrix( transformedNormal, viewMatrix );
		#ifdef ENVMAP_MODE_REFLECTION
			vReflect = reflect( cameraToVertex, worldNormal );
		#else
			vReflect = refract( cameraToVertex, worldNormal, refractionRatio );
		#endif
	#endif
#endif`,mm=`#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
#endif`,gm=`#ifdef USE_FOG
	varying float vFogDepth;
#endif`,xm=`#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`,vm=`#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif`,_m=`#ifdef USE_GRADIENTMAP
	uniform sampler2D gradientMap;
#endif
vec3 getGradientIrradiance( vec3 normal, vec3 lightDirection ) {
	float dotNL = dot( normal, lightDirection );
	vec2 coord = vec2( dotNL * 0.5 + 0.5, 0.0 );
	#ifdef USE_GRADIENTMAP
		return vec3( texture2D( gradientMap, coord ).r );
	#else
		vec2 fw = fwidth( coord ) * 0.5;
		return mix( vec3( 0.7 ), vec3( 1.0 ), smoothstep( 0.7 - fw.x, 0.7 + fw.x, coord.x ) );
	#endif
}`,ym=`#ifdef USE_LIGHTMAP
	uniform sampler2D lightMap;
	uniform float lightMapIntensity;
#endif`,Mm=`LambertMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.specularStrength = specularStrength;`,Sm=`varying vec3 vViewPosition;
struct LambertMaterial {
	vec3 diffuseColor;
	float specularStrength;
};
void RE_Direct_Lambert( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
	float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	vec3 irradiance = dotNL * directLight.color;
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
void RE_IndirectDiffuse_Lambert( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
#define RE_Direct				RE_Direct_Lambert
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Lambert`,bm=`uniform bool receiveShadow;
uniform vec3 ambientLightColor;
#if defined( USE_LIGHT_PROBES )
	uniform vec3 lightProbe[ 9 ];
#endif
vec3 shGetIrradianceAt( in vec3 normal, in vec3 shCoefficients[ 9 ] ) {
	float x = normal.x, y = normal.y, z = normal.z;
	vec3 result = shCoefficients[ 0 ] * 0.886227;
	result += shCoefficients[ 1 ] * 2.0 * 0.511664 * y;
	result += shCoefficients[ 2 ] * 2.0 * 0.511664 * z;
	result += shCoefficients[ 3 ] * 2.0 * 0.511664 * x;
	result += shCoefficients[ 4 ] * 2.0 * 0.429043 * x * y;
	result += shCoefficients[ 5 ] * 2.0 * 0.429043 * y * z;
	result += shCoefficients[ 6 ] * ( 0.743125 * z * z - 0.247708 );
	result += shCoefficients[ 7 ] * 2.0 * 0.429043 * x * z;
	result += shCoefficients[ 8 ] * 0.429043 * ( x * x - y * y );
	return result;
}
vec3 getLightProbeIrradiance( const in vec3 lightProbe[ 9 ], const in vec3 normal ) {
	vec3 worldNormal = transformNormalByInverseViewMatrix( normal, viewMatrix );
	vec3 irradiance = shGetIrradianceAt( worldNormal, lightProbe );
	return irradiance;
}
vec3 getAmbientLightIrradiance( const in vec3 ambientLightColor ) {
	vec3 irradiance = ambientLightColor;
	return irradiance;
}
float getDistanceAttenuation( const in float lightDistance, const in float cutoffDistance, const in float decayExponent ) {
	float distanceFalloff = 1.0 / max( pow( lightDistance, decayExponent ), 0.01 );
	if ( cutoffDistance > 0.0 ) {
		distanceFalloff *= pow2( saturate( 1.0 - pow4( lightDistance / cutoffDistance ) ) );
	}
	return distanceFalloff;
}
float getSpotAttenuation( const in float coneCosine, const in float penumbraCosine, const in float angleCosine ) {
	return smoothstep( coneCosine, penumbraCosine, angleCosine );
}
#if NUM_SUN_LIGHTS > 0
	struct SunLight {
		vec3 direction;
		vec3 color;
	};
	uniform SunLight sunLights[ NUM_SUN_LIGHTS ];
	void getSunLightInfo( const in SunLight sunLight, out IncidentLight light ) {
		light.color = sunLight.color;
		light.direction = sunLight.direction;
		light.visible = true;
	}
#endif
#if NUM_DIR_LIGHTS > 0
	struct DirectionalLight {
		vec3 direction;
		vec3 color;
	};
	uniform DirectionalLight directionalLights[ NUM_DIR_LIGHTS ];
	void getDirectionalLightInfo( const in DirectionalLight directionalLight, out IncidentLight light ) {
		light.color = directionalLight.color;
		light.direction = directionalLight.direction;
		light.visible = true;
	}
#endif
#if NUM_POINT_LIGHTS > 0
	struct PointLight {
		vec3 position;
		vec3 color;
		float distance;
		float decay;
	};
	uniform PointLight pointLights[ NUM_POINT_LIGHTS ];
	void getPointLightInfo( const in PointLight pointLight, const in vec3 geometryPosition, out IncidentLight light ) {
		vec3 lVector = pointLight.position - geometryPosition;
		light.direction = normalize( lVector );
		float lightDistance = length( lVector );
		light.color = pointLight.color;
		light.color *= getDistanceAttenuation( lightDistance, pointLight.distance, pointLight.decay );
		light.visible = ( light.color != vec3( 0.0 ) );
	}
#endif
#if NUM_SPOT_LIGHTS > 0
	struct SpotLight {
		vec3 position;
		vec3 direction;
		vec3 color;
		float distance;
		float decay;
		float coneCos;
		float penumbraCos;
	};
	uniform SpotLight spotLights[ NUM_SPOT_LIGHTS ];
	void getSpotLightInfo( const in SpotLight spotLight, const in vec3 geometryPosition, out IncidentLight light ) {
		vec3 lVector = spotLight.position - geometryPosition;
		light.direction = normalize( lVector );
		float angleCos = dot( light.direction, spotLight.direction );
		float spotAttenuation = getSpotAttenuation( spotLight.coneCos, spotLight.penumbraCos, angleCos );
		if ( spotAttenuation > 0.0 ) {
			float lightDistance = length( lVector );
			light.color = spotLight.color * spotAttenuation;
			light.color *= getDistanceAttenuation( lightDistance, spotLight.distance, spotLight.decay );
			light.visible = ( light.color != vec3( 0.0 ) );
		} else {
			light.color = vec3( 0.0 );
			light.visible = false;
		}
	}
#endif
#if NUM_RECT_AREA_LIGHTS > 0
	struct RectAreaLight {
		vec3 color;
		vec3 position;
		vec3 halfWidth;
		vec3 halfHeight;
	};
	uniform sampler2D ltc_1;	uniform sampler2D ltc_2;
	uniform RectAreaLight rectAreaLights[ NUM_RECT_AREA_LIGHTS ];
#endif
#if NUM_HEMI_LIGHTS > 0
	struct HemisphereLight {
		vec3 direction;
		vec3 skyColor;
		vec3 groundColor;
	};
	uniform HemisphereLight hemisphereLights[ NUM_HEMI_LIGHTS ];
	vec3 getHemisphereLightIrradiance( const in HemisphereLight hemiLight, const in vec3 normal ) {
		float dotNL = dot( normal, hemiLight.direction );
		float hemiDiffuseWeight = 0.5 * dotNL + 0.5;
		vec3 irradiance = mix( hemiLight.groundColor, hemiLight.skyColor, hemiDiffuseWeight );
		return irradiance;
	}
#endif
#include <lightprobes_pars_fragment>`,wm=`#ifdef USE_ENVMAP
	vec3 getIBLIrradiance( const in vec3 normal ) {
		#ifdef ENVMAP_TYPE_PMREM
			vec3 worldNormal = transformNormalByInverseViewMatrix( normal, viewMatrix );
			vec4 envMapColor = textureLod( envMap, envMapRotation * worldNormal, ENVMAP_MAX_LOD );
			return PI * envMapColor.rgb * envMapIntensity;
		#else
			return vec3( 0.0 );
		#endif
	}
	vec3 getIBLRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness ) {
		#ifdef ENVMAP_TYPE_PMREM
			vec3 reflectVec = reflect( - viewDir, normal );
			reflectVec = normalize( mix( reflectVec, normal, pow4( roughness ) ) );
			reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );
			vec4 envMapColor = textureLod( envMap, envMapRotation * reflectVec, roughnessToMip( roughness ) );
			return envMapColor.rgb * envMapIntensity;
		#else
			return vec3( 0.0 );
		#endif
	}
	#ifdef USE_RETROREFLECTION
		vec3 getIBLRetroRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness ) {
			#ifdef ENVMAP_TYPE_PMREM
				vec3 retroVec = normalize( mix( viewDir, normal, pow4( roughness ) ) );
				retroVec = transformDirectionByInverseViewMatrix( retroVec, viewMatrix );
				vec4 envMapColor = textureLod( envMap, envMapRotation * retroVec, roughnessToMip( roughness ) );
				return envMapColor.rgb * envMapIntensity;
			#else
				return vec3( 0.0 );
			#endif
		}
	#endif
	#ifdef USE_ANISOTROPY
		vec3 getIBLAnisotropyRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness, const in vec3 bitangent, const in float anisotropy ) {
			#ifdef ENVMAP_TYPE_PMREM
				vec3 bentNormal = cross( bitangent, viewDir );
				bentNormal = normalize( cross( bentNormal, bitangent ) );
				bentNormal = normalize( mix( bentNormal, normal, pow2( pow2( 1.0 - anisotropy * ( 1.0 - roughness ) ) ) ) );
				return getIBLRadiance( viewDir, bentNormal, roughness );
			#else
				return vec3( 0.0 );
			#endif
		}
		#ifdef USE_RETROREFLECTION
			vec3 getIBLAnisotropyRetroRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness, const in vec3 bitangent, const in float anisotropy ) {
				#ifdef ENVMAP_TYPE_PMREM
					vec3 bentNormal = cross( bitangent, viewDir );
					bentNormal = normalize( cross( bentNormal, bitangent ) );
					bentNormal = normalize( mix( bentNormal, normal, pow2( pow2( 1.0 - anisotropy * ( 1.0 - roughness ) ) ) ) );
					return getIBLRetroRadiance( viewDir, bentNormal, roughness );
				#else
					return vec3( 0.0 );
				#endif
			}
		#endif
	#endif
#endif`,Tm=`ToonMaterial material;
material.diffuseColor = diffuseColor.rgb;`,Am=`varying vec3 vViewPosition;
struct ToonMaterial {
	vec3 diffuseColor;
};
void RE_Direct_Toon( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
	vec3 irradiance = getGradientIrradiance( geometryNormal, directLight.direction ) * directLight.color;
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
void RE_IndirectDiffuse_Toon( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
#define RE_Direct				RE_Direct_Toon
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Toon`,Em=`BlinnPhongMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.specularColor = specular;
material.specularShininess = shininess;
material.specularStrength = specularStrength;`,Rm=`varying vec3 vViewPosition;
struct BlinnPhongMaterial {
	vec3 diffuseColor;
	vec3 specularColor;
	float specularShininess;
	float specularStrength;
};
void RE_Direct_BlinnPhong( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in BlinnPhongMaterial material, inout ReflectedLight reflectedLight ) {
	float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	vec3 irradiance = dotNL * directLight.color;
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
	reflectedLight.directSpecular += irradiance * BRDF_BlinnPhong( directLight.direction, geometryViewDir, geometryNormal, material.specularColor, material.specularShininess ) * material.specularStrength;
}
void RE_IndirectDiffuse_BlinnPhong( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in BlinnPhongMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
#define RE_Direct				RE_Direct_BlinnPhong
#define RE_IndirectDiffuse		RE_IndirectDiffuse_BlinnPhong`,Cm=`PhysicalMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.diffuseContribution = diffuseColor.rgb * ( 1.0 - metalnessFactor );
material.metalness = metalnessFactor;
vec3 dxy = max( abs( dFdx( nonPerturbedNormal ) ), abs( dFdy( nonPerturbedNormal ) ) );
float geometryRoughness = max( max( dxy.x, dxy.y ), dxy.z );
material.roughness = max( roughnessFactor, 0.045 );
material.roughness += geometryRoughness;
material.roughness = min( material.roughness, 1.0 );
#ifdef USE_DIFFUSE_ROUGHNESS
	float diffuseRoughnessFactor = diffuseRoughness;
	#ifdef USE_DIFFUSE_ROUGHNESSMAP
		diffuseRoughnessFactor *= texture2D( diffuseRoughnessMap, vDiffuseRoughnessMapUv ).r;
	#endif
	material.diffuseRoughness = saturate( diffuseRoughnessFactor );
#endif
#ifdef IOR
	material.ior = ior;
	#ifdef USE_SPECULAR
		float specularIntensityFactor = specularIntensity;
		vec3 specularColorFactor = specularColor;
		#ifdef USE_SPECULAR_COLORMAP
			specularColorFactor *= texture2D( specularColorMap, vSpecularColorMapUv ).rgb;
		#endif
		#ifdef USE_SPECULAR_INTENSITYMAP
			specularIntensityFactor *= texture2D( specularIntensityMap, vSpecularIntensityMapUv ).a;
		#endif
		material.specularF90 = mix( specularIntensityFactor, 1.0, metalnessFactor );
	#else
		float specularIntensityFactor = 1.0;
		vec3 specularColorFactor = vec3( 1.0 );
		material.specularF90 = 1.0;
	#endif
	material.specularColor = min( pow2( ( material.ior - 1.0 ) / ( material.ior + 1.0 ) ) * specularColorFactor, vec3( 1.0 ) ) * specularIntensityFactor;
	material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, metalnessFactor );
#else
	material.specularColor = vec3( 0.04 );
	material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, metalnessFactor );
	material.specularF90 = 1.0;
#endif
#ifdef USE_CLEARCOAT
	material.clearcoat = clearcoat;
	material.clearcoatRoughness = clearcoatRoughness;
	material.clearcoatF0 = vec3( 0.04 );
	material.clearcoatF90 = 1.0;
	#ifdef USE_CLEARCOATMAP
		material.clearcoat *= texture2D( clearcoatMap, vClearcoatMapUv ).x;
	#endif
	#ifdef USE_CLEARCOAT_ROUGHNESSMAP
		material.clearcoatRoughness *= texture2D( clearcoatRoughnessMap, vClearcoatRoughnessMapUv ).y;
	#endif
	material.clearcoat = saturate( material.clearcoat );	material.clearcoatRoughness = max( material.clearcoatRoughness, 0.045 );
	material.clearcoatRoughness += geometryRoughness;
	material.clearcoatRoughness = min( material.clearcoatRoughness, 1.0 );
#endif
#ifdef USE_DISPERSION
	material.dispersion = dispersion;
#endif
#ifdef USE_RETROREFLECTION
	material.retroreflectivity = retroreflectivity;
#endif
#ifdef USE_IRIDESCENCE
	material.iridescence = iridescence;
	material.iridescenceIOR = iridescenceIOR;
	#ifdef USE_IRIDESCENCEMAP
		material.iridescence *= texture2D( iridescenceMap, vIridescenceMapUv ).r;
	#endif
	#ifdef USE_IRIDESCENCE_THICKNESSMAP
		material.iridescenceThickness = (iridescenceThicknessMaximum - iridescenceThicknessMinimum) * texture2D( iridescenceThicknessMap, vIridescenceThicknessMapUv ).g + iridescenceThicknessMinimum;
	#else
		material.iridescenceThickness = iridescenceThicknessMaximum;
	#endif
#endif
#ifdef USE_SHEEN
	material.sheenColor = sheenColor;
	#ifdef USE_SHEEN_COLORMAP
		material.sheenColor *= texture2D( sheenColorMap, vSheenColorMapUv ).rgb;
	#endif
	material.sheenRoughness = clamp( sheenRoughness, 0.0001, 1.0 );
	#ifdef USE_SHEEN_ROUGHNESSMAP
		material.sheenRoughness *= texture2D( sheenRoughnessMap, vSheenRoughnessMapUv ).a;
	#endif
#endif
#ifdef USE_ANISOTROPY
	#ifdef USE_ANISOTROPYMAP
		mat2 anisotropyMat = mat2( anisotropyVector.x, anisotropyVector.y, - anisotropyVector.y, anisotropyVector.x );
		vec3 anisotropyPolar = texture2D( anisotropyMap, vAnisotropyMapUv ).rgb;
		vec2 anisotropyV = anisotropyMat * normalize( 2.0 * anisotropyPolar.rg - vec2( 1.0 ) ) * anisotropyPolar.b;
	#else
		vec2 anisotropyV = anisotropyVector;
	#endif
	material.anisotropy = length( anisotropyV );
	if( material.anisotropy == 0.0 ) {
		anisotropyV = vec2( 1.0, 0.0 );
	} else {
		anisotropyV /= material.anisotropy;
		material.anisotropy = saturate( material.anisotropy );
	}
	material.alphaT = mix( pow2( material.roughness ), 1.0, pow2( material.anisotropy ) );
	material.anisotropyT = tbn[ 0 ] * anisotropyV.x + tbn[ 1 ] * anisotropyV.y;
	material.anisotropyB = tbn[ 1 ] * anisotropyV.x - tbn[ 0 ] * anisotropyV.y;
#endif`,Pm=`uniform sampler2D dfgLUT;
struct PhysicalMaterial {
	vec3 diffuseColor;
	vec3 diffuseContribution;
	vec3 specularColor;
	vec3 specularColorBlended;
	float roughness;
	float metalness;
	float specularF90;
	float dispersion;
	vec2 dfg;
	vec3 multiScatteringCompensation;
	#ifdef USE_DIFFUSE_ROUGHNESS
		float diffuseRoughness;
	#endif
	#ifdef USE_RETROREFLECTION
		float retroreflectivity;
	#endif
	#ifdef USE_CLEARCOAT
		float clearcoat;
		float clearcoatRoughness;
		vec3 clearcoatF0;
		float clearcoatF90;
	#endif
	#ifdef USE_IRIDESCENCE
		float iridescence;
		float iridescenceIOR;
		float iridescenceThickness;
		vec3 iridescenceFresnel;
		vec3 iridescenceF0Dielectric;
		vec3 iridescenceF0Metallic;
	#endif
	#ifdef USE_SHEEN
		vec3 sheenColor;
		float sheenRoughness;
	#endif
	#ifdef IOR
		float ior;
	#endif
	#ifdef USE_TRANSMISSION
		float transmission;
		float transmissionAlpha;
		float thickness;
		float attenuationDistance;
		vec3 attenuationColor;
	#endif
	#ifdef USE_ANISOTROPY
		float anisotropy;
		float alphaT;
		vec3 anisotropyT;
		vec3 anisotropyB;
	#endif
};
vec3 clearcoatSpecularDirect = vec3( 0.0 );
vec3 clearcoatSpecularIndirect = vec3( 0.0 );
vec3 sheenSpecularDirect = vec3( 0.0 );
vec3 sheenSpecularIndirect = vec3(0.0 );
vec3 Schlick_to_F0( const in vec3 f, const in float f90, const in float dotVH ) {
    float x = clamp( 1.0 - dotVH, 0.0, 1.0 );
    float x2 = x * x;
    float x5 = clamp( x * x2 * x2, 0.0, 0.9999 );
    return ( f - vec3( f90 ) * x5 ) / ( 1.0 - x5 );
}
#ifdef USE_DIFFUSE_ROUGHNESS
	const float EON_EPSILON = 1e-7;
	float FON_DirectionalAlbedo( const in float mu, const in float roughness, const in float A ) {
		float muComp = 1.0 - mu;
		float gOverPi = muComp * ( 0.0571085289 + muComp * ( 0.491881867 + muComp * ( - 0.332181442 + muComp * 0.0714429953 ) ) );
		return A * ( 1.0 + roughness * gOverPi );
	}
	vec3 BRDF_EON( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in vec3 diffuseColor, const in float roughness ) {
		vec3 rho = saturate( diffuseColor );
		if ( roughness <= EON_EPSILON ) return BRDF_Lambert( rho );
		float dotNL = saturate( dot( normal, lightDir ) );
		float dotNV = saturate( dot( normal, viewDir ) );
		float s = dot( lightDir, viewDir ) - dotNL * dotNV;
		float sOverT = ( s > 0.0 ) ? s / max( max( dotNL, dotNV ), EON_EPSILON ) : s;
		float A = 1.0 / ( 1.0 + ( 0.5 - 2.0 / ( 3.0 * PI ) ) * roughness );
		vec3 singleScatter = rho * RECIPROCAL_PI * A * ( 1.0 + roughness * sOverT );
		float averageAlbedo = A * ( 1.0 + ( 2.0 / 3.0 - 28.0 / ( 15.0 * PI ) ) * roughness );
		float albedoV = FON_DirectionalAlbedo( dotNV, roughness, A );
		float albedoL = FON_DirectionalAlbedo( dotNL, roughness, A );
		vec3 rhoMultiScatter = rho * rho * averageAlbedo / max( vec3( EON_EPSILON ), vec3( 1.0 ) - rho * ( 1.0 - averageAlbedo ) );
		vec3 multiScatter = rhoMultiScatter * RECIPROCAL_PI
			* max( EON_EPSILON, 1.0 - albedoV )
			* max( EON_EPSILON, 1.0 - albedoL )
			/ max( EON_EPSILON, 1.0 - averageAlbedo );
		return singleScatter + multiScatter;
	}
	vec3 EON_DirectionalAlbedo( const in vec3 diffuseColor, const in float roughness, const in float dotNV ) {
		vec3 rho = saturate( diffuseColor );
		if ( roughness <= EON_EPSILON ) return rho;
		float A = 1.0 / ( 1.0 + ( 0.5 - 2.0 / ( 3.0 * PI ) ) * roughness );
		float directionalAlbedo = FON_DirectionalAlbedo( dotNV, roughness, A );
		float averageAlbedo = A * ( 1.0 + ( 2.0 / 3.0 - 28.0 / ( 15.0 * PI ) ) * roughness );
		vec3 rhoMultiScatter = rho * rho * averageAlbedo / max( vec3( EON_EPSILON ), vec3( 1.0 ) - rho * ( 1.0 - averageAlbedo ) );
		return rho * directionalAlbedo + rhoMultiScatter * ( 1.0 - directionalAlbedo );
	}
#endif
float V_GGX_SmithCorrelated( const in float alpha, const in float dotNL, const in float dotNV ) {
	float a2 = pow2( alpha );
	float gv = dotNL * sqrt( a2 + ( 1.0 - a2 ) * pow2( dotNV ) );
	float gl = dotNV * sqrt( a2 + ( 1.0 - a2 ) * pow2( dotNL ) );
	return 0.5 / max( gv + gl, EPSILON );
}
float D_GGX( const in float alpha, const in float dotNH ) {
	float a2 = pow2( alpha );
	float denom = pow2( dotNH ) * ( a2 - 1.0 ) + 1.0;
	return RECIPROCAL_PI * a2 / pow2( denom );
}
#ifdef USE_ANISOTROPY
	float V_GGX_SmithCorrelated_Anisotropic( const in float alphaT, const in float alphaB, const in float dotTV, const in float dotBV, const in float dotTL, const in float dotBL, const in float dotNV, const in float dotNL ) {
		float gv = dotNL * length( vec3( alphaT * dotTV, alphaB * dotBV, dotNV ) );
		float gl = dotNV * length( vec3( alphaT * dotTL, alphaB * dotBL, dotNL ) );
		return 0.5 / max( gv + gl, EPSILON );
	}
	float D_GGX_Anisotropic( const in float alphaT, const in float alphaB, const in float dotNH, const in float dotTH, const in float dotBH ) {
		float a2 = alphaT * alphaB;
		highp vec3 v = vec3( alphaB * dotTH, alphaT * dotBH, a2 * dotNH );
		highp float v2 = dot( v, v );
		float w2 = a2 / v2;
		return RECIPROCAL_PI * a2 * pow2 ( w2 );
	}
#endif
#ifdef USE_CLEARCOAT
	vec3 BRDF_GGX_Clearcoat( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in PhysicalMaterial material) {
		vec3 f0 = material.clearcoatF0;
		float f90 = material.clearcoatF90;
		float roughness = max( material.clearcoatRoughness, 0.045 );
		float alpha = pow2( roughness );
		vec3 halfDir = normalize( lightDir + viewDir );
		float dotNL = saturate( dot( normal, lightDir ) );
		float dotNV = saturate( dot( normal, viewDir ) );
		float dotNH = saturate( dot( normal, halfDir ) );
		float dotVH = saturate( dot( viewDir, halfDir ) );
		vec3 F = F_Schlick( f0, f90, dotVH );
		float V = V_GGX_SmithCorrelated( alpha, dotNL, dotNV );
		float D = D_GGX( alpha, dotNH );
		return F * ( V * D );
	}
#endif
vec3 BRDF_GGX( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in PhysicalMaterial material ) {
	vec3 f0 = material.specularColorBlended;
	float f90 = material.specularF90;
	float roughness = max( material.roughness, 0.045 );
	float alpha = pow2( roughness );
	vec3 halfDir = normalize( lightDir + viewDir );
	float dotNL = saturate( dot( normal, lightDir ) );
	float dotNV = saturate( dot( normal, viewDir ) );
	float dotNH = saturate( dot( normal, halfDir ) );
	float dotVH = saturate( dot( viewDir, halfDir ) );
	vec3 F = F_Schlick( f0, f90, dotVH );
	#ifdef USE_IRIDESCENCE
		F = mix( F, material.iridescenceFresnel, material.iridescence );
	#endif
	#ifdef USE_ANISOTROPY
		float dotTL = dot( material.anisotropyT, lightDir );
		float dotTV = dot( material.anisotropyT, viewDir );
		float dotTH = dot( material.anisotropyT, halfDir );
		float dotBL = dot( material.anisotropyB, lightDir );
		float dotBV = dot( material.anisotropyB, viewDir );
		float dotBH = dot( material.anisotropyB, halfDir );
		float alphaT = max( material.alphaT, alpha );
		float V = V_GGX_SmithCorrelated_Anisotropic( alphaT, alpha, dotTV, dotBV, dotTL, dotBL, dotNV, dotNL );
		float D = D_GGX_Anisotropic( alphaT, alpha, dotNH, dotTH, dotBH );
	#else
		float V = V_GGX_SmithCorrelated( alpha, dotNL, dotNV );
		float D = D_GGX( alpha, dotNH );
	#endif
	return F * ( V * D );
}
vec2 LTC_Uv( const in vec3 N, const in vec3 V, const in float roughness ) {
	const float LUT_SIZE = 64.0;
	const float LUT_SCALE = ( LUT_SIZE - 1.0 ) / LUT_SIZE;
	const float LUT_BIAS = 0.5 / LUT_SIZE;
	float dotNV = saturate( dot( N, V ) );
	vec2 uv = vec2( roughness, sqrt( 1.0 - dotNV ) );
	uv = uv * LUT_SCALE + LUT_BIAS;
	return uv;
}
float LTC_ClippedSphereFormFactor( const in vec3 f ) {
	float l = length( f );
	return max( ( l * l + f.z ) / ( l + 1.0 ), 0.0 );
}
vec3 LTC_EdgeVectorFormFactor( const in vec3 v1, const in vec3 v2 ) {
	float x = dot( v1, v2 );
	float y = abs( x );
	float a = 0.8543985 + ( 0.4965155 + 0.0145206 * y ) * y;
	float b = 3.4175940 + ( 4.1616724 + y ) * y;
	float v = a / b;
	float theta_sintheta = ( x > 0.0 ) ? v : 0.5 * inversesqrt( max( 1.0 - x * x, 1e-7 ) ) - v;
	return cross( v1, v2 ) * theta_sintheta;
}
vec3 LTC_Evaluate( const in vec3 N, const in vec3 V, const in vec3 P, const in mat3 mInv, const in vec3 rectCoords[ 4 ] ) {
	vec3 v1 = rectCoords[ 1 ] - rectCoords[ 0 ];
	vec3 v2 = rectCoords[ 3 ] - rectCoords[ 0 ];
	vec3 lightNormal = cross( v1, v2 );
	if( dot( lightNormal, P - rectCoords[ 0 ] ) < 0.0 ) return vec3( 0.0 );
	vec3 T1, T2;
	T1 = normalize( V - N * dot( V, N ) );
	T2 = - cross( N, T1 );
	mat3 mat = mInv * transpose( mat3( T1, T2, N ) );
	vec3 coords[ 4 ];
	coords[ 0 ] = mat * ( rectCoords[ 0 ] - P );
	coords[ 1 ] = mat * ( rectCoords[ 1 ] - P );
	coords[ 2 ] = mat * ( rectCoords[ 2 ] - P );
	coords[ 3 ] = mat * ( rectCoords[ 3 ] - P );
	coords[ 0 ] = normalize( coords[ 0 ] );
	coords[ 1 ] = normalize( coords[ 1 ] );
	coords[ 2 ] = normalize( coords[ 2 ] );
	coords[ 3 ] = normalize( coords[ 3 ] );
	vec3 vectorFormFactor = vec3( 0.0 );
	vectorFormFactor += LTC_EdgeVectorFormFactor( coords[ 0 ], coords[ 1 ] );
	vectorFormFactor += LTC_EdgeVectorFormFactor( coords[ 1 ], coords[ 2 ] );
	vectorFormFactor += LTC_EdgeVectorFormFactor( coords[ 2 ], coords[ 3 ] );
	vectorFormFactor += LTC_EdgeVectorFormFactor( coords[ 3 ], coords[ 0 ] );
	float result = LTC_ClippedSphereFormFactor( vectorFormFactor );
	return vec3( result );
}
#if defined( USE_SHEEN )
float D_Charlie( float roughness, float dotNH ) {
	float alpha = pow2( roughness );
	float invAlpha = 1.0 / alpha;
	float cos2h = dotNH * dotNH;
	float sin2h = max( 1.0 - cos2h, 0.0078125 );
	return ( 2.0 + invAlpha ) * pow( sin2h, invAlpha * 0.5 ) / ( 2.0 * PI );
}
float V_Neubelt( float dotNV, float dotNL ) {
	return saturate( 1.0 / ( 4.0 * ( dotNL + dotNV - dotNL * dotNV ) ) );
}
vec3 BRDF_Sheen( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, vec3 sheenColor, const in float sheenRoughness ) {
	vec3 halfDir = normalize( lightDir + viewDir );
	float dotNL = saturate( dot( normal, lightDir ) );
	float dotNV = saturate( dot( normal, viewDir ) );
	float dotNH = saturate( dot( normal, halfDir ) );
	float D = D_Charlie( sheenRoughness, dotNH );
	float V = V_Neubelt( dotNV, dotNL );
	return sheenColor * ( D * V );
}
#endif
float IBLSheenBRDF( const in vec3 normal, const in vec3 viewDir, const in float roughness ) {
	float dotNV = saturate( dot( normal, viewDir ) );
	float r2 = roughness * roughness;
	float rInv = 1.0 / ( roughness + 0.1 );
	float a = -1.9362 + 1.0678 * roughness + 0.4573 * r2 - 0.8469 * rInv;
	float b = -0.6014 + 0.5538 * roughness - 0.4670 * r2 - 0.1255 * rInv;
	float DG = exp( a * dotNV + b );
	return saturate( DG );
}
vec3 EnvironmentBRDF( const in vec3 normal, const in vec3 viewDir, const in vec3 specularColor, const in float specularF90, const in float roughness ) {
	float dotNV = saturate( dot( normal, viewDir ) );
	vec2 fab = texture2D( dfgLUT, vec2( roughness, dotNV ) ).rg;
	return specularColor * fab.x + specularF90 * fab.y;
}
#ifdef USE_IRIDESCENCE
void computeMultiscatteringIridescence( const in vec2 fab, const in vec3 specularColor, const in float specularF90, const in float iridescence, const in vec3 iridescenceF0, inout vec3 singleScatter, inout vec3 multiScatter ) {
#else
void computeMultiscattering( const in vec2 fab, const in vec3 specularColor, const in float specularF90, inout vec3 singleScatter, inout vec3 multiScatter ) {
#endif
	#ifdef USE_IRIDESCENCE
		vec3 Fr = mix( specularColor, iridescenceF0, iridescence );
	#else
		vec3 Fr = specularColor;
	#endif
	vec3 FssEss = Fr * fab.x + specularF90 * fab.y;
	float Ess = fab.x + fab.y;
	float Ems = 1.0 - Ess;
	vec3 Favg = Fr + ( 1.0 - Fr ) * 0.047619;	vec3 Fms = FssEss * Favg / ( 1.0 - Ems * Favg );
	singleScatter += FssEss;
	multiScatter += Fms * Ems;
}
#if NUM_RECT_AREA_LIGHTS > 0
	void RE_Direct_RectArea_Physical( const in RectAreaLight rectAreaLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
		vec3 normal = geometryNormal;
		vec3 viewDir = geometryViewDir;
		vec3 position = geometryPosition;
		vec3 lightPos = rectAreaLight.position;
		vec3 halfWidth = rectAreaLight.halfWidth;
		vec3 halfHeight = rectAreaLight.halfHeight;
		vec3 lightColor = rectAreaLight.color;
		float roughness = material.roughness;
		vec3 rectCoords[ 4 ];
		rectCoords[ 0 ] = lightPos + halfWidth - halfHeight;		rectCoords[ 1 ] = lightPos - halfWidth - halfHeight;
		rectCoords[ 2 ] = lightPos - halfWidth + halfHeight;
		rectCoords[ 3 ] = lightPos + halfWidth + halfHeight;
		vec2 uv = LTC_Uv( normal, viewDir, roughness );
		vec4 t1 = texture2D( ltc_1, uv );
		vec4 t2 = texture2D( ltc_2, uv );
		mat3 mInv = mat3(
			vec3( t1.x, 0, t1.y ),
			vec3(    0, 1,    0 ),
			vec3( t1.z, 0, t1.w )
		);
		vec3 fresnel = ( material.specularColorBlended * t2.x + ( material.specularF90 - material.specularColorBlended ) * t2.y );
		reflectedLight.directSpecular += lightColor * fresnel * LTC_Evaluate( normal, viewDir, position, mInv, rectCoords );
		reflectedLight.directDiffuse += lightColor * material.diffuseContribution * LTC_Evaluate( normal, viewDir, position, mat3( 1.0 ), rectCoords );
		#ifdef USE_CLEARCOAT
			vec3 Ncc = geometryClearcoatNormal;
			vec2 uvClearcoat = LTC_Uv( Ncc, viewDir, material.clearcoatRoughness );
			vec4 t1Clearcoat = texture2D( ltc_1, uvClearcoat );
			vec4 t2Clearcoat = texture2D( ltc_2, uvClearcoat );
			mat3 mInvClearcoat = mat3(
				vec3( t1Clearcoat.x, 0, t1Clearcoat.y ),
				vec3(             0, 1,             0 ),
				vec3( t1Clearcoat.z, 0, t1Clearcoat.w )
			);
			vec3 fresnelClearcoat = material.clearcoatF0 * t2Clearcoat.x + ( material.clearcoatF90 - material.clearcoatF0 ) * t2Clearcoat.y;
			clearcoatSpecularDirect += lightColor * fresnelClearcoat * LTC_Evaluate( Ncc, viewDir, position, mInvClearcoat, rectCoords );
		#endif
	}
#endif
void RE_Direct_Physical( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	vec3 irradiance = dotNL * directLight.color;
	#ifdef USE_CLEARCOAT
		float dotNLcc = saturate( dot( geometryClearcoatNormal, directLight.direction ) );
		vec3 ccIrradiance = dotNLcc * directLight.color;
		clearcoatSpecularDirect += ccIrradiance * BRDF_GGX_Clearcoat( directLight.direction, geometryViewDir, geometryClearcoatNormal, material );
	#endif
	#ifdef USE_SHEEN
 
 		sheenSpecularDirect += irradiance * BRDF_Sheen( directLight.direction, geometryViewDir, geometryNormal, material.sheenColor, material.sheenRoughness );
 
 		float sheenAlbedoV = IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness );
 		float sheenAlbedoL = IBLSheenBRDF( geometryNormal, directLight.direction, material.sheenRoughness );
 
 		float sheenEnergyComp = 1.0 - max3( material.sheenColor ) * max( sheenAlbedoV, sheenAlbedoL );
 
 		irradiance *= sheenEnergyComp;
 
 	#endif
	vec3 specularBRDF = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );
	#ifdef USE_RETROREFLECTION
		vec3 retroViewDir = reflect( - geometryViewDir, geometryNormal );
		vec3 retroSpecularBRDF = BRDF_GGX( directLight.direction, retroViewDir, geometryNormal, material );
		specularBRDF = mix( specularBRDF, retroSpecularBRDF, saturate( material.retroreflectivity ) );
	#endif
	reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation;
	vec3 halfDir = normalize( directLight.direction + geometryViewDir );
	float dotVH = saturate( dot( geometryViewDir, halfDir ) );
	vec3 F = F_Schlick( material.specularColor, material.specularF90, dotVH );
	#ifdef USE_RETROREFLECTION
		vec3 retroHalfDir = normalize( directLight.direction + retroViewDir );
		float dotRetroVH = saturate( dot( retroViewDir, retroHalfDir ) );
		vec3 retroF = F_Schlick( material.specularColor, material.specularF90, dotRetroVH );
		F = mix( F, retroF, saturate( material.retroreflectivity ) );
	#endif
	#ifdef USE_DIFFUSE_ROUGHNESS
		vec3 diffuseBRDF = BRDF_EON( directLight.direction, geometryViewDir, geometryNormal, material.diffuseColor, material.diffuseRoughness ) * ( 1.0 - material.metalness );
	#else
		vec3 diffuseBRDF = BRDF_Lambert( material.diffuseContribution );
	#endif
	reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );
}
void RE_IndirectDiffuse_Physical( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	vec3 singleScattering = vec3( 0.0 );
	vec3 multiScattering = vec3( 0.0 );
	#ifdef USE_IRIDESCENCE
		computeMultiscatteringIridescence( material.dfg, material.specularColor, material.specularF90, material.iridescence, material.iridescenceF0Dielectric, singleScattering, multiScattering );
	#else
		computeMultiscattering( material.dfg, material.specularColor, material.specularF90, singleScattering, multiScattering );
	#endif
	#ifdef USE_DIFFUSE_ROUGHNESS
		float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
		vec3 diffuseAlbedo = EON_DirectionalAlbedo( material.diffuseColor, material.diffuseRoughness, dotNV ) * ( 1.0 - material.metalness );
		vec3 diffuse = irradiance * RECIPROCAL_PI * diffuseAlbedo * ( 1.0 - singleScattering - multiScattering );
	#else
		vec3 diffuse = irradiance * BRDF_Lambert( material.diffuseContribution ) * ( 1.0 - singleScattering - multiScattering );
	#endif
	#ifdef USE_SHEEN
		float sheenAlbedo = IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness );
		sheenSpecularIndirect += irradiance * material.sheenColor * sheenAlbedo * RECIPROCAL_PI;
		float sheenEnergyComp = 1.0 - max3( material.sheenColor ) * sheenAlbedo;
		diffuse *= sheenEnergyComp;
	#endif
	reflectedLight.indirectDiffuse += diffuse;
}
void RE_IndirectSpecular_Physical( const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
	#ifdef USE_CLEARCOAT
		clearcoatSpecularIndirect += clearcoatRadiance * EnvironmentBRDF( geometryClearcoatNormal, geometryViewDir, material.clearcoatF0, material.clearcoatF90, material.clearcoatRoughness );
	#endif
	#ifdef USE_SHEEN
		sheenSpecularIndirect += irradiance * material.sheenColor * IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness ) * RECIPROCAL_PI;
 	#endif
	vec3 singleScatteringDielectric = vec3( 0.0 );
	vec3 multiScatteringDielectric = vec3( 0.0 );
	vec3 singleScatteringMetallic = vec3( 0.0 );
	vec3 multiScatteringMetallic = vec3( 0.0 );
	#ifdef USE_IRIDESCENCE
		computeMultiscatteringIridescence( material.dfg, material.specularColor, material.specularF90, material.iridescence, material.iridescenceF0Dielectric, singleScatteringDielectric, multiScatteringDielectric );
		computeMultiscatteringIridescence( material.dfg, material.diffuseColor, material.specularF90, material.iridescence, material.iridescenceF0Metallic, singleScatteringMetallic, multiScatteringMetallic );
	#else
		computeMultiscattering( material.dfg, material.specularColor, material.specularF90, singleScatteringDielectric, multiScatteringDielectric );
		computeMultiscattering( material.dfg, material.diffuseColor, material.specularF90, singleScatteringMetallic, multiScatteringMetallic );
	#endif
	vec3 singleScattering = mix( singleScatteringDielectric, singleScatteringMetallic, material.metalness );
	vec3 multiScattering = mix( multiScatteringDielectric, multiScatteringMetallic, material.metalness );
	vec3 totalScatteringDielectric = singleScatteringDielectric + multiScatteringDielectric;
	#ifdef USE_DIFFUSE_ROUGHNESS
		float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
		vec3 diffuse = EON_DirectionalAlbedo( material.diffuseColor, material.diffuseRoughness, dotNV ) * ( 1.0 - material.metalness ) * ( 1.0 - totalScatteringDielectric );
	#else
		vec3 diffuse = material.diffuseContribution * ( 1.0 - totalScatteringDielectric );
	#endif
	vec3 cosineWeightedIrradiance = irradiance * RECIPROCAL_PI;
	vec3 indirectSpecular = radiance * singleScattering;
	indirectSpecular += multiScattering * cosineWeightedIrradiance;
	vec3 indirectDiffuse = diffuse * cosineWeightedIrradiance;
	#ifdef USE_SHEEN
		float sheenAlbedo = IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness );
		float sheenEnergyComp = 1.0 - max3( material.sheenColor ) * sheenAlbedo;
		indirectSpecular *= sheenEnergyComp;
		indirectDiffuse *= sheenEnergyComp;
	#endif
	reflectedLight.indirectSpecular += indirectSpecular;
	reflectedLight.indirectDiffuse += indirectDiffuse;
}
#define RE_Direct				RE_Direct_Physical
#define RE_Direct_RectArea		RE_Direct_RectArea_Physical
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Physical
#define RE_IndirectSpecular		RE_IndirectSpecular_Physical
float computeSpecularOcclusion( const in float dotNV, const in float ambientOcclusion, const in float roughness ) {
	return saturate( pow( dotNV + ambientOcclusion, exp2( - 16.0 * roughness - 1.0 ) ) - 1.0 + ambientOcclusion );
}`,Im=`
vec3 geometryPosition = - vViewPosition;
vec3 geometryNormal = normal;
vec3 geometryViewDir = ( isOrthographic ) ? vec3( 0, 0, 1 ) : normalize( vViewPosition );
vec3 geometryClearcoatNormal = vec3( 0.0 );
#ifdef USE_CLEARCOAT
	geometryClearcoatNormal = clearcoatNormal;
#endif
#ifdef USE_IRIDESCENCE
	float dotNVi = saturate( dot( normal, geometryViewDir ) );
	if ( material.iridescenceThickness == 0.0 ) {
		material.iridescence = 0.0;
	} else {
		material.iridescence = saturate( material.iridescence );
	}
	if ( material.iridescence > 0.0 ) {
		vec3 iridescenceFresnelDielectric = evalIridescence( 1.0, material.iridescenceIOR, dotNVi, material.iridescenceThickness, material.specularColor );
		vec3 iridescenceFresnelMetallic = evalIridescence( 1.0, material.iridescenceIOR, dotNVi, material.iridescenceThickness, material.diffuseColor );
		material.iridescenceFresnel = mix( iridescenceFresnelDielectric, iridescenceFresnelMetallic, material.metalness );
		material.iridescenceF0Dielectric = Schlick_to_F0( iridescenceFresnelDielectric, 1.0, dotNVi );
		material.iridescenceF0Metallic = Schlick_to_F0( iridescenceFresnelMetallic, 1.0, dotNVi );
	}
#endif
#ifdef STANDARD
	float dotNVms = saturate( dot( geometryNormal, geometryViewDir ) );
	material.dfg = texture2D( dfgLUT, vec2( material.roughness, dotNVms ) ).rg;
	#if ( NUM_SUN_LIGHTS > 0 || NUM_DIR_LIGHTS > 0 || NUM_POINT_LIGHTS > 0 || NUM_SPOT_LIGHTS > 0 )
		float EssMs = material.dfg.x + material.dfg.y;
		material.multiScatteringCompensation = 1.0 + material.specularColorBlended * ( 1.0 / EssMs - 1.0 );
	#endif
#endif
IncidentLight directLight;
#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )
	PointLight pointLight;
	#if defined( USE_SHADOWMAP ) && NUM_POINT_LIGHT_SHADOWS > 0
	PointLightShadow pointLightShadow;
	#endif
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
		pointLight = pointLights[ i ];
		getPointLightInfo( pointLight, geometryPosition, directLight );
		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_POINT_LIGHT_SHADOWS ) && ( defined( SHADOWMAP_TYPE_PCF ) || defined( SHADOWMAP_TYPE_BASIC ) )
		pointLightShadow = pointLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getPointShadow( pointShadowMap[ i ], pointLightShadow.shadowMapSize, pointLightShadow.shadowIntensity, pointLightShadow.shadowBias, pointLightShadow.shadowRadius, vPointShadowCoord[ i ], pointLightShadow.shadowCameraNear, pointLightShadow.shadowCameraFar ) : 1.0;
		#endif
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )
	SpotLight spotLight;
	vec4 spotColor;
	vec3 spotLightCoord;
	bool inSpotLightMap;
	#if defined( USE_SHADOWMAP ) && NUM_SPOT_LIGHT_SHADOWS > 0
	SpotLightShadow spotLightShadow;
	#endif
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) {
		spotLight = spotLights[ i ];
		getSpotLightInfo( spotLight, geometryPosition, directLight );
		#if ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS )
		#define SPOT_LIGHT_MAP_INDEX UNROLLED_LOOP_INDEX
		#elif ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS )
		#define SPOT_LIGHT_MAP_INDEX NUM_SPOT_LIGHT_MAPS
		#else
		#define SPOT_LIGHT_MAP_INDEX ( UNROLLED_LOOP_INDEX - NUM_SPOT_LIGHT_SHADOWS + NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS )
		#endif
		#if ( SPOT_LIGHT_MAP_INDEX < NUM_SPOT_LIGHT_MAPS )
			spotLightCoord = vSpotLightCoord[ i ].xyz / vSpotLightCoord[ i ].w;
			inSpotLightMap = all( lessThan( abs( spotLightCoord * 2. - 1. ), vec3( 1.0 ) ) );
			spotColor = texture2D( spotLightMap[ SPOT_LIGHT_MAP_INDEX ], spotLightCoord.xy );
			directLight.color = inSpotLightMap ? directLight.color * spotColor.rgb : directLight.color;
		#endif
		#undef SPOT_LIGHT_MAP_INDEX
		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS )
		spotLightShadow = spotLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowIntensity, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ] ) : 1.0;
		#endif
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if ( NUM_SUN_LIGHTS > 0 ) && defined( RE_Direct )
	SunLight sunLight;
	#if defined( USE_SHADOWMAP ) && NUM_SUN_LIGHT_SHADOWS > 0
	SunLightShadow sunLightShadow;
	#endif
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SUN_LIGHTS; i ++ ) {
		sunLight = sunLights[ i ];
		getSunLightInfo( sunLight, directLight );
		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_SUN_LIGHT_SHADOWS )
		sunLightShadow = sunLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getSunShadow( sunShadowMap[ i ], sunLightShadow, UNROLLED_LOOP_INDEX ) : 1.0;
		#endif
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
	DirectionalLight directionalLight;
	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	DirectionalLightShadow directionalLightShadow;
	#endif
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
		directionalLight = directionalLights[ i ];
		getDirectionalLightInfo( directionalLight, directLight );
		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
		directionalLightShadow = directionalLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
		#endif
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if ( NUM_RECT_AREA_LIGHTS > 0 ) && defined( RE_Direct_RectArea )
	RectAreaLight rectAreaLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_RECT_AREA_LIGHTS; i ++ ) {
		rectAreaLight = rectAreaLights[ i ];
		RE_Direct_RectArea( rectAreaLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if defined( RE_IndirectDiffuse )
	vec3 iblIrradiance = vec3( 0.0 );
	vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );
	#if defined( USE_LIGHT_PROBES )
		irradiance += getLightProbeIrradiance( lightProbe, geometryNormal );
	#endif
	#if ( NUM_HEMI_LIGHTS > 0 )
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_HEMI_LIGHTS; i ++ ) {
			irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );
		}
		#pragma unroll_loop_end
	#endif
	#if NUM_LIGHT_PROBE_GRIDS > 0
		vec3 probeWorldPos = ( ( vec4( geometryPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
		vec3 probeWorldNormal = transformNormalByInverseViewMatrix( geometryNormal, viewMatrix );
		int probeGrid = - 1;
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_LIGHT_PROBE_GRIDS; i ++ ) {
			if ( isInsideLightProbeGrid( probeWorldPos, probeWorldNormal, probesMin[ i ], probesMax[ i ], probesResolution[ i ] ) ) probeGrid = UNROLLED_LOOP_INDEX;
		}
		#pragma unroll_loop_end
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_LIGHT_PROBE_GRIDS; i ++ ) {
			if ( probeGrid == UNROLLED_LOOP_INDEX ) irradiance += getLightProbeGridIrradiance( probesSH[ i ], probesMin[ i ], probesMax[ i ], probesResolution[ i ], probeWorldPos, probeWorldNormal );
		}
		#pragma unroll_loop_end
	#endif
#endif
#if defined( RE_IndirectSpecular )
	vec3 radiance = vec3( 0.0 );
	vec3 clearcoatRadiance = vec3( 0.0 );
#endif`,Lm=`#if defined( RE_IndirectDiffuse )
	#ifdef USE_LIGHTMAP
		vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );
		vec3 lightMapIrradiance = lightMapTexel.rgb * lightMapIntensity;
		irradiance += lightMapIrradiance;
	#endif
	#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
		#if defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG )
			iblIrradiance += getIBLIrradiance( geometryNormal );
		#endif
	#endif
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
	#ifdef USE_ANISOTROPY
		vec3 iblRadiance = getIBLAnisotropyRadiance( geometryViewDir, geometryNormal, material.roughness, material.anisotropyB, material.anisotropy );
	#else
		vec3 iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
	#endif
	#ifdef USE_RETROREFLECTION
		#ifdef USE_ANISOTROPY
			vec3 retroIBLRadiance = getIBLAnisotropyRetroRadiance( geometryViewDir, geometryNormal, material.roughness, material.anisotropyB, material.anisotropy );
		#else
			vec3 retroIBLRadiance = getIBLRetroRadiance( geometryViewDir, geometryNormal, material.roughness );
		#endif
		iblRadiance = mix( iblRadiance, retroIBLRadiance, saturate( material.retroreflectivity ) );
	#endif
	radiance += iblRadiance;
	#ifdef USE_CLEARCOAT
		clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );
	#endif
#endif`,Dm=`#if defined( RE_IndirectDiffuse )
	#if defined( LAMBERT ) || defined( PHONG )
		irradiance += iblIrradiance;
	#endif
	RE_IndirectDiffuse( irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif
#if defined( RE_IndirectSpecular )
	RE_IndirectSpecular( radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif`,Nm=`#if NUM_LIGHT_PROBE_GRIDS > 0
uniform highp sampler3D probesSH[ NUM_LIGHT_PROBE_GRIDS ];
uniform vec3 probesMin[ NUM_LIGHT_PROBE_GRIDS ];
uniform vec3 probesMax[ NUM_LIGHT_PROBE_GRIDS ];
uniform vec3 probesResolution[ NUM_LIGHT_PROBE_GRIDS ];
bool isInsideLightProbeGrid( vec3 worldPos, vec3 worldNormal, vec3 probesMin, vec3 probesMax, vec3 probesResolution ) {
	vec3 spacing = ( probesMax - probesMin ) / probesResolution;
	vec3 samplePos = worldPos + worldNormal * spacing * 0.5;
	vec3 margin = spacing * 0.01;
	return all( greaterThanEqual( samplePos, probesMin - margin ) ) && all( lessThanEqual( samplePos, probesMax + margin ) );
}
vec3 getLightProbeGridIrradiance( highp sampler3D probesSH, vec3 probesMin, vec3 probesMax, vec3 probesResolution, vec3 worldPos, vec3 worldNormal ) {
	vec3 res = probesResolution;
	vec3 gridRange = probesMax - probesMin;
	vec3 probeSpacing = gridRange / res;
	vec3 samplePos = worldPos + worldNormal * probeSpacing * 0.5;
	vec3 uvw = clamp( ( samplePos - probesMin ) / gridRange, 0.5 / res, 1.0 - 0.5 / res );
	float nz          = res.z;
	float paddedSlices = nz + 2.0;
	float atlasDepth  = 7.0 * paddedSlices;
	float uvZBase     = uvw.z * nz + 1.0;
	vec4 s0 = texture( probesSH, vec3( uvw.xy, ( uvZBase                       ) / atlasDepth ) );
	vec4 s1 = texture( probesSH, vec3( uvw.xy, ( uvZBase +       paddedSlices   ) / atlasDepth ) );
	vec4 s2 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 2.0 * paddedSlices   ) / atlasDepth ) );
	vec4 s3 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 3.0 * paddedSlices   ) / atlasDepth ) );
	vec4 s4 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 4.0 * paddedSlices   ) / atlasDepth ) );
	vec4 s5 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 5.0 * paddedSlices   ) / atlasDepth ) );
	vec4 s6 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 6.0 * paddedSlices   ) / atlasDepth ) );
	vec3 c0 = s0.xyz;
	vec3 c1 = vec3( s0.w, s1.xy );
	vec3 c2 = vec3( s1.zw, s2.x );
	vec3 c3 = s2.yzw;
	vec3 c4 = s3.xyz;
	vec3 c5 = vec3( s3.w, s4.xy );
	vec3 c6 = vec3( s4.zw, s5.x );
	vec3 c7 = s5.yzw;
	vec3 c8 = s6.xyz;
	float x = worldNormal.x, y = worldNormal.y, z = worldNormal.z;
	vec3 result = c0 * 0.886227;
	result += c1 * 2.0 * 0.511664 * y;
	result += c2 * 2.0 * 0.511664 * z;
	result += c3 * 2.0 * 0.511664 * x;
	result += c4 * 2.0 * 0.429043 * x * y;
	result += c5 * 2.0 * 0.429043 * y * z;
	result += c6 * ( 0.743125 * z * z - 0.247708 );
	result += c7 * 2.0 * 0.429043 * x * z;
	result += c8 * 0.429043 * ( x * x - y * y );
	return max( result, vec3( 0.0 ) );
}
#endif`,Fm=`#if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
	gl_FragDepth = vIsPerspective == 0.0 ? gl_FragCoord.z : log2( vFragDepth ) * logDepthBufFC * 0.5;
#endif`,Um=`#if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
	uniform float logDepthBufFC;
	varying float vFragDepth;
	varying float vIsPerspective;
#endif`,Om=`#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
	varying float vFragDepth;
	varying float vIsPerspective;
#endif`,Bm=`#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
	vFragDepth = 1.0 + gl_Position.w;
	vIsPerspective = float( isPerspectiveMatrix( projectionMatrix ) );
#endif`,km=`#ifdef USE_MAP
	vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	#ifdef DECODE_VIDEO_TEXTURE
		sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
	#endif
	diffuseColor *= sampledDiffuseColor;
#endif`,zm=`#ifdef USE_MAP
	uniform sampler2D map;
#endif`,Vm=`#if defined( USE_MAP ) || defined( USE_ALPHAMAP )
	#if defined( USE_POINTS_UV )
		vec2 uv = vUv;
	#else
		vec2 uv = ( uvTransform * vec3( gl_PointCoord.x, 1.0 - gl_PointCoord.y, 1 ) ).xy;
	#endif
#endif
#ifdef USE_MAP
	diffuseColor *= texture2D( map, uv );
#endif
#ifdef USE_ALPHAMAP
	diffuseColor.a *= texture2D( alphaMap, uv ).g;
#endif`,Gm=`#if defined( USE_POINTS_UV )
	varying vec2 vUv;
#else
	#if defined( USE_MAP ) || defined( USE_ALPHAMAP )
		uniform mat3 uvTransform;
	#endif
#endif
#ifdef USE_MAP
	uniform sampler2D map;
#endif
#ifdef USE_ALPHAMAP
	uniform sampler2D alphaMap;
#endif`,Hm=`float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
	vec4 texelMetalness = texture2D( metalnessMap, vMetalnessMapUv );
	metalnessFactor *= texelMetalness.b;
#endif`,Wm=`#ifdef USE_METALNESSMAP
	uniform sampler2D metalnessMap;
#endif`,Xm=`#ifdef USE_INSTANCING_MORPH
	float morphTargetInfluences[ MORPHTARGETS_COUNT ];
	float morphTargetBaseInfluence = texelFetch( morphTexture, ivec2( 0, gl_InstanceID ), 0 ).r;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		morphTargetInfluences[i] =  texelFetch( morphTexture, ivec2( i + 1, gl_InstanceID ), 0 ).r;
	}
#endif`,qm=`#if defined( USE_MORPHCOLORS )
	#if defined( USE_COLOR_ALPHA )
		vColor *= morphTargetBaseInfluence;
	#elif defined( USE_COLOR )
		vColor.rgb *= morphTargetBaseInfluence;
	#endif
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		#if defined( USE_COLOR_ALPHA )
			if ( morphTargetInfluences[ i ] != 0.0 ) vColor += getMorph( gl_VertexID, i, 2 ) * morphTargetInfluences[ i ];
		#elif defined( USE_COLOR )
			if ( morphTargetInfluences[ i ] != 0.0 ) vColor.rgb += getMorph( gl_VertexID, i, 2 ).rgb * morphTargetInfluences[ i ];
		#endif
	}
#endif`,Ym=`#ifdef USE_MORPHNORMALS
	objectNormal *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		if ( morphTargetInfluences[ i ] != 0.0 ) objectNormal += getMorph( gl_VertexID, i, 1 ).xyz * morphTargetInfluences[ i ];
	}
#endif`,Zm=`#ifdef USE_MORPHTARGETS
	#ifndef USE_INSTANCING_MORPH
		uniform float morphTargetBaseInfluence;
		uniform float morphTargetInfluences[ MORPHTARGETS_COUNT ];
	#endif
	uniform sampler2DArray morphTargetsTexture;
	uniform ivec2 morphTargetsTextureSize;
	vec4 getMorph( const in int vertexIndex, const in int morphTargetIndex, const in int offset ) {
		int texelIndex = vertexIndex * MORPHTARGETS_TEXTURE_STRIDE + offset;
		int y = texelIndex / morphTargetsTextureSize.x;
		int x = texelIndex - y * morphTargetsTextureSize.x;
		ivec3 morphUV = ivec3( x, y, morphTargetIndex );
		return texelFetch( morphTargetsTexture, morphUV, 0 );
	}
#endif`,Jm=`#ifdef USE_MORPHTARGETS
	transformed *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		if ( morphTargetInfluences[ i ] != 0.0 ) transformed += getMorph( gl_VertexID, i, 0 ).xyz * morphTargetInfluences[ i ];
	}
#endif`,Km=`float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;
#ifdef FLAT_SHADED
	vec3 fdx = dFdx( vViewPosition );
	vec3 fdy = dFdy( vViewPosition );
	vec3 normal = normalize( cross( fdx, fdy ) );
#else
	vec3 normal = normalize( vNormal );
	#ifdef DOUBLE_SIDED
		normal *= faceDirection;
	#endif
#endif
#if defined( USE_NORMALMAP_TANGENTSPACE ) || defined( USE_CLEARCOAT_NORMALMAP ) || defined( USE_ANISOTROPY )
	#ifdef USE_TANGENT
		mat3 tbn = mat3( normalize( vTangent ), normalize( vBitangent ), normal );
	#else
		mat3 tbn = getTangentFrame( - vViewPosition, normal,
		#if defined( USE_NORMALMAP )
			vNormalMapUv
		#elif defined( USE_CLEARCOAT_NORMALMAP )
			vClearcoatNormalMapUv
		#else
			vUv
		#endif
		);
	#endif
	#ifdef DOUBLE_SIDED
		tbn[0] *= faceDirection;
		tbn[1] *= faceDirection;
	#endif
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	#ifdef USE_TANGENT
		mat3 tbn2 = mat3( normalize( vTangent ), normalize( vBitangent ), normal );
	#else
		mat3 tbn2 = getTangentFrame( - vViewPosition, normal, vClearcoatNormalMapUv );
	#endif
	#ifdef DOUBLE_SIDED
		tbn2[0] *= faceDirection;
		tbn2[1] *= faceDirection;
	#endif
#endif
vec3 nonPerturbedNormal = normal;`,$m=`#ifdef USE_NORMALMAP_OBJECTSPACE
	normal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
	#ifdef FLIP_SIDED
		normal = - normal;
	#endif
	#ifdef DOUBLE_SIDED
		normal = normal * faceDirection;
	#endif
	normal = normalize( normalMatrix * normal );
#elif defined( USE_NORMALMAP_TANGENTSPACE )
	vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
	#if defined( USE_PACKED_NORMALMAP )
		mapN = vec3( mapN.xy, sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) ) );
	#endif
	mapN.xy *= normalScale;
	normal = normalize( tbn * mapN );
#elif defined( USE_BUMPMAP )
	normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
#endif`,Qm=`#ifndef FLAT_SHADED
	varying vec3 vNormal;
	#ifdef USE_TANGENT
		varying vec3 vTangent;
		varying vec3 vBitangent;
	#endif
#endif`,jm=`#ifndef FLAT_SHADED
	varying vec3 vNormal;
	#ifdef USE_TANGENT
		varying vec3 vTangent;
		varying vec3 vBitangent;
	#endif
#endif`,e0=`#ifndef FLAT_SHADED
	vNormal = normalize( transformedNormal );
	#ifdef USE_TANGENT
		vTangent = normalize( transformedTangent );
		vBitangent = normalize( cross( vNormal, vTangent ) * tangent.w );
		#ifdef FLIP_SIDED
			vBitangent = - vBitangent;
		#endif
	#endif
#endif`,t0=`#ifdef USE_NORMALMAP
	uniform sampler2D normalMap;
	uniform vec2 normalScale;
#endif
#ifdef USE_NORMALMAP_OBJECTSPACE
	uniform mat3 normalMatrix;
#endif
#if ! defined ( USE_TANGENT ) && ( defined ( USE_NORMALMAP_TANGENTSPACE ) || defined ( USE_CLEARCOAT_NORMALMAP ) || defined( USE_ANISOTROPY ) )
	mat3 getTangentFrame( vec3 eye_pos, vec3 surf_norm, vec2 uv ) {
		vec3 q0 = dFdx( eye_pos.xyz );
		vec3 q1 = dFdy( eye_pos.xyz );
		vec2 st0 = dFdx( uv.st );
		vec2 st1 = dFdy( uv.st );
		vec3 N = surf_norm;
		vec3 q1perp = cross( q1, N );
		vec3 q0perp = cross( N, q0 );
		vec3 T = q1perp * st0.x + q0perp * st1.x;
		vec3 B = q1perp * st0.y + q0perp * st1.y;
		float det = max( dot( T, T ), dot( B, B ) );
		float scale = ( det == 0.0 ) ? 0.0 : inversesqrt( det );
		return mat3( T * scale, B * scale, N );
	}
#endif`,n0=`#ifdef USE_CLEARCOAT
	vec3 clearcoatNormal = nonPerturbedNormal;
#endif`,i0=`#ifdef USE_CLEARCOAT_NORMALMAP
	vec3 clearcoatMapN = texture2D( clearcoatNormalMap, vClearcoatNormalMapUv ).xyz * 2.0 - 1.0;
	clearcoatMapN.xy *= clearcoatNormalScale;
	clearcoatNormal = normalize( tbn2 * clearcoatMapN );
#endif`,r0=`#ifdef USE_CLEARCOATMAP
	uniform sampler2D clearcoatMap;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	uniform sampler2D clearcoatNormalMap;
	uniform vec2 clearcoatNormalScale;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	uniform sampler2D clearcoatRoughnessMap;
#endif`,s0=`#ifdef USE_IRIDESCENCEMAP
	uniform sampler2D iridescenceMap;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	uniform sampler2D iridescenceThicknessMap;
#endif`,a0=`#ifdef OPAQUE
diffuseColor.a = 1.0;
#endif
#ifdef USE_TRANSMISSION
diffuseColor.a *= material.transmissionAlpha;
#endif
gl_FragColor = vec4( outgoingLight, diffuseColor.a );`,o0=`vec3 packNormalToRGB( const in vec3 normal ) {
	return normalize( normal ) * 0.5 + 0.5;
}
vec3 unpackRGBToNormal( const in vec3 rgb ) {
	return 2.0 * rgb.xyz - 1.0;
}
const float PackUpscale = 256. / 255.;const float UnpackDownscale = 255. / 256.;const float ShiftRight8 = 1. / 256.;
const float Inv255 = 1. / 255.;
const vec4 PackFactors = vec4( 1.0, 256.0, 256.0 * 256.0, 256.0 * 256.0 * 256.0 );
const vec2 UnpackFactors2 = vec2( UnpackDownscale, 1.0 / PackFactors.g );
const vec3 UnpackFactors3 = vec3( UnpackDownscale / PackFactors.rg, 1.0 / PackFactors.b );
const vec4 UnpackFactors4 = vec4( UnpackDownscale / PackFactors.rgb, 1.0 / PackFactors.a );
vec4 packDepthToRGBA( const in float v ) {
	if( v <= 0.0 )
		return vec4( 0., 0., 0., 0. );
	if( v >= 1.0 )
		return vec4( 1., 1., 1., 1. );
	float vuf;
	float af = modf( v * PackFactors.a, vuf );
	float bf = modf( vuf * ShiftRight8, vuf );
	float gf = modf( vuf * ShiftRight8, vuf );
	return vec4( vuf * Inv255, gf * PackUpscale, bf * PackUpscale, af );
}
vec3 packDepthToRGB( const in float v ) {
	if( v <= 0.0 )
		return vec3( 0., 0., 0. );
	if( v >= 1.0 )
		return vec3( 1., 1., 1. );
	float vuf;
	float bf = modf( v * PackFactors.b, vuf );
	float gf = modf( vuf * ShiftRight8, vuf );
	return vec3( vuf * Inv255, gf * PackUpscale, bf );
}
vec2 packDepthToRG( const in float v ) {
	if( v <= 0.0 )
		return vec2( 0., 0. );
	if( v >= 1.0 )
		return vec2( 1., 1. );
	float vuf;
	float gf = modf( v * 256., vuf );
	return vec2( vuf * Inv255, gf );
}
float unpackRGBAToDepth( const in vec4 v ) {
	return dot( v, UnpackFactors4 );
}
float unpackRGBToDepth( const in vec3 v ) {
	return dot( v, UnpackFactors3 );
}
float unpackRGToDepth( const in vec2 v ) {
	return v.r * UnpackFactors2.r + v.g * UnpackFactors2.g;
}
vec4 pack2HalfToRGBA( const in vec2 v ) {
	vec4 r = vec4( v.x, fract( v.x * 255.0 ), v.y, fract( v.y * 255.0 ) );
	return vec4( r.x - r.y / 255.0, r.y, r.z - r.w / 255.0, r.w );
}
vec2 unpackRGBATo2Half( const in vec4 v ) {
	return vec2( v.x + ( v.y / 255.0 ), v.z + ( v.w / 255.0 ) );
}
float viewZToOrthographicDepth( const in float viewZ, const in float near, const in float far ) {
	return ( viewZ + near ) / ( near - far );
}
float orthographicDepthToViewZ( const in float depth, const in float near, const in float far ) {
	#ifdef USE_REVERSED_DEPTH_BUFFER
	
		return depth * ( far - near ) - far;
	#else
		return depth * ( near - far ) - near;
	#endif
}
float viewZToPerspectiveDepth( const in float viewZ, const in float near, const in float far ) {
	return ( ( near + viewZ ) * far ) / ( ( far - near ) * viewZ );
}
float perspectiveDepthToViewZ( const in float depth, const in float near, const in float far ) {
	
	#ifdef USE_REVERSED_DEPTH_BUFFER
		return ( near * far ) / ( ( near - far ) * depth - near );
	#else
		return ( near * far ) / ( ( far - near ) * depth - far );
	#endif
}`,l0=`#ifdef PREMULTIPLIED_ALPHA
	gl_FragColor.rgb *= gl_FragColor.a;
#endif`,c0=`vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
	mvPosition = batchingMatrix * mvPosition;
#endif
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`,u0=`#ifdef DITHERING
	gl_FragColor.rgb = dithering( gl_FragColor.rgb );
#endif`,h0=`#ifdef DITHERING
	vec3 dithering( vec3 color ) {
		float grid_position = rand( gl_FragCoord.xy );
		vec3 dither_shift_RGB = vec3( 0.25 / 255.0, -0.25 / 255.0, 0.25 / 255.0 );
		dither_shift_RGB = mix( 2.0 * dither_shift_RGB, -2.0 * dither_shift_RGB, grid_position );
		return color + dither_shift_RGB;
	}
#endif`,d0=`float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
	vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );
	roughnessFactor *= texelRoughness.g;
#endif`,f0=`#ifdef USE_ROUGHNESSMAP
	uniform sampler2D roughnessMap;
#endif`,p0=`#if NUM_SPOT_LIGHT_COORDS > 0
	varying vec4 vSpotLightCoord[ NUM_SPOT_LIGHT_COORDS ];
#endif
#if NUM_SPOT_LIGHT_MAPS > 0
	uniform sampler2D spotLightMap[ NUM_SPOT_LIGHT_MAPS ];
#endif
#ifdef USE_SHADOWMAP
	#if NUM_SUN_LIGHT_SHADOWS > 0
		#define SUN_LIGHT_CASCADES 2
		#if defined( SHADOWMAP_TYPE_PCF )
			uniform sampler2DShadow sunShadowMap[ NUM_SUN_LIGHT_SHADOWS ];
		#else
			uniform sampler2D sunShadowMap[ NUM_SUN_LIGHT_SHADOWS ];
		#endif
		uniform mat4 sunShadowMatrix[ NUM_SUN_LIGHT_SHADOWS * SUN_LIGHT_CASCADES ];
		uniform vec4 sunShadowCascade[ NUM_SUN_LIGHT_SHADOWS * SUN_LIGHT_CASCADES ];
		varying vec4 vSunShadowWorldPosition;
		varying vec3 vSunShadowWorldNormal;
		struct SunLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform SunLightShadow sunLightShadows[ NUM_SUN_LIGHT_SHADOWS ];
	#endif
	#if NUM_DIR_LIGHT_SHADOWS > 0
		#if defined( SHADOWMAP_TYPE_PCF )
			uniform sampler2DShadow directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
		#else
			uniform sampler2D directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
		#endif
		varying vec4 vDirectionalShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];
		struct DirectionalLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform DirectionalLightShadow directionalLightShadows[ NUM_DIR_LIGHT_SHADOWS ];
	#endif
	#if NUM_SPOT_LIGHT_SHADOWS > 0
		#if defined( SHADOWMAP_TYPE_PCF )
			uniform sampler2DShadow spotShadowMap[ NUM_SPOT_LIGHT_SHADOWS ];
		#else
			uniform sampler2D spotShadowMap[ NUM_SPOT_LIGHT_SHADOWS ];
		#endif
		struct SpotLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform SpotLightShadow spotLightShadows[ NUM_SPOT_LIGHT_SHADOWS ];
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0
		#if defined( SHADOWMAP_TYPE_PCF )
			uniform samplerCubeShadow pointShadowMap[ NUM_POINT_LIGHT_SHADOWS ];
		#elif defined( SHADOWMAP_TYPE_BASIC )
			uniform samplerCube pointShadowMap[ NUM_POINT_LIGHT_SHADOWS ];
		#endif
		varying vec4 vPointShadowCoord[ NUM_POINT_LIGHT_SHADOWS ];
		struct PointLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
			float shadowCameraNear;
			float shadowCameraFar;
		};
		uniform PointLightShadow pointLightShadows[ NUM_POINT_LIGHT_SHADOWS ];
	#endif
	#if defined( SHADOWMAP_TYPE_PCF )
		float interleavedGradientNoise( vec2 position ) {
			return fract( 52.9829189 * fract( dot( position, vec2( 0.06711056, 0.00583715 ) ) ) );
		}
		vec2 vogelDiskSample( int sampleIndex, int samplesCount, float phi ) {
			const float goldenAngle = 2.399963229728653;
			float r = sqrt( ( float( sampleIndex ) + 0.5 ) / float( samplesCount ) );
			float theta = float( sampleIndex ) * goldenAngle + phi;
			return vec2( cos( theta ), sin( theta ) ) * r;
		}
	#endif
	#if defined( SHADOWMAP_TYPE_PCF )
		float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
			float shadow = 1.0;
			shadowCoord.xyz /= shadowCoord.w;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				shadowCoord.z -= shadowBias;
			#else
				shadowCoord.z += shadowBias;
			#endif
			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			bool frustumTest = inFrustum && shadowCoord.z <= 1.0;
			if ( frustumTest ) {
				vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
				vec2 radius = shadowRadius * texelSize;
				float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
				shadow = (
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 0, 5, phi ) * radius, shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 1, 5, phi ) * radius, shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 2, 5, phi ) * radius, shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 3, 5, phi ) * radius, shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 4, 5, phi ) * radius, shadowCoord.z ) )
				) * 0.2;
			}
			return mix( 1.0, shadow, shadowIntensity );
		}
	#elif defined( SHADOWMAP_TYPE_VSM )
		float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
			float shadow = 1.0;
			shadowCoord.xyz /= shadowCoord.w;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				shadowCoord.z -= shadowBias;
			#else
				shadowCoord.z += shadowBias;
			#endif
			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			bool frustumTest = inFrustum && shadowCoord.z <= 1.0;
			if ( frustumTest ) {
				vec2 distribution = texture2D( shadowMap, shadowCoord.xy ).rg;
				float mean = distribution.x;
				float variance = distribution.y * distribution.y;
				#ifdef USE_REVERSED_DEPTH_BUFFER
					float hard_shadow = step( mean, shadowCoord.z );
				#else
					float hard_shadow = step( shadowCoord.z, mean );
				#endif
				
				if ( hard_shadow == 1.0 ) {
					shadow = 1.0;
				} else {
					variance = max( variance, 0.0000001 );
					float d = shadowCoord.z - mean;
					float p_max = variance / ( variance + d * d );
					p_max = clamp( ( p_max - 0.3 ) / 0.65, 0.0, 1.0 );
					shadow = max( hard_shadow, p_max );
				}
			}
			return mix( 1.0, shadow, shadowIntensity );
		}
	#else
		float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
			float shadow = 1.0;
			shadowCoord.xyz /= shadowCoord.w;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				shadowCoord.z -= shadowBias;
			#else
				shadowCoord.z += shadowBias;
			#endif
			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			bool frustumTest = inFrustum && shadowCoord.z <= 1.0;
			if ( frustumTest ) {
				float depth = texture2D( shadowMap, shadowCoord.xy ).r;
				#ifdef USE_REVERSED_DEPTH_BUFFER
					shadow = step( depth, shadowCoord.z );
				#else
					shadow = step( shadowCoord.z, depth );
				#endif
			}
			return mix( 1.0, shadow, shadowIntensity );
		}
	#endif
	#if NUM_SUN_LIGHT_SHADOWS > 0
		float getSunShadow(
			#if defined( SHADOWMAP_TYPE_PCF )
				sampler2DShadow shadowMap,
			#else
				sampler2D shadowMap,
			#endif
			SunLightShadow sunLightShadow,
			int shadowIndex
		) {
			vec4 shadowWorldPosition = vec4( vSunShadowWorldPosition.xyz + vSunShadowWorldNormal * sunLightShadow.shadowNormalBias, 1.0 );
			float viewDepth = vSunShadowWorldPosition.w;
			int cascadeOffset = shadowIndex * SUN_LIGHT_CASCADES;
			float shadow = 1.0;
			for ( int i = SUN_LIGHT_CASCADES - 1; i >= 0; i -- ) {
				vec4 cascade = sunShadowCascade[ cascadeOffset + i ];
				if ( viewDepth >= cascade.x && viewDepth < cascade.y ) {
					float cascadeShadow = getShadow(
						shadowMap,
						sunLightShadow.shadowMapSize,
						sunLightShadow.shadowIntensity,
						sunLightShadow.shadowBias,
						sunLightShadow.shadowRadius,
						sunShadowMatrix[ cascadeOffset + i ] * shadowWorldPosition
					);
					shadow = mix( cascadeShadow, shadow, smoothstep( cascade.z, cascade.y, viewDepth ) );
				}
			}
			return shadow;
		}
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0
	#if defined( SHADOWMAP_TYPE_PCF )
	float getPointShadow( samplerCubeShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord, float shadowCameraNear, float shadowCameraFar ) {
		float shadow = 1.0;
		vec3 lightToPosition = shadowCoord.xyz;
		vec3 bd3D = normalize( lightToPosition );
		vec3 absVec = abs( lightToPosition );
		float viewSpaceZ = max( max( absVec.x, absVec.y ), absVec.z );
		if ( viewSpaceZ - shadowCameraFar <= 0.0 && viewSpaceZ - shadowCameraNear >= 0.0 ) {
			float lightDistance = length( lightToPosition );
			float depthRange = shadowCameraFar - shadowCameraNear;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				float depthA = - shadowCameraNear / depthRange - shadowBias;
				float depthB = shadowCameraNear * shadowCameraFar / ( depthRange * lightDistance );
			#else
				float depthA = shadowCameraFar / depthRange + shadowBias;
				float depthB = - shadowCameraNear * shadowCameraFar / ( depthRange * lightDistance );
			#endif
			float texelSize = shadowRadius / shadowMapSize.x;
			vec3 absDir = abs( bd3D );
			vec3 tangent = absDir.x > absDir.z ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 );
			tangent = normalize( cross( bd3D, tangent ) );
			vec3 bitangent = cross( bd3D, tangent );
			float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
			shadow = 0.0;
			for ( int i = 0; i < 5; i ++ ) {
				vec2 offset = vogelDiskSample( i, 5, phi );
				vec3 direction = bd3D + ( tangent * offset.x + bitangent * offset.y ) * texelSize;
				vec3 absDirection = abs( direction );
				float dp = depthA + depthB / max( max( absDirection.x, absDirection.y ), absDirection.z );
				shadow += texture( shadowMap, vec4( direction, dp ) );
			}
			shadow *= 0.2;
		}
		return mix( 1.0, shadow, shadowIntensity );
	}
	#elif defined( SHADOWMAP_TYPE_BASIC )
	float getPointShadow( samplerCube shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord, float shadowCameraNear, float shadowCameraFar ) {
		float shadow = 1.0;
		vec3 lightToPosition = shadowCoord.xyz;
		vec3 absVec = abs( lightToPosition );
		float viewSpaceZ = max( max( absVec.x, absVec.y ), absVec.z );
		if ( viewSpaceZ - shadowCameraFar <= 0.0 && viewSpaceZ - shadowCameraNear >= 0.0 ) {
			float dp = ( shadowCameraFar * ( viewSpaceZ - shadowCameraNear ) ) / ( viewSpaceZ * ( shadowCameraFar - shadowCameraNear ) );
			dp += shadowBias;
			vec3 bd3D = normalize( lightToPosition );
			float depth = textureCube( shadowMap, bd3D ).r;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				depth = 1.0 - depth;
			#endif
			shadow = step( dp, depth );
		}
		return mix( 1.0, shadow, shadowIntensity );
	}
	#endif
	#endif
#endif`,m0=`#if NUM_SPOT_LIGHT_COORDS > 0
	uniform mat4 spotLightMatrix[ NUM_SPOT_LIGHT_COORDS ];
	varying vec4 vSpotLightCoord[ NUM_SPOT_LIGHT_COORDS ];
#endif
#ifdef USE_SHADOWMAP
	#if NUM_SUN_LIGHT_SHADOWS > 0
		varying vec4 vSunShadowWorldPosition;
		varying vec3 vSunShadowWorldNormal;
	#endif
	#if NUM_DIR_LIGHT_SHADOWS > 0
		uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
		varying vec4 vDirectionalShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];
		struct DirectionalLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform DirectionalLightShadow directionalLightShadows[ NUM_DIR_LIGHT_SHADOWS ];
	#endif
	#if NUM_SPOT_LIGHT_SHADOWS > 0
		struct SpotLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform SpotLightShadow spotLightShadows[ NUM_SPOT_LIGHT_SHADOWS ];
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0
		uniform mat4 pointShadowMatrix[ NUM_POINT_LIGHT_SHADOWS ];
		varying vec4 vPointShadowCoord[ NUM_POINT_LIGHT_SHADOWS ];
		struct PointLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
			float shadowCameraNear;
			float shadowCameraFar;
		};
		uniform PointLightShadow pointLightShadows[ NUM_POINT_LIGHT_SHADOWS ];
	#endif
#endif`,g0=`#if ( defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS > 0 || NUM_SUN_LIGHT_SHADOWS > 0 || NUM_POINT_LIGHT_SHADOWS > 0 ) ) || ( NUM_SPOT_LIGHT_COORDS > 0 )
	#ifdef HAS_NORMAL
		vec3 shadowWorldNormal = transformNormalByInverseViewMatrix( transformedNormal, viewMatrix );
	#else
		vec3 shadowWorldNormal = vec3( 0.0 );
	#endif
	vec4 shadowWorldPosition;
#endif
#if defined( USE_SHADOWMAP )
	#if NUM_SUN_LIGHT_SHADOWS > 0
		vSunShadowWorldPosition = vec4( worldPosition.xyz, - mvPosition.z );
		vSunShadowWorldNormal = shadowWorldNormal;
	#endif
	#if NUM_DIR_LIGHT_SHADOWS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
			shadowWorldPosition = worldPosition + vec4( shadowWorldNormal * directionalLightShadows[ i ].shadowNormalBias, 0 );
			vDirectionalShadowCoord[ i ] = directionalShadowMatrix[ i ] * shadowWorldPosition;
		}
		#pragma unroll_loop_end
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_POINT_LIGHT_SHADOWS; i ++ ) {
			shadowWorldPosition = worldPosition + vec4( shadowWorldNormal * pointLightShadows[ i ].shadowNormalBias, 0 );
			vPointShadowCoord[ i ] = pointShadowMatrix[ i ] * shadowWorldPosition;
		}
		#pragma unroll_loop_end
	#endif
#endif
#if NUM_SPOT_LIGHT_COORDS > 0
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SPOT_LIGHT_COORDS; i ++ ) {
		shadowWorldPosition = worldPosition;
		#if ( defined( USE_SHADOWMAP ) && UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS )
			shadowWorldPosition.xyz += shadowWorldNormal * spotLightShadows[ i ].shadowNormalBias;
		#endif
		vSpotLightCoord[ i ] = spotLightMatrix[ i ] * shadowWorldPosition;
	}
	#pragma unroll_loop_end
#endif`,x0=`float getShadowMask() {
	float shadow = 1.0;
	#ifdef USE_SHADOWMAP
	#if NUM_SUN_LIGHT_SHADOWS > 0
	SunLightShadow sunLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SUN_LIGHT_SHADOWS; i ++ ) {
		sunLight = sunLightShadows[ i ];
		shadow *= receiveShadow ? getSunShadow( sunShadowMap[ i ], sunLight, UNROLLED_LOOP_INDEX ) : 1.0;
	}
	#pragma unroll_loop_end
	#endif
	#if NUM_DIR_LIGHT_SHADOWS > 0
	DirectionalLightShadow directionalLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
		directionalLight = directionalLightShadows[ i ];
		shadow *= receiveShadow ? getShadow( directionalShadowMap[ i ], directionalLight.shadowMapSize, directionalLight.shadowIntensity, directionalLight.shadowBias, directionalLight.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
	}
	#pragma unroll_loop_end
	#endif
	#if NUM_SPOT_LIGHT_SHADOWS > 0
	SpotLightShadow spotLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SPOT_LIGHT_SHADOWS; i ++ ) {
		spotLight = spotLightShadows[ i ];
		shadow *= receiveShadow ? getShadow( spotShadowMap[ i ], spotLight.shadowMapSize, spotLight.shadowIntensity, spotLight.shadowBias, spotLight.shadowRadius, vSpotLightCoord[ i ] ) : 1.0;
	}
	#pragma unroll_loop_end
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0 && ( defined( SHADOWMAP_TYPE_PCF ) || defined( SHADOWMAP_TYPE_BASIC ) )
	PointLightShadow pointLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_POINT_LIGHT_SHADOWS; i ++ ) {
		pointLight = pointLightShadows[ i ];
		shadow *= receiveShadow ? getPointShadow( pointShadowMap[ i ], pointLight.shadowMapSize, pointLight.shadowIntensity, pointLight.shadowBias, pointLight.shadowRadius, vPointShadowCoord[ i ], pointLight.shadowCameraNear, pointLight.shadowCameraFar ) : 1.0;
	}
	#pragma unroll_loop_end
	#endif
	#endif
	return shadow;
}`,v0=`#ifdef USE_SKINNING
	mat4 boneMatX = getBoneMatrix( skinIndex.x );
	mat4 boneMatY = getBoneMatrix( skinIndex.y );
	mat4 boneMatZ = getBoneMatrix( skinIndex.z );
	mat4 boneMatW = getBoneMatrix( skinIndex.w );
#endif`,_0=`#ifdef USE_SKINNING
	uniform mat4 bindMatrix;
	uniform mat4 bindMatrixInverse;
	uniform highp sampler2D boneTexture;
	mat4 getBoneMatrix( const in float i ) {
		int size = textureSize( boneTexture, 0 ).x;
		int j = int( i ) * 4;
		int x = j % size;
		int y = j / size;
		vec4 v1 = texelFetch( boneTexture, ivec2( x, y ), 0 );
		vec4 v2 = texelFetch( boneTexture, ivec2( x + 1, y ), 0 );
		vec4 v3 = texelFetch( boneTexture, ivec2( x + 2, y ), 0 );
		vec4 v4 = texelFetch( boneTexture, ivec2( x + 3, y ), 0 );
		return mat4( v1, v2, v3, v4 );
	}
#endif`,y0=`#ifdef USE_SKINNING
	vec4 skinVertex = bindMatrix * vec4( transformed, 1.0 );
	vec4 skinned = vec4( 0.0 );
	skinned += boneMatX * skinVertex * skinWeight.x;
	skinned += boneMatY * skinVertex * skinWeight.y;
	skinned += boneMatZ * skinVertex * skinWeight.z;
	skinned += boneMatW * skinVertex * skinWeight.w;
	transformed = ( bindMatrixInverse * skinned ).xyz;
#endif`,M0=`#ifdef USE_SKINNING
	mat4 skinMatrix = mat4( 0.0 );
	skinMatrix += skinWeight.x * boneMatX;
	skinMatrix += skinWeight.y * boneMatY;
	skinMatrix += skinWeight.z * boneMatZ;
	skinMatrix += skinWeight.w * boneMatW;
	skinMatrix = bindMatrixInverse * skinMatrix * bindMatrix;
	objectNormal = vec4( skinMatrix * vec4( objectNormal, 0.0 ) ).xyz;
	#ifdef USE_TANGENT
		objectTangent = vec4( skinMatrix * vec4( objectTangent, 0.0 ) ).xyz;
	#endif
#endif`,S0=`float specularStrength;
#ifdef USE_SPECULARMAP
	vec4 texelSpecular = texture2D( specularMap, vSpecularMapUv );
	specularStrength = texelSpecular.r;
#else
	specularStrength = 1.0;
#endif`,b0=`#ifdef USE_SPECULARMAP
	uniform sampler2D specularMap;
#endif`,w0=`#if defined( TONE_MAPPING )
	gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
#endif`,T0=`#ifndef saturate
#define saturate( a ) clamp( a, 0.0, 1.0 )
#endif
uniform float toneMappingExposure;
vec3 LinearToneMapping( vec3 color ) {
	return saturate( toneMappingExposure * color );
}
vec3 ReinhardToneMapping( vec3 color ) {
	color *= toneMappingExposure;
	return saturate( color / ( vec3( 1.0 ) + color ) );
}
vec3 CineonToneMapping( vec3 color ) {
	color *= toneMappingExposure;
	color = max( vec3( 0.0 ), color - 0.004 );
	return pow( ( color * ( 6.2 * color + 0.5 ) ) / ( color * ( 6.2 * color + 1.7 ) + 0.06 ), vec3( 2.2 ) );
}
vec3 RRTAndODTFit( vec3 v ) {
	vec3 a = v * ( v + 0.0245786 ) - 0.000090537;
	vec3 b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081;
	return a / b;
}
vec3 ACESFilmicToneMapping( vec3 color ) {
	const mat3 ACESInputMat = mat3(
		vec3( 0.59719, 0.07600, 0.02840 ),		vec3( 0.35458, 0.90834, 0.13383 ),
		vec3( 0.04823, 0.01566, 0.83777 )
	);
	const mat3 ACESOutputMat = mat3(
		vec3(  1.60475, -0.10208, -0.00327 ),		vec3( -0.53108,  1.10813, -0.07276 ),
		vec3( -0.07367, -0.00605,  1.07602 )
	);
	color *= toneMappingExposure / 0.6;
	color = ACESInputMat * color;
	color = RRTAndODTFit( color );
	color = ACESOutputMat * color;
	return saturate( color );
}
const mat3 LINEAR_REC2020_TO_LINEAR_SRGB = mat3(
	vec3( 1.6605, - 0.1246, - 0.0182 ),
	vec3( - 0.5876, 1.1329, - 0.1006 ),
	vec3( - 0.0728, - 0.0083, 1.1187 )
);
const mat3 LINEAR_SRGB_TO_LINEAR_REC2020 = mat3(
	vec3( 0.6274, 0.0691, 0.0164 ),
	vec3( 0.3293, 0.9195, 0.0880 ),
	vec3( 0.0433, 0.0113, 0.8956 )
);
vec3 agxDefaultContrastApprox( vec3 x ) {
	vec3 x2 = x * x;
	vec3 x4 = x2 * x2;
	return + 15.5 * x4 * x2
		- 40.14 * x4 * x
		+ 31.96 * x4
		- 6.868 * x2 * x
		+ 0.4298 * x2
		+ 0.1191 * x
		- 0.00232;
}
vec3 AgXToneMapping( vec3 color ) {
	const mat3 AgXInsetMatrix = mat3(
		vec3( 0.856627153315983, 0.137318972929847, 0.11189821299995 ),
		vec3( 0.0951212405381588, 0.761241990602591, 0.0767994186031903 ),
		vec3( 0.0482516061458583, 0.101439036467562, 0.811302368396859 )
	);
	const mat3 AgXOutsetMatrix = mat3(
		vec3( 1.1271005818144368, - 0.1413297634984383, - 0.14132976349843826 ),
		vec3( - 0.11060664309660323, 1.157823702216272, - 0.11060664309660294 ),
		vec3( - 0.016493938717834573, - 0.016493938717834257, 1.2519364065950405 )
	);
	const float AgxMinEv = - 12.47393;	const float AgxMaxEv = 4.026069;
	color *= toneMappingExposure;
	color = LINEAR_SRGB_TO_LINEAR_REC2020 * color;
	color = AgXInsetMatrix * color;
	color = max( color, 1e-10 );	color = log2( color );
	color = ( color - AgxMinEv ) / ( AgxMaxEv - AgxMinEv );
	color = clamp( color, 0.0, 1.0 );
	color = agxDefaultContrastApprox( color );
	color = AgXOutsetMatrix * color;
	color = pow( max( vec3( 0.0 ), color ), vec3( 2.2 ) );
	color = LINEAR_REC2020_TO_LINEAR_SRGB * color;
	color = clamp( color, 0.0, 1.0 );
	return color;
}
vec3 NeutralToneMapping( vec3 color ) {
	const float StartCompression = 0.8 - 0.04;
	const float Desaturation = 0.15;
	color *= toneMappingExposure;
	float x = min( color.r, min( color.g, color.b ) );
	float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
	color -= offset;
	float peak = max( color.r, max( color.g, color.b ) );
	if ( peak < StartCompression ) return color;
	float d = 1. - StartCompression;
	float newPeak = 1. - d * d / ( peak + d - StartCompression );
	color *= newPeak / peak;
	float g = 1. - 1. / ( Desaturation * ( peak - newPeak ) + 1. );
	return mix( color, vec3( newPeak ), g );
}
vec3 CustomToneMapping( vec3 color ) { return color; }`,A0=`#ifdef USE_TRANSMISSION
	material.transmission = transmission;
	material.transmissionAlpha = 1.0;
	material.thickness = thickness;
	material.attenuationDistance = attenuationDistance;
	material.attenuationColor = attenuationColor;
	#ifdef USE_TRANSMISSIONMAP
		material.transmission *= texture2D( transmissionMap, vTransmissionMapUv ).r;
	#endif
	#ifdef USE_THICKNESSMAP
		material.thickness *= texture2D( thicknessMap, vThicknessMapUv ).g;
	#endif
	vec3 pos = vWorldPosition;
	vec3 v = normalize( cameraPosition - pos );
	vec3 n = transformNormalByInverseViewMatrix( normal, viewMatrix );
	vec4 transmitted = getIBLVolumeRefraction(
		n, v, material.roughness, material.diffuseContribution, material.specularColorBlended, material.specularF90,
		pos, modelMatrix, viewMatrix, projectionMatrix, material.dispersion, material.ior, material.thickness,
		material.attenuationColor, material.attenuationDistance );
	material.transmissionAlpha = mix( material.transmissionAlpha, transmitted.a, material.transmission );
	totalDiffuse = mix( totalDiffuse, transmitted.rgb, material.transmission );
#endif`,E0=`#ifdef USE_TRANSMISSION
	uniform float transmission;
	uniform float thickness;
	uniform float attenuationDistance;
	uniform vec3 attenuationColor;
	#ifdef USE_TRANSMISSIONMAP
		uniform sampler2D transmissionMap;
	#endif
	#ifdef USE_THICKNESSMAP
		uniform sampler2D thicknessMap;
	#endif
	uniform vec2 transmissionSamplerSize;
	uniform sampler2D transmissionSamplerMap;
	uniform mat4 modelMatrix;
	uniform mat4 projectionMatrix;
	varying vec3 vWorldPosition;
	float w0( float a ) {
		return ( 1.0 / 6.0 ) * ( a * ( a * ( - a + 3.0 ) - 3.0 ) + 1.0 );
	}
	float w1( float a ) {
		return ( 1.0 / 6.0 ) * ( a *  a * ( 3.0 * a - 6.0 ) + 4.0 );
	}
	float w2( float a ){
		return ( 1.0 / 6.0 ) * ( a * ( a * ( - 3.0 * a + 3.0 ) + 3.0 ) + 1.0 );
	}
	float w3( float a ) {
		return ( 1.0 / 6.0 ) * ( a * a * a );
	}
	float g0( float a ) {
		return w0( a ) + w1( a );
	}
	float g1( float a ) {
		return w2( a ) + w3( a );
	}
	float h0( float a ) {
		return - 1.0 + w1( a ) / ( w0( a ) + w1( a ) );
	}
	float h1( float a ) {
		return 1.0 + w3( a ) / ( w2( a ) + w3( a ) );
	}
	vec4 bicubic( sampler2D tex, vec2 uv, vec4 texelSize, float lod ) {
		uv = uv * texelSize.zw + 0.5;
		vec2 iuv = floor( uv );
		vec2 fuv = fract( uv );
		float g0x = g0( fuv.x );
		float g1x = g1( fuv.x );
		float h0x = h0( fuv.x );
		float h1x = h1( fuv.x );
		float h0y = h0( fuv.y );
		float h1y = h1( fuv.y );
		vec2 p0 = ( vec2( iuv.x + h0x, iuv.y + h0y ) - 0.5 ) * texelSize.xy;
		vec2 p1 = ( vec2( iuv.x + h1x, iuv.y + h0y ) - 0.5 ) * texelSize.xy;
		vec2 p2 = ( vec2( iuv.x + h0x, iuv.y + h1y ) - 0.5 ) * texelSize.xy;
		vec2 p3 = ( vec2( iuv.x + h1x, iuv.y + h1y ) - 0.5 ) * texelSize.xy;
		return g0( fuv.y ) * ( g0x * textureLod( tex, p0, lod ) + g1x * textureLod( tex, p1, lod ) ) +
			g1( fuv.y ) * ( g0x * textureLod( tex, p2, lod ) + g1x * textureLod( tex, p3, lod ) );
	}
	vec4 textureBicubic( sampler2D sampler, vec2 uv, float lod ) {
		vec2 fLodSize = vec2( textureSize( sampler, int( lod ) ) );
		vec2 cLodSize = vec2( textureSize( sampler, int( lod + 1.0 ) ) );
		vec2 fLodSizeInv = 1.0 / fLodSize;
		vec2 cLodSizeInv = 1.0 / cLodSize;
		vec4 fSample = bicubic( sampler, uv, vec4( fLodSizeInv, fLodSize ), floor( lod ) );
		vec4 cSample = bicubic( sampler, uv, vec4( cLodSizeInv, cLodSize ), ceil( lod ) );
		return mix( fSample, cSample, fract( lod ) );
	}
	vec3 getVolumeTransmissionRay( const in vec3 n, const in vec3 v, const in float thickness, const in float ior, const in mat4 modelMatrix ) {
		vec3 refractionVector = refract( - v, normalize( n ), 1.0 / ior );
		vec3 modelScale;
		modelScale.x = length( vec3( modelMatrix[ 0 ].xyz ) );
		modelScale.y = length( vec3( modelMatrix[ 1 ].xyz ) );
		modelScale.z = length( vec3( modelMatrix[ 2 ].xyz ) );
		return normalize( refractionVector ) * thickness * modelScale;
	}
	float applyIorToRoughness( const in float roughness, const in float ior ) {
		return roughness * clamp( ior * 2.0 - 2.0, 0.0, 1.0 );
	}
	vec4 getTransmissionSample( const in vec2 fragCoord, const in float roughness, const in float ior ) {
		float lod = log2( transmissionSamplerSize.x ) * applyIorToRoughness( roughness, ior );
		return textureBicubic( transmissionSamplerMap, fragCoord.xy, lod );
	}
	vec3 volumeAttenuation( const in float transmissionDistance, const in vec3 attenuationColor, const in float attenuationDistance ) {
		if ( isinf( attenuationDistance ) ) {
			return vec3( 1.0 );
		} else {
			vec3 attenuationCoefficient = -log( attenuationColor ) / attenuationDistance;
			vec3 transmittance = exp( - attenuationCoefficient * transmissionDistance );			return transmittance;
		}
	}
	vec4 getIBLVolumeRefraction( const in vec3 n, const in vec3 v, const in float roughness, const in vec3 diffuseColor,
		const in vec3 specularColor, const in float specularF90, const in vec3 position, const in mat4 modelMatrix,
		const in mat4 viewMatrix, const in mat4 projMatrix, const in float dispersion, const in float ior, const in float thickness,
		const in vec3 attenuationColor, const in float attenuationDistance ) {
		vec4 transmittedLight;
		vec3 transmittance;
		#ifdef USE_DISPERSION
			float halfSpread = ( ior - 1.0 ) * 0.025 * dispersion;
			vec3 iors = vec3( ior - halfSpread, ior, ior + halfSpread );
			for ( int i = 0; i < 3; i ++ ) {
				vec3 transmissionRay = getVolumeTransmissionRay( n, v, thickness, iors[ i ], modelMatrix );
				vec3 refractedRayExit = position + transmissionRay;
				vec4 ndcPos = projMatrix * viewMatrix * vec4( refractedRayExit, 1.0 );
				vec2 refractionCoords = ndcPos.xy / ndcPos.w;
				refractionCoords += 1.0;
				refractionCoords /= 2.0;
				vec4 transmissionSample = getTransmissionSample( refractionCoords, roughness, iors[ i ] );
				transmittedLight[ i ] = transmissionSample[ i ];
				transmittedLight.a += transmissionSample.a;
				transmittance[ i ] = diffuseColor[ i ] * volumeAttenuation( length( transmissionRay ), attenuationColor, attenuationDistance )[ i ];
			}
			transmittedLight.a /= 3.0;
		#else
			vec3 transmissionRay = getVolumeTransmissionRay( n, v, thickness, ior, modelMatrix );
			vec3 refractedRayExit = position + transmissionRay;
			vec4 ndcPos = projMatrix * viewMatrix * vec4( refractedRayExit, 1.0 );
			vec2 refractionCoords = ndcPos.xy / ndcPos.w;
			refractionCoords += 1.0;
			refractionCoords /= 2.0;
			transmittedLight = getTransmissionSample( refractionCoords, roughness, ior );
			transmittance = diffuseColor * volumeAttenuation( length( transmissionRay ), attenuationColor, attenuationDistance );
		#endif
		vec3 attenuatedColor = transmittance * transmittedLight.rgb;
		vec3 F = EnvironmentBRDF( n, v, specularColor, specularF90, roughness );
		float transmittanceFactor = ( transmittance.r + transmittance.g + transmittance.b ) / 3.0;
		return vec4( ( 1.0 - F ) * attenuatedColor, 1.0 - ( 1.0 - transmittedLight.a ) * transmittanceFactor );
	}
#endif`,R0=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
	varying vec2 vUv;
#endif
#ifdef USE_MAP
	varying vec2 vMapUv;
#endif
#ifdef USE_ALPHAMAP
	varying vec2 vAlphaMapUv;
#endif
#ifdef USE_LIGHTMAP
	varying vec2 vLightMapUv;
#endif
#ifdef USE_AOMAP
	varying vec2 vAoMapUv;
#endif
#ifdef USE_BUMPMAP
	varying vec2 vBumpMapUv;
#endif
#ifdef USE_NORMALMAP
	varying vec2 vNormalMapUv;
#endif
#ifdef USE_EMISSIVEMAP
	varying vec2 vEmissiveMapUv;
#endif
#ifdef USE_METALNESSMAP
	varying vec2 vMetalnessMapUv;
#endif
#ifdef USE_ROUGHNESSMAP
	varying vec2 vRoughnessMapUv;
#endif
#ifdef USE_DIFFUSE_ROUGHNESSMAP
	varying vec2 vDiffuseRoughnessMapUv;
#endif
#ifdef USE_ANISOTROPYMAP
	varying vec2 vAnisotropyMapUv;
#endif
#ifdef USE_CLEARCOATMAP
	varying vec2 vClearcoatMapUv;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	varying vec2 vClearcoatNormalMapUv;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	varying vec2 vClearcoatRoughnessMapUv;
#endif
#ifdef USE_IRIDESCENCEMAP
	varying vec2 vIridescenceMapUv;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	varying vec2 vIridescenceThicknessMapUv;
#endif
#ifdef USE_SHEEN_COLORMAP
	varying vec2 vSheenColorMapUv;
#endif
#ifdef USE_SHEEN_ROUGHNESSMAP
	varying vec2 vSheenRoughnessMapUv;
#endif
#ifdef USE_SPECULARMAP
	varying vec2 vSpecularMapUv;
#endif
#ifdef USE_SPECULAR_COLORMAP
	varying vec2 vSpecularColorMapUv;
#endif
#ifdef USE_SPECULAR_INTENSITYMAP
	varying vec2 vSpecularIntensityMapUv;
#endif
#ifdef USE_TRANSMISSIONMAP
	uniform mat3 transmissionMapTransform;
	varying vec2 vTransmissionMapUv;
#endif
#ifdef USE_THICKNESSMAP
	uniform mat3 thicknessMapTransform;
	varying vec2 vThicknessMapUv;
#endif`,C0=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
	varying vec2 vUv;
#endif
#ifdef USE_MAP
	uniform mat3 mapTransform;
	varying vec2 vMapUv;
#endif
#ifdef USE_ALPHAMAP
	uniform mat3 alphaMapTransform;
	varying vec2 vAlphaMapUv;
#endif
#ifdef USE_LIGHTMAP
	uniform mat3 lightMapTransform;
	varying vec2 vLightMapUv;
#endif
#ifdef USE_AOMAP
	uniform mat3 aoMapTransform;
	varying vec2 vAoMapUv;
#endif
#ifdef USE_BUMPMAP
	uniform mat3 bumpMapTransform;
	varying vec2 vBumpMapUv;
#endif
#ifdef USE_NORMALMAP
	uniform mat3 normalMapTransform;
	varying vec2 vNormalMapUv;
#endif
#ifdef USE_DISPLACEMENTMAP
	uniform mat3 displacementMapTransform;
	varying vec2 vDisplacementMapUv;
#endif
#ifdef USE_EMISSIVEMAP
	uniform mat3 emissiveMapTransform;
	varying vec2 vEmissiveMapUv;
#endif
#ifdef USE_METALNESSMAP
	uniform mat3 metalnessMapTransform;
	varying vec2 vMetalnessMapUv;
#endif
#ifdef USE_ROUGHNESSMAP
	uniform mat3 roughnessMapTransform;
	varying vec2 vRoughnessMapUv;
#endif
#ifdef USE_DIFFUSE_ROUGHNESSMAP
	uniform mat3 diffuseRoughnessMapTransform;
	varying vec2 vDiffuseRoughnessMapUv;
#endif
#ifdef USE_ANISOTROPYMAP
	uniform mat3 anisotropyMapTransform;
	varying vec2 vAnisotropyMapUv;
#endif
#ifdef USE_CLEARCOATMAP
	uniform mat3 clearcoatMapTransform;
	varying vec2 vClearcoatMapUv;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	uniform mat3 clearcoatNormalMapTransform;
	varying vec2 vClearcoatNormalMapUv;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	uniform mat3 clearcoatRoughnessMapTransform;
	varying vec2 vClearcoatRoughnessMapUv;
#endif
#ifdef USE_SHEEN_COLORMAP
	uniform mat3 sheenColorMapTransform;
	varying vec2 vSheenColorMapUv;
#endif
#ifdef USE_SHEEN_ROUGHNESSMAP
	uniform mat3 sheenRoughnessMapTransform;
	varying vec2 vSheenRoughnessMapUv;
#endif
#ifdef USE_IRIDESCENCEMAP
	uniform mat3 iridescenceMapTransform;
	varying vec2 vIridescenceMapUv;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	uniform mat3 iridescenceThicknessMapTransform;
	varying vec2 vIridescenceThicknessMapUv;
#endif
#ifdef USE_SPECULARMAP
	uniform mat3 specularMapTransform;
	varying vec2 vSpecularMapUv;
#endif
#ifdef USE_SPECULAR_COLORMAP
	uniform mat3 specularColorMapTransform;
	varying vec2 vSpecularColorMapUv;
#endif
#ifdef USE_SPECULAR_INTENSITYMAP
	uniform mat3 specularIntensityMapTransform;
	varying vec2 vSpecularIntensityMapUv;
#endif
#ifdef USE_TRANSMISSIONMAP
	uniform mat3 transmissionMapTransform;
	varying vec2 vTransmissionMapUv;
#endif
#ifdef USE_THICKNESSMAP
	uniform mat3 thicknessMapTransform;
	varying vec2 vThicknessMapUv;
#endif`,P0=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
	vUv = vec3( uv, 1 ).xy;
#endif
#ifdef USE_MAP
	vMapUv = ( mapTransform * vec3( MAP_UV, 1 ) ).xy;
#endif
#ifdef USE_ALPHAMAP
	vAlphaMapUv = ( alphaMapTransform * vec3( ALPHAMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_LIGHTMAP
	vLightMapUv = ( lightMapTransform * vec3( LIGHTMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_AOMAP
	vAoMapUv = ( aoMapTransform * vec3( AOMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_BUMPMAP
	vBumpMapUv = ( bumpMapTransform * vec3( BUMPMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_NORMALMAP
	vNormalMapUv = ( normalMapTransform * vec3( NORMALMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_DISPLACEMENTMAP
	vDisplacementMapUv = ( displacementMapTransform * vec3( DISPLACEMENTMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_EMISSIVEMAP
	vEmissiveMapUv = ( emissiveMapTransform * vec3( EMISSIVEMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_METALNESSMAP
	vMetalnessMapUv = ( metalnessMapTransform * vec3( METALNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_ROUGHNESSMAP
	vRoughnessMapUv = ( roughnessMapTransform * vec3( ROUGHNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_DIFFUSE_ROUGHNESSMAP
	vDiffuseRoughnessMapUv = ( diffuseRoughnessMapTransform * vec3( DIFFUSE_ROUGHNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_ANISOTROPYMAP
	vAnisotropyMapUv = ( anisotropyMapTransform * vec3( ANISOTROPYMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_CLEARCOATMAP
	vClearcoatMapUv = ( clearcoatMapTransform * vec3( CLEARCOATMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	vClearcoatNormalMapUv = ( clearcoatNormalMapTransform * vec3( CLEARCOAT_NORMALMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	vClearcoatRoughnessMapUv = ( clearcoatRoughnessMapTransform * vec3( CLEARCOAT_ROUGHNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_IRIDESCENCEMAP
	vIridescenceMapUv = ( iridescenceMapTransform * vec3( IRIDESCENCEMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	vIridescenceThicknessMapUv = ( iridescenceThicknessMapTransform * vec3( IRIDESCENCE_THICKNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SHEEN_COLORMAP
	vSheenColorMapUv = ( sheenColorMapTransform * vec3( SHEEN_COLORMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SHEEN_ROUGHNESSMAP
	vSheenRoughnessMapUv = ( sheenRoughnessMapTransform * vec3( SHEEN_ROUGHNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SPECULARMAP
	vSpecularMapUv = ( specularMapTransform * vec3( SPECULARMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SPECULAR_COLORMAP
	vSpecularColorMapUv = ( specularColorMapTransform * vec3( SPECULAR_COLORMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SPECULAR_INTENSITYMAP
	vSpecularIntensityMapUv = ( specularIntensityMapTransform * vec3( SPECULAR_INTENSITYMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_TRANSMISSIONMAP
	vTransmissionMapUv = ( transmissionMapTransform * vec3( TRANSMISSIONMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_THICKNESSMAP
	vThicknessMapUv = ( thicknessMapTransform * vec3( THICKNESSMAP_UV, 1 ) ).xy;
#endif`,I0=`#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
	vec4 worldPosition = vec4( transformed, 1.0 );
	#ifdef USE_BATCHING
		worldPosition = batchingMatrix * worldPosition;
	#endif
	#ifdef USE_INSTANCING
		worldPosition = instanceMatrix * worldPosition;
	#endif
	worldPosition = modelMatrix * worldPosition;
#endif`,L0=`varying vec2 vUv;
uniform mat3 uvTransform;
void main() {
	vUv = ( uvTransform * vec3( uv, 1 ) ).xy;
	gl_Position = vec4( position.xy, 1.0, 1.0 );
}`,D0=`uniform sampler2D t2D;
uniform float backgroundIntensity;
varying vec2 vUv;
void main() {
	vec4 texColor = texture2D( t2D, vUv );
	#ifdef DECODE_VIDEO_TEXTURE
		texColor = vec4( mix( pow( texColor.rgb * 0.9478672986 + vec3( 0.0521327014 ), vec3( 2.4 ) ), texColor.rgb * 0.0773993808, vec3( lessThanEqual( texColor.rgb, vec3( 0.04045 ) ) ) ), texColor.w );
	#endif
	texColor.rgb *= backgroundIntensity;
	gl_FragColor = texColor;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,N0=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
	gl_Position.z = gl_Position.w;
}`,F0=`uniform float backgroundBlurriness;
uniform float backgroundIntensity;
uniform mat3 backgroundRotation;
varying vec3 vWorldDirection;
#include <envmap_common_pars_fragment>
void main() {
	#ifdef ENVMAP_TYPE_PMREM
		vec4 texColor = textureLod( envMap, backgroundRotation * vWorldDirection, roughnessToMip( backgroundBlurriness ) );
	#else
		vec4 texColor = textureCube( envMap, backgroundRotation * vWorldDirection );
	#endif
	texColor.rgb *= backgroundIntensity;
	gl_FragColor = texColor;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,U0=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
	gl_Position.z = gl_Position.w;
}`,O0=`uniform samplerCube tCube;
uniform float tFlip;
uniform float opacity;
varying vec3 vWorldDirection;
void main() {
	vec4 texColor = textureCube( tCube, vec3( tFlip * vWorldDirection.x, vWorldDirection.yz ) );
	gl_FragColor = texColor;
	gl_FragColor.a *= opacity;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,B0=`#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
varying vec2 vHighPrecisionZW;
void main() {
	#include <uv_vertex>
	#include <batching_vertex>
	#include <skinbase_vertex>
	#include <morphinstance_vertex>
	#ifdef USE_DISPLACEMENTMAP
		#include <beginnormal_vertex>
		#include <morphnormal_vertex>
		#include <skinnormal_vertex>
	#endif
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vHighPrecisionZW = gl_Position.zw;
}`,k0=`#if DEPTH_PACKING == 3200
	uniform float opacity;
#endif
#include <common>
#include <packing>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
varying vec2 vHighPrecisionZW;
void main() {
	vec4 diffuseColor = vec4( 1.0 );
	#include <clipping_planes_fragment>
	#if DEPTH_PACKING == 3200
		diffuseColor.a = opacity;
	#endif
	#include <map_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <logdepthbuf_fragment>
	#ifdef USE_REVERSED_DEPTH_BUFFER
		float fragCoordZ = vHighPrecisionZW[ 0 ] / vHighPrecisionZW[ 1 ];
	#else
		float fragCoordZ = 0.5 * vHighPrecisionZW[ 0 ] / vHighPrecisionZW[ 1 ] + 0.5;
	#endif
	#if DEPTH_PACKING == 3200
		gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );
	#elif DEPTH_PACKING == 3201
		gl_FragColor = packDepthToRGBA( fragCoordZ );
	#elif DEPTH_PACKING == 3202
		gl_FragColor = vec4( packDepthToRGB( fragCoordZ ), 1.0 );
	#elif DEPTH_PACKING == 3203
		gl_FragColor = vec4( packDepthToRG( fragCoordZ ), 0.0, 1.0 );
	#endif
}`,z0=`#define DISTANCE
varying vec3 vWorldPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <batching_vertex>
	#include <skinbase_vertex>
	#include <morphinstance_vertex>
	#ifdef USE_DISPLACEMENTMAP
		#include <beginnormal_vertex>
		#include <morphnormal_vertex>
		#include <skinnormal_vertex>
	#endif
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <worldpos_vertex>
	#include <clipping_planes_vertex>
	vWorldPosition = worldPosition.xyz;
}`,V0=`#define DISTANCE
uniform vec3 referencePosition;
uniform float nearDistance;
uniform float farDistance;
varying vec3 vWorldPosition;
#include <common>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( 1.0 );
	#include <clipping_planes_fragment>
	#include <map_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	float dist = length( vWorldPosition - referencePosition );
	dist = ( dist - nearDistance ) / ( farDistance - nearDistance );
	dist = saturate( dist );
	gl_FragColor = vec4( dist, 0.0, 0.0, 1.0 );
}`,G0=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
}`,H0=`uniform sampler2D tEquirect;
varying vec3 vWorldDirection;
#include <common>
void main() {
	vec3 direction = normalize( vWorldDirection );
	vec2 sampleUV = equirectUv( direction );
	gl_FragColor = texture2D( tEquirect, sampleUV );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,W0=`uniform float scale;
attribute float lineDistance;
varying float vLineDistance;
#include <common>
#include <uv_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <morphtarget_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	vLineDistance = scale * lineDistance;
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <fog_vertex>
}`,X0=`uniform vec3 diffuse;
uniform float opacity;
uniform float dashSize;
uniform float totalSize;
varying float vLineDistance;
#include <common>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	if ( mod( vLineDistance, totalSize ) > dashSize ) {
		discard;
	}
	vec3 outgoingLight = vec3( 0.0 );
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	outgoingLight = diffuseColor.rgb;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
}`,q0=`#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <envmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#if defined ( USE_ENVMAP ) || defined ( USE_SKINNING )
		#include <beginnormal_vertex>
		#include <morphnormal_vertex>
		#include <skinbase_vertex>
		#include <skinnormal_vertex>
		#include <defaultnormal_vertex>
	#endif
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <worldpos_vertex>
	#include <envmap_vertex>
	#include <fog_vertex>
}`,Y0=`uniform vec3 diffuse;
uniform float opacity;
#ifndef FLAT_SHADED
	varying vec3 vNormal;
#endif
#include <common>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <envmap_common_pars_fragment>
#include <envmap_pars_fragment>
#include <fog_pars_fragment>
#include <specularmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <specularmap_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	#ifdef USE_LIGHTMAP
		vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );
		reflectedLight.indirectDiffuse += lightMapTexel.rgb * lightMapIntensity * RECIPROCAL_PI;
	#else
		reflectedLight.indirectDiffuse += vec3( 1.0 );
	#endif
	#include <aomap_fragment>
	reflectedLight.indirectDiffuse *= diffuseColor.rgb;
	vec3 outgoingLight = reflectedLight.indirectDiffuse;
	#include <envmap_fragment>
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,Z0=`#define LAMBERT
varying vec3 vViewPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <envmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vViewPosition = - mvPosition.xyz;
	#include <worldpos_vertex>
	#include <envmap_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
}`,J0=`#define LAMBERT
uniform vec3 diffuse;
uniform vec3 emissive;
uniform float opacity;
#include <common>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <emissivemap_pars_fragment>
#include <envmap_common_pars_fragment>
#include <envmap_pars_fragment>
#include <envmap_physical_pars_fragment>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <normal_pars_fragment>
#include <lights_lambert_pars_fragment>
#include <shadowmap_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <specularmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	vec3 totalEmissiveRadiance = emissive;
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <specularmap_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	#include <emissivemap_fragment>
	#include <lights_lambert_fragment>
	#include <lights_fragment_begin>
	#include <lights_fragment_maps>
	#include <lights_fragment_end>
	#include <aomap_fragment>
	vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
	#include <envmap_fragment>
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,K0=`#define MATCAP
varying vec3 vViewPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <color_pars_vertex>
#include <displacementmap_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <fog_vertex>
	vViewPosition = - mvPosition.xyz;
}`,$0=`#define MATCAP
uniform vec3 diffuse;
uniform float opacity;
uniform sampler2D matcap;
varying vec3 vViewPosition;
#include <common>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <fog_pars_fragment>
#include <normal_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	vec3 viewDir = normalize( vViewPosition );
	vec3 x = normalize( vec3( viewDir.z, 0.0, - viewDir.x ) );
	vec3 y = cross( viewDir, x );
	vec2 uv = vec2( dot( x, normal ), dot( y, normal ) ) * 0.495 + 0.5;
	#ifdef USE_MATCAP
		vec4 matcapColor = texture2D( matcap, uv );
	#else
		vec4 matcapColor = vec4( vec3( mix( 0.2, 0.8, uv.y ) ), 1.0 );
	#endif
	vec3 outgoingLight = diffuseColor.rgb * matcapColor.rgb;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,Q0=`#define NORMAL
#if defined( FLAT_SHADED ) || defined( USE_BUMPMAP ) || defined( USE_NORMALMAP_TANGENTSPACE )
	varying vec3 vViewPosition;
#endif
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphinstance_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
#if defined( FLAT_SHADED ) || defined( USE_BUMPMAP ) || defined( USE_NORMALMAP_TANGENTSPACE )
	vViewPosition = - mvPosition.xyz;
#endif
}`,j0=`#define NORMAL
uniform float opacity;
#if defined( FLAT_SHADED ) || defined( USE_BUMPMAP ) || defined( USE_NORMALMAP_TANGENTSPACE )
	varying vec3 vViewPosition;
#endif
#include <uv_pars_fragment>
#include <normal_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( 0.0, 0.0, 0.0, opacity );
	#include <clipping_planes_fragment>
	#include <logdepthbuf_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	gl_FragColor = vec4( normalize( normal ) * 0.5 + 0.5, diffuseColor.a );
	#ifdef OPAQUE
		gl_FragColor.a = 1.0;
	#endif
}`,eg=`#define PHONG
varying vec3 vViewPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <envmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphinstance_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vViewPosition = - mvPosition.xyz;
	#include <worldpos_vertex>
	#include <envmap_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
}`,tg=`#define PHONG
uniform vec3 diffuse;
uniform vec3 emissive;
uniform vec3 specular;
uniform float shininess;
uniform float opacity;
#include <common>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <emissivemap_pars_fragment>
#include <envmap_common_pars_fragment>
#include <envmap_pars_fragment>
#include <envmap_physical_pars_fragment>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <normal_pars_fragment>
#include <lights_phong_pars_fragment>
#include <shadowmap_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <specularmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	vec3 totalEmissiveRadiance = emissive;
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <specularmap_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	#include <emissivemap_fragment>
	#include <lights_phong_fragment>
	#include <lights_fragment_begin>
	#include <lights_fragment_maps>
	#include <lights_fragment_end>
	#include <aomap_fragment>
	vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + reflectedLight.directSpecular + reflectedLight.indirectSpecular + totalEmissiveRadiance;
	#include <envmap_fragment>
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,ng=`#define STANDARD
varying vec3 vViewPosition;
#ifdef USE_TRANSMISSION
	varying vec3 vWorldPosition;
#endif
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vViewPosition = - mvPosition.xyz;
	#include <worldpos_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
#ifdef USE_TRANSMISSION
	vWorldPosition = worldPosition.xyz;
#endif
}`,ig=`#define STANDARD
#ifdef PHYSICAL
	#define IOR
	#define USE_SPECULAR
#endif
uniform vec3 diffuse;
uniform vec3 emissive;
uniform float roughness;
uniform float metalness;
uniform float opacity;
#ifdef IOR
	uniform float ior;
#endif
#ifdef USE_SPECULAR
	uniform float specularIntensity;
	uniform vec3 specularColor;
	#ifdef USE_SPECULAR_COLORMAP
		uniform sampler2D specularColorMap;
	#endif
	#ifdef USE_SPECULAR_INTENSITYMAP
		uniform sampler2D specularIntensityMap;
	#endif
#endif
#ifdef USE_CLEARCOAT
	uniform float clearcoat;
	uniform float clearcoatRoughness;
#endif
#ifdef USE_DIFFUSE_ROUGHNESS
	uniform float diffuseRoughness;
	#ifdef USE_DIFFUSE_ROUGHNESSMAP
		uniform sampler2D diffuseRoughnessMap;
	#endif
#endif
#ifdef USE_DISPERSION
	uniform float dispersion;
#endif
#ifdef USE_RETROREFLECTION
	uniform float retroreflectivity;
#endif
#ifdef USE_IRIDESCENCE
	uniform float iridescence;
	uniform float iridescenceIOR;
	uniform float iridescenceThicknessMinimum;
	uniform float iridescenceThicknessMaximum;
#endif
#ifdef USE_SHEEN
	uniform vec3 sheenColor;
	uniform float sheenRoughness;
	#ifdef USE_SHEEN_COLORMAP
		uniform sampler2D sheenColorMap;
	#endif
	#ifdef USE_SHEEN_ROUGHNESSMAP
		uniform sampler2D sheenRoughnessMap;
	#endif
#endif
#ifdef USE_ANISOTROPY
	uniform vec2 anisotropyVector;
	#ifdef USE_ANISOTROPYMAP
		uniform sampler2D anisotropyMap;
	#endif
#endif
varying vec3 vViewPosition;
#include <common>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <emissivemap_pars_fragment>
#include <iridescence_fragment>
#include <envmap_common_pars_fragment>
#include <envmap_physical_pars_fragment>
#include <fog_pars_fragment>
#include <lights_pars_begin>
#include <normal_pars_fragment>
#include <lights_physical_pars_fragment>
#include <transmission_pars_fragment>
#include <shadowmap_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <clearcoat_pars_fragment>
#include <iridescence_pars_fragment>
#include <roughnessmap_pars_fragment>
#include <metalnessmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	vec3 totalEmissiveRadiance = emissive;
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <roughnessmap_fragment>
	#include <metalnessmap_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	#include <clearcoat_normal_fragment_begin>
	#include <clearcoat_normal_fragment_maps>
	#include <emissivemap_fragment>
	#include <lights_physical_fragment>
	#include <lights_fragment_begin>
	#include <lights_fragment_maps>
	#include <lights_fragment_end>
	#include <aomap_fragment>
	vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
	vec3 totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
	#include <transmission_fragment>
	vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
	#ifdef USE_SHEEN
 
		outgoingLight = outgoingLight + sheenSpecularDirect + sheenSpecularIndirect;
 
 	#endif
	#ifdef USE_CLEARCOAT
		float dotNVcc = saturate( dot( geometryClearcoatNormal, geometryViewDir ) );
		vec3 Fcc = F_Schlick( material.clearcoatF0, material.clearcoatF90, dotNVcc );
		outgoingLight = outgoingLight * ( 1.0 - material.clearcoat * Fcc ) + ( clearcoatSpecularDirect + clearcoatSpecularIndirect ) * material.clearcoat;
	#endif
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,rg=`#define TOON
varying vec3 vViewPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vViewPosition = - mvPosition.xyz;
	#include <worldpos_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
}`,sg=`#define TOON
uniform vec3 diffuse;
uniform vec3 emissive;
uniform float opacity;
#include <common>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <emissivemap_pars_fragment>
#include <gradientmap_pars_fragment>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <normal_pars_fragment>
#include <lights_toon_pars_fragment>
#include <shadowmap_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	vec3 totalEmissiveRadiance = emissive;
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	#include <emissivemap_fragment>
	#include <lights_toon_fragment>
	#include <lights_fragment_begin>
	#include <lights_fragment_maps>
	#include <lights_fragment_end>
	#include <aomap_fragment>
	vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,ag=`uniform float size;
uniform float scale;
#include <common>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <morphtarget_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
#ifdef USE_POINTS_UV
	varying vec2 vUv;
	uniform mat3 uvTransform;
#endif
void main() {
	#ifdef USE_POINTS_UV
		vUv = ( uvTransform * vec3( uv, 1 ) ).xy;
	#endif
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <project_vertex>
	gl_PointSize = size;
	#ifdef USE_SIZEATTENUATION
		bool isPerspective = isPerspectiveMatrix( projectionMatrix );
		if ( isPerspective ) gl_PointSize *= ( scale / - mvPosition.z );
	#endif
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <worldpos_vertex>
	#include <fog_vertex>
}`,og=`uniform vec3 diffuse;
uniform float opacity;
#include <common>
#include <color_pars_fragment>
#include <map_particle_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	vec3 outgoingLight = vec3( 0.0 );
	#include <logdepthbuf_fragment>
	#include <map_particle_fragment>
	#include <color_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	outgoingLight = diffuseColor.rgb;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
}`,lg=`#include <common>
#include <batching_pars_vertex>
#include <fog_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <shadowmap_pars_vertex>
void main() {
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphinstance_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <worldpos_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
}`,cg=`uniform vec3 color;
uniform float opacity;
#include <common>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <logdepthbuf_pars_fragment>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
void main() {
	#include <logdepthbuf_fragment>
	gl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
}`,ug=`uniform float rotation;
uniform vec2 center;
#include <common>
#include <uv_pars_vertex>
#include <fog_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	vec4 mvPosition = modelViewMatrix[ 3 ];
	vec2 scale = vec2( length( modelMatrix[ 0 ].xyz ), length( modelMatrix[ 1 ].xyz ) );
	#ifndef USE_SIZEATTENUATION
		bool isPerspective = isPerspectiveMatrix( projectionMatrix );
		if ( isPerspective ) scale *= - mvPosition.z;
	#endif
	vec2 alignedPosition = ( position.xy - ( center - vec2( 0.5 ) ) ) * scale;
	vec2 rotatedPosition;
	rotatedPosition.x = cos( rotation ) * alignedPosition.x - sin( rotation ) * alignedPosition.y;
	rotatedPosition.y = sin( rotation ) * alignedPosition.x + cos( rotation ) * alignedPosition.y;
	mvPosition.xy += rotatedPosition;
	gl_Position = projectionMatrix * mvPosition;
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <fog_vertex>
}`,hg=`uniform vec3 diffuse;
uniform float opacity;
#include <common>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	vec3 outgoingLight = vec3( 0.0 );
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	outgoingLight = diffuseColor.rgb;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
}`,Zt={alphahash_fragment:Dp,alphahash_pars_fragment:Np,alphamap_fragment:Fp,alphamap_pars_fragment:Up,alphatest_fragment:Op,alphatest_pars_fragment:Bp,aomap_fragment:kp,aomap_pars_fragment:zp,batching_pars_vertex:Vp,batching_vertex:Gp,begin_vertex:Hp,beginnormal_vertex:Wp,bsdfs:Xp,iridescence_fragment:qp,bumpmap_pars_fragment:Yp,clipping_planes_fragment:Zp,clipping_planes_pars_fragment:Jp,clipping_planes_pars_vertex:Kp,clipping_planes_vertex:$p,color_fragment:Qp,color_pars_fragment:jp,color_pars_vertex:em,color_vertex:tm,common:nm,defaultnormal_vertex:im,displacementmap_pars_vertex:rm,displacementmap_vertex:sm,emissivemap_fragment:am,emissivemap_pars_fragment:om,colorspace_fragment:lm,colorspace_pars_fragment:cm,envmap_fragment:um,envmap_common_pars_fragment:hm,envmap_pars_fragment:dm,envmap_pars_vertex:fm,envmap_physical_pars_fragment:wm,envmap_vertex:pm,fog_vertex:mm,fog_pars_vertex:gm,fog_fragment:xm,fog_pars_fragment:vm,gradientmap_pars_fragment:_m,lightmap_pars_fragment:ym,lights_lambert_fragment:Mm,lights_lambert_pars_fragment:Sm,lights_pars_begin:bm,lights_toon_fragment:Tm,lights_toon_pars_fragment:Am,lights_phong_fragment:Em,lights_phong_pars_fragment:Rm,lights_physical_fragment:Cm,lights_physical_pars_fragment:Pm,lights_fragment_begin:Im,lights_fragment_maps:Lm,lights_fragment_end:Dm,lightprobes_pars_fragment:Nm,logdepthbuf_fragment:Fm,logdepthbuf_pars_fragment:Um,logdepthbuf_pars_vertex:Om,logdepthbuf_vertex:Bm,map_fragment:km,map_pars_fragment:zm,map_particle_fragment:Vm,map_particle_pars_fragment:Gm,metalnessmap_fragment:Hm,metalnessmap_pars_fragment:Wm,morphinstance_vertex:Xm,morphcolor_vertex:qm,morphnormal_vertex:Ym,morphtarget_pars_vertex:Zm,morphtarget_vertex:Jm,normal_fragment_begin:Km,normal_fragment_maps:$m,normal_pars_fragment:Qm,normal_pars_vertex:jm,normal_vertex:e0,normalmap_pars_fragment:t0,clearcoat_normal_fragment_begin:n0,clearcoat_normal_fragment_maps:i0,clearcoat_pars_fragment:r0,iridescence_pars_fragment:s0,opaque_fragment:a0,packing:o0,premultiplied_alpha_fragment:l0,project_vertex:c0,dithering_fragment:u0,dithering_pars_fragment:h0,roughnessmap_fragment:d0,roughnessmap_pars_fragment:f0,shadowmap_pars_fragment:p0,shadowmap_pars_vertex:m0,shadowmap_vertex:g0,shadowmask_pars_fragment:x0,skinbase_vertex:v0,skinning_pars_vertex:_0,skinning_vertex:y0,skinnormal_vertex:M0,specularmap_fragment:S0,specularmap_pars_fragment:b0,tonemapping_fragment:w0,tonemapping_pars_fragment:T0,transmission_fragment:A0,transmission_pars_fragment:E0,uv_pars_fragment:R0,uv_pars_vertex:C0,uv_vertex:P0,worldpos_vertex:I0,background_vert:L0,background_frag:D0,backgroundCube_vert:N0,backgroundCube_frag:F0,cube_vert:U0,cube_frag:O0,depth_vert:B0,depth_frag:k0,distance_vert:z0,distance_frag:V0,equirect_vert:G0,equirect_frag:H0,linedashed_vert:W0,linedashed_frag:X0,meshbasic_vert:q0,meshbasic_frag:Y0,meshlambert_vert:Z0,meshlambert_frag:J0,meshmatcap_vert:K0,meshmatcap_frag:$0,meshnormal_vert:Q0,meshnormal_frag:j0,meshphong_vert:eg,meshphong_frag:tg,meshphysical_vert:ng,meshphysical_frag:ig,meshtoon_vert:rg,meshtoon_frag:sg,points_vert:ag,points_frag:og,shadow_vert:lg,shadow_frag:cg,sprite_vert:ug,sprite_frag:hg},He={common:{diffuse:{value:new $t(16777215)},opacity:{value:1},map:{value:null},mapTransform:{value:new Nt},alphaMap:{value:null},alphaMapTransform:{value:new Nt},alphaTest:{value:0}},specularmap:{specularMap:{value:null},specularMapTransform:{value:new Nt}},envmap:{envMap:{value:null},envMapRotation:{value:new Nt},reflectivity:{value:1},ior:{value:1.5},refractionRatio:{value:.98},dfgLUT:{value:null}},aomap:{aoMap:{value:null},aoMapIntensity:{value:1},aoMapTransform:{value:new Nt}},lightmap:{lightMap:{value:null},lightMapIntensity:{value:1},lightMapTransform:{value:new Nt}},bumpmap:{bumpMap:{value:null},bumpMapTransform:{value:new Nt},bumpScale:{value:1}},normalmap:{normalMap:{value:null},normalMapTransform:{value:new Nt},normalScale:{value:new Dt(1,1)}},displacementmap:{displacementMap:{value:null},displacementMapTransform:{value:new Nt},displacementScale:{value:1},displacementBias:{value:0}},emissivemap:{emissiveMap:{value:null},emissiveMapTransform:{value:new Nt}},metalnessmap:{metalnessMap:{value:null},metalnessMapTransform:{value:new Nt}},roughnessmap:{roughnessMap:{value:null},roughnessMapTransform:{value:new Nt}},gradientmap:{gradientMap:{value:null}},fog:{fogDensity:{value:25e-5},fogNear:{value:1},fogFar:{value:2e3},fogColor:{value:new $t(16777215)}},lights:{ambientLightColor:{value:[]},lightProbe:{value:[]},sunLights:{value:[],properties:{direction:{},color:{}}},sunLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},sunShadowMatrix:{value:[]},sunShadowCascade:{value:[]},directionalLights:{value:[],properties:{direction:{},color:{}}},directionalLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},directionalShadowMatrix:{value:[]},spotLights:{value:[],properties:{color:{},position:{},direction:{},distance:{},coneCos:{},penumbraCos:{},decay:{}}},spotLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},spotLightMap:{value:[]},spotLightMatrix:{value:[]},pointLights:{value:[],properties:{color:{},position:{},decay:{},distance:{}}},pointLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{},shadowCameraNear:{},shadowCameraFar:{}}},pointShadowMatrix:{value:[]},hemisphereLights:{value:[],properties:{direction:{},skyColor:{},groundColor:{}}},rectAreaLights:{value:[],properties:{color:{},position:{},width:{},height:{}}},ltc_1:{value:null},ltc_2:{value:null},probesSH:{value:[]},probesMin:{value:[]},probesMax:{value:[]},probesResolution:{value:[]}},points:{diffuse:{value:new $t(16777215)},opacity:{value:1},size:{value:1},scale:{value:1},map:{value:null},alphaMap:{value:null},alphaMapTransform:{value:new Nt},alphaTest:{value:0},uvTransform:{value:new Nt}},sprite:{diffuse:{value:new $t(16777215)},opacity:{value:1},center:{value:new Dt(.5,.5)},rotation:{value:0},map:{value:null},mapTransform:{value:new Nt},alphaMap:{value:null},alphaMapTransform:{value:new Nt},alphaTest:{value:0}}},Dr={basic:{uniforms:Mi([He.common,He.specularmap,He.envmap,He.aomap,He.lightmap,He.fog]),vertexShader:Zt.meshbasic_vert,fragmentShader:Zt.meshbasic_frag},lambert:{uniforms:Mi([He.common,He.specularmap,He.envmap,He.aomap,He.lightmap,He.emissivemap,He.bumpmap,He.normalmap,He.displacementmap,He.fog,He.lights,{emissive:{value:new $t(0)},envMapIntensity:{value:1}}]),vertexShader:Zt.meshlambert_vert,fragmentShader:Zt.meshlambert_frag},phong:{uniforms:Mi([He.common,He.specularmap,He.envmap,He.aomap,He.lightmap,He.emissivemap,He.bumpmap,He.normalmap,He.displacementmap,He.fog,He.lights,{emissive:{value:new $t(0)},specular:{value:new $t(1118481)},shininess:{value:30},envMapIntensity:{value:1}}]),vertexShader:Zt.meshphong_vert,fragmentShader:Zt.meshphong_frag},standard:{uniforms:Mi([He.common,He.envmap,He.aomap,He.lightmap,He.emissivemap,He.bumpmap,He.normalmap,He.displacementmap,He.roughnessmap,He.metalnessmap,He.fog,He.lights,{emissive:{value:new $t(0)},roughness:{value:1},metalness:{value:0},envMapIntensity:{value:1}}]),vertexShader:Zt.meshphysical_vert,fragmentShader:Zt.meshphysical_frag},toon:{uniforms:Mi([He.common,He.aomap,He.lightmap,He.emissivemap,He.bumpmap,He.normalmap,He.displacementmap,He.gradientmap,He.fog,He.lights,{emissive:{value:new $t(0)}}]),vertexShader:Zt.meshtoon_vert,fragmentShader:Zt.meshtoon_frag},matcap:{uniforms:Mi([He.common,He.bumpmap,He.normalmap,He.displacementmap,He.fog,{matcap:{value:null}}]),vertexShader:Zt.meshmatcap_vert,fragmentShader:Zt.meshmatcap_frag},points:{uniforms:Mi([He.points,He.fog]),vertexShader:Zt.points_vert,fragmentShader:Zt.points_frag},dashed:{uniforms:Mi([He.common,He.fog,{scale:{value:1},dashSize:{value:1},totalSize:{value:2}}]),vertexShader:Zt.linedashed_vert,fragmentShader:Zt.linedashed_frag},depth:{uniforms:Mi([He.common,He.displacementmap]),vertexShader:Zt.depth_vert,fragmentShader:Zt.depth_frag},normal:{uniforms:Mi([He.common,He.bumpmap,He.normalmap,He.displacementmap,{opacity:{value:1}}]),vertexShader:Zt.meshnormal_vert,fragmentShader:Zt.meshnormal_frag},sprite:{uniforms:Mi([He.sprite,He.fog]),vertexShader:Zt.sprite_vert,fragmentShader:Zt.sprite_frag},background:{uniforms:{uvTransform:{value:new Nt},t2D:{value:null},backgroundIntensity:{value:1}},vertexShader:Zt.background_vert,fragmentShader:Zt.background_frag},backgroundCube:{uniforms:{envMap:{value:null},backgroundBlurriness:{value:0},backgroundIntensity:{value:1},backgroundRotation:{value:new Nt}},vertexShader:Zt.backgroundCube_vert,fragmentShader:Zt.backgroundCube_frag},cube:{uniforms:{tCube:{value:null},tFlip:{value:-1},opacity:{value:1}},vertexShader:Zt.cube_vert,fragmentShader:Zt.cube_frag},equirect:{uniforms:{tEquirect:{value:null}},vertexShader:Zt.equirect_vert,fragmentShader:Zt.equirect_frag},distance:{uniforms:Mi([He.common,He.displacementmap,{referencePosition:{value:new J},nearDistance:{value:1},farDistance:{value:1e3}}]),vertexShader:Zt.distance_vert,fragmentShader:Zt.distance_frag},shadow:{uniforms:Mi([He.lights,He.fog,{color:{value:new $t(0)},opacity:{value:1}}]),vertexShader:Zt.shadow_vert,fragmentShader:Zt.shadow_frag}};Dr.physical={uniforms:Mi([Dr.standard.uniforms,{clearcoat:{value:0},clearcoatMap:{value:null},clearcoatMapTransform:{value:new Nt},clearcoatNormalMap:{value:null},clearcoatNormalMapTransform:{value:new Nt},clearcoatNormalScale:{value:new Dt(1,1)},clearcoatRoughness:{value:0},clearcoatRoughnessMap:{value:null},clearcoatRoughnessMapTransform:{value:new Nt},diffuseRoughness:{value:0},diffuseRoughnessMap:{value:null},diffuseRoughnessMapTransform:{value:new Nt},dispersion:{value:0},retroreflectivity:{value:0},iridescence:{value:0},iridescenceMap:{value:null},iridescenceMapTransform:{value:new Nt},iridescenceIOR:{value:1.3},iridescenceThicknessMinimum:{value:100},iridescenceThicknessMaximum:{value:400},iridescenceThicknessMap:{value:null},iridescenceThicknessMapTransform:{value:new Nt},sheen:{value:0},sheenColor:{value:new $t(0)},sheenColorMap:{value:null},sheenColorMapTransform:{value:new Nt},sheenRoughness:{value:1},sheenRoughnessMap:{value:null},sheenRoughnessMapTransform:{value:new Nt},transmission:{value:0},transmissionMap:{value:null},transmissionMapTransform:{value:new Nt},transmissionSamplerSize:{value:new Dt},transmissionSamplerMap:{value:null},thickness:{value:0},thicknessMap:{value:null},thicknessMapTransform:{value:new Nt},attenuationDistance:{value:0},attenuationColor:{value:new $t(0)},specularColor:{value:new $t(1,1,1)},specularColorMap:{value:null},specularColorMapTransform:{value:new Nt},specularIntensity:{value:1},specularIntensityMap:{value:null},specularIntensityMapTransform:{value:new Nt},anisotropyVector:{value:new Dt},anisotropyMap:{value:null},anisotropyMapTransform:{value:new Nt}}]),vertexShader:Zt.meshphysical_vert,fragmentShader:Zt.meshphysical_frag};var mc={r:0,b:0,g:0},dg=new Bn,pf=new Nt;pf.set(-1,0,0,0,1,0,0,0,1);function fg(i,e,t,n,r,s){let a=new $t(0),o=r===!0?0:1,l,c,d=null,g=0,f=null;function h(w){let C=w.isScene===!0?w.background:null;if(C&&C.isTexture){let A=w.backgroundBlurriness>0;C=e.get(C,A)}return C}function v(w){let C=!1,A=h(w);A===null?m(a,o):A&&A.isColor&&(m(A,1),C=!0);let P=i.xr.getEnvironmentBlendMode();P==="additive"?t.buffers.color.setClear(0,0,0,1,s):P==="alpha-blend"&&t.buffers.color.setClear(0,0,0,0,s),(i.autoClear||C)&&(t.buffers.depth.setTest(!0),t.buffers.depth.setMask(!0),t.buffers.color.setMask(!0),i.clear(i.autoClearColor,i.autoClearDepth,i.autoClearStencil))}function M(w,C){let A=h(C);A&&A.isCubeTexture?(c===void 0&&(c=new Di(new va(1,1,1),new Ni({name:"BackgroundCubeMaterial",uniforms:Gs(Dr.backgroundCube.uniforms),vertexShader:Dr.backgroundCube.vertexShader,fragmentShader:Dr.backgroundCube.fragmentShader,side:Fi,depthTest:!1,depthWrite:!1,fog:!1,allowOverride:!1})),c.geometry.deleteAttribute("normal"),c.geometry.deleteAttribute("uv"),c.onBeforeRender=function(P,E,x){this.matrixWorld.copyPosition(x.matrixWorld)},Object.defineProperty(c.material,"envMap",{get:function(){return this.uniforms.envMap.value}}),n.update(c)),c.material.uniforms.envMap.value=A,c.material.uniforms.backgroundBlurriness.value=C.backgroundBlurriness,c.material.uniforms.backgroundIntensity.value=C.backgroundIntensity,c.material.uniforms.backgroundRotation.value.setFromMatrix4(dg.makeRotationFromEuler(C.backgroundRotation)).transpose(),A.isRenderTargetTexture===!1&&c.material.uniforms.backgroundRotation.value.premultiply(pf),c.material.toneMapped=tn.getTransfer(A.colorSpace)!==xn,(d!==A||g!==A.version||f!==i.toneMapping)&&(c.material.needsUpdate=!0,d=A,g=A.version,f=i.toneMapping),c.layers.enableAll(),w.unshift(c,c.geometry,c.material,0,0,null)):A&&A.isTexture&&(l===void 0&&(l=new Di(new Ms(2,2),new Ni({name:"BackgroundMaterial",uniforms:Gs(Dr.background.uniforms),vertexShader:Dr.background.vertexShader,fragmentShader:Dr.background.fragmentShader,side:Ts,depthTest:!1,depthWrite:!1,fog:!1,allowOverride:!1})),l.geometry.deleteAttribute("normal"),Object.defineProperty(l.material,"map",{get:function(){return this.uniforms.t2D.value}}),n.update(l)),l.material.uniforms.t2D.value=A,l.material.uniforms.backgroundIntensity.value=C.backgroundIntensity,l.material.toneMapped=tn.getTransfer(A.colorSpace)!==xn,A.matrixAutoUpdate===!0&&A.updateMatrix(),l.material.uniforms.uvTransform.value.copy(A.matrix),(d!==A||g!==A.version||f!==i.toneMapping)&&(l.material.needsUpdate=!0,d=A,g=A.version,f=i.toneMapping),l.layers.enableAll(),w.unshift(l,l.geometry,l.material,0,0,null))}function m(w,C){w.getRGB(mc,zu(i)),t.buffers.color.setClear(mc.r,mc.g,mc.b,C,s)}function p(){c!==void 0&&(c.geometry.dispose(),c.material.dispose(),c=void 0),l!==void 0&&(l.geometry.dispose(),l.material.dispose(),l=void 0)}return{getClearColor:function(){return a},setClearColor:function(w,C=1){a.set(w),o=C,m(a,o)},getClearAlpha:function(){return o},setClearAlpha:function(w){o=w,m(a,o)},render:v,addToRenderList:M,dispose:p}}function pg(i,e){let t=i.getParameter(i.MAX_VERTEX_ATTRIBS),n={},r=f(null),s=r,a=!1;function o(U,V,K,D,X){let ae=!1,W=g(U,D,K,V);s!==W&&(s=W,c(s.object)),ae=h(U,D,K,X),ae&&v(U,D,K,X),X!==null&&e.update(X,i.ELEMENT_ARRAY_BUFFER),(ae||a)&&(a=!1,A(U,V,K,D),X!==null&&i.bindBuffer(i.ELEMENT_ARRAY_BUFFER,e.get(X).buffer))}function l(){return i.createVertexArray()}function c(U){return i.bindVertexArray(U)}function d(U){return i.deleteVertexArray(U)}function g(U,V,K,D){let X=D.wireframe===!0,ae=n[V.id];ae===void 0&&(ae={},n[V.id]=ae);let W=U.isInstancedMesh===!0?U.id:0,he=ae[W];he===void 0&&(he={},ae[W]=he);let $=he[K.id];$===void 0&&($={},he[K.id]=$);let ce=$[X];return ce===void 0&&(ce=f(l()),$[X]=ce),ce}function f(U){let V=[],K=[],D=[];for(let X=0;X<t;X++)V[X]=0,K[X]=0,D[X]=0;return{geometry:null,program:null,wireframe:!1,newAttributes:V,enabledAttributes:K,attributeDivisors:D,object:U,attributes:{},index:null}}function h(U,V,K,D){let X=s.attributes,ae=V.attributes,W=0,he=K.getAttributes();for(let $ in he)if(he[$].location>=0){let fe=X[$],qe=ae[$];if(qe===void 0&&($==="instanceMatrix"&&U.instanceMatrix&&(qe=U.instanceMatrix),$==="instanceColor"&&U.instanceColor&&(qe=U.instanceColor)),fe===void 0||fe.attribute!==qe||qe&&fe.data!==qe.data)return!0;W++}return s.attributesNum!==W||s.index!==D}function v(U,V,K,D){let X={},ae=V.attributes,W=0,he=K.getAttributes();for(let $ in he)if(he[$].location>=0){let fe=ae[$];fe===void 0&&($==="instanceMatrix"&&U.instanceMatrix&&(fe=U.instanceMatrix),$==="instanceColor"&&U.instanceColor&&(fe=U.instanceColor));let qe={};qe.attribute=fe,fe&&fe.data&&(qe.data=fe.data),X[$]=qe,W++}s.attributes=X,s.attributesNum=W,s.index=D}function M(){let U=s.newAttributes;for(let V=0,K=U.length;V<K;V++)U[V]=0}function m(U){p(U,0)}function p(U,V){let K=s.newAttributes,D=s.enabledAttributes,X=s.attributeDivisors;K[U]=1,D[U]===0&&(i.enableVertexAttribArray(U),D[U]=1),X[U]!==V&&(i.vertexAttribDivisor(U,V),X[U]=V)}function w(){let U=s.newAttributes,V=s.enabledAttributes;for(let K=0,D=V.length;K<D;K++)V[K]!==U[K]&&(i.disableVertexAttribArray(K),V[K]=0)}function C(U,V,K,D,X,ae,W){W===!0?i.vertexAttribIPointer(U,V,K,X,ae):i.vertexAttribPointer(U,V,K,D,X,ae)}function A(U,V,K,D){M();let X=D.attributes,ae=K.getAttributes(),W=V.defaultAttributeValues;for(let he in ae){let $=ae[he];if($.location>=0){let ce=X[he];if(ce===void 0&&(he==="instanceMatrix"&&U.instanceMatrix&&(ce=U.instanceMatrix),he==="instanceColor"&&U.instanceColor&&(ce=U.instanceColor)),ce!==void 0){let fe=ce.normalized,qe=ce.itemSize,it=e.get(ce);if(it===void 0)continue;let te=it.buffer,Te=it.type,Ve=it.bytesPerElement,at=Te===i.INT||Te===i.UNSIGNED_INT||ce.gpuType===Dl;if(ce.isInterleavedBufferAttribute){let Ue=ce.data,ht=Ue.isInterleavedBuffer===!0?Ue.stride:Ue.itemSize,Wt=ce.offset;if(Ue.isInstancedInterleavedBuffer||Ue.isInstancedBufferAttribute){for(let dt=0;dt<$.locationSize;dt++)p($.location+dt,Ue.meshPerAttribute);U.isInstancedMesh!==!0&&D._maxInstanceCount===void 0&&(D._maxInstanceCount=Ue.meshPerAttribute*Ue.count)}else for(let dt=0;dt<$.locationSize;dt++)m($.location+dt);i.bindBuffer(i.ARRAY_BUFFER,te);for(let dt=0;dt<$.locationSize;dt++)C($.location+dt,qe/$.locationSize,Te,fe,ht*Ve,(Wt+qe/$.locationSize*dt)*Ve,at)}else{if(ce.isInstancedBufferAttribute){for(let Ue=0;Ue<$.locationSize;Ue++)p($.location+Ue,ce.meshPerAttribute);U.isInstancedMesh!==!0&&D._maxInstanceCount===void 0&&(D._maxInstanceCount=ce.meshPerAttribute*ce.count)}else for(let Ue=0;Ue<$.locationSize;Ue++)m($.location+Ue);i.bindBuffer(i.ARRAY_BUFFER,te);for(let Ue=0;Ue<$.locationSize;Ue++)C($.location+Ue,qe/$.locationSize,Te,fe,qe*Ve,qe/$.locationSize*Ue*Ve,at)}}else if(W!==void 0){let fe=W[he];if(fe!==void 0)switch(fe.length){case 2:i.vertexAttrib2fv($.location,fe);break;case 3:i.vertexAttrib3fv($.location,fe);break;case 4:i.vertexAttrib4fv($.location,fe);break;default:i.vertexAttrib1fv($.location,fe)}}}}w()}function P(){H();for(let U in n){let V=n[U];for(let K in V){let D=V[K];for(let X in D){let ae=D[X];for(let W in ae)d(ae[W].object),delete ae[W];delete D[X]}}delete n[U]}}function E(U){if(n[U.id]===void 0)return;let V=n[U.id];for(let K in V){let D=V[K];for(let X in D){let ae=D[X];for(let W in ae)d(ae[W].object),delete ae[W];delete D[X]}}delete n[U.id]}function x(U){for(let V in n){let K=n[V];for(let D in K){let X=K[D];if(X[U.id]===void 0)continue;let ae=X[U.id];for(let W in ae)d(ae[W].object),delete ae[W];delete X[U.id]}}}function b(U){for(let V in n){let K=n[V],D=U.isInstancedMesh===!0?U.id:0,X=K[D];if(X!==void 0){for(let ae in X){let W=X[ae];for(let he in W)d(W[he].object),delete W[he];delete X[ae]}delete K[D],Object.keys(K).length===0&&delete n[V]}}}function H(){F(),a=!0,s!==r&&(s=r,c(s.object))}function F(){r.geometry=null,r.program=null,r.wireframe=!1}return{setup:o,reset:H,resetDefaultState:F,dispose:P,releaseStatesOfGeometry:E,releaseStatesOfObject:b,releaseStatesOfProgram:x,initAttributes:M,enableAttribute:m,disableUnusedAttributes:w}}function mg(i,e,t){let n;function r(l){n=l}function s(l,c){i.drawArrays(n,l,c),t.update(c,n,1)}function a(l,c,d){d!==0&&(i.drawArraysInstanced(n,l,c,d),t.update(c,n,d))}function o(l,c,d){if(d===0)return;e.get("WEBGL_multi_draw").multiDrawArraysWEBGL(n,l,0,c,0,d);let f=0;for(let h=0;h<d;h++)f+=c[h];t.update(f,n,1)}this.setMode=r,this.render=s,this.renderInstances=a,this.renderMultiDraw=o}function gg(i,e,t,n){let r;function s(){if(r!==void 0)return r;if(e.has("EXT_texture_filter_anisotropic")===!0){let x=e.get("EXT_texture_filter_anisotropic");r=i.getParameter(x.MAX_TEXTURE_MAX_ANISOTROPY_EXT)}else r=0;return r}function a(x){return!(x!==Ui&&n.convert(x)!==i.getParameter(i.IMPLEMENTATION_COLOR_READ_FORMAT))}function o(x){let b=x===Hi&&(e.has("EXT_color_buffer_half_float")||e.has("EXT_color_buffer_float"));return!(x!==yi&&x!==yr&&!b&&n.convert(x)!==i.getParameter(i.IMPLEMENTATION_COLOR_READ_TYPE))}function l(x){if(x==="highp"){if(i.getShaderPrecisionFormat(i.VERTEX_SHADER,i.HIGH_FLOAT).precision>0&&i.getShaderPrecisionFormat(i.FRAGMENT_SHADER,i.HIGH_FLOAT).precision>0)return"highp";x="mediump"}return x==="mediump"&&i.getShaderPrecisionFormat(i.VERTEX_SHADER,i.MEDIUM_FLOAT).precision>0&&i.getShaderPrecisionFormat(i.FRAGMENT_SHADER,i.MEDIUM_FLOAT).precision>0?"mediump":"lowp"}let c=t.precision!==void 0?t.precision:"highp",d=l(c);d!==c&&(bt("WebGLRenderer:",c,"not supported, using",d,"instead."),c=d);let g=t.reversedDepthBuffer===!0&&e.has("EXT_clip_control"),f=t.logarithmicDepthBuffer===!0&&g===!1;t.reversedDepthBuffer===!0&&g===!1&&bt("WebGLRenderer: Unable to use reversed depth buffer due to missing EXT_clip_control extension. Fallback to default depth buffer."),t.logarithmicDepthBuffer===!0&&g===!0&&bt("WebGLRenderer: Logarithmic depth buffer is ignored when reversed depth buffer is enabled.");let h=i.getParameter(i.MAX_TEXTURE_IMAGE_UNITS),v=i.getParameter(i.MAX_VERTEX_TEXTURE_IMAGE_UNITS),M=i.getParameter(i.MAX_TEXTURE_SIZE),m=i.getParameter(i.MAX_CUBE_MAP_TEXTURE_SIZE),p=i.getParameter(i.MAX_VERTEX_ATTRIBS),w=i.getParameter(i.MAX_VERTEX_UNIFORM_VECTORS),C=i.getParameter(i.MAX_VARYING_VECTORS),A=i.getParameter(i.MAX_FRAGMENT_UNIFORM_VECTORS),P=i.getParameter(i.MAX_SAMPLES),E=i.getParameter(i.SAMPLES);return{isWebGL2:!0,getMaxAnisotropy:s,getMaxPrecision:l,textureFormatReadable:a,textureTypeReadable:o,precision:c,logarithmicDepthBuffer:f,reversedDepthBuffer:g,maxTextures:h,maxVertexTextures:v,maxTextureSize:M,maxCubemapSize:m,maxAttributes:p,maxVertexUniforms:w,maxVaryings:C,maxFragmentUniforms:A,maxSamples:P,samples:E}}function xg(i){let e=this,t=null,n=0,r=!1,s=!1,a=new vr,o=new Nt,l={value:null,needsUpdate:!1};this.uniform=l,this.numPlanes=0,this.numIntersection=0,this.init=function(g,f){let h=g.length!==0||f||n!==0||r;return r=f,n=g.length,h},this.beginShadows=function(){s=!0,d(null)},this.endShadows=function(){s=!1},this.setGlobalState=function(g,f){t=d(g,f,0)},this.setState=function(g,f,h){let v=g.clippingPlanes,M=g.clipIntersection,m=g.clipShadows,p=i.get(g);if(!r||v===null||v.length===0||s&&!m)s?d(null):c();else{let w=s?0:n,C=w*4,A=p.clippingState||null;l.value=A,A=d(v,f,C,h);for(let P=0;P!==C;++P)A[P]=t[P];p.clippingState=A,this.numIntersection=M?this.numPlanes:0,this.numPlanes+=w}};function c(){l.value!==t&&(l.value=t,l.needsUpdate=n>0),e.numPlanes=n,e.numIntersection=0}function d(g,f,h,v){let M=g!==null?g.length:0,m=null;if(M!==0){if(m=l.value,v!==!0||m===null){let p=h+M*4,w=f.matrixWorldInverse;o.getNormalMatrix(w),(m===null||m.length<p)&&(m=new Float32Array(p));for(let C=0,A=h;C!==M;++C,A+=4)a.copy(g[C]).applyMatrix4(w,o),a.normal.toArray(m,A),m[A+3]=a.constant}l.value=m,l.needsUpdate=!0}return e.numPlanes=M,e.numIntersection=0,m}}var ho=class extends fi{constructor(e=1,t={}){super(e,e,t),this.isWebGLCubeRenderTarget=!0;let n={width:e,height:e,depth:1},r=[n,n,n,n,n,n];this.texture=new Za(r),this._setTextureOptions(t),this.texture.isRenderTargetTexture=!0}fromEquirectangularTexture(e,t){this.texture.type=t.type,this.texture.colorSpace=t.colorSpace,this.texture.generateMipmaps=t.generateMipmaps,this.texture.minFilter=t.minFilter,this.texture.magFilter=t.magFilter;let n={uniforms:{tEquirect:{value:null}},vertexShader:`

				varying vec3 vWorldDirection;

				vec3 transformDirection( in vec3 dir, in mat4 matrix ) {

					return normalize( ( matrix * vec4( dir, 0.0 ) ).xyz );

				}

				void main() {

					vWorldDirection = transformDirection( position, modelMatrix );

					#include <begin_vertex>
					#include <project_vertex>

				}
			`,fragmentShader:`

				uniform sampler2D tEquirect;

				varying vec3 vWorldDirection;

				#include <common>

				void main() {

					vec3 direction = normalize( vWorldDirection );

					vec2 sampleUV = equirectUv( direction );

					gl_FragColor = texture2D( tEquirect, sampleUV );

				}
			`},r=new va(5,5,5),s=new Ni({name:"CubemapFromEquirect",uniforms:Gs(n.uniforms),vertexShader:n.vertexShader,fragmentShader:n.fragmentShader,side:Fi,blending:Bs});s.uniforms.tEquirect.value=t;let a=new Di(r,s),o=t.minFilter;return t.minFilter===Zr&&(t.minFilter=Hn),new _a(1,10,this).update(e,a),t.minFilter=o,a.geometry.dispose(),a.material.dispose(),this}clear(e,t=!0,n=!0,r=!0){let s=e.getRenderTarget();for(let a=0;a<6;a++)e.setRenderTarget(this,a),e.clear(t,n,r);e.setRenderTarget(s)}},Xd=256,vg=3,_g=20,mf=256,gf=16,yg=3,Mg=new J,Sg=new $t,xc=class i{constructor(e){this._renderer=e,this._cubeSize=0,this._sourceTarget=null,this._cubeCamera=new _a(1,10,null),this._boxMesh=new Di(new va(5,5,5),null),this._cubemapMaterial=null,this._equirectMaterial=null,this._blurMaterial=null,this._ggxMaterial=null,this._integrationMaterial=null}fromScene(e,t=0,n=.1,r=100,s={}){let{size:a=256,position:o=Mg}=s,l=this._renderer;this._setSize(a);let c=this._allocateTarget(),d=this._getSourceTarget(!0);t>0&&(d.texture.mipmapsAutoUpdate=!1);let g=l.autoClear,f=l.autoClearColor,h=l.autoClearDepth,v=l.autoClearStencil,M=e.background;l.autoClear=!0,l.autoClearColor=!0,l.autoClearDepth=!0,l.autoClearStencil=!0,M===null&&(e.background=l.getClearColor(Sg));let m=new _a(n,r,d);return m.position.copy(o),m.update(l,e),l.autoClear=g,l.autoClearColor=f,l.autoClearDepth=h,l.autoClearStencil=v,e.background=M,t>0&&(d.texture.mipmapsAutoUpdate=!0,this._blur(c,t)),this._applyPMREM(c),c}fromEquirectangular(e,t=null){return this._fromTexture(e,t)}fromCubemap(e,t=null){return this._fromTexture(e,t)}compileCubemapShader(){this._cubemapMaterial===null&&(this._cubemapMaterial=Zd(),this._compileMaterial(this._cubemapMaterial))}compileEquirectangularShader(){this._equirectMaterial===null&&(this._equirectMaterial=Yd(),this._compileMaterial(this._equirectMaterial))}dispose(){this._sourceTarget!==null&&this._sourceTarget.dispose(),this._cubemapMaterial!==null&&this._cubemapMaterial.dispose(),this._equirectMaterial!==null&&this._equirectMaterial.dispose(),this._blurMaterial!==null&&this._blurMaterial.dispose(),this._ggxMaterial!==null&&this._ggxMaterial.dispose(),this._integrationMaterial!==null&&this._integrationMaterial.dispose(),this._boxMesh.geometry.dispose()}static lodToRoughness(e,t){return t>0?1-Math.sqrt(1-e/t):0}_setSize(e){this._cubeSize=Math.max(Xd,zd(e))}_fromTexture(e,t){e.mapping===zs||e.mapping===Sa?this._setSize(e.image.length===0?Xd:e.image[0].width||e.image[0].image.width):this._setSize(e.image.width/4);let n=t||this._allocateTarget();return this._textureToCubemap(e),this._applyPMREM(n),n}_allocateTarget(){let e=this._cubeSize,t=qd(e,!1,!1),n=Math.log2(e)-vg;for(let r=0;r<=n;r++)t.texture.mipmaps.push({width:e>>r,height:e>>r});return t.texture.name="PMREM",t.texture.isPMREMTexture=!0,t}_getSourceTarget(e=!1){let t=this._cubeSize,n=this._sourceTarget;return(n===null||n.width!==t||e&&n.depthBuffer===!1)&&(n!==null&&n.dispose(),this._sourceTarget=qd(t,!0,e)),this._sourceTarget}_compileMaterial(e){this._boxMesh.material=e,this._renderer.compile(this._boxMesh,this._cubeCamera.children[0])}_renderCube(e,t,n){let r=this._boxMesh,s=this._cubeCamera;r.material=n,s.renderTarget=e,s.activeMipmapLevel=t;let a=e.width>>t;e.viewport.set(0,0,a,a),s.update(this._renderer,r),e.viewport.set(0,0,e.width,e.height)}_textureToCubemap(e){let t;e.mapping===zs||e.mapping===Sa?(this._cubemapMaterial===null&&(this._cubemapMaterial=Zd()),t=this._cubemapMaterial,t.uniforms.flipEnvMap.value=e.isRenderTargetTexture===!1?-1:1):(this._equirectMaterial===null&&(this._equirectMaterial=Yd()),t=this._equirectMaterial),t.uniforms.envMap.value=e,this._renderCube(this._getSourceTarget(),0,t)}_applyPMREM(e){this._ggxMaterial===null&&(this._ggxMaterial=bg(),this._integrationMaterial=wg());let t=this._cubeSize,n=e.texture.mipmaps.length-1,r=this._ggxMaterial.uniforms;r.envMap.value=this._sourceTarget.texture;let s=this._integrationMaterial.uniforms;s.envMap.value=this._sourceTarget.texture,s.sourceLod.value=Math.log2(t/gf);for(let a=0;a<=n;a++){let o=i.lodToRoughness(a,n);if(a>n-yg)s.roughness.value=o,this._renderCube(e,a,this._integrationMaterial);else{let l=o>0?Math.log2(t)+.5*Math.log2(6/(mf*Math.pow(o,4)))+.5:0;r.roughness.value=o,r.lodBias.value=l,this._renderCube(e,a,this._ggxMaterial)}}}_blur(e,t){this._blurMaterial===null&&(this._blurMaterial=Tg());let n=this._blurMaterial,r=n.uniforms,s=this._sourceTarget;r.sigma.value=Math.min(t,Math.PI)/Math.SQRT2,r.envMap.value=s.texture,this._renderCube(e,0,n),r.envMap.value=e.texture,this._renderCube(s,0,n)}};function qd(i,e,t){return new ho(i,{minFilter:Zr,generateMipmaps:e,type:Hi,colorSpace:za,depthBuffer:t})}function fo(i,e,t){return new Ni({name:i,uniforms:e,vertexShader:Zt.cube_vert,fragmentShader:t,side:Fi,blending:Bs,depthTest:!1,depthWrite:!1})}function bg(){return fo("PMREMGGXConvolution",{envMap:{value:null},roughness:{value:0},lodBias:{value:0}},`

		#define GGX_SAMPLES ${mf}u

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float roughness;
		uniform float lodBias;

		#include <common>

		// Van der Corput radical inverse
		float radicalInverse_VdC( uint bits ) {

			bits = ( bits << 16u ) | ( bits >> 16u );
			bits = ( ( bits & 0x55555555u ) << 1u ) | ( ( bits & 0xAAAAAAAAu ) >> 1u );
			bits = ( ( bits & 0x33333333u ) << 2u ) | ( ( bits & 0xCCCCCCCCu ) >> 2u );
			bits = ( ( bits & 0x0F0F0F0Fu ) << 4u ) | ( ( bits & 0xF0F0F0F0u ) >> 4u );
			bits = ( ( bits & 0x00FF00FFu ) << 8u ) | ( ( bits & 0xFF00FF00u ) >> 8u );
			return float( bits ) * 2.3283064365386963e-10; // / 0x100000000

		}

		// Hammersley sequence
		vec2 hammersley( uint i, uint N ) {

			return vec2( float( i ) / float( N ), radicalInverse_VdC( i ) );

		}

		void main() {

			vec3 N = normalize( vWorldDirection );

			// For very low roughness, just sample the environment directly
			if ( roughness < 0.001 ) {

				gl_FragColor = vec4( textureLod( envMap, N, 0.0 ).rgb, 1.0 );
				return;

			}

			float alpha = roughness * roughness;
			float alpha2 = alpha * alpha;

			// Tangent space basis for VNDF sampling
			vec3 up = abs( N.z ) < 0.999 ? vec3( 0.0, 0.0, 1.0 ) : vec3( 1.0, 0.0, 0.0 );
			vec3 tangent = normalize( cross( up, N ) );
			vec3 bitangent = cross( N, tangent );

			vec3 prefilteredColor = vec3( 0.0 );
			float totalWeight = 0.0;

			for ( uint i = 0u; i < GGX_SAMPLES; i ++ ) {

				vec2 Xi = hammersley( i, GGX_SAMPLES );

				// With V = N, sample the reflected direction directly.
				float invQ = 1.0 / ( 1.0 - Xi.x + alpha2 * Xi.x );
				float NdotL = ( 1.0 - Xi.x - alpha2 * Xi.x ) * invQ;

				if ( NdotL > 0.0 ) {

					float phi = 2.0 * PI * Xi.y;
					float sinTheta = 2.0 * alpha * sqrt( Xi.x * ( 1.0 - Xi.x ) ) * invQ;
					vec3 L = N * NdotL + ( tangent * cos( phi ) + bitangent * sin( phi ) ) * sinTheta;

					// Match the source mip to the sample's solid angle. The terms
					// independent of the sample are precomputed in lodBias.
					float d = alpha2 * invQ;
					float lod = max( log2( d ) + lodBias, 0.0 );

					// Weight by NdotL for the split-sum approximation
					prefilteredColor += textureLod( envMap, L, lod ).rgb * NdotL;
					totalWeight += NdotL;

				}

			}

			gl_FragColor = vec4( prefilteredColor / totalWeight, 1.0 );

		}
	`)}function wg(){return fo("PMREMGGXIntegration",{envMap:{value:null},roughness:{value:0},sourceLod:{value:0},sourceSize:{value:gf}},`

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float roughness;
		uniform float sourceLod;
		uniform int sourceSize;

		void main() {

			vec3 N = normalize( vWorldDirection );

			float alpha = roughness * roughness;
			float alpha2 = alpha * alpha;

			float texelSize = 2.0 / float( sourceSize );

			vec3 prefilteredColor = vec3( 0.0 );
			float totalWeight = 0.0;

			// Pair opposite texels: only the one in N's hemisphere contributes.
			for ( int face = 0; face < 3; face ++ ) {

				for ( int y = 0; y < sourceSize; y ++ ) {

					for ( int x = 0; x < sourceSize; x ++ ) {

						vec2 uv = ( vec2( x, y ) + 0.5 ) * texelSize - 1.0;
						vec3 texelDirection = face == 0 ? vec3( 1.0, uv ) : ( face == 1 ? vec3( uv.x, 1.0, uv.y ) : vec3( uv, 1.0 ) );

						float invDistance = inversesqrt( 1.0 + dot( uv, uv ) );
						float NdotL = dot( N, texelDirection );
						texelDirection *= NdotL < 0.0 ? - 1.0 : 1.0;
						NdotL = abs( NdotL ) * invDistance;

						// With V = N, NdotH squared is ( 1 + NdotL ) / 2. Common factors
						// in the GGX distribution and texel solid angle cancel when normalized.
						float d = 1.0 + alpha2 + ( alpha2 - 1.0 ) * NdotL;
						float weight = NdotL * invDistance * invDistance * invDistance / ( d * d );

						prefilteredColor += textureLod( envMap, texelDirection, sourceLod ).rgb * weight;
						totalWeight += weight;

					}

				}

			}

			gl_FragColor = vec4( prefilteredColor / totalWeight, 1.0 );

		}
	`)}function Tg(){return fo("PMREMSphericalGaussianBlur",{envMap:{value:null},sigma:{value:0}},`

		#define SAMPLES ${_g}
		#define GOLDEN_ANGLE 2.39996322973

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float sigma;

		#include <common>

		void main() {

			vec3 outputDirection = normalize( vWorldDirection );

			vec3 up = abs( outputDirection.z ) < 0.999 ? vec3( 0.0, 0.0, 1.0 ) : vec3( 1.0, 0.0, 0.0 );
			vec3 tangent = normalize( cross( up, outputDirection ) );
			vec3 bitangent = cross( outputDirection, tangent );

			// Truncate the kernel at three standard deviations or at the antipode.
			float thetaMax = min( 3.0 * sigma, PI );
			float truncation = 1.0 - exp( - 0.5 * thetaMax * thetaMax / ( sigma * sigma ) );

			vec3 accumColor = vec3( 0.0 );
			float accumWeight = 0.0;

			for ( int i = 0; i < SAMPLES; i ++ ) {

				// Stratified inverse-CDF sampling of the Gaussian, placed on a golden-angle spiral.
				float stratum = ( float( i ) + 0.5 ) / float( SAMPLES );
				float theta = sigma * sqrt( - 2.0 * log( 1.0 - stratum * truncation ) );
				float phi = float( i ) * GOLDEN_ANGLE;

				vec3 offset = cos( phi ) * tangent + sin( phi ) * bitangent;
				vec3 sampleDirection = cos( theta ) * outputDirection + sin( theta ) * offset;

				// Correct the planar sample density to solid angle.
				float weight = sin( theta ) / theta;

				accumColor += weight * textureLod( envMap, sampleDirection, 0.0 ).rgb;
				accumWeight += weight;

			}

			gl_FragColor = vec4( accumColor / accumWeight, 1.0 );

		}
	`)}function Yd(){return fo("PMREMEquirectangularToCubemap",{envMap:{value:null}},`

		varying vec3 vWorldDirection;

		uniform sampler2D envMap;

		#include <common>

		void main() {

			// Average four subpixel samples to preserve small, bright features.
			vec3 direction = normalize( vWorldDirection );
			vec3 dx = dFdx( direction ) * 0.25;
			vec3 dy = dFdy( direction ) * 0.25;

			vec3 color = textureLod( envMap, equirectUv( normalize( direction - dx - dy ) ), 0.0 ).rgb;
			color += textureLod( envMap, equirectUv( normalize( direction + dx - dy ) ), 0.0 ).rgb;
			color += textureLod( envMap, equirectUv( normalize( direction - dx + dy ) ), 0.0 ).rgb;
			color += textureLod( envMap, equirectUv( normalize( direction + dx + dy ) ), 0.0 ).rgb;
			gl_FragColor = vec4( color * 0.25, 1.0 );

		}
	`)}function Zd(){return fo("PMREMCubemapToCubemap",{envMap:{value:null},flipEnvMap:{value:-1}},`

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float flipEnvMap;

		void main() {

			gl_FragColor = vec4( textureCube( envMap, vec3( flipEnvMap * vWorldDirection.x, vWorldDirection.yz ) ).rgb, 1.0 );

		}
	`)}function Ag(i){let e=new WeakMap,t=new WeakMap,n=null;function r(f,h=!1){return f==null?null:h?a(f):s(f)}function s(f){if(f&&f.isTexture){let h=f.mapping;if(h===Pl||h===Il)if(e.has(f)){let v=e.get(f).texture;return o(v,f.mapping)}else{let v=f.image;if(v&&v.height>0){let M=new ho(v.height);return M.fromEquirectangularTexture(i,f),e.set(f,M),f.addEventListener("dispose",c),o(M.texture,f.mapping)}else return null}}return f}function a(f){if(f&&f.isTexture&&f.isPMREMTexture!==!0){let h=f.mapping,v=h===Pl||h===Il,M=h===zs||h===Sa;if(v||M){let m=t.get(f),p=m!==void 0?m.texture.pmremVersion:0;if(f.isRenderTargetTexture&&f.pmremVersion!==p)return n===null&&(n=new xc(i)),m=v?n.fromEquirectangular(f,m):n.fromCubemap(f,m),m.texture.pmremVersion=f.pmremVersion,t.set(f,m),m.texture;if(m!==void 0)return m.texture;{let w=f.image;return v&&w&&w.height>0||M&&w&&l(w)?(n===null&&(n=new xc(i)),m=v?n.fromEquirectangular(f):n.fromCubemap(f),m.texture.pmremVersion=f.pmremVersion,t.set(f,m),f.addEventListener("dispose",d),m.texture):null}}}return f}function o(f,h){return h===Pl?f.mapping=zs:h===Il&&(f.mapping=Sa),f}function l(f){let h=0,v=6;for(let M=0;M<v;M++)f[M]!==void 0&&h++;return h===v}function c(f){let h=f.target;h.removeEventListener("dispose",c);let v=e.get(h);v!==void 0&&(e.delete(h),v.dispose())}function d(f){let h=f.target;h.removeEventListener("dispose",d);let v=t.get(h);v!==void 0&&(t.delete(h),v.dispose())}function g(){e=new WeakMap,t=new WeakMap,n!==null&&(n.dispose(),n=null)}return{get:r,dispose:g}}function Eg(i){let e={};function t(n){if(e[n]!==void 0)return e[n];let r=i.getExtension(n);return e[n]=r,r}return{has:function(n){return t(n)!==null},init:function(){t("EXT_color_buffer_float"),t("WEBGL_clip_cull_distance"),t("OES_texture_float_linear"),t("EXT_color_buffer_half_float"),t("WEBGL_multisampled_render_to_texture"),t("WEBGL_render_shared_exponent")},get:function(n){let r=t(n);return r===null&&Ba("WebGLRenderer: "+n+" extension not supported."),r}}}function Rg(i,e,t,n){let r={},s=new WeakMap,a=new FinalizationRegistry(v=>delete r[v]);function o(v){l(v.target)}function l(v){v.index!==null&&e.remove(v.index);for(let m in v.attributes)e.remove(v.attributes[m]);v.removeEventListener("dispose",o),delete r[v.id],a.unregister(v);let M=s.get(v);M&&(e.remove(M),s.delete(v)),n.releaseStatesOfGeometry(v),v.isInstancedBufferGeometry===!0&&delete v._maxInstanceCount,t.memory.geometries--}function c(v,M){return r[M.id]!==void 0||(M.addEventListener("dispose",o),r[M.id]=new WeakRef(M),a.register(M,M.id,M),t.memory.geometries++),M}function d(v){let M=v.attributes;for(let m in M)e.update(M[m],i.ARRAY_BUFFER)}function g(v){let M=v.index,m=v.attributes.position,p=0;if(m===void 0)return;let w=M!==null?M.array.length:m.array.length/3-1,C=m.count>=65535?Ya:qa,A=new C(Math.ceil(w/3)*6,1),P=A.array;if(M!==null){let x=M.array;p=M.version;for(let b=0,H=0;b<w;b+=3){let F=x[b+0],U=x[b+1],V=x[b+2];P[H++]=F,P[H++]=U,P[H++]=U,P[H++]=V,P[H++]=V,P[H++]=F}}else{p=m.version;for(let x=0,b=0;x<w;x+=3){let H=x+0,F=x+1,U=x+2;P[b++]=H,P[b++]=F,P[b++]=F,P[b++]=U,P[b++]=U,P[b++]=H}}A.version=p;let E=s.get(v);E&&e.remove(E),s.set(v,A)}function f(v){let M=s.get(v);if(M){let m=v.index;m!==null&&M.version<m.version&&g(v)}else g(v);return s.get(v)}function h(){for(let v in r){let M=r[v].deref();M!==void 0&&l(M)}}return{get:c,update:d,getWireframeAttribute:f,dispose:h}}function Cg(i,e,t){let n;function r(g){n=g}let s,a;function o(g){s=g.type,a=g.bytesPerElement}function l(g,f){i.drawElements(n,f,s,g*a),t.update(f,n,1)}function c(g,f,h){h!==0&&(i.drawElementsInstanced(n,f,s,g*a,h),t.update(f,n,h))}function d(g,f,h){if(h===0)return;e.get("WEBGL_multi_draw").multiDrawElementsWEBGL(n,f,0,s,g,0,h);let M=0;for(let m=0;m<h;m++)M+=f[m];t.update(M,n,1)}this.setMode=r,this.setIndex=o,this.render=l,this.renderInstances=c,this.renderMultiDraw=d}function Pg(i){let e={geometries:0,textures:0},t={frame:0,calls:0,triangles:0,points:0,lines:0};function n(s,a,o){switch(t.calls++,a){case i.TRIANGLES:t.triangles+=o*(s/3);break;case i.LINES:t.lines+=o*(s/2);break;case i.LINE_STRIP:t.lines+=o*(s-1);break;case i.LINE_LOOP:t.lines+=o*s;break;case i.POINTS:t.points+=o*s;break;default:Ct("WebGLInfo: Unknown draw mode:",a);break}}function r(){t.calls=0,t.triangles=0,t.points=0,t.lines=0}return{memory:e,render:t,programs:null,autoReset:!0,reset:r,update:n}}function Ig(i,e,t){let n=new WeakMap,r=new Tn;function s(a,o,l){let c=a.morphTargetInfluences,d=o.morphAttributes.position||o.morphAttributes.normal||o.morphAttributes.color,g=d!==void 0?d.length:0,f=n.get(o);if(f===void 0||f.count!==g){let H=function(){x.dispose(),n.delete(o),o.removeEventListener("dispose",H)};f!==void 0&&f.texture.dispose();let h=o.morphAttributes.position!==void 0,v=o.morphAttributes.normal!==void 0,M=o.morphAttributes.color!==void 0,m=o.morphAttributes.position||[],p=o.morphAttributes.normal||[],w=o.morphAttributes.color||[],C=0;h===!0&&(C=1),v===!0&&(C=2),M===!0&&(C=3);let A=o.attributes.position.count*C,P=1;A>e.maxTextureSize&&(P=Math.ceil(A/e.maxTextureSize),A=e.maxTextureSize);let E=new Float32Array(A*P*4*g),x=new Wa(E,A,P,g);x.type=yr,x.needsUpdate=!0;let b=C*4;for(let F=0;F<g;F++){let U=m[F],V=p[F],K=w[F],D=A*P*4*F;for(let X=0;X<U.count;X++){let ae=X*b;h===!0&&(r.fromBufferAttribute(U,X),E[D+ae+0]=r.x,E[D+ae+1]=r.y,E[D+ae+2]=r.z,E[D+ae+3]=0),v===!0&&(r.fromBufferAttribute(V,X),E[D+ae+4]=r.x,E[D+ae+5]=r.y,E[D+ae+6]=r.z,E[D+ae+7]=0),M===!0&&(r.fromBufferAttribute(K,X),E[D+ae+8]=r.x,E[D+ae+9]=r.y,E[D+ae+10]=r.z,E[D+ae+11]=K.itemSize===4?r.w:1)}}f={count:g,texture:x,size:new Dt(A,P)},n.set(o,f),o.addEventListener("dispose",H)}if(a.isInstancedMesh===!0&&a.morphTexture!==null)l.getUniforms().setValue(i,"morphTexture",a.morphTexture,t);else{let h=0;for(let M=0;M<c.length;M++)h+=c[M];let v=o.morphTargetsRelative?1:1-h;l.getUniforms().setValue(i,"morphTargetBaseInfluence",v),l.getUniforms().setValue(i,"morphTargetInfluences",c)}l.getUniforms().setValue(i,"morphTargetsTexture",f.texture,t),l.getUniforms().setValue(i,"morphTargetsTextureSize",f.size)}return{update:s}}function Lg(i,e,t,n,r){let s=new WeakMap;function a(c){let d=r.render.frame,g=c.geometry,f=e.get(c,g);if(s.get(f)!==d&&(e.update(f),s.set(f,d)),c.isInstancedMesh&&(c.hasEventListener("dispose",l)===!1&&c.addEventListener("dispose",l),s.get(c)!==d&&(t.update(c.instanceMatrix,i.ARRAY_BUFFER),c.instanceColor!==null&&t.update(c.instanceColor,i.ARRAY_BUFFER),s.set(c,d))),c.isSkinnedMesh){let h=c.skeleton;s.get(h)!==d&&(h.update(),s.set(h,d))}return f}function o(){s=new WeakMap}function l(c){let d=c.target;d.removeEventListener("dispose",l),n.releaseStatesOfObject(d),t.remove(d.instanceMatrix),d.instanceColor!==null&&t.remove(d.instanceColor)}return{update:a,dispose:o}}var Dg={[vu]:"LINEAR_TONE_MAPPING",[_u]:"REINHARD_TONE_MAPPING",[yu]:"CINEON_TONE_MAPPING",[Mu]:"ACES_FILMIC_TONE_MAPPING",[bu]:"AGX_TONE_MAPPING",[wu]:"NEUTRAL_TONE_MAPPING",[Su]:"CUSTOM_TONE_MAPPING"};function Ng(i,e,t,n,r,s){let a=new fi(e,t,{type:i,depthBuffer:r,stencilBuffer:s,samples:n?4:0,storeMultisampledDepthBuffer:!1,storeMultisampledStencilBuffer:!1,resolveDepthBuffer:!1,resolveStencilBuffer:!1}),o=null,l=null,c=null,d=new qr;d.setAttribute("position",new Li([-1,3,0,-1,-1,0,3,-1,0],3)),d.setAttribute("uv",new Li([0,2,0,0,2,0],2));let g=new gl({uniforms:{tDiffuse:{value:null}},vertexShader:`
			precision highp float;

			uniform mat4 modelViewMatrix;
			uniform mat4 projectionMatrix;

			attribute vec3 position;
			attribute vec2 uv;

			varying vec2 vUv;

			void main() {
				vUv = uv;
				gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
			}`,fragmentShader:`
			precision highp float;

			uniform sampler2D tDiffuse;

			varying vec2 vUv;

			#include <tonemapping_pars_fragment>
			#include <colorspace_pars_fragment>

			void main() {
				gl_FragColor = texture2D( tDiffuse, vUv );

				#ifdef LINEAR_TONE_MAPPING
					gl_FragColor.rgb = LinearToneMapping( gl_FragColor.rgb );
				#elif defined( REINHARD_TONE_MAPPING )
					gl_FragColor.rgb = ReinhardToneMapping( gl_FragColor.rgb );
				#elif defined( CINEON_TONE_MAPPING )
					gl_FragColor.rgb = CineonToneMapping( gl_FragColor.rgb );
				#elif defined( ACES_FILMIC_TONE_MAPPING )
					gl_FragColor.rgb = ACESFilmicToneMapping( gl_FragColor.rgb );
				#elif defined( AGX_TONE_MAPPING )
					gl_FragColor.rgb = AgXToneMapping( gl_FragColor.rgb );
				#elif defined( NEUTRAL_TONE_MAPPING )
					gl_FragColor.rgb = NeutralToneMapping( gl_FragColor.rgb );
				#elif defined( CUSTOM_TONE_MAPPING )
					gl_FragColor.rgb = CustomToneMapping( gl_FragColor.rgb );
				#endif

				#ifdef SRGB_TRANSFER
					gl_FragColor = sRGBTransferOETF( gl_FragColor );
				#endif
			}`,depthTest:!1,depthWrite:!1}),f=new Di(d,g),h=new Os(-1,1,1,-1,0,1),v=null,M=null,m=!1,p,w=null,C=[],A=!1;this.setSize=function(P,E){a.setSize(P,E),o!==null&&o.setSize(P,E),l!==null&&l.setSize(P,E);for(let x=0;x<C.length;x++){let b=C[x];b.setSize&&b.setSize(P,E)}},this.setEffects=function(P){C=P,A=C.length>0&&C[0].isRenderPass===!0;let E=a.width,x=a.height;C.length>0&&o===null&&(o=new fi(E,x,{type:Hi,depthBuffer:!1,stencilBuffer:!1}),l=new fi(E,x,{type:Hi,depthBuffer:!1,stencilBuffer:!1}));let b=r===!0&&C.some(H=>H.needsDepthTexture===!0);b!==(a.depthTexture!==null)&&(b===!0&&c===null&&(c=new Yr(E,x),s===!0&&(c.format=Jr,c.type=Vs)),a.dispose(),a.depthTexture=b?c:null,a.resolveDepthBuffer=b,a.storeMultisampledDepthBuffer=b);for(let H=0;H<C.length;H++){let F=C[H];F.setSize&&F.setSize(E,x),b&&F.needsDepthTexture===!0&&F.setDepthTexture&&F.setDepthTexture(c)}},this.begin=function(P,E){if(m||P.toneMapping===hr&&C.length===0)return!1;if(w=E,E!==null){let x=E.width,b=E.height;(a.width!==x||a.height!==b)&&this.setSize(x,b)}return A===!1&&P.setRenderTarget(a),p=P.toneMapping,P.toneMapping=hr,!0},this.hasRenderPass=function(){return A},this.end=function(P,E){P.toneMapping=p,m=!0;let x=a,b=o;for(let H=0;H<C.length;H++){let F=C[H];F.enabled!==!1&&(F.render(P,b,x,E),F.needsSwap!==!1&&(x=b,b=b===o?l:o))}if(v!==P.outputColorSpace||M!==P.toneMapping){v=P.outputColorSpace,M=P.toneMapping,g.defines={},tn.getTransfer(v)===xn&&(g.defines.SRGB_TRANSFER="");let H=Dg[M];H&&(g.defines[H]=""),g.needsUpdate=!0}g.uniforms.tDiffuse.value=x.texture,P.setRenderTarget(w),P.render(f,h),w=null,m=!1},this.isCompositing=function(){return m},this.dispose=function(){a.dispose(),o!==null&&o.dispose(),l!==null&&l.dispose(),d.dispose(),g.dispose()}}var xf=new Gi,vf=new Yr(1,1),_f=new Ja(1),yf=new Wa,Mf=new dl,Sf=new Za,Jd=[],Kd=[],$d=new Float32Array(16),Qd=new Float32Array(9),jd=new Float32Array(4);function Aa(i,e,t){let n=i[0];if(n<=0||n>0)return i;let r=e*t,s=Jd[r];if(s===void 0&&(s=new Float32Array(r),Jd[r]=s),e!==0){n.toArray(s,0);for(let a=1,o=0;a!==e;++a)o+=t,i[a].toArray(s,o)}return s}function ii(i,e){if(i.length!==e.length)return!1;for(let t=0,n=i.length;t<n;t++)if(i[t]!==e[t])return!1;return!0}function ri(i,e){for(let t=0,n=e.length;t<n;t++)i[t]=e[t]}function vc(i,e){let t=Kd[e];t===void 0&&(t=new Int32Array(e),Kd[e]=t);for(let n=0;n!==e;++n)t[n]=i.allocateTextureUnit();return t}function Fg(i,e){let t=this.cache;t[0]!==e&&(i.uniform1f(this.addr,e),t[0]=e)}function Ug(i,e){let t=this.cache;if(e.x!==void 0)(t[0]!==e.x||t[1]!==e.y)&&(i.uniform2f(this.addr,e.x,e.y),t[0]=e.x,t[1]=e.y);else{if(ii(t,e))return;i.uniform2fv(this.addr,e),ri(t,e)}}function Og(i,e){let t=this.cache;if(e.x!==void 0)(t[0]!==e.x||t[1]!==e.y||t[2]!==e.z)&&(i.uniform3f(this.addr,e.x,e.y,e.z),t[0]=e.x,t[1]=e.y,t[2]=e.z);else if(e.r!==void 0)(t[0]!==e.r||t[1]!==e.g||t[2]!==e.b)&&(i.uniform3f(this.addr,e.r,e.g,e.b),t[0]=e.r,t[1]=e.g,t[2]=e.b);else{if(ii(t,e))return;i.uniform3fv(this.addr,e),ri(t,e)}}function Bg(i,e){let t=this.cache;if(e.x!==void 0)(t[0]!==e.x||t[1]!==e.y||t[2]!==e.z||t[3]!==e.w)&&(i.uniform4f(this.addr,e.x,e.y,e.z,e.w),t[0]=e.x,t[1]=e.y,t[2]=e.z,t[3]=e.w);else{if(ii(t,e))return;i.uniform4fv(this.addr,e),ri(t,e)}}function kg(i,e){let t=this.cache,n=e.elements;if(n===void 0){if(ii(t,e))return;i.uniformMatrix2fv(this.addr,!1,e),ri(t,e)}else{if(ii(t,n))return;jd.set(n),i.uniformMatrix2fv(this.addr,!1,jd),ri(t,n)}}function zg(i,e){let t=this.cache,n=e.elements;if(n===void 0){if(ii(t,e))return;i.uniformMatrix3fv(this.addr,!1,e),ri(t,e)}else{if(ii(t,n))return;Qd.set(n),i.uniformMatrix3fv(this.addr,!1,Qd),ri(t,n)}}function Vg(i,e){let t=this.cache,n=e.elements;if(n===void 0){if(ii(t,e))return;i.uniformMatrix4fv(this.addr,!1,e),ri(t,e)}else{if(ii(t,n))return;$d.set(n),i.uniformMatrix4fv(this.addr,!1,$d),ri(t,n)}}function Gg(i,e){let t=this.cache;t[0]!==e&&(i.uniform1i(this.addr,e),t[0]=e)}function Hg(i,e){let t=this.cache;if(e.x!==void 0)(t[0]!==e.x||t[1]!==e.y)&&(i.uniform2i(this.addr,e.x,e.y),t[0]=e.x,t[1]=e.y);else{if(ii(t,e))return;i.uniform2iv(this.addr,e),ri(t,e)}}function Wg(i,e){let t=this.cache;if(e.x!==void 0)(t[0]!==e.x||t[1]!==e.y||t[2]!==e.z)&&(i.uniform3i(this.addr,e.x,e.y,e.z),t[0]=e.x,t[1]=e.y,t[2]=e.z);else{if(ii(t,e))return;i.uniform3iv(this.addr,e),ri(t,e)}}function Xg(i,e){let t=this.cache;if(e.x!==void 0)(t[0]!==e.x||t[1]!==e.y||t[2]!==e.z||t[3]!==e.w)&&(i.uniform4i(this.addr,e.x,e.y,e.z,e.w),t[0]=e.x,t[1]=e.y,t[2]=e.z,t[3]=e.w);else{if(ii(t,e))return;i.uniform4iv(this.addr,e),ri(t,e)}}function qg(i,e){let t=this.cache;t[0]!==e&&(i.uniform1ui(this.addr,e),t[0]=e)}function Yg(i,e){let t=this.cache;if(e.x!==void 0)(t[0]!==e.x||t[1]!==e.y)&&(i.uniform2ui(this.addr,e.x,e.y),t[0]=e.x,t[1]=e.y);else{if(ii(t,e))return;i.uniform2uiv(this.addr,e),ri(t,e)}}function Zg(i,e){let t=this.cache;if(e.x!==void 0)(t[0]!==e.x||t[1]!==e.y||t[2]!==e.z)&&(i.uniform3ui(this.addr,e.x,e.y,e.z),t[0]=e.x,t[1]=e.y,t[2]=e.z);else{if(ii(t,e))return;i.uniform3uiv(this.addr,e),ri(t,e)}}function Jg(i,e){let t=this.cache;if(e.x!==void 0)(t[0]!==e.x||t[1]!==e.y||t[2]!==e.z||t[3]!==e.w)&&(i.uniform4ui(this.addr,e.x,e.y,e.z,e.w),t[0]=e.x,t[1]=e.y,t[2]=e.z,t[3]=e.w);else{if(ii(t,e))return;i.uniform4uiv(this.addr,e),ri(t,e)}}function _c(i){return i.version===0&&(i.compareFunction=Uu,i.needsUpdate=!0),i}function Kg(i,e,t){let n=this.cache,r=t.allocateTextureUnit();n[0]!==r&&(i.uniform1i(this.addr,r),n[0]=r);let s;this.type===i.SAMPLER_2D_SHADOW?s=_c(vf):s=xf,t.setTexture2D(e||s,r)}function $g(i,e,t){let n=this.cache,r=t.allocateTextureUnit();n[0]!==r&&(i.uniform1i(this.addr,r),n[0]=r),t.setTexture3D(e||Mf,r)}function Qg(i,e,t){let n=this.cache,r=t.allocateTextureUnit();n[0]!==r&&(i.uniform1i(this.addr,r),n[0]=r);let s;this.type===i.SAMPLER_CUBE_SHADOW?s=_c(_f):s=Sf,t.setTextureCube(e||s,r)}function jg(i,e,t){let n=this.cache,r=t.allocateTextureUnit();n[0]!==r&&(i.uniform1i(this.addr,r),n[0]=r),t.setTexture2DArray(e||yf,r)}function ex(i){switch(i){case 5126:return Fg;case 35664:return Ug;case 35665:return Og;case 35666:return Bg;case 35674:return kg;case 35675:return zg;case 35676:return Vg;case 5124:case 35670:return Gg;case 35667:case 35671:return Hg;case 35668:case 35672:return Wg;case 35669:case 35673:return Xg;case 5125:return qg;case 36294:return Yg;case 36295:return Zg;case 36296:return Jg;case 35678:case 36198:case 36298:case 36306:case 35682:return Kg;case 35679:case 36299:case 36307:return $g;case 35680:case 36300:case 36308:case 36293:return Qg;case 36289:case 36303:case 36311:case 36292:return jg}}function tx(i,e){i.uniform1fv(this.addr,e)}function nx(i,e){let t=Aa(e,this.size,2);i.uniform2fv(this.addr,t)}function ix(i,e){let t=Aa(e,this.size,3);i.uniform3fv(this.addr,t)}function rx(i,e){let t=Aa(e,this.size,4);i.uniform4fv(this.addr,t)}function sx(i,e){let t=Aa(e,this.size,4);i.uniformMatrix2fv(this.addr,!1,t)}function ax(i,e){let t=Aa(e,this.size,9);i.uniformMatrix3fv(this.addr,!1,t)}function ox(i,e){let t=Aa(e,this.size,16);i.uniformMatrix4fv(this.addr,!1,t)}function lx(i,e){i.uniform1iv(this.addr,e)}function cx(i,e){i.uniform2iv(this.addr,e)}function ux(i,e){i.uniform3iv(this.addr,e)}function hx(i,e){i.uniform4iv(this.addr,e)}function dx(i,e){i.uniform1uiv(this.addr,e)}function fx(i,e){i.uniform2uiv(this.addr,e)}function px(i,e){i.uniform3uiv(this.addr,e)}function mx(i,e){i.uniform4uiv(this.addr,e)}function gx(i,e,t){let n=this.cache,r=e.length,s=vc(t,r);ii(n,s)||(i.uniform1iv(this.addr,s),ri(n,s));let a;this.type===i.SAMPLER_2D_SHADOW?a=_c(vf):a=xf;for(let o=0;o!==r;++o)t.setTexture2D(e[o]||a,s[o])}function xx(i,e,t){let n=this.cache,r=e.length,s=vc(t,r);ii(n,s)||(i.uniform1iv(this.addr,s),ri(n,s));for(let a=0;a!==r;++a)t.setTexture3D(e[a]||Mf,s[a])}function vx(i,e,t){let n=this.cache,r=e.length,s=vc(t,r);ii(n,s)||(i.uniform1iv(this.addr,s),ri(n,s));let a;this.type===i.SAMPLER_CUBE_SHADOW?a=_c(_f):a=Sf;for(let o=0;o!==r;++o)t.setTextureCube(e[o]||a,s[o])}function _x(i,e,t){let n=this.cache,r=e.length,s=vc(t,r);ii(n,s)||(i.uniform1iv(this.addr,s),ri(n,s));for(let a=0;a!==r;++a)t.setTexture2DArray(e[a]||yf,s[a])}function yx(i){switch(i){case 5126:return tx;case 35664:return nx;case 35665:return ix;case 35666:return rx;case 35674:return sx;case 35675:return ax;case 35676:return ox;case 5124:case 35670:return lx;case 35667:case 35671:return cx;case 35668:case 35672:return ux;case 35669:case 35673:return hx;case 5125:return dx;case 36294:return fx;case 36295:return px;case 36296:return mx;case 35678:case 36198:case 36298:case 36306:case 35682:return gx;case 35679:case 36299:case 36307:return xx;case 35680:case 36300:case 36308:case 36293:return vx;case 36289:case 36303:case 36311:case 36292:return _x}}var qu=class{constructor(e,t,n){this.id=e,this.addr=n,this.cache=[],this.type=t.type,this.setValue=ex(t.type)}},Yu=class{constructor(e,t,n){this.id=e,this.addr=n,this.cache=[],this.type=t.type,this.size=t.size,this.setValue=yx(t.type)}},Zu=class{constructor(e){this.id=e,this.seq=[],this.map={}}setValue(e,t,n){let r=this.seq;for(let s=0,a=r.length;s!==a;++s){let o=r[s];o.setValue(e,t[o.id],n)}}},Wu=/(\w+)(\])?(\[|\.)?/g;function ef(i,e){i.seq.push(e),i.map[e.id]=e}function Mx(i,e,t){let n=i.name,r=n.length;for(Wu.lastIndex=0;;){let s=Wu.exec(n),a=Wu.lastIndex,o=s[1],l=s[2]==="]",c=s[3];if(l&&(o=o|0),c===void 0||c==="["&&a+2===r){ef(t,c===void 0?new qu(o,i,e):new Yu(o,i,e));break}else{let g=t.map[o];g===void 0&&(g=new Zu(o),ef(t,g)),t=g}}}var wa=class{constructor(e,t){this.seq=[],this.map={};let n=e.getProgramParameter(t,e.ACTIVE_UNIFORMS);for(let a=0;a<n;++a){let o=e.getActiveUniform(t,a),l=e.getUniformLocation(t,o.name);Mx(o,l,this)}let r=[],s=[];for(let a of this.seq)a.type===e.SAMPLER_2D_SHADOW||a.type===e.SAMPLER_CUBE_SHADOW||a.type===e.SAMPLER_2D_ARRAY_SHADOW?r.push(a):s.push(a);r.length>0&&(this.seq=r.concat(s))}setValue(e,t,n,r){let s=this.map[t];s!==void 0&&s.setValue(e,n,r)}setOptional(e,t,n){let r=t[n];r!==void 0&&this.setValue(e,n,r)}static upload(e,t,n,r){for(let s=0,a=t.length;s!==a;++s){let o=t[s],l=n[o.id];l.needsUpdate!==!1&&o.setValue(e,l.value,r)}}static seqWithValue(e,t){let n=[];for(let r=0,s=e.length;r!==s;++r){let a=e[r];a.id in t&&n.push(a)}return n}};function tf(i,e,t){let n=i.createShader(e);return i.shaderSource(n,t),i.compileShader(n),n}var Sx=37297,bx=0;function wx(i,e){let t=i.split(`
`),n=[],r=Math.max(e-6,0),s=Math.min(e+6,t.length);for(let a=r;a<s;a++){let o=a+1;n.push(`${o===e?">":" "} ${o}: ${t[a]}`)}return n.join(`
`)}var nf=new Nt;function Tx(i){tn._getMatrix(nf,tn.workingColorSpace,i);let e=`mat3( ${nf.elements.map(t=>t.toFixed(4))} )`;switch(tn.getTransfer(i)){case Va:return[e,"LinearTransferOETF"];case xn:return[e,"sRGBTransferOETF"];default:return bt("WebGLProgram: Unsupported color space: ",i),[e,"LinearTransferOETF"]}}function rf(i,e,t){let n=i.getShaderParameter(e,i.COMPILE_STATUS),s=(i.getShaderInfoLog(e)||"").trim();if(n&&s==="")return"";let a=/ERROR: 0:(\d+)/.exec(s);if(a){let o=parseInt(a[1]);return t.toUpperCase()+`

`+s+`

`+wx(i.getShaderSource(e),o)}else return s}function Ax(i,e){let t=Tx(e);return[`vec4 ${i}( vec4 value ) {`,`	return ${t[1]}( vec4( ${t[0]} * value.rgb, value.a ) );`,"}"].join(`
`)}var Ex={[vu]:"Linear",[_u]:"Reinhard",[yu]:"Cineon",[Mu]:"ACESFilmic",[bu]:"AgX",[wu]:"Neutral",[Su]:"Custom"};function Rx(i,e){let t=Ex[e];return t===void 0?(bt("WebGLProgram: Unsupported toneMapping:",e),"vec3 "+i+"( vec3 color ) { return LinearToneMapping( color ); }"):"vec3 "+i+"( vec3 color ) { return "+t+"ToneMapping( color ); }"}var gc=new J;function Cx(){tn.getLuminanceCoefficients(gc);let i=gc.x.toFixed(4),e=gc.y.toFixed(4),t=gc.z.toFixed(4);return["float luminance( const in vec3 rgb ) {",`	const vec3 weights = vec3( ${i}, ${e}, ${t} );`,"	return dot( weights, rgb );","}"].join(`
`)}function Px(i){return[i.extensionClipCullDistance?"#extension GL_ANGLE_clip_cull_distance : require":"",i.extensionMultiDraw?"#extension GL_ANGLE_multi_draw : require":""].filter(uo).join(`
`)}function Ix(i){let e=[];for(let t in i){let n=i[t];n!==!1&&e.push("#define "+t+" "+n)}return e.join(`
`)}function Lx(i,e){let t={},n=i.getProgramParameter(e,i.ACTIVE_ATTRIBUTES);for(let r=0;r<n;r++){let s=i.getActiveAttrib(e,r),a=s.name,o=1;s.type===i.FLOAT_MAT2&&(o=2),s.type===i.FLOAT_MAT3&&(o=3),s.type===i.FLOAT_MAT4&&(o=4),t[a]={type:s.type,location:i.getAttribLocation(e,a),locationSize:o}}return t}function uo(i){return i!==""}function sf(i,e){let t=e.numSpotLightShadows+e.numSpotLightMaps-e.numSpotLightShadowsWithMaps;return i.replace(/NUM_SUN_LIGHTS/g,e.numSunLights).replace(/NUM_DIR_LIGHTS/g,e.numDirLights).replace(/NUM_SPOT_LIGHTS/g,e.numSpotLights).replace(/NUM_SPOT_LIGHT_MAPS/g,e.numSpotLightMaps).replace(/NUM_SPOT_LIGHT_COORDS/g,t).replace(/NUM_RECT_AREA_LIGHTS/g,e.numRectAreaLights).replace(/NUM_POINT_LIGHTS/g,e.numPointLights).replace(/NUM_HEMI_LIGHTS/g,e.numHemiLights).replace(/NUM_SUN_LIGHT_SHADOWS/g,e.numSunLightShadows).replace(/NUM_DIR_LIGHT_SHADOWS/g,e.numDirLightShadows).replace(/NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS/g,e.numSpotLightShadowsWithMaps).replace(/NUM_SPOT_LIGHT_SHADOWS/g,e.numSpotLightShadows).replace(/NUM_POINT_LIGHT_SHADOWS/g,e.numPointLightShadows).replace(/NUM_LIGHT_PROBE_GRIDS/g,e.numLightProbeGrids)}function af(i,e){return i.replace(/NUM_CLIPPING_PLANES/g,e.numClippingPlanes).replace(/UNION_CLIPPING_PLANES/g,e.numClippingPlanes-e.numClipIntersection)}var Dx=/^[ \t]*#include +<([\w\d./]+)>/gm;function Ju(i){return i.replace(Dx,Nx)}function Nx(i,e){let t=Zt[e];if(t===void 0)throw new Error("THREE.WebGLProgram: Can not resolve #include <"+e+">");return Ju(t)}var Fx=/#pragma unroll_loop_start\s+for\s*\(\s*int\s+i\s*=\s*(\d+)\s*;\s*i\s*<\s*(\d+)\s*;\s*i\s*\+\+\s*\)\s*{([\s\S]+?)}\s+#pragma unroll_loop_end/g;function of(i){return i.replace(Fx,Ux)}function Ux(i,e,t,n){let r="";for(let s=parseInt(e);s<parseInt(t);s++)r+=n.replace(/\[\s*i\s*\]/g,"[ "+s+" ]").replace(/UNROLLED_LOOP_INDEX/g,s);return r}function lf(i){let e=`precision ${i.precision} float;
	precision ${i.precision} int;
	precision ${i.precision} sampler2D;
	precision ${i.precision} samplerCube;
	precision ${i.precision} sampler3D;
	precision ${i.precision} sampler2DArray;
	precision ${i.precision} sampler2DShadow;
	precision ${i.precision} samplerCubeShadow;
	precision ${i.precision} sampler2DArrayShadow;
	precision ${i.precision} isampler2D;
	precision ${i.precision} isampler3D;
	precision ${i.precision} isamplerCube;
	precision ${i.precision} isampler2DArray;
	precision ${i.precision} usampler2D;
	precision ${i.precision} usampler3D;
	precision ${i.precision} usamplerCube;
	precision ${i.precision} usampler2DArray;
	`;return i.precision==="highp"?e+=`
#define HIGH_PRECISION`:i.precision==="mediump"?e+=`
#define MEDIUM_PRECISION`:i.precision==="lowp"&&(e+=`
#define LOW_PRECISION`),e}var Ox={[eo]:"SHADOWMAP_TYPE_PCF",[ya]:"SHADOWMAP_TYPE_VSM"};function Bx(i){return Ox[i.shadowMapType]||"SHADOWMAP_TYPE_BASIC"}var kx={[Sa]:"ENVMAP_MODE_REFRACTION"};function zx(i){return i.envMap===!1?"ENVMAP_MODE_REFLECTION":kx[i.envMapMode]||"ENVMAP_MODE_REFLECTION"}var Vx={[xu]:"ENVMAP_BLENDING_MULTIPLY",[wd]:"ENVMAP_BLENDING_MIX",[Td]:"ENVMAP_BLENDING_ADD"};function Gx(i){return i.envMap===!1?"ENVMAP_BLENDING_NONE":Vx[i.combine]||"ENVMAP_BLENDING_NONE"}function Hx(i,e,t,n){let r=i.getContext(),s=t.defines,a=t.vertexShader,o=t.fragmentShader,l=Bx(t),c=t.envMapPMREM===!0?"ENVMAP_TYPE_PMREM":"ENVMAP_TYPE_CUBE",d=zx(t),g=Gx(t),f=Px(t),h=Ix(s),v=r.createProgram(),M,m,p=t.glslVersion?"#version "+t.glslVersion+`
`:"";t.isRawShaderMaterial?(M=["#define SHADER_TYPE "+t.shaderType,"#define SHADER_NAME "+t.shaderName,h].filter(uo).join(`
`),M.length>0&&(M+=`
`),m=["#define SHADER_TYPE "+t.shaderType,"#define SHADER_NAME "+t.shaderName,h].filter(uo).join(`
`),m.length>0&&(m+=`
`)):(M=[lf(t),"#define SHADER_TYPE "+t.shaderType,"#define SHADER_NAME "+t.shaderName,h,t.extensionClipCullDistance?"#define USE_CLIP_DISTANCE":"",t.batching?"#define USE_BATCHING":"",t.batchingColor?"#define USE_BATCHING_COLOR":"",t.instancing?"#define USE_INSTANCING":"",t.instancingColor?"#define USE_INSTANCING_COLOR":"",t.instancingMorph?"#define USE_INSTANCING_MORPH":"",t.useFog&&t.fog?"#define USE_FOG":"",t.useFog&&t.fogExp2?"#define FOG_EXP2":"",t.map?"#define USE_MAP":"",t.envMap?"#define USE_ENVMAP":"",t.envMap?"#define "+d:"",t.lightMap?"#define USE_LIGHTMAP":"",t.aoMap?"#define USE_AOMAP":"",t.bumpMap?"#define USE_BUMPMAP":"",t.normalMap?"#define USE_NORMALMAP":"",t.normalMapObjectSpace?"#define USE_NORMALMAP_OBJECTSPACE":"",t.normalMapTangentSpace?"#define USE_NORMALMAP_TANGENTSPACE":"",t.displacementMap?"#define USE_DISPLACEMENTMAP":"",t.emissiveMap?"#define USE_EMISSIVEMAP":"",t.anisotropy?"#define USE_ANISOTROPY":"",t.anisotropyMap?"#define USE_ANISOTROPYMAP":"",t.clearcoatMap?"#define USE_CLEARCOATMAP":"",t.clearcoatRoughnessMap?"#define USE_CLEARCOAT_ROUGHNESSMAP":"",t.clearcoatNormalMap?"#define USE_CLEARCOAT_NORMALMAP":"",t.diffuseRoughnessMap?"#define USE_DIFFUSE_ROUGHNESSMAP":"",t.iridescenceMap?"#define USE_IRIDESCENCEMAP":"",t.iridescenceThicknessMap?"#define USE_IRIDESCENCE_THICKNESSMAP":"",t.specularMap?"#define USE_SPECULARMAP":"",t.specularColorMap?"#define USE_SPECULAR_COLORMAP":"",t.specularIntensityMap?"#define USE_SPECULAR_INTENSITYMAP":"",t.roughnessMap?"#define USE_ROUGHNESSMAP":"",t.metalnessMap?"#define USE_METALNESSMAP":"",t.alphaMap?"#define USE_ALPHAMAP":"",t.alphaHash?"#define USE_ALPHAHASH":"",t.transmission?"#define USE_TRANSMISSION":"",t.transmissionMap?"#define USE_TRANSMISSIONMAP":"",t.thicknessMap?"#define USE_THICKNESSMAP":"",t.sheenColorMap?"#define USE_SHEEN_COLORMAP":"",t.sheenRoughnessMap?"#define USE_SHEEN_ROUGHNESSMAP":"",t.mapUv?"#define MAP_UV "+t.mapUv:"",t.alphaMapUv?"#define ALPHAMAP_UV "+t.alphaMapUv:"",t.lightMapUv?"#define LIGHTMAP_UV "+t.lightMapUv:"",t.aoMapUv?"#define AOMAP_UV "+t.aoMapUv:"",t.emissiveMapUv?"#define EMISSIVEMAP_UV "+t.emissiveMapUv:"",t.bumpMapUv?"#define BUMPMAP_UV "+t.bumpMapUv:"",t.normalMapUv?"#define NORMALMAP_UV "+t.normalMapUv:"",t.displacementMapUv?"#define DISPLACEMENTMAP_UV "+t.displacementMapUv:"",t.metalnessMapUv?"#define METALNESSMAP_UV "+t.metalnessMapUv:"",t.roughnessMapUv?"#define ROUGHNESSMAP_UV "+t.roughnessMapUv:"",t.anisotropyMapUv?"#define ANISOTROPYMAP_UV "+t.anisotropyMapUv:"",t.clearcoatMapUv?"#define CLEARCOATMAP_UV "+t.clearcoatMapUv:"",t.clearcoatNormalMapUv?"#define CLEARCOAT_NORMALMAP_UV "+t.clearcoatNormalMapUv:"",t.clearcoatRoughnessMapUv?"#define CLEARCOAT_ROUGHNESSMAP_UV "+t.clearcoatRoughnessMapUv:"",t.diffuseRoughnessMapUv?"#define DIFFUSE_ROUGHNESSMAP_UV "+t.diffuseRoughnessMapUv:"",t.iridescenceMapUv?"#define IRIDESCENCEMAP_UV "+t.iridescenceMapUv:"",t.iridescenceThicknessMapUv?"#define IRIDESCENCE_THICKNESSMAP_UV "+t.iridescenceThicknessMapUv:"",t.sheenColorMapUv?"#define SHEEN_COLORMAP_UV "+t.sheenColorMapUv:"",t.sheenRoughnessMapUv?"#define SHEEN_ROUGHNESSMAP_UV "+t.sheenRoughnessMapUv:"",t.specularMapUv?"#define SPECULARMAP_UV "+t.specularMapUv:"",t.specularColorMapUv?"#define SPECULAR_COLORMAP_UV "+t.specularColorMapUv:"",t.specularIntensityMapUv?"#define SPECULAR_INTENSITYMAP_UV "+t.specularIntensityMapUv:"",t.transmissionMapUv?"#define TRANSMISSIONMAP_UV "+t.transmissionMapUv:"",t.thicknessMapUv?"#define THICKNESSMAP_UV "+t.thicknessMapUv:"",t.vertexTangents&&t.flatShading===!1?"#define USE_TANGENT":"",t.vertexNormals?"#define HAS_NORMAL":"",t.vertexColors?"#define USE_COLOR":"",t.vertexAlphas?"#define USE_COLOR_ALPHA":"",t.vertexUv1s?"#define USE_UV1":"",t.vertexUv2s?"#define USE_UV2":"",t.vertexUv3s?"#define USE_UV3":"",t.pointsUvs?"#define USE_POINTS_UV":"",t.flatShading?"#define FLAT_SHADED":"",t.skinning?"#define USE_SKINNING":"",t.morphTargets?"#define USE_MORPHTARGETS":"",t.morphNormals&&t.flatShading===!1?"#define USE_MORPHNORMALS":"",t.morphColors?"#define USE_MORPHCOLORS":"",t.morphTargetsCount>0?"#define MORPHTARGETS_TEXTURE_STRIDE "+t.morphTextureStride:"",t.morphTargetsCount>0?"#define MORPHTARGETS_COUNT "+t.morphTargetsCount:"",t.doubleSided?"#define DOUBLE_SIDED":"",t.flipSided?"#define FLIP_SIDED":"",t.shadowMapEnabled?"#define USE_SHADOWMAP":"",t.shadowMapEnabled?"#define "+l:"",t.sizeAttenuation?"#define USE_SIZEATTENUATION":"",t.numLightProbes>0?"#define USE_LIGHT_PROBES":"",t.logarithmicDepthBuffer?"#define USE_LOGARITHMIC_DEPTH_BUFFER":"",t.reversedDepthBuffer?"#define USE_REVERSED_DEPTH_BUFFER":"","uniform mat4 modelMatrix;","uniform mat4 modelViewMatrix;","uniform mat4 projectionMatrix;","uniform mat4 viewMatrix;","uniform mat3 normalMatrix;","uniform vec3 cameraPosition;","uniform bool isOrthographic;","#ifdef USE_INSTANCING","	attribute mat4 instanceMatrix;","#endif","#ifdef USE_INSTANCING_COLOR","	attribute vec3 instanceColor;","#endif","#ifdef USE_INSTANCING_MORPH","	uniform sampler2D morphTexture;","#endif","attribute vec3 position;","attribute vec3 normal;","attribute vec2 uv;","#ifdef USE_UV1","	attribute vec2 uv1;","#endif","#ifdef USE_UV2","	attribute vec2 uv2;","#endif","#ifdef USE_UV3","	attribute vec2 uv3;","#endif","#ifdef USE_TANGENT","	attribute vec4 tangent;","#endif","#if defined( USE_COLOR_ALPHA )","	attribute vec4 color;","#elif defined( USE_COLOR )","	attribute vec3 color;","#endif","#ifdef USE_SKINNING","	attribute vec4 skinIndex;","	attribute vec4 skinWeight;","#endif",`
`].filter(uo).join(`
`),m=[lf(t),"#define SHADER_TYPE "+t.shaderType,"#define SHADER_NAME "+t.shaderName,h,t.useFog&&t.fog?"#define USE_FOG":"",t.useFog&&t.fogExp2?"#define FOG_EXP2":"",t.alphaToCoverage?"#define ALPHA_TO_COVERAGE":"",t.map?"#define USE_MAP":"",t.matcap?"#define USE_MATCAP":"",t.envMap?"#define USE_ENVMAP":"",t.envMap?"#define "+c:"",t.envMap?"#define "+d:"",t.envMap?"#define "+g:"",t.envMapPMREM?"#define ENVMAP_MAX_LOD "+t.envMapMaxLod+".0":"",t.envMapPMREM?"#define ENVMAP_SIZE "+t.envMapSize+".0":"",t.lightMap?"#define USE_LIGHTMAP":"",t.aoMap?"#define USE_AOMAP":"",t.bumpMap?"#define USE_BUMPMAP":"",t.normalMap?"#define USE_NORMALMAP":"",t.normalMapObjectSpace?"#define USE_NORMALMAP_OBJECTSPACE":"",t.normalMapTangentSpace?"#define USE_NORMALMAP_TANGENTSPACE":"",t.packedNormalMap?"#define USE_PACKED_NORMALMAP":"",t.emissiveMap?"#define USE_EMISSIVEMAP":"",t.anisotropy?"#define USE_ANISOTROPY":"",t.anisotropyMap?"#define USE_ANISOTROPYMAP":"",t.clearcoat?"#define USE_CLEARCOAT":"",t.clearcoatMap?"#define USE_CLEARCOATMAP":"",t.clearcoatRoughnessMap?"#define USE_CLEARCOAT_ROUGHNESSMAP":"",t.clearcoatNormalMap?"#define USE_CLEARCOAT_NORMALMAP":"",t.diffuseRoughness?"#define USE_DIFFUSE_ROUGHNESS":"",t.diffuseRoughnessMap?"#define USE_DIFFUSE_ROUGHNESSMAP":"",t.dispersion?"#define USE_DISPERSION":"",t.retroreflection?"#define USE_RETROREFLECTION":"",t.iridescence?"#define USE_IRIDESCENCE":"",t.iridescenceMap?"#define USE_IRIDESCENCEMAP":"",t.iridescenceThicknessMap?"#define USE_IRIDESCENCE_THICKNESSMAP":"",t.specularMap?"#define USE_SPECULARMAP":"",t.specularColorMap?"#define USE_SPECULAR_COLORMAP":"",t.specularIntensityMap?"#define USE_SPECULAR_INTENSITYMAP":"",t.roughnessMap?"#define USE_ROUGHNESSMAP":"",t.metalnessMap?"#define USE_METALNESSMAP":"",t.alphaMap?"#define USE_ALPHAMAP":"",t.alphaTest?"#define USE_ALPHATEST":"",t.alphaHash?"#define USE_ALPHAHASH":"",t.sheen?"#define USE_SHEEN":"",t.sheenColorMap?"#define USE_SHEEN_COLORMAP":"",t.sheenRoughnessMap?"#define USE_SHEEN_ROUGHNESSMAP":"",t.transmission?"#define USE_TRANSMISSION":"",t.transmissionMap?"#define USE_TRANSMISSIONMAP":"",t.thicknessMap?"#define USE_THICKNESSMAP":"",t.vertexTangents&&t.flatShading===!1?"#define USE_TANGENT":"",t.vertexColors||t.instancingColor?"#define USE_COLOR":"",t.vertexAlphas||t.batchingColor?"#define USE_COLOR_ALPHA":"",t.vertexUv1s?"#define USE_UV1":"",t.vertexUv2s?"#define USE_UV2":"",t.vertexUv3s?"#define USE_UV3":"",t.pointsUvs?"#define USE_POINTS_UV":"",t.gradientMap?"#define USE_GRADIENTMAP":"",t.flatShading?"#define FLAT_SHADED":"",t.doubleSided?"#define DOUBLE_SIDED":"",t.flipSided?"#define FLIP_SIDED":"",t.shadowMapEnabled?"#define USE_SHADOWMAP":"",t.shadowMapEnabled?"#define "+l:"",t.premultipliedAlpha?"#define PREMULTIPLIED_ALPHA":"",t.numLightProbes>0?"#define USE_LIGHT_PROBES":"",t.decodeVideoTexture?"#define DECODE_VIDEO_TEXTURE":"",t.decodeVideoTextureEmissive?"#define DECODE_VIDEO_TEXTURE_EMISSIVE":"",t.logarithmicDepthBuffer?"#define USE_LOGARITHMIC_DEPTH_BUFFER":"",t.reversedDepthBuffer?"#define USE_REVERSED_DEPTH_BUFFER":"","uniform mat4 viewMatrix;","uniform vec3 cameraPosition;","uniform bool isOrthographic;",t.toneMapping!==hr?"#define TONE_MAPPING":"",t.toneMapping!==hr?Zt.tonemapping_pars_fragment:"",t.toneMapping!==hr?Rx("toneMapping",t.toneMapping):"",t.dithering?"#define DITHERING":"",t.opaque?"#define OPAQUE":"",Zt.colorspace_pars_fragment,Ax("linearToOutputTexel",t.outputColorSpace),Cx(),t.useDepthPacking?"#define DEPTH_PACKING "+t.depthPacking:"",`
`].filter(uo).join(`
`)),a=Ju(a),a=sf(a,t),a=af(a,t),o=Ju(o),o=sf(o,t),o=af(o,t),a=of(a),o=of(o),t.isRawShaderMaterial!==!0&&(p=`#version 300 es
`,M=[f,"#define attribute in","#define varying out","#define texture2D texture"].join(`
`)+`
`+M,m=["#define varying in",t.glslVersion===Ou?"":"layout(location = 0) out highp vec4 pc_fragColor;",t.glslVersion===Ou?"":"#define gl_FragColor pc_fragColor","#define gl_FragDepthEXT gl_FragDepth","#define texture2D texture","#define textureCube texture","#define texture2DProj textureProj","#define texture2DLodEXT textureLod","#define texture2DProjLodEXT textureProjLod","#define textureCubeLodEXT textureLod","#define texture2DGradEXT textureGrad","#define texture2DProjGradEXT textureProjGrad","#define textureCubeGradEXT textureGrad"].join(`
`)+`
`+m);let w=p+M+a,C=p+m+o,A=tf(r,r.VERTEX_SHADER,w),P=tf(r,r.FRAGMENT_SHADER,C);r.attachShader(v,A),r.attachShader(v,P),t.index0AttributeName!==void 0?r.bindAttribLocation(v,0,t.index0AttributeName):t.hasPositionAttribute===!0&&r.bindAttribLocation(v,0,"position"),r.linkProgram(v);function E(F){if(i.debug.checkShaderErrors){let U=r.getProgramInfoLog(v)||"",V=r.getShaderInfoLog(A)||"",K=r.getShaderInfoLog(P)||"",D=U.trim(),X=V.trim(),ae=K.trim(),W=!0,he=!0;if(r.getProgramParameter(v,r.LINK_STATUS)===!1)if(W=!1,typeof i.debug.onShaderError=="function")i.debug.onShaderError(r,v,A,P);else{let $=rf(r,A,"vertex"),ce=rf(r,P,"fragment");Ct("WebGLProgram: Shader Error "+r.getError()+" - VALIDATE_STATUS "+r.getProgramParameter(v,r.VALIDATE_STATUS)+`

Material Name: `+F.name+`
Material Type: `+F.type+`

Program Info Log: `+D+`
`+$+`
`+ce)}else D!==""?bt("WebGLProgram: Program Info Log:",D):(X===""||ae==="")&&(he=!1);he&&(F.diagnostics={runnable:W,programLog:D,vertexShader:{log:X,prefix:M},fragmentShader:{log:ae,prefix:m}})}r.deleteShader(A),r.deleteShader(P),x=new wa(r,v),b=Lx(r,v)}let x;this.getUniforms=function(){return x===void 0&&E(this),x};let b;this.getAttributes=function(){return b===void 0&&E(this),b};let H=t.rendererExtensionParallelShaderCompile===!1;return this.isReady=function(){return H===!1&&(H=r.getProgramParameter(v,Sx)),H},this.destroy=function(){n.releaseStatesOfProgram(this),r.deleteProgram(v),this.program=void 0},this.type=t.shaderType,this.name=t.shaderName,this.id=bx++,this.cacheKey=e,this.usedTimes=1,this.program=v,this.vertexShader=A,this.fragmentShader=P,this}var Wx=0,Ku=class{constructor(){this.shaderCache=new Map,this.materialCache=new Map}update(e,t,n){let r=this._getShaderCacheForMaterial(e);return r.has(t)===!1&&(r.add(t),t.usedTimes++),r.has(n)===!1&&(r.add(n),n.usedTimes++),this}remove(e){let t=this.materialCache.get(e);for(let n of t)n.usedTimes--,n.usedTimes===0&&this.shaderCache.delete(n.code);return this.materialCache.delete(e),this}getVertexShaderStage(e){return this._getShaderStage(e.vertexShader)}getFragmentShaderStage(e){return this._getShaderStage(e.fragmentShader)}dispose(){this.shaderCache.clear(),this.materialCache.clear()}_getShaderCacheForMaterial(e){let t=this.materialCache,n=t.get(e);return n===void 0&&(n=new Set,t.set(e,n)),n}_getShaderStage(e){let t=this.shaderCache,n=t.get(e);return n===void 0&&(n=new $u(e),t.set(e,n)),n}},$u=class{constructor(e){this.id=Wx++,this.code=e,this.usedTimes=0}};function Xx(i){return i===As||i===ao||i===oo}function qx(i,e,t,n,r,s){let a=new Xa,o=new Ku,l=new Set,c=[],d=new Map,g=n.logarithmicDepthBuffer,f={MeshDepthMaterial:"depth",MeshDistanceMaterial:"distance",MeshNormalMaterial:"normal",MeshBasicMaterial:"basic",MeshLambertMaterial:"lambert",MeshPhongMaterial:"phong",MeshToonMaterial:"toon",MeshStandardMaterial:"physical",MeshPhysicalMaterial:"physical",MeshMatcapMaterial:"matcap",LineBasicMaterial:"basic",LineDashedMaterial:"dashed",PointsMaterial:"points",ShadowMaterial:"shadow",SpriteMaterial:"sprite"};function h(x){return l.add(x),x===0?"uv":`uv${x}`}function v(x,b,H,F,U,V){let K=F.fog,D=U.geometry,X=x.isMeshStandardMaterial||x.isMeshLambertMaterial||x.isMeshPhongMaterial?F.environment:null,ae=x.isMeshStandardMaterial||x.isMeshLambertMaterial&&!x.envMap||x.isMeshPhongMaterial&&!x.envMap,W=e.get(x.envMap||X,ae),he=f[x.type],$=n.precision;x.precision!==null&&($=n.getMaxPrecision(x.precision),$!==x.precision&&bt("WebGLProgram.getParameters:",x.precision,"not supported, using",$,"instead."));let ce=D.morphAttributes.position||D.morphAttributes.normal||D.morphAttributes.color,fe=ce!==void 0?ce.length:0,qe=0;D.morphAttributes.position!==void 0&&(qe=1),D.morphAttributes.normal!==void 0&&(qe=2),D.morphAttributes.color!==void 0&&(qe=3);let it,te,Te,Ve;if(he){let Pe=Dr[he];it=Pe.vertexShader,te=Pe.fragmentShader}else{it=x.vertexShader,te=x.fragmentShader;let Pe=o.getVertexShaderStage(x),zt=o.getFragmentShaderStage(x);o.update(x,Pe,zt),Te=Pe.id,Ve=zt.id}let at=i.getRenderTarget(),Ue=i.state.buffers.depth.getReversed(),ht=U.isInstancedMesh===!0,Wt=U.isBatchedMesh===!0,dt=!!x.map,nn=!!x.matcap,jt=!!W,Et=jt&&W.isPMREMTexture===!0,Mn=!!x.aoMap,mn=!!x.lightMap,kn=!!x.bumpMap&&x.wireframe===!1,kt=!!x.normalMap,ft=!!x.displacementMap,ln=!!x.emissiveMap,Cn=!!x.metalnessMap,Dn=!!x.roughnessMap,Pn=x.anisotropy>0,N=x.clearcoat>0,Sn=x.diffuseRoughness>0,cn=x.dispersion>0,Ft=x.retroreflectivity>0,Le=x.iridescence>0,un=x.sheen>0,ct=x.transmission>0,G=Pn&&!!x.anisotropyMap,T=N&&!!x.clearcoatMap,_=N&&!!x.clearcoatNormalMap,O=N&&!!x.clearcoatRoughnessMap,pe=Sn&&!!x.diffuseRoughnessMap,oe=Le&&!!x.iridescenceMap,Ae=Le&&!!x.iridescenceThicknessMap,De=un&&!!x.sheenColorMap,re=un&&!!x.sheenRoughnessMap,ne=!!x.specularMap,Ce=!!x.specularColorMap,R=!!x.specularIntensityMap,se=ct&&!!x.transmissionMap,Q=ct&&!!x.thicknessMap,ve=!!x.gradientMap,_e=!!x.alphaMap,Se=x.alphaTest>0,Qe=!!x.alphaHash,St=!!x.extensions,xe=hr;x.toneMapped&&(at===null||at.isXRRenderTarget===!0)&&(xe=i.toneMapping);let ot=Et?W.isCompressedCubeTexture?W.image[0].mipmaps:W.mipmaps:null,S={shaderID:he,shaderType:x.type,shaderName:x.name,vertexShader:it,fragmentShader:te,defines:x.defines,customVertexShaderID:Te,customFragmentShaderID:Ve,isRawShaderMaterial:x.isRawShaderMaterial===!0,glslVersion:x.glslVersion,precision:$,batching:Wt,batchingColor:Wt&&U._colorsTexture!==null,instancing:ht,instancingColor:ht&&U.instanceColor!==null,instancingMorph:ht&&U.morphTexture!==null,outputColorSpace:at===null?i.outputColorSpace:at.isXRRenderTarget===!0?at.texture.colorSpace:tn.workingColorSpace,alphaToCoverage:!!x.alphaToCoverage,map:dt,matcap:nn,envMap:jt,envMapMode:jt&&W.mapping,envMapPMREM:Et,envMapMaxLod:Et?ot.length-1:null,envMapSize:Et?ot[0].width:null,aoMap:Mn,lightMap:mn,bumpMap:kn,normalMap:kt,displacementMap:ft,emissiveMap:ln,normalMapObjectSpace:kt&&x.normalMapType===Rd,normalMapTangentSpace:kt&&x.normalMapType===Du,packedNormalMap:kt&&x.normalMapType===Du&&Xx(x.normalMap.format),metalnessMap:Cn,roughnessMap:Dn,anisotropy:Pn,anisotropyMap:G,clearcoat:N,clearcoatMap:T,clearcoatNormalMap:_,clearcoatRoughnessMap:O,diffuseRoughness:Sn,diffuseRoughnessMap:pe,dispersion:cn,retroreflection:Ft,iridescence:Le,iridescenceMap:oe,iridescenceThicknessMap:Ae,sheen:un,sheenColorMap:De,sheenRoughnessMap:re,specularMap:ne,specularColorMap:Ce,specularIntensityMap:R,transmission:ct,transmissionMap:se,thicknessMap:Q,gradientMap:ve,opaque:x.transparent===!1&&x.blending===Ma&&x.alphaToCoverage===!1,alphaMap:_e,alphaTest:Se,alphaHash:Qe,combine:x.combine,mapUv:dt&&h(x.map.channel),aoMapUv:Mn&&h(x.aoMap.channel),lightMapUv:mn&&h(x.lightMap.channel),bumpMapUv:kn&&h(x.bumpMap.channel),normalMapUv:kt&&h(x.normalMap.channel),displacementMapUv:ft&&h(x.displacementMap.channel),emissiveMapUv:ln&&h(x.emissiveMap.channel),metalnessMapUv:Cn&&h(x.metalnessMap.channel),roughnessMapUv:Dn&&h(x.roughnessMap.channel),anisotropyMapUv:G&&h(x.anisotropyMap.channel),clearcoatMapUv:T&&h(x.clearcoatMap.channel),clearcoatNormalMapUv:_&&h(x.clearcoatNormalMap.channel),clearcoatRoughnessMapUv:O&&h(x.clearcoatRoughnessMap.channel),diffuseRoughnessMapUv:pe&&h(x.diffuseRoughnessMap.channel),iridescenceMapUv:oe&&h(x.iridescenceMap.channel),iridescenceThicknessMapUv:Ae&&h(x.iridescenceThicknessMap.channel),sheenColorMapUv:De&&h(x.sheenColorMap.channel),sheenRoughnessMapUv:re&&h(x.sheenRoughnessMap.channel),specularMapUv:ne&&h(x.specularMap.channel),specularColorMapUv:Ce&&h(x.specularColorMap.channel),specularIntensityMapUv:R&&h(x.specularIntensityMap.channel),transmissionMapUv:se&&h(x.transmissionMap.channel),thicknessMapUv:Q&&h(x.thicknessMap.channel),alphaMapUv:_e&&h(x.alphaMap.channel),vertexTangents:!!D.attributes.tangent&&(kt||Pn),vertexNormals:!!D.attributes.normal,vertexColors:x.vertexColors,vertexAlphas:x.vertexColors===!0&&!!D.attributes.color&&D.attributes.color.itemSize===4,pointsUvs:U.isPoints===!0&&!!D.attributes.uv&&(dt||_e),fog:!!K,useFog:x.fog===!0,fogExp2:!!K&&K.isFogExp2,flatShading:x.wireframe===!1&&(x.flatShading===!0||D.attributes.normal===void 0&&kt===!1&&(x.isMeshLambertMaterial||x.isMeshPhongMaterial||x.isMeshStandardMaterial||x.isMeshPhysicalMaterial)),sizeAttenuation:x.sizeAttenuation===!0,logarithmicDepthBuffer:g,reversedDepthBuffer:Ue,skinning:U.isSkinnedMesh===!0,hasPositionAttribute:D.attributes.position!==void 0,morphTargets:D.morphAttributes.position!==void 0,morphNormals:D.morphAttributes.normal!==void 0,morphColors:D.morphAttributes.color!==void 0,morphTargetsCount:fe,morphTextureStride:qe,numSunLights:b.sun.length,numDirLights:b.directional.length,numPointLights:b.point.length,numSpotLights:b.spot.length,numSpotLightMaps:b.spotLightMap.length,numRectAreaLights:b.rectArea.length,numHemiLights:b.hemi.length,numSunLightShadows:b.sunShadowMap.length,numDirLightShadows:b.directionalShadowMap.length,numPointLightShadows:b.pointShadowMap.length,numSpotLightShadows:b.spotShadowMap.length,numSpotLightShadowsWithMaps:b.numSpotLightShadowsWithMaps,numLightProbes:b.numLightProbes,numLightProbeGrids:V.filter(Pe=>Pe.texture!==null).length,numClippingPlanes:s.numPlanes,numClipIntersection:s.numIntersection,dithering:x.dithering,shadowMapEnabled:i.shadowMap.enabled&&H.length>0,shadowMapType:i.shadowMap.type,toneMapping:xe,decodeVideoTexture:dt&&x.map.isVideoTexture===!0&&tn.getTransfer(x.map.colorSpace)===xn,decodeVideoTextureEmissive:ln&&x.emissiveMap.isVideoTexture===!0&&tn.getTransfer(x.emissiveMap.colorSpace)===xn,premultipliedAlpha:x.premultipliedAlpha,doubleSided:x.side===Ir,flipSided:x.side===Fi,useDepthPacking:x.depthPacking>=0,depthPacking:x.depthPacking||0,index0AttributeName:x.index0AttributeName,extensionClipCullDistance:St&&x.extensions.clipCullDistance===!0&&t.has("WEBGL_clip_cull_distance"),extensionMultiDraw:(St&&x.extensions.multiDraw===!0||Wt)&&t.has("WEBGL_multi_draw"),rendererExtensionParallelShaderCompile:t.has("KHR_parallel_shader_compile"),customProgramCacheKey:x.customProgramCacheKey()};return S.vertexUv1s=l.has(1),S.vertexUv2s=l.has(2),S.vertexUv3s=l.has(3),l.clear(),S}function M(x){let b=[];if(x.shaderID?b.push(x.shaderID):(b.push(x.customVertexShaderID),b.push(x.customFragmentShaderID)),x.defines!==void 0)for(let H in x.defines)b.push(H),b.push(x.defines[H]);return x.isRawShaderMaterial===!1&&(m(b,x),p(b,x),b.push(i.outputColorSpace)),b.push(x.customProgramCacheKey),b.join()}function m(x,b){x.push(b.precision),x.push(b.outputColorSpace),x.push(b.envMapMode),x.push(b.envMapPMREM),x.push(b.envMapMaxLod),x.push(b.envMapSize),x.push(b.mapUv),x.push(b.alphaMapUv),x.push(b.lightMapUv),x.push(b.aoMapUv),x.push(b.bumpMapUv),x.push(b.normalMapUv),x.push(b.displacementMapUv),x.push(b.emissiveMapUv),x.push(b.metalnessMapUv),x.push(b.roughnessMapUv),x.push(b.anisotropyMapUv),x.push(b.clearcoatMapUv),x.push(b.clearcoatNormalMapUv),x.push(b.clearcoatRoughnessMapUv),x.push(b.diffuseRoughnessMapUv),x.push(b.iridescenceMapUv),x.push(b.iridescenceThicknessMapUv),x.push(b.sheenColorMapUv),x.push(b.sheenRoughnessMapUv),x.push(b.specularMapUv),x.push(b.specularColorMapUv),x.push(b.specularIntensityMapUv),x.push(b.transmissionMapUv),x.push(b.thicknessMapUv),x.push(b.combine),x.push(b.fogExp2),x.push(b.sizeAttenuation),x.push(b.morphTargetsCount),x.push(b.numSunLights),x.push(b.numDirLights),x.push(b.numPointLights),x.push(b.numSpotLights),x.push(b.numSpotLightMaps),x.push(b.numHemiLights),x.push(b.numRectAreaLights),x.push(b.numSunLightShadows),x.push(b.numDirLightShadows),x.push(b.numPointLightShadows),x.push(b.numSpotLightShadows),x.push(b.numSpotLightShadowsWithMaps),x.push(b.numLightProbes),x.push(b.numLightProbeGrids),x.push(b.shadowMapType),x.push(b.toneMapping),x.push(b.numClippingPlanes),x.push(b.numClipIntersection),x.push(b.depthPacking)}function p(x,b){a.disableAll(),b.instancing&&a.enable(0),b.instancingColor&&a.enable(1),b.instancingMorph&&a.enable(2),b.matcap&&a.enable(3),b.envMap&&a.enable(4),b.normalMapObjectSpace&&a.enable(5),b.normalMapTangentSpace&&a.enable(6),b.clearcoat&&a.enable(7),b.iridescence&&a.enable(8),b.alphaTest&&a.enable(9),b.vertexColors&&a.enable(10),b.vertexAlphas&&a.enable(11),b.vertexUv1s&&a.enable(12),b.vertexUv2s&&a.enable(13),b.vertexUv3s&&a.enable(14),b.vertexTangents&&a.enable(15),b.anisotropy&&a.enable(16),b.alphaHash&&a.enable(17),b.batching&&a.enable(18),b.dispersion&&a.enable(19),b.retroreflection&&a.enable(24),b.diffuseRoughness&&a.enable(25),b.batchingColor&&a.enable(20),b.gradientMap&&a.enable(21),b.packedNormalMap&&a.enable(22),b.vertexNormals&&a.enable(23),x.push(a.mask),a.disableAll(),b.fog&&a.enable(0),b.useFog&&a.enable(1),b.flatShading&&a.enable(2),b.logarithmicDepthBuffer&&a.enable(3),b.reversedDepthBuffer&&a.enable(4),b.skinning&&a.enable(5),b.morphTargets&&a.enable(6),b.morphNormals&&a.enable(7),b.morphColors&&a.enable(8),b.premultipliedAlpha&&a.enable(9),b.shadowMapEnabled&&a.enable(10),b.doubleSided&&a.enable(11),b.flipSided&&a.enable(12),b.useDepthPacking&&a.enable(13),b.dithering&&a.enable(14),b.transmission&&a.enable(15),b.sheen&&a.enable(16),b.opaque&&a.enable(17),b.pointsUvs&&a.enable(18),b.decodeVideoTexture&&a.enable(19),b.decodeVideoTextureEmissive&&a.enable(20),b.alphaToCoverage&&a.enable(21),b.numLightProbeGrids>0&&a.enable(22),b.hasPositionAttribute&&a.enable(23),x.push(a.mask)}function w(x){let b=f[x.type],H;if(b){let F=Dr[b];H=Gd.clone(F.uniforms)}else H=x.uniforms;return H}function C(x,b){let H=d.get(b);return H!==void 0?++H.usedTimes:(H=new Hx(i,b,x,r),c.push(H),d.set(b,H)),H}function A(x){if(--x.usedTimes===0){let b=c.indexOf(x);c[b]=c[c.length-1],c.pop(),d.delete(x.cacheKey),x.destroy()}}function P(x){o.remove(x)}function E(){o.dispose()}return{getParameters:v,getProgramCacheKey:M,getUniforms:w,acquireProgram:C,releaseProgram:A,releaseShaderCache:P,programs:c,dispose:E}}function Yx(){let i=new WeakMap;function e(a){return i.has(a)}function t(a){let o=i.get(a);return o===void 0&&(o={},i.set(a,o)),o}function n(a){i.delete(a)}function r(a,o,l){i.get(a)[o]=l}function s(){i=new WeakMap}return{has:e,get:t,remove:n,update:r,dispose:s}}function Zx(i,e){return i.groupOrder!==e.groupOrder?i.groupOrder-e.groupOrder:i.renderOrder!==e.renderOrder?i.renderOrder-e.renderOrder:i.material.id!==e.material.id?i.material.id-e.material.id:i.materialVariant!==e.materialVariant?i.materialVariant-e.materialVariant:i.z!==e.z?i.z-e.z:i.id-e.id}function cf(i,e){return i.groupOrder!==e.groupOrder?i.groupOrder-e.groupOrder:i.renderOrder!==e.renderOrder?i.renderOrder-e.renderOrder:i.z!==e.z?e.z-i.z:i.id-e.id}function uf(){let i=[],e=0,t=[],n=[],r=[];function s(){e=0,t.length=0,n.length=0,r.length=0}function a(f){let h=0;return f.isInstancedMesh&&(h+=2),f.isSkinnedMesh&&(h+=1),h}function o(f,h,v,M,m,p){let w=i[e];return w===void 0?(w={id:f.id,object:f,geometry:h,material:v,materialVariant:a(f),groupOrder:M,renderOrder:f.renderOrder,z:m,group:p},i[e]=w):(w.id=f.id,w.object=f,w.geometry=h,w.material=v,w.materialVariant=a(f),w.groupOrder=M,w.renderOrder=f.renderOrder,w.z=m,w.group=p),e++,w}function l(f,h,v,M,m,p,w){w.reversedDepth===!0&&(m=-m);let C=o(f,h,v,M,m,p);v.transmission>0?n.push(C):v.transparent===!0?r.push(C):t.push(C)}function c(f,h,v,M,m,p){let w=o(f,h,v,M,m,p);v.transmission>0?n.unshift(w):v.transparent===!0?r.unshift(w):t.unshift(w)}function d(f,h){t.length>1&&t.sort(f||Zx),n.length>1&&n.sort(h||cf),r.length>1&&r.sort(h||cf)}function g(){for(let f=e,h=i.length;f<h;f++){let v=i[f];if(v.id===null)break;v.id=null,v.object=null,v.geometry=null,v.material=null,v.group=null}}return{opaque:t,transmissive:n,transparent:r,init:s,push:l,unshift:c,finish:g,sort:d}}function Jx(){let i=new WeakMap;function e(n,r){let s=i.get(n),a;return s===void 0?(a=new uf,i.set(n,[a])):r>=s.length?(a=new uf,s.push(a)):a=s[r],a}function t(){i=new WeakMap}return{get:e,dispose:t}}function Kx(){let i={};return{get:function(e){if(i[e.id]!==void 0)return i[e.id];let t;switch(e.type){case"SunLight":case"DirectionalLight":t={direction:new J,color:new $t};break;case"SpotLight":t={position:new J,direction:new J,color:new $t,distance:0,coneCos:0,penumbraCos:0,decay:0};break;case"PointLight":t={position:new J,color:new $t,distance:0,decay:0};break;case"HemisphereLight":t={direction:new J,skyColor:new $t,groundColor:new $t};break;case"RectAreaLight":t={color:new $t,position:new J,halfWidth:new J,halfHeight:new J};break}return i[e.id]=t,t}}}function $x(){let i={};return{get:function(e){if(i[e.id]!==void 0)return i[e.id];let t;switch(e.type){case"SunLight":case"DirectionalLight":t={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new Dt};break;case"SpotLight":t={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new Dt};break;case"PointLight":t={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new Dt,shadowCameraNear:1,shadowCameraFar:1e3};break}return i[e.id]=t,t}}}var Qx=0;function jx(i,e){return(e.castShadow?2:0)-(i.castShadow?2:0)+(e.map?1:0)-(i.map?1:0)}function ev(i){let e=new Kx,t=$x(),n={version:0,hash:{sunLength:-1,directionalLength:-1,pointLength:-1,spotLength:-1,rectAreaLength:-1,hemiLength:-1,numSunShadows:-1,numDirectionalShadows:-1,numPointShadows:-1,numSpotShadows:-1,numSpotMaps:-1,numLightProbes:-1},ambient:[0,0,0],probe:[],sun:[],sunShadow:[],sunShadowMap:[],sunShadowMatrix:[],sunShadowCascade:[],directional:[],directionalShadow:[],directionalShadowMap:[],directionalShadowMatrix:[],spot:[],spotLightMap:[],spotShadow:[],spotShadowMap:[],spotLightMatrix:[],rectArea:[],rectAreaLTC1:null,rectAreaLTC2:null,point:[],pointShadow:[],pointShadowMap:[],pointShadowMatrix:[],hemi:[],numSpotLightShadowsWithMaps:0,numLightProbes:0};for(let c=0;c<9;c++)n.probe.push(new J);let r=new J,s=new Bn,a=new Bn;function o(c){let d=0,g=0,f=0;for(let V=0;V<9;V++)n.probe[V].set(0,0,0);let h=0,v=0,M=0,m=0,p=0,w=0,C=0,A=0,P=0,E=0,x=0,b=0,H=0,F=0;c.sort(jx);for(let V=0,K=c.length;V<K;V++){let D=c[V],X=D.color,ae=D.intensity,W=D.distance,he=null;if(D.shadow&&D.shadow.map&&(D.shadow.map.texture.format===As?he=D.shadow.map.texture:he=D.shadow.map.depthTexture||D.shadow.map.texture),D.isAmbientLight)d+=X.r*ae,g+=X.g*ae,f+=X.b*ae;else if(D.isLightProbe){for(let $=0;$<9;$++)n.probe[$].addScaledVector(D.sh.coefficients[$],ae);F++}else if(D.isSunLight){let $=e.get(D);if($.color.copy(D.color).multiplyScalar(D.intensity),D.castShadow){let ce=D.shadow,fe=t.get(D);fe.shadowIntensity=ce.intensity,fe.shadowBias=ce.bias,fe.shadowNormalBias=ce.normalBias,fe.shadowRadius=ce.radius,fe.shadowMapSize.copy(ce.mapSize).multiply(ce.getFrameExtents()),n.sunShadow[v]=fe,n.sunShadowMap[v]=he;let qe=ce.getViewportCount();for(let it=0;it<qe;it++)n.sunShadowMatrix[M+it]=ce.getMatrix(it),n.sunShadowCascade[M+it]=ce._cascadeData[it];M+=qe,v++}n.sun[h]=$,h++}else if(D.isDirectionalLight){let $=e.get(D);if($.color.copy(D.color).multiplyScalar(D.intensity),D.castShadow){let ce=D.shadow,fe=t.get(D);fe.shadowIntensity=ce.intensity,fe.shadowBias=ce.bias,fe.shadowNormalBias=ce.normalBias,fe.shadowRadius=ce.radius,fe.shadowMapSize=ce.mapSize,n.directionalShadow[m]=fe,n.directionalShadowMap[m]=he,n.directionalShadowMatrix[m]=D.shadow.matrix,P++}n.directional[m]=$,m++}else if(D.isSpotLight){let $=e.get(D);$.position.setFromMatrixPosition(D.matrixWorld),$.color.copy(X).multiplyScalar(ae),$.distance=W,$.coneCos=Math.cos(D.angle),$.penumbraCos=Math.cos(D.angle*(1-D.penumbra)),$.decay=D.decay,n.spot[w]=$;let ce=D.shadow;if(D.map&&(n.spotLightMap[b]=D.map,b++,ce.updateMatrices(D),D.castShadow&&H++),n.spotLightMatrix[w]=ce.matrix,D.castShadow){let fe=t.get(D);fe.shadowIntensity=ce.intensity,fe.shadowBias=ce.bias,fe.shadowNormalBias=ce.normalBias,fe.shadowRadius=ce.radius,fe.shadowMapSize=ce.mapSize,n.spotShadow[w]=fe,n.spotShadowMap[w]=he,x++}w++}else if(D.isRectAreaLight){let $=e.get(D);$.color.copy(X).multiplyScalar(ae),$.halfWidth.set(D.width*.5,0,0),$.halfHeight.set(0,D.height*.5,0),n.rectArea[C]=$,C++}else if(D.isPointLight){let $=e.get(D);if($.color.copy(D.color).multiplyScalar(D.intensity),$.distance=D.distance,$.decay=D.decay,D.castShadow){let ce=D.shadow,fe=t.get(D);fe.shadowIntensity=ce.intensity,fe.shadowBias=ce.bias,fe.shadowNormalBias=ce.normalBias,fe.shadowRadius=ce.radius,fe.shadowMapSize=ce.mapSize,fe.shadowCameraNear=ce.camera.near,fe.shadowCameraFar=ce.camera.far,n.pointShadow[p]=fe,n.pointShadowMap[p]=he,n.pointShadowMatrix[p]=D.shadow.matrix,E++}n.point[p]=$,p++}else if(D.isHemisphereLight){let $=e.get(D);$.skyColor.copy(D.color).multiplyScalar(ae),$.groundColor.copy(D.groundColor).multiplyScalar(ae),n.hemi[A]=$,A++}}C>0&&(i.has("OES_texture_float_linear")===!0?(n.rectAreaLTC1=He.LTC_FLOAT_1,n.rectAreaLTC2=He.LTC_FLOAT_2):(n.rectAreaLTC1=He.LTC_HALF_1,n.rectAreaLTC2=He.LTC_HALF_2)),n.ambient[0]=d,n.ambient[1]=g,n.ambient[2]=f;let U=n.hash;(U.sunLength!==h||U.directionalLength!==m||U.pointLength!==p||U.spotLength!==w||U.rectAreaLength!==C||U.hemiLength!==A||U.numSunShadows!==v||U.numDirectionalShadows!==P||U.numPointShadows!==E||U.numSpotShadows!==x||U.numSpotMaps!==b||U.numLightProbes!==F)&&(n.sun.length=h,n.directional.length=m,n.spot.length=w,n.rectArea.length=C,n.point.length=p,n.hemi.length=A,n.sunShadow.length=v,n.sunShadowMap.length=v,n.sunShadowMatrix.length=M,n.sunShadowCascade.length=M,n.directionalShadow.length=P,n.directionalShadowMap.length=P,n.directionalShadowMatrix.length=P,n.pointShadow.length=E,n.pointShadowMap.length=E,n.pointShadowMatrix.length=E,n.spotShadow.length=x,n.spotShadowMap.length=x,n.spotLightMatrix.length=x+b-H,n.spotLightMap.length=b,n.numSpotLightShadowsWithMaps=H,n.numLightProbes=F,U.sunLength=h,U.directionalLength=m,U.pointLength=p,U.spotLength=w,U.rectAreaLength=C,U.hemiLength=A,U.numSunShadows=v,U.numDirectionalShadows=P,U.numPointShadows=E,U.numSpotShadows=x,U.numSpotMaps=b,U.numLightProbes=F,n.version=Qx++)}function l(c,d){let g=0,f=0,h=0,v=0,M=0,m=0,p=d.matrixWorldInverse;for(let w=0,C=c.length;w<C;w++){let A=c[w];if(A.isSunLight){let P=n.sun[g];P.direction.setFromMatrixPosition(A.matrixWorld),P.direction.transformDirection(p),g++}else if(A.isDirectionalLight){let P=n.directional[f];P.direction.setFromMatrixPosition(A.matrixWorld),r.setFromMatrixPosition(A.target.matrixWorld),P.direction.sub(r),P.direction.transformDirection(p),f++}else if(A.isSpotLight){let P=n.spot[v];P.position.setFromMatrixPosition(A.matrixWorld),P.position.applyMatrix4(p),P.direction.setFromMatrixPosition(A.matrixWorld),r.setFromMatrixPosition(A.target.matrixWorld),P.direction.sub(r),P.direction.transformDirection(p),v++}else if(A.isRectAreaLight){let P=n.rectArea[M];P.position.setFromMatrixPosition(A.matrixWorld),P.position.applyMatrix4(p),a.identity(),s.copy(A.matrixWorld),s.premultiply(p),a.extractRotation(s),P.halfWidth.set(A.width*.5,0,0),P.halfHeight.set(0,A.height*.5,0),P.halfWidth.applyMatrix4(a),P.halfHeight.applyMatrix4(a),M++}else if(A.isPointLight){let P=n.point[h];P.position.setFromMatrixPosition(A.matrixWorld),P.position.applyMatrix4(p),h++}else if(A.isHemisphereLight){let P=n.hemi[m];P.direction.setFromMatrixPosition(A.matrixWorld),P.direction.transformDirection(p),m++}}}return{setup:o,setupView:l,state:n}}function hf(i){let e=new ev(i),t=[],n=[],r=[];function s(g){d.camera=g,t.length=0,n.length=0,r.length=0}function a(g){g.isLightProbeGrid?r.push(g):t.push(g)}function o(g){n.push(g)}function l(){e.setup(t),r.sort((g,f)=>g.priority-f.priority||g.id-f.id)}function c(g){e.setupView(t,g)}let d={lightsArray:t,shadowsArray:n,lightProbeGridArray:r,camera:null,lights:e,transmissionRenderTarget:{},textureUnits:0};return{init:s,state:d,setupLights:l,setupLightsView:c,pushLight:a,pushShadow:o}}function tv(i){let e=new WeakMap;function t(r,s=0){let a=e.get(r),o;return a===void 0?(o=new hf(i),e.set(r,[o])):s>=a.length?(o=new hf(i),a.push(o)):o=a[s],o}function n(){e=new WeakMap}return{get:t,dispose:n}}var nv=`void main() {
	gl_Position = vec4( position, 1.0 );
}`,iv=`uniform sampler2D shadow_pass;
uniform vec2 resolution;
uniform float radius;
void main() {
	const float samples = float( VSM_SAMPLES );
	float mean = 0.0;
	float squared_mean = 0.0;
	float uvStride = samples <= 1.0 ? 0.0 : 2.0 / ( samples - 1.0 );
	float uvStart = samples <= 1.0 ? 0.0 : - 1.0;
	for ( float i = 0.0; i < samples; i ++ ) {
		float uvOffset = uvStart + i * uvStride;
		#ifdef HORIZONTAL_PASS
			vec2 distribution = texture2D( shadow_pass, ( gl_FragCoord.xy + vec2( uvOffset, 0.0 ) * radius ) / resolution ).rg;
			mean += distribution.x;
			squared_mean += distribution.y * distribution.y + distribution.x * distribution.x;
		#else
			float depth = texture2D( shadow_pass, ( gl_FragCoord.xy + vec2( 0.0, uvOffset ) * radius ) / resolution ).r;
			mean += depth;
			squared_mean += depth * depth;
		#endif
	}
	mean = mean / samples;
	squared_mean = squared_mean / samples;
	float std_dev = sqrt( max( 0.0, squared_mean - mean * mean ) );
	gl_FragColor = vec4( mean, std_dev, 0.0, 1.0 );
}`,rv=[new J(1,0,0),new J(-1,0,0),new J(0,1,0),new J(0,-1,0),new J(0,0,1),new J(0,0,-1)],sv=[new J(0,-1,0),new J(0,-1,0),new J(0,0,1),new J(0,0,-1),new J(0,-1,0),new J(0,-1,0)],df=new Bn,co=new J,Xu=new J;function av(i,e,t){let n=new Us,r=new Dt,s=new Dt,a=new Tn,o=new xl,l=new vl,c={},d=t.maxTextureSize,g={[Ts]:Fi,[Fi]:Ts,[Ir]:Ir},f=new Ni({defines:{VSM_SAMPLES:8},uniforms:{shadow_pass:{value:null},resolution:{value:new Dt},radius:{value:4}},vertexShader:nv,fragmentShader:iv}),h=f.clone();h.defines.HORIZONTAL_PASS=1;let v=new qr;v.setAttribute("position",new Cr(new Float32Array([-1,-1,.5,3,-1,.5,-1,3,.5]),3));let M=new Di(v,f),m=this;this.enabled=!1,this.autoUpdate=!0,this.needsUpdate=!1,this.type=eo;let p=this.type;this.render=function(E,x,b){if(m.enabled===!1||m.autoUpdate===!1&&m.needsUpdate===!1||E.length===0)return;this.type===sd&&(bt("WebGLShadowMap: PCFSoftShadowMap has been removed. Using PCFShadowMap instead."),this.type=eo);let H=i.getRenderTarget(),F=i.getActiveCubeFace(),U=i.getActiveMipmapLevel(),V=i.state;V.setBlending(Bs),V.buffers.depth.getReversed()===!0?V.buffers.color.setClear(0,0,0,0):V.buffers.color.setClear(1,1,1,1),V.buffers.depth.setTest(!0),V.setScissorTest(!1);let K=p!==this.type;K&&x.traverse(function(D){D.material&&(Array.isArray(D.material)?D.material.forEach(X=>X.needsUpdate=!0):D.material.needsUpdate=!0)});for(let D=0,X=E.length;D<X;D++){let ae=E[D],W=ae.shadow;if(W===void 0){bt("WebGLShadowMap:",ae,"has no shadow.");continue}if(W.autoUpdate===!1&&W.needsUpdate===!1)continue;r.copy(W.mapSize);let he=W.getFrameExtents();r.multiply(he),s.copy(W.mapSize),(r.x>d||r.y>d)&&(r.x>d&&(s.x=Math.floor(d/he.x),r.x=s.x*he.x,W.mapSize.x=s.x),r.y>d&&(s.y=Math.floor(d/he.y),r.y=s.y*he.y,W.mapSize.y=s.y));let $=i.state.buffers.depth.getReversed();if(W.camera._reversedDepth=$,W.map===null||K===!0){if(W.map!==null&&(W.map.depthTexture!==null&&(W.map.depthTexture.dispose(),W.map.depthTexture=null),W.map.dispose()),this.type===ya){if(ae.isPointLight){bt("WebGLShadowMap: VSM shadow maps are not supported for PointLights. Use PCF or BasicShadowMap instead.");continue}W.map=new fi(r.x,r.y,{format:As,type:Hi,minFilter:Hn,magFilter:Hn,generateMipmaps:!1}),W.map.texture.name=ae.name+".shadowMap",W.map.depthTexture=new Yr(r.x,r.y,yr),W.map.depthTexture.name=ae.name+".shadowMapDepth",W.map.depthTexture.format=Xr,W.map.depthTexture.compareFunction=null,W.map.depthTexture.minFilter=oi,W.map.depthTexture.magFilter=oi}else ae.isPointLight?(W.map=new ho(r.x),W.map.depthTexture=new Ja(r.x,_r)):(W.map=new fi(r.x,r.y),W.map.depthTexture=new Yr(r.x,r.y,_r)),W.map.depthTexture.name=ae.name+".shadowMap",W.map.depthTexture.format=Xr,this.type===eo?(W.map.depthTexture.compareFunction=$?Fu:Nu,W.map.depthTexture.minFilter=Hn,W.map.depthTexture.magFilter=Hn):(W.map.depthTexture.compareFunction=null,W.map.depthTexture.minFilter=oi,W.map.depthTexture.magFilter=oi);W.camera.updateProjectionMatrix()}W.map.isWebGLCubeRenderTarget!==!0&&(W.map.width!==r.x||W.map.height!==r.y)&&W.map.setSize(r.x,r.y);let ce=W.map.isWebGLCubeRenderTarget?6:W.getViewportCount();ae.isPointLight!==!0&&W.updateMatrices(ae,b);let fe=(W.camera.layers.mask&4294967294)!==0?W.camera.layers:b.layers;for(let qe=0;qe<ce;qe++){let it=W.getCamera(qe);if(ae.isPointLight){let te=W.camera,Te=W.matrix,Ve=ae.distance||te.far;Ve!==te.far&&(te.far=Ve,te.updateProjectionMatrix()),co.setFromMatrixPosition(ae.matrixWorld),te.position.copy(co),Xu.copy(te.position),Xu.add(rv[qe]),te.up.copy(sv[qe]),te.lookAt(Xu),te.updateMatrixWorld(),Te.makeTranslation(-co.x,-co.y,-co.z),df.multiplyMatrices(te.projectionMatrix,te.matrixWorldInverse),W._frustum.setFromProjectionMatrix(df,te.coordinateSystem,te.reversedDepth)}if(W.map.isWebGLCubeRenderTarget)i.setRenderTarget(W.map,qe),i.clear();else{qe===0&&(i.setRenderTarget(W.map),i.clear());let te=W.getViewport(qe);a.set(s.x*te.x,s.y*te.y,s.x*te.z,s.y*te.w),V.viewport(a)}n=W.getFrustum(qe),A(x,b,it,ae,fe,this.type)}W.isPointLightShadow!==!0&&this.type===ya&&w(W,b),W.needsUpdate=!1}p=this.type,m.needsUpdate=!1,i.setRenderTarget(H,F,U)};function w(E,x){let b=e.update(M);f.defines.VSM_SAMPLES!==E.blurSamples&&(f.defines.VSM_SAMPLES=E.blurSamples,h.defines.VSM_SAMPLES=E.blurSamples,f.needsUpdate=!0,h.needsUpdate=!0),E.mapPass===null?E.mapPass=new fi(r.x,r.y,{format:As,type:Hi}):(E.mapPass.width!==E.map.width||E.mapPass.height!==E.map.height)&&E.mapPass.setSize(E.map.width,E.map.height),f.uniforms.shadow_pass.value=E.map.depthTexture,f.uniforms.resolution.value.set(E.map.width,E.map.height),f.uniforms.radius.value=E.radius,i.setRenderTarget(E.mapPass),i.clear(),i.renderBufferDirect(x,null,b,f,M,null),h.uniforms.shadow_pass.value=E.mapPass.texture,h.uniforms.resolution.value.set(E.map.width,E.map.height),h.uniforms.radius.value=E.radius,i.setRenderTarget(E.map),i.clear(),i.renderBufferDirect(x,null,b,h,M,null)}function C(E,x,b,H){let F=null,U=b.isPointLight===!0?E.customDistanceMaterial:E.customDepthMaterial;if(U!==void 0)F=U;else if(F=b.isPointLight===!0?l:o,i.localClippingEnabled&&x.clipShadows===!0&&Array.isArray(x.clippingPlanes)&&x.clippingPlanes.length!==0||x.displacementMap&&x.displacementScale!==0||x.alphaMap&&x.alphaTest>0||x.map&&x.alphaTest>0||x.alphaToCoverage===!0){let V=F.uuid,K=x.uuid,D=c[V];D===void 0&&(D={},c[V]=D);let X=D[K];X===void 0&&(X=F.clone(),D[K]=X,x.addEventListener("dispose",P)),F=X}if(F.visible=x.visible,F.wireframe=x.wireframe,H===ya?F.side=x.shadowSide!==null?x.shadowSide:x.side:F.side=x.shadowSide!==null?x.shadowSide:g[x.side],F.alphaMap=x.alphaMap,F.alphaTest=x.alphaToCoverage===!0?.5:x.alphaTest,F.map=x.map,F.clipShadows=x.clipShadows,F.clippingPlanes=x.clippingPlanes,F.clipIntersection=x.clipIntersection,F.displacementMap=x.displacementMap,F.displacementScale=x.displacementScale,F.displacementBias=x.displacementBias,F.wireframeLinewidth=x.wireframeLinewidth,F.linewidth=x.linewidth,b.isPointLight===!0&&F.isMeshDistanceMaterial===!0){let V=i.properties.get(F);V.light=b}return F}function A(E,x,b,H,F,U){if(E.visible===!1)return;if(E.layers.test(F)&&(E.isMesh||E.isLine||E.isPoints)&&(E.castShadow||E.receiveShadow&&U===ya)&&(!E.frustumCulled||E.intersectsFrustum(n))){E.modelViewMatrix.multiplyMatrices(b.matrixWorldInverse,E.matrixWorld);let D=e.update(E),X=E.material;if(Array.isArray(X)){let ae=D.groups;for(let W=0,he=ae.length;W<he;W++){let $=ae[W],ce=X[$.materialIndex];if(ce&&ce.visible){let fe=C(E,ce,H,U);E.onBeforeShadow(i,E,x,b,D,fe,$),i.renderBufferDirect(b,null,D,fe,E,$),E.onAfterShadow(i,E,x,b,D,fe,$)}}}else if(X.visible){let ae=C(E,X,H,U);E.onBeforeShadow(i,E,x,b,D,ae,null),i.renderBufferDirect(b,null,D,ae,E,null),E.onAfterShadow(i,E,x,b,D,ae,null)}}let K=E.children;for(let D=0,X=K.length;D<X;D++)A(K[D],x,b,H,F,U)}function P(E){E.target.removeEventListener("dispose",P);for(let b in c){let H=c[b],F=E.target.uuid;F in H&&(H[F].dispose(),delete H[F])}}}function ov(i,e){function t(){let R=!1,se=new Tn,Q=null,ve=new Tn(0,0,0,0);return{setMask:function(_e){Q!==_e&&!R&&(i.colorMask(_e,_e,_e,_e),Q=_e)},setLocked:function(_e){R=_e},setClear:function(_e,Se,Qe,St,xe){xe===!0&&(_e*=St,Se*=St,Qe*=St),se.set(_e,Se,Qe,St),ve.equals(se)===!1&&(i.clearColor(_e,Se,Qe,St),ve.copy(se))},reset:function(){R=!1,Q=null,ve.set(-1,0,0,0)}}}function n(){let R=!1,se=!1,Q=null,ve=null,_e=null;return{setReversed:function(Se){if(se!==Se){let Qe=e.get("EXT_clip_control");Se?Qe.clipControlEXT(Qe.LOWER_LEFT_EXT,Qe.ZERO_TO_ONE_EXT):Qe.clipControlEXT(Qe.LOWER_LEFT_EXT,Qe.NEGATIVE_ONE_TO_ONE_EXT),se=Se;let St=_e;_e=null,this.setClear(St)}},getReversed:function(){return se},setTest:function(Se){Se?Ue(i.DEPTH_TEST):ht(i.DEPTH_TEST)},setMask:function(Se){Q!==Se&&!R&&(i.depthMask(Se),Q=Se)},setFunc:function(Se){if(se&&(Se=kd[Se]),ve!==Se){switch(Se){case jo:i.depthFunc(i.NEVER);break;case el:i.depthFunc(i.ALWAYS);break;case tl:i.depthFunc(i.LESS);break;case da:i.depthFunc(i.LEQUAL);break;case nl:i.depthFunc(i.EQUAL);break;case il:i.depthFunc(i.GEQUAL);break;case rl:i.depthFunc(i.GREATER);break;case sl:i.depthFunc(i.NOTEQUAL);break;default:i.depthFunc(i.LEQUAL)}ve=Se}},setLocked:function(Se){R=Se},setClear:function(Se){_e!==Se&&(_e=Se,se&&(Se=1-Se),i.clearDepth(Se))},reset:function(){R=!1,Q=null,ve=null,_e=null,se=!1}}}function r(){let R=!1,se=null,Q=null,ve=null,_e=null,Se=null,Qe=null,St=null,xe=null;return{setTest:function(ot){R||(ot?Ue(i.STENCIL_TEST):ht(i.STENCIL_TEST))},setMask:function(ot){se!==ot&&!R&&(i.stencilMask(ot),se=ot)},setFunc:function(ot,S,Pe){(Q!==ot||ve!==S||_e!==Pe)&&(i.stencilFunc(ot,S,Pe),Q=ot,ve=S,_e=Pe)},setOp:function(ot,S,Pe){(Se!==ot||Qe!==S||St!==Pe)&&(i.stencilOp(ot,S,Pe),Se=ot,Qe=S,St=Pe)},setLocked:function(ot){R=ot},setClear:function(ot){xe!==ot&&(i.clearStencil(ot),xe=ot)},reset:function(){R=!1,se=null,Q=null,ve=null,_e=null,Se=null,Qe=null,St=null,xe=null}}}let s=new t,a=new n,o=new r,l={},c=new WeakMap,d={},g={},f={},h=new WeakMap,v=[],M=null,m=!1,p=null,w=null,C=null,A=null,P=null,E=null,x=null,b=new $t(0,0,0),H=0,F=!1,U=null,V=null,K=null,D=null,X=null,ae=i.getParameter(i.MAX_COMBINED_TEXTURE_IMAGE_UNITS),W=!1,he=0,$=i.getParameter(i.VERSION);$.indexOf("WebGL")!==-1?(he=parseFloat(/^WebGL (\d)/.exec($)[1]),W=he>=1):$.indexOf("OpenGL ES")!==-1&&(he=parseFloat(/^OpenGL ES (\d)/.exec($)[1]),W=he>=2);let ce=null,fe={},qe=i.getParameter(i.SCISSOR_BOX),it=i.getParameter(i.VIEWPORT),te=new Tn().fromArray(qe),Te=new Tn().fromArray(it);function Ve(R,se,Q,ve){let _e=new Uint8Array(4),Se=i.createTexture();i.bindTexture(R,Se),i.texParameteri(R,i.TEXTURE_MIN_FILTER,i.NEAREST),i.texParameteri(R,i.TEXTURE_MAG_FILTER,i.NEAREST);for(let Qe=0;Qe<Q;Qe++)R===i.TEXTURE_3D||R===i.TEXTURE_2D_ARRAY?i.texImage3D(se,0,i.RGBA,1,1,ve,0,i.RGBA,i.UNSIGNED_BYTE,_e):i.texImage2D(se+Qe,0,i.RGBA,1,1,0,i.RGBA,i.UNSIGNED_BYTE,_e);return Se}let at={};at[i.TEXTURE_2D]=Ve(i.TEXTURE_2D,i.TEXTURE_2D,1),at[i.TEXTURE_CUBE_MAP]=Ve(i.TEXTURE_CUBE_MAP,i.TEXTURE_CUBE_MAP_POSITIVE_X,6),at[i.TEXTURE_2D_ARRAY]=Ve(i.TEXTURE_2D_ARRAY,i.TEXTURE_2D_ARRAY,1,1),at[i.TEXTURE_3D]=Ve(i.TEXTURE_3D,i.TEXTURE_3D,1,1),s.setClear(0,0,0,1),a.setClear(1),o.setClear(0),Ue(i.DEPTH_TEST),a.setFunc(da),kn(!1),kt(hu),Ue(i.CULL_FACE),Mn(Bs);function Ue(R){d[R]!==!0&&(i.enable(R),d[R]=!0)}function ht(R){d[R]!==!1&&(i.disable(R),d[R]=!1)}function Wt(R,se){return f[R]!==se?(i.bindFramebuffer(R,se),f[R]=se,R===i.DRAW_FRAMEBUFFER&&(f[i.FRAMEBUFFER]=se),R===i.FRAMEBUFFER&&(f[i.DRAW_FRAMEBUFFER]=se),!0):!1}function dt(R,se){let Q=v,ve=!1;if(R){Q=h.get(se),Q===void 0&&(Q=[],h.set(se,Q));let _e=R.textures;if(Q.length!==_e.length||Q[0]!==i.COLOR_ATTACHMENT0){for(let Se=0,Qe=_e.length;Se<Qe;Se++)Q[Se]=i.COLOR_ATTACHMENT0+Se;Q.length=_e.length,ve=!0}}else Q[0]!==i.BACK&&(Q[0]=i.BACK,ve=!0);ve&&i.drawBuffers(Q)}function nn(R){return M!==R?(i.useProgram(R),M=R,!0):!1}let jt={[ks]:i.FUNC_ADD,[od]:i.FUNC_SUBTRACT,[ld]:i.FUNC_REVERSE_SUBTRACT};jt[cd]=i.MIN,jt[ud]=i.MAX;let Et={[hd]:i.ZERO,[dd]:i.ONE,[fd]:i.SRC_COLOR,[mu]:i.SRC_ALPHA,[_d]:i.SRC_ALPHA_SATURATE,[xd]:i.DST_COLOR,[md]:i.DST_ALPHA,[pd]:i.ONE_MINUS_SRC_COLOR,[gu]:i.ONE_MINUS_SRC_ALPHA,[vd]:i.ONE_MINUS_DST_COLOR,[gd]:i.ONE_MINUS_DST_ALPHA,[yd]:i.CONSTANT_COLOR,[Md]:i.ONE_MINUS_CONSTANT_COLOR,[Sd]:i.CONSTANT_ALPHA,[bd]:i.ONE_MINUS_CONSTANT_ALPHA};function Mn(R,se,Q,ve,_e,Se,Qe,St,xe,ot){if(R===Bs){m===!0&&(ht(i.BLEND),m=!1);return}if(m===!1&&(Ue(i.BLEND),m=!0),R!==ad){if(R!==p||ot!==F){if((w!==ks||P!==ks)&&(i.blendEquation(i.FUNC_ADD),w=ks,P=ks),ot)switch(R){case Ma:i.blendFuncSeparate(i.ONE,i.ONE_MINUS_SRC_ALPHA,i.ONE,i.ONE_MINUS_SRC_ALPHA);break;case du:i.blendFunc(i.ONE,i.ONE);break;case fu:i.blendFuncSeparate(i.ZERO,i.ONE_MINUS_SRC_COLOR,i.ZERO,i.ONE);break;case pu:i.blendFuncSeparate(i.DST_COLOR,i.ONE_MINUS_SRC_ALPHA,i.ZERO,i.ONE);break;default:Ct("WebGLState: Invalid blending: ",R);break}else switch(R){case Ma:i.blendFuncSeparate(i.SRC_ALPHA,i.ONE_MINUS_SRC_ALPHA,i.ONE,i.ONE_MINUS_SRC_ALPHA);break;case du:i.blendFuncSeparate(i.SRC_ALPHA,i.ONE,i.ONE,i.ONE);break;case fu:Ct("WebGLState: SubtractiveBlending requires material.premultipliedAlpha = true");break;case pu:Ct("WebGLState: MultiplyBlending requires material.premultipliedAlpha = true");break;default:Ct("WebGLState: Invalid blending: ",R);break}C=null,A=null,E=null,x=null,b.set(0,0,0),H=0,p=R,F=ot}return}_e=_e||se,Se=Se||Q,Qe=Qe||ve,(se!==w||_e!==P)&&(i.blendEquationSeparate(jt[se],jt[_e]),w=se,P=_e),(Q!==C||ve!==A||Se!==E||Qe!==x)&&(i.blendFuncSeparate(Et[Q],Et[ve],Et[Se],Et[Qe]),C=Q,A=ve,E=Se,x=Qe),(St.equals(b)===!1||xe!==H)&&(i.blendColor(St.r,St.g,St.b,xe),b.copy(St),H=xe),p=R,F=!1}function mn(R,se){R.side===Ir?ht(i.CULL_FACE):Ue(i.CULL_FACE);let Q=R.side===Fi;se&&(Q=!Q),kn(Q),R.blending===Ma&&R.transparent===!1?Mn(Bs):Mn(R.blending,R.blendEquation,R.blendSrc,R.blendDst,R.blendEquationAlpha,R.blendSrcAlpha,R.blendDstAlpha,R.blendColor,R.blendAlpha,R.premultipliedAlpha),a.setFunc(R.depthFunc),a.setTest(R.depthTest),a.setMask(R.depthWrite),s.setMask(R.colorWrite);let ve=R.stencilWrite;o.setTest(ve),ve&&(o.setMask(R.stencilWriteMask),o.setFunc(R.stencilFunc,R.stencilRef,R.stencilFuncMask),o.setOp(R.stencilFail,R.stencilZFail,R.stencilZPass)),ln(R.polygonOffset,R.polygonOffsetFactor,R.polygonOffsetUnits),R.alphaToCoverage===!0?Ue(i.SAMPLE_ALPHA_TO_COVERAGE):ht(i.SAMPLE_ALPHA_TO_COVERAGE)}function kn(R){U!==R&&(R?i.frontFace(i.CW):i.frontFace(i.CCW),U=R)}function kt(R){R!==id?(Ue(i.CULL_FACE),R!==V&&(R===hu?i.cullFace(i.BACK):R===rd?i.cullFace(i.FRONT):i.cullFace(i.FRONT_AND_BACK))):ht(i.CULL_FACE),V=R}function ft(R){R!==K&&(W&&i.lineWidth(R),K=R)}function ln(R,se,Q){R?(Ue(i.POLYGON_OFFSET_FILL),(D!==se||X!==Q)&&(D=se,X=Q,a.getReversed()&&(se=-se,Q=-Q),i.polygonOffset(se,Q))):ht(i.POLYGON_OFFSET_FILL)}function Cn(R){R?Ue(i.SCISSOR_TEST):ht(i.SCISSOR_TEST)}function Dn(R){R===void 0&&(R=i.TEXTURE0+ae-1),ce!==R&&(i.activeTexture(R),ce=R)}function Pn(R,se,Q){Q===void 0&&(ce===null?Q=i.TEXTURE0+ae-1:Q=ce);let ve=fe[Q];ve===void 0&&(ve={type:void 0,texture:void 0},fe[Q]=ve),(ve.type!==R||ve.texture!==se)&&(ce!==Q&&(i.activeTexture(Q),ce=Q),i.bindTexture(R,se||at[R]),ve.type=R,ve.texture=se)}function N(){let R=fe[ce];R!==void 0&&R.type!==void 0&&(i.bindTexture(R.type,null),R.type=void 0,R.texture=void 0)}function Sn(){try{i.compressedTexImage2D(...arguments)}catch(R){Ct("WebGLState:",R)}}function cn(){try{i.compressedTexImage3D(...arguments)}catch(R){Ct("WebGLState:",R)}}function Ft(){try{i.texSubImage2D(...arguments)}catch(R){Ct("WebGLState:",R)}}function Le(){try{i.texSubImage3D(...arguments)}catch(R){Ct("WebGLState:",R)}}function un(){try{i.compressedTexSubImage2D(...arguments)}catch(R){Ct("WebGLState:",R)}}function ct(){try{i.compressedTexSubImage3D(...arguments)}catch(R){Ct("WebGLState:",R)}}function G(){try{i.texStorage2D(...arguments)}catch(R){Ct("WebGLState:",R)}}function T(){try{i.texStorage3D(...arguments)}catch(R){Ct("WebGLState:",R)}}function _(){try{i.texImage2D(...arguments)}catch(R){Ct("WebGLState:",R)}}function O(){try{i.texImage3D(...arguments)}catch(R){Ct("WebGLState:",R)}}function pe(R){return g[R]!==void 0?g[R]:i.getParameter(R)}function oe(R,se){g[R]!==se&&(i.pixelStorei(R,se),g[R]=se)}function Ae(R){te.equals(R)===!1&&(i.scissor(R.x,R.y,R.z,R.w),te.copy(R))}function De(R){Te.equals(R)===!1&&(i.viewport(R.x,R.y,R.z,R.w),Te.copy(R))}function re(R,se){let Q=c.get(se);Q===void 0&&(Q=new WeakMap,c.set(se,Q));let ve=Q.get(R);ve===void 0&&(ve=i.getUniformBlockIndex(se,R.name),i.uniformBlockBinding(se,ve,ve),Q.set(R,ve))}function ne(R,se,Q){let _e=c.get(se).get(R);l[_e]!==Q&&(i.bindBufferBase(i.UNIFORM_BUFFER,_e,Q),l[_e]=Q)}function Ce(){i.disable(i.BLEND),i.disable(i.CULL_FACE),i.disable(i.DEPTH_TEST),i.disable(i.POLYGON_OFFSET_FILL),i.disable(i.SCISSOR_TEST),i.disable(i.STENCIL_TEST),i.disable(i.SAMPLE_ALPHA_TO_COVERAGE),i.blendEquation(i.FUNC_ADD),i.blendFunc(i.ONE,i.ZERO),i.blendFuncSeparate(i.ONE,i.ZERO,i.ONE,i.ZERO),i.blendColor(0,0,0,0),i.colorMask(!0,!0,!0,!0),i.clearColor(0,0,0,0),i.depthMask(!0),i.depthFunc(i.LESS),a.setReversed(!1),i.clearDepth(1),i.stencilMask(4294967295),i.stencilFunc(i.ALWAYS,0,4294967295),i.stencilOp(i.KEEP,i.KEEP,i.KEEP),i.clearStencil(0),i.cullFace(i.BACK),i.frontFace(i.CCW),i.polygonOffset(0,0),i.activeTexture(i.TEXTURE0),i.bindFramebuffer(i.FRAMEBUFFER,null),i.bindFramebuffer(i.DRAW_FRAMEBUFFER,null),i.bindFramebuffer(i.READ_FRAMEBUFFER,null),i.useProgram(null),i.lineWidth(1),i.scissor(0,0,i.canvas.width,i.canvas.height),i.viewport(0,0,i.canvas.width,i.canvas.height),i.pixelStorei(i.PACK_ALIGNMENT,4),i.pixelStorei(i.UNPACK_ALIGNMENT,4),i.pixelStorei(i.UNPACK_FLIP_Y_WEBGL,!1),i.pixelStorei(i.UNPACK_PREMULTIPLY_ALPHA_WEBGL,!1),i.pixelStorei(i.UNPACK_COLORSPACE_CONVERSION_WEBGL,i.BROWSER_DEFAULT_WEBGL),i.pixelStorei(i.PACK_ROW_LENGTH,0),i.pixelStorei(i.PACK_SKIP_PIXELS,0),i.pixelStorei(i.PACK_SKIP_ROWS,0),i.pixelStorei(i.UNPACK_ROW_LENGTH,0),i.pixelStorei(i.UNPACK_IMAGE_HEIGHT,0),i.pixelStorei(i.UNPACK_SKIP_PIXELS,0),i.pixelStorei(i.UNPACK_SKIP_ROWS,0),i.pixelStorei(i.UNPACK_SKIP_IMAGES,0),d={},g={},ce=null,fe={},f={},l={},h=new WeakMap,v=[],M=null,m=!1,p=null,w=null,C=null,A=null,P=null,E=null,x=null,b=new $t(0,0,0),H=0,F=!1,U=null,V=null,K=null,D=null,X=null,te.set(0,0,i.canvas.width,i.canvas.height),Te.set(0,0,i.canvas.width,i.canvas.height),s.reset(),a.reset(),o.reset()}return{buffers:{color:s,depth:a,stencil:o},enable:Ue,disable:ht,bindFramebuffer:Wt,drawBuffers:dt,useProgram:nn,setBlending:Mn,setMaterial:mn,setFlipSided:kn,setCullFace:kt,setLineWidth:ft,setPolygonOffset:ln,setScissorTest:Cn,activeTexture:Dn,bindTexture:Pn,unbindTexture:N,compressedTexImage2D:Sn,compressedTexImage3D:cn,texImage2D:_,texImage3D:O,pixelStorei:oe,getParameter:pe,updateUBOMapping:re,uniformBlockBinding:ne,texStorage2D:G,texStorage3D:T,texSubImage2D:Ft,texSubImage3D:Le,compressedTexSubImage2D:un,compressedTexSubImage3D:ct,scissor:Ae,viewport:De,reset:Ce}}function lv(i,e,t,n,r,s,a){let o=e.has("WEBGL_multisampled_render_to_texture")?e.get("WEBGL_multisampled_render_to_texture"):null,l=typeof navigator>"u"?!1:/OculusBrowser/g.test(navigator.userAgent),c=new Dt,d=new WeakMap,g=new Set,f,h=new WeakMap,v=new Set,M=new FinalizationRegistry(T=>v.delete(T)),m=!1;try{m=typeof OffscreenCanvas<"u"&&new OffscreenCanvas(1,1).getContext("2d")!==null}catch{}function p(T,_){return m?new OffscreenCanvas(T,_):Ha("canvas")}function w(T,_,O){let pe=1,oe=G(T);if((oe.width>O||oe.height>O)&&(pe=O/Math.max(oe.width,oe.height)),pe<1)if(typeof HTMLImageElement<"u"&&T instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&T instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&T instanceof ImageBitmap||typeof VideoFrame<"u"&&T instanceof VideoFrame){let Ae=Math.floor(pe*oe.width),De=Math.floor(pe*oe.height);f===void 0&&(f=p(Ae,De));let re=_?p(Ae,De):f;return re.width=Ae,re.height=De,re.getContext("2d").drawImage(T,0,0,Ae,De),bt("WebGLRenderer: Texture has been resized from ("+oe.width+"x"+oe.height+") to ("+Ae+"x"+De+")."),re}else return"data"in T&&bt("WebGLRenderer: Image in DataTexture is too big ("+oe.width+"x"+oe.height+")."),T;return T}function C(T){return T.generateMipmaps}function A(T){i.generateMipmap(T)}function P(T){return T.isWebGLCubeRenderTarget?i.TEXTURE_CUBE_MAP:T.isWebGL3DRenderTarget?i.TEXTURE_3D:T.isWebGLArrayRenderTarget||T.isCompressedArrayTexture?i.TEXTURE_2D_ARRAY:i.TEXTURE_2D}function E(T,_,O,pe,oe,Ae=!1){if(T!==null){if(i[T]!==void 0)return i[T];bt("WebGLRenderer: Attempt to use non-existing WebGL internal format '"+T+"'")}let De;pe&&(De=e.get("EXT_texture_norm16"),De||bt("WebGLRenderer: Unable to use normalized textures without EXT_texture_norm16 extension"));let re=_;if(_===i.RED&&(O===i.FLOAT&&(re=i.R32F),O===i.HALF_FLOAT&&(re=i.R16F),O===i.UNSIGNED_BYTE&&(re=i.R8),O===i.UNSIGNED_SHORT&&De&&(re=De.R16_EXT),O===i.SHORT&&De&&(re=De.R16_SNORM_EXT)),_===i.RED_INTEGER&&(O===i.UNSIGNED_BYTE&&(re=i.R8UI),O===i.UNSIGNED_SHORT&&(re=i.R16UI),O===i.UNSIGNED_INT&&(re=i.R32UI),O===i.BYTE&&(re=i.R8I),O===i.SHORT&&(re=i.R16I),O===i.INT&&(re=i.R32I)),_===i.RG&&(O===i.FLOAT&&(re=i.RG32F),O===i.HALF_FLOAT&&(re=i.RG16F),O===i.UNSIGNED_BYTE&&(re=i.RG8),O===i.UNSIGNED_SHORT&&De&&(re=De.RG16_EXT),O===i.SHORT&&De&&(re=De.RG16_SNORM_EXT)),_===i.RG_INTEGER&&(O===i.UNSIGNED_BYTE&&(re=i.RG8UI),O===i.UNSIGNED_SHORT&&(re=i.RG16UI),O===i.UNSIGNED_INT&&(re=i.RG32UI),O===i.BYTE&&(re=i.RG8I),O===i.SHORT&&(re=i.RG16I),O===i.INT&&(re=i.RG32I)),_===i.RGB_INTEGER&&(O===i.UNSIGNED_BYTE&&(re=i.RGB8UI),O===i.UNSIGNED_SHORT&&(re=i.RGB16UI),O===i.UNSIGNED_INT&&(re=i.RGB32UI),O===i.BYTE&&(re=i.RGB8I),O===i.SHORT&&(re=i.RGB16I),O===i.INT&&(re=i.RGB32I)),_===i.RGBA_INTEGER&&(O===i.UNSIGNED_BYTE&&(re=i.RGBA8UI),O===i.UNSIGNED_SHORT&&(re=i.RGBA16UI),O===i.UNSIGNED_INT&&(re=i.RGBA32UI),O===i.BYTE&&(re=i.RGBA8I),O===i.SHORT&&(re=i.RGBA16I),O===i.INT&&(re=i.RGBA32I)),_===i.RGB&&(O===i.UNSIGNED_SHORT&&De&&(re=De.RGB16_EXT),O===i.SHORT&&De&&(re=De.RGB16_SNORM_EXT),O===i.UNSIGNED_INT_5_9_9_9_REV&&(re=i.RGB9_E5),O===i.UNSIGNED_INT_10F_11F_11F_REV&&(re=i.R11F_G11F_B10F)),_===i.RGBA){let ne=Ae?Va:tn.getTransfer(oe);O===i.FLOAT&&(re=i.RGBA32F),O===i.HALF_FLOAT&&(re=i.RGBA16F),O===i.UNSIGNED_BYTE&&(re=ne===xn?i.SRGB8_ALPHA8:i.RGBA8),O===i.UNSIGNED_SHORT&&De&&(re=De.RGBA16_EXT),O===i.SHORT&&De&&(re=De.RGBA16_SNORM_EXT),O===i.UNSIGNED_SHORT_4_4_4_4&&(re=i.RGBA4),O===i.UNSIGNED_SHORT_5_5_5_1&&(re=i.RGB5_A1)}return(re===i.R16F||re===i.R32F||re===i.RG16F||re===i.RG32F||re===i.RGBA16F||re===i.RGBA32F)&&e.get("EXT_color_buffer_float"),re}function x(T,_){let O;return T?_===null||_===_r||_===Vs?O=i.DEPTH24_STENCIL8:_===yr?O=i.DEPTH32F_STENCIL8:_===ba&&(O=i.DEPTH24_STENCIL8,bt("DepthTexture: 16 bit depth attachment is not supported with stencil. Using 24-bit attachment.")):_===null||_===_r||_===Vs?O=i.DEPTH_COMPONENT24:_===yr?O=i.DEPTH_COMPONENT32F:_===ba&&(O=i.DEPTH_COMPONENT16),O}function b(T,_){return C(T)===!0||T.isFramebufferTexture&&T.minFilter!==oi&&T.minFilter!==Hn?Math.log2(Math.max(_.width,_.height))+1:T.mipmaps.length>0?T.mipmaps.length:T.isCompressedTexture&&Array.isArray(T.image)?_.mipmaps.length:1}function H(T){let _=new WeakRef(T);n.get(T).__ref=_,v.add(_),M.register(T,_,_)}function F(T){let _=n.get(T).__ref;_!==void 0&&(v.delete(_),M.unregister(_))}function U(T){K(T.target)}function V(T){D(T.target)}function K(T){T.removeEventListener("dispose",U),F(T),ae(T),T.isVideoTexture&&d.delete(T),T.isHTMLTexture&&g.delete(T)}function D(T){T.removeEventListener("dispose",V),F(T),he(T)}function X(){for(let T of v){let _=T.deref();_!==void 0&&(_.isRenderTarget===!0?D(_):K(_))}v.clear(),g.clear()}function ae(T){let _=n.get(T);if(_.__webglInit===void 0)return;let O=T.source,pe=h.get(O);if(pe){let oe=pe[_.__cacheKey];oe.usedTimes--,oe.usedTimes===0&&W(T),Object.keys(pe).length===0&&h.delete(O)}n.remove(T)}function W(T){let _=n.get(T);i.deleteTexture(_.__webglTexture);let O=T.source,pe=h.get(O);delete pe[_.__cacheKey],a.memory.textures--}function he(T){let _=n.get(T);_.__depthDisposeCallback&&_.__depthDisposeCallback();let O=T.depthTexture;if(O&&O.renderTarget===T&&K(O),T.isWebGLCubeRenderTarget)for(let oe=0;oe<6;oe++){if(Array.isArray(_.__webglFramebuffer[oe]))for(let Ae=0;Ae<_.__webglFramebuffer[oe].length;Ae++)i.deleteFramebuffer(_.__webglFramebuffer[oe][Ae]);else i.deleteFramebuffer(_.__webglFramebuffer[oe]);_.__webglDepthbuffer&&i.deleteRenderbuffer(_.__webglDepthbuffer[oe])}else{if(Array.isArray(_.__webglFramebuffer))for(let oe=0;oe<_.__webglFramebuffer.length;oe++)i.deleteFramebuffer(_.__webglFramebuffer[oe]);else i.deleteFramebuffer(_.__webglFramebuffer);if(_.__webglDepthbuffer&&i.deleteRenderbuffer(_.__webglDepthbuffer),_.__webglMultisampledFramebuffer&&i.deleteFramebuffer(_.__webglMultisampledFramebuffer),_.__webglColorRenderbuffer)for(let oe=0;oe<_.__webglColorRenderbuffer.length;oe++)_.__webglColorRenderbuffer[oe]&&i.deleteRenderbuffer(_.__webglColorRenderbuffer[oe]);_.__webglDepthRenderbuffer&&i.deleteRenderbuffer(_.__webglDepthRenderbuffer)}let pe=T.textures;for(let oe=0,Ae=pe.length;oe<Ae;oe++){let De=n.get(pe[oe]);De.__webglTexture&&(i.deleteTexture(De.__webglTexture),a.memory.textures--),n.remove(pe[oe])}n.remove(T)}let $=0;function ce(){$=0}function fe(){return $}function qe(T){$=T}function it(){let T=$;return T>=r.maxTextures&&bt("WebGLTextures: Trying to use "+(T+1)+" texture units while this GPU supports only "+r.maxTextures),$+=1,T}function te(T){let _=[];return _.push(T.wrapS),_.push(T.wrapT),_.push(T.wrapR||0),_.push(T.magFilter),_.push(T.minFilter),_.push(T.anisotropy),_.push(T.internalFormat),_.push(T.format),_.push(T.type),_.push(T.generateMipmaps),_.push(T.mipmapsAutoUpdate),_.push(T.premultiplyAlpha),_.push(T.flipY),_.push(T.unpackAlignment),_.push(T.colorSpace),_.join()}function Te(T,_){let O=n.get(T);if(T.isVideoTexture&&un(T),T.isRenderTargetTexture===!1&&T.isExternalTexture!==!0&&T.version>0&&O.__version!==T.version){let pe=T.image;if(pe===null)bt("WebGLRenderer: Texture marked for update but no image data found.");else if(pe.complete===!1)bt("WebGLRenderer: Texture marked for update but image is incomplete");else{mn(O,T,_);return}}else T.isExternalTexture&&(O.__webglTexture=T.sourceTexture?T.sourceTexture:null);t.bindTexture(i.TEXTURE_2D,O.__webglTexture,i.TEXTURE0+_)}function Ve(T,_){let O=n.get(T);if(T.isRenderTargetTexture===!1&&T.version>0&&O.__version!==T.version){mn(O,T,_);return}else T.isExternalTexture&&(O.__webglTexture=T.sourceTexture?T.sourceTexture:null);t.bindTexture(i.TEXTURE_2D_ARRAY,O.__webglTexture,i.TEXTURE0+_)}function at(T,_){let O=n.get(T);if(T.isRenderTargetTexture===!1&&T.version>0&&O.__version!==T.version){mn(O,T,_);return}t.bindTexture(i.TEXTURE_3D,O.__webglTexture,i.TEXTURE0+_)}function Ue(T,_){let O=n.get(T);if(T.version>0&&O.__version!==T.version){kn(O,T,_);return}t.bindTexture(i.TEXTURE_CUBE_MAP,O.__webglTexture,i.TEXTURE0+_)}let ht={[al]:i.REPEAT,[Ii]:i.CLAMP_TO_EDGE,[ol]:i.MIRRORED_REPEAT},Wt={[oi]:i.NEAREST,[Ad]:i.NEAREST_MIPMAP_NEAREST,[to]:i.NEAREST_MIPMAP_LINEAR,[Hn]:i.LINEAR,[Ll]:i.LINEAR_MIPMAP_NEAREST,[Zr]:i.LINEAR_MIPMAP_LINEAR},dt={[Pd]:i.NEVER,[Uu]:i.ALWAYS,[Id]:i.LESS,[Nu]:i.LEQUAL,[Ld]:i.EQUAL,[Fu]:i.GEQUAL,[Dd]:i.GREATER,[Nd]:i.NOTEQUAL};function nn(T,_){if(_.type===yr&&e.has("OES_texture_float_linear")===!1&&(_.magFilter===Hn||_.magFilter===Ll||_.magFilter===to||_.magFilter===Zr||_.minFilter===Hn||_.minFilter===Ll||_.minFilter===to||_.minFilter===Zr)&&bt("WebGLRenderer: Unable to use linear filtering with floating point textures. OES_texture_float_linear not supported on this device."),i.texParameteri(T,i.TEXTURE_WRAP_S,ht[_.wrapS]),i.texParameteri(T,i.TEXTURE_WRAP_T,ht[_.wrapT]),(T===i.TEXTURE_3D||T===i.TEXTURE_2D_ARRAY)&&i.texParameteri(T,i.TEXTURE_WRAP_R,ht[_.wrapR]),i.texParameteri(T,i.TEXTURE_MAG_FILTER,Wt[_.magFilter]),i.texParameteri(T,i.TEXTURE_MIN_FILTER,Wt[_.minFilter]),_.compareFunction&&(i.texParameteri(T,i.TEXTURE_COMPARE_MODE,i.COMPARE_REF_TO_TEXTURE),i.texParameteri(T,i.TEXTURE_COMPARE_FUNC,dt[_.compareFunction])),e.has("EXT_texture_filter_anisotropic")===!0){if(_.magFilter===oi||_.minFilter!==to&&_.minFilter!==Zr||_.type===yr&&e.has("OES_texture_float_linear")===!1)return;if(_.anisotropy>1||n.get(_).__currentAnisotropy){let O=e.get("EXT_texture_filter_anisotropic");i.texParameterf(T,O.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(_.anisotropy,r.getMaxAnisotropy())),n.get(_).__currentAnisotropy=_.anisotropy}}}function jt(T,_){let O=!1;T.__webglInit===void 0&&(T.__webglInit=!0,_.addEventListener("dispose",U),H(_));let pe=_.source,oe=h.get(pe);oe===void 0&&(oe={},h.set(pe,oe));let Ae=te(_);if(Ae!==T.__cacheKey){oe[Ae]===void 0&&(oe[Ae]={texture:i.createTexture(),usedTimes:0},a.memory.textures++,O=!0),oe[Ae].usedTimes++;let De=oe[T.__cacheKey];De!==void 0&&(oe[T.__cacheKey].usedTimes--,De.usedTimes===0&&W(_)),T.__cacheKey=Ae,T.__webglTexture=oe[Ae].texture}return O}function Et(T,_,O){return Math.floor(Math.floor(T/O)/_)}function Mn(T,_,O,pe){let Ae=T.updateRanges;if(Ae.length===0)t.texSubImage2D(i.TEXTURE_2D,0,0,0,_.width,_.height,O,pe,_.data);else{Ae.sort((R,se)=>R.start-se.start);let De=0;for(let R=1;R<Ae.length;R++){let se=Ae[De],Q=Ae[R],ve=se.start+se.count,_e=Et(Q.start,_.width,4),Se=Et(se.start,_.width,4);Q.start<=ve+1&&_e===Se&&Et(Q.start+Q.count-1,_.width,4)===_e?se.count=Math.max(se.count,Q.start+Q.count-se.start):(++De,Ae[De]=Q)}Ae.length=De+1;let re=t.getParameter(i.UNPACK_ROW_LENGTH),ne=t.getParameter(i.UNPACK_SKIP_PIXELS),Ce=t.getParameter(i.UNPACK_SKIP_ROWS);t.pixelStorei(i.UNPACK_ROW_LENGTH,_.width);for(let R=0,se=Ae.length;R<se;R++){let Q=Ae[R],ve=Math.floor(Q.start/4),_e=Math.ceil(Q.count/4),Se=ve%_.width,Qe=Math.floor(ve/_.width),St=_e,xe=1;t.pixelStorei(i.UNPACK_SKIP_PIXELS,Se),t.pixelStorei(i.UNPACK_SKIP_ROWS,Qe),t.texSubImage2D(i.TEXTURE_2D,0,Se,Qe,St,xe,O,pe,_.data)}T.clearUpdateRanges(),t.pixelStorei(i.UNPACK_ROW_LENGTH,re),t.pixelStorei(i.UNPACK_SKIP_PIXELS,ne),t.pixelStorei(i.UNPACK_SKIP_ROWS,Ce)}}function mn(T,_,O){let pe=i.TEXTURE_2D;(_.isDataArrayTexture||_.isCompressedArrayTexture)&&(pe=i.TEXTURE_2D_ARRAY),_.isData3DTexture&&(pe=i.TEXTURE_3D);let oe=jt(T,_),Ae=_.source;t.bindTexture(pe,T.__webglTexture,i.TEXTURE0+O);let De=n.get(Ae);if(Ae.version!==De.__version||oe===!0){if(t.activeTexture(i.TEXTURE0+O),(typeof ImageBitmap<"u"&&_.image instanceof ImageBitmap)===!1){let xe=tn.getPrimaries(tn.workingColorSpace),ot=_.colorSpace===Kr?null:tn.getPrimaries(_.colorSpace),S=_.colorSpace===Kr||xe===ot?i.NONE:i.BROWSER_DEFAULT_WEBGL;t.pixelStorei(i.UNPACK_FLIP_Y_WEBGL,_.flipY),t.pixelStorei(i.UNPACK_PREMULTIPLY_ALPHA_WEBGL,_.premultiplyAlpha),t.pixelStorei(i.UNPACK_COLORSPACE_CONVERSION_WEBGL,S)}t.pixelStorei(i.UNPACK_ALIGNMENT,_.unpackAlignment);let ne=w(_.image,!1,r.maxTextureSize);ne=ct(_,ne);let Ce=s.convert(_.format,_.colorSpace),R=s.convert(_.type),se=E(_.internalFormat,Ce,R,_.normalized,_.colorSpace,_.isVideoTexture);nn(pe,_);let Q,ve=_.mipmaps,_e=_.isVideoTexture!==!0,Se=De.__version===void 0||oe===!0,Qe=Ae.dataReady,St=b(_,ne);if(_.isDepthTexture)se=x(_.format===Jr,_.type),Se&&(_e?t.texStorage2D(i.TEXTURE_2D,1,se,ne.width,ne.height):t.texImage2D(i.TEXTURE_2D,0,se,ne.width,ne.height,0,Ce,R,null));else if(_.isDataTexture)if(ve.length>0){_e&&Se&&t.texStorage2D(i.TEXTURE_2D,St,se,ve[0].width,ve[0].height);for(let xe=0,ot=ve.length;xe<ot;xe++)Q=ve[xe],_e?Qe&&t.texSubImage2D(i.TEXTURE_2D,xe,0,0,Q.width,Q.height,Ce,R,Q.data):t.texImage2D(i.TEXTURE_2D,xe,se,Q.width,Q.height,0,Ce,R,Q.data);_.generateMipmaps=!1}else _e?(Se&&t.texStorage2D(i.TEXTURE_2D,St,se,ne.width,ne.height),Qe&&Mn(_,ne,Ce,R)):t.texImage2D(i.TEXTURE_2D,0,se,ne.width,ne.height,0,Ce,R,ne.data);else if(_.isCompressedTexture)if(_.isCompressedArrayTexture){_e&&Se&&t.texStorage3D(i.TEXTURE_2D_ARRAY,St,se,ve[0].width,ve[0].height,ne.depth);for(let xe=0,ot=ve.length;xe<ot;xe++)if(Q=ve[xe],_.format!==Ui)if(Ce!==null)if(_e){if(Qe)if(_.layerUpdates.size>0){let S=Hu(Q.width,Q.height,_.format,_.type);for(let Pe of _.layerUpdates){let zt=Q.data.subarray(Pe*S/Q.data.BYTES_PER_ELEMENT,(Pe+1)*S/Q.data.BYTES_PER_ELEMENT);t.compressedTexSubImage3D(i.TEXTURE_2D_ARRAY,xe,0,0,Pe,Q.width,Q.height,1,Ce,zt)}}else t.compressedTexSubImage3D(i.TEXTURE_2D_ARRAY,xe,0,0,0,Q.width,Q.height,ne.depth,Ce,Q.data)}else t.compressedTexImage3D(i.TEXTURE_2D_ARRAY,xe,se,Q.width,Q.height,ne.depth,0,Q.data,0,0);else bt("WebGLRenderer: Attempt to load unsupported compressed texture format in .uploadTexture()");else _e?Qe&&t.texSubImage3D(i.TEXTURE_2D_ARRAY,xe,0,0,0,Q.width,Q.height,ne.depth,Ce,R,Q.data):t.texImage3D(i.TEXTURE_2D_ARRAY,xe,se,Q.width,Q.height,ne.depth,0,Ce,R,Q.data);_.layerUpdates.size>0&&_.clearLayerUpdates()}else{_e&&Se&&t.texStorage2D(i.TEXTURE_2D,St,se,ve[0].width,ve[0].height);for(let xe=0,ot=ve.length;xe<ot;xe++)Q=ve[xe],_.format!==Ui?Ce!==null?_e?Qe&&t.compressedTexSubImage2D(i.TEXTURE_2D,xe,0,0,Q.width,Q.height,Ce,Q.data):t.compressedTexImage2D(i.TEXTURE_2D,xe,se,Q.width,Q.height,0,Q.data):bt("WebGLRenderer: Attempt to load unsupported compressed texture format in .uploadTexture()"):_e?Qe&&t.texSubImage2D(i.TEXTURE_2D,xe,0,0,Q.width,Q.height,Ce,R,Q.data):t.texImage2D(i.TEXTURE_2D,xe,se,Q.width,Q.height,0,Ce,R,Q.data)}else if(_.isDataArrayTexture)if(_e){if(Se&&t.texStorage3D(i.TEXTURE_2D_ARRAY,St,se,ne.width,ne.height,ne.depth),Qe)if(_.layerUpdates.size>0){let xe=Hu(ne.width,ne.height,_.format,_.type);for(let ot of _.layerUpdates){let S=ne.data.subarray(ot*xe/ne.data.BYTES_PER_ELEMENT,(ot+1)*xe/ne.data.BYTES_PER_ELEMENT);t.texSubImage3D(i.TEXTURE_2D_ARRAY,0,0,0,ot,ne.width,ne.height,1,Ce,R,S)}_.clearLayerUpdates()}else t.texSubImage3D(i.TEXTURE_2D_ARRAY,0,0,0,0,ne.width,ne.height,ne.depth,Ce,R,ne.data)}else t.texImage3D(i.TEXTURE_2D_ARRAY,0,se,ne.width,ne.height,ne.depth,0,Ce,R,ne.data);else if(_.isData3DTexture)_e?(Se&&t.texStorage3D(i.TEXTURE_3D,St,se,ne.width,ne.height,ne.depth),Qe&&t.texSubImage3D(i.TEXTURE_3D,0,0,0,0,ne.width,ne.height,ne.depth,Ce,R,ne.data)):t.texImage3D(i.TEXTURE_3D,0,se,ne.width,ne.height,ne.depth,0,Ce,R,ne.data);else if(_.isFramebufferTexture){if(Se)if(_e)t.texStorage2D(i.TEXTURE_2D,St,se,ne.width,ne.height);else{let xe=ne.width,ot=ne.height;for(let S=0;S<St;S++)t.texImage2D(i.TEXTURE_2D,S,se,xe,ot,0,Ce,R,null),xe>>=1,ot>>=1}}else if(_.isHTMLTexture){if("texElementImage2D"in i){let xe=i.canvas;if(xe.hasAttribute("layoutsubtree")||xe.setAttribute("layoutsubtree","true"),ne.parentNode!==xe){xe.appendChild(ne),g.add(_),xe.onpaint=ot=>{let S=ot.changedElements;for(let Pe of g)S.includes(Pe.image)&&(Pe.needsUpdate=!0)},xe.requestPaint();return}if(i.texElementImage2D.length===3)i.texElementImage2D(i.TEXTURE_2D,i.RGBA8,ne);else{let S=i.RGBA,Pe=i.RGBA,zt=i.UNSIGNED_BYTE;i.texElementImage2D(i.TEXTURE_2D,0,S,Pe,zt,ne)}i.texParameteri(i.TEXTURE_2D,i.TEXTURE_MIN_FILTER,i.LINEAR),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_WRAP_S,i.CLAMP_TO_EDGE),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_WRAP_T,i.CLAMP_TO_EDGE)}}else if(ve.length>0){if(_e&&Se){let xe=G(ve[0]);t.texStorage2D(i.TEXTURE_2D,St,se,xe.width,xe.height)}for(let xe=0,ot=ve.length;xe<ot;xe++)Q=ve[xe],_e?Qe&&t.texSubImage2D(i.TEXTURE_2D,xe,0,0,Ce,R,Q):t.texImage2D(i.TEXTURE_2D,xe,se,Ce,R,Q);_.generateMipmaps=!1}else if(_e){if(Se){let xe=G(ne);t.texStorage2D(i.TEXTURE_2D,St,se,xe.width,xe.height)}Qe&&t.texSubImage2D(i.TEXTURE_2D,0,0,0,Ce,R,ne)}else t.texImage2D(i.TEXTURE_2D,0,se,Ce,R,ne);C(_)&&_.mipmapsAutoUpdate===!0&&A(pe),De.__version=Ae.version,_.onUpdate&&_.onUpdate(_)}T.__version=_.version}function kn(T,_,O){if(_.image.length!==6)return;let pe=jt(T,_),oe=_.source;t.bindTexture(i.TEXTURE_CUBE_MAP,T.__webglTexture,i.TEXTURE0+O);let Ae=n.get(oe);if(oe.version!==Ae.__version||pe===!0){t.activeTexture(i.TEXTURE0+O);let De=tn.getPrimaries(tn.workingColorSpace),re=_.colorSpace===Kr?null:tn.getPrimaries(_.colorSpace),ne=_.colorSpace===Kr||De===re?i.NONE:i.BROWSER_DEFAULT_WEBGL;t.pixelStorei(i.UNPACK_FLIP_Y_WEBGL,_.flipY),t.pixelStorei(i.UNPACK_PREMULTIPLY_ALPHA_WEBGL,_.premultiplyAlpha),t.pixelStorei(i.UNPACK_ALIGNMENT,_.unpackAlignment),t.pixelStorei(i.UNPACK_COLORSPACE_CONVERSION_WEBGL,ne);let Ce=_.isCompressedTexture||_.image[0].isCompressedTexture,R=_.image[0]&&_.image[0].isDataTexture,se=[];for(let Pe=0;Pe<6;Pe++)!Ce&&!R?se[Pe]=w(_.image[Pe],!0,r.maxCubemapSize):se[Pe]=R?_.image[Pe].image:_.image[Pe],se[Pe]=ct(_,se[Pe]);let Q=se[0],ve=s.convert(_.format,_.colorSpace),_e=s.convert(_.type),Se=E(_.internalFormat,ve,_e,_.normalized,_.colorSpace),Qe=_.isVideoTexture!==!0,St=Ae.__version===void 0||pe===!0,xe=oe.dataReady,ot=b(_,Q);nn(i.TEXTURE_CUBE_MAP,_);let S;if(_.isDepthTexture){if(Se=x(_.format===Jr,_.type),St)if(Qe)t.texStorage2D(i.TEXTURE_CUBE_MAP,1,Se,Q.width,Q.height);else for(let Pe=0;Pe<6;Pe++)t.texImage2D(i.TEXTURE_CUBE_MAP_POSITIVE_X+Pe,0,Se,Q.width,Q.height,0,ve,_e,null)}else if(Ce){Qe&&St&&t.texStorage2D(i.TEXTURE_CUBE_MAP,ot,Se,Q.width,Q.height);for(let Pe=0;Pe<6;Pe++){S=se[Pe].mipmaps;for(let zt=0;zt<S.length;zt++){let An=S[zt];_.format!==Ui?ve!==null?Qe?xe&&t.compressedTexSubImage2D(i.TEXTURE_CUBE_MAP_POSITIVE_X+Pe,zt,0,0,An.width,An.height,ve,An.data):t.compressedTexImage2D(i.TEXTURE_CUBE_MAP_POSITIVE_X+Pe,zt,Se,An.width,An.height,0,An.data):bt("WebGLRenderer: Attempt to load unsupported compressed texture format in .setTextureCube()"):Qe?xe&&t.texSubImage2D(i.TEXTURE_CUBE_MAP_POSITIVE_X+Pe,zt,0,0,An.width,An.height,ve,_e,An.data):t.texImage2D(i.TEXTURE_CUBE_MAP_POSITIVE_X+Pe,zt,Se,An.width,An.height,0,ve,_e,An.data)}}}else{if(S=_.mipmaps,Qe&&St){S.length>0&&ot++;let Pe=G(se[0]);t.texStorage2D(i.TEXTURE_CUBE_MAP,ot,Se,Pe.width,Pe.height)}for(let Pe=0;Pe<6;Pe++)if(R){Qe?xe&&t.texSubImage2D(i.TEXTURE_CUBE_MAP_POSITIVE_X+Pe,0,0,0,se[Pe].width,se[Pe].height,ve,_e,se[Pe].data):t.texImage2D(i.TEXTURE_CUBE_MAP_POSITIVE_X+Pe,0,Se,se[Pe].width,se[Pe].height,0,ve,_e,se[Pe].data);for(let zt=0;zt<S.length;zt++){let li=S[zt].image[Pe].image;Qe?xe&&t.texSubImage2D(i.TEXTURE_CUBE_MAP_POSITIVE_X+Pe,zt+1,0,0,li.width,li.height,ve,_e,li.data):t.texImage2D(i.TEXTURE_CUBE_MAP_POSITIVE_X+Pe,zt+1,Se,li.width,li.height,0,ve,_e,li.data)}}else{Qe?xe&&t.texSubImage2D(i.TEXTURE_CUBE_MAP_POSITIVE_X+Pe,0,0,0,ve,_e,se[Pe]):t.texImage2D(i.TEXTURE_CUBE_MAP_POSITIVE_X+Pe,0,Se,ve,_e,se[Pe]);for(let zt=0;zt<S.length;zt++){let An=S[zt];Qe?xe&&t.texSubImage2D(i.TEXTURE_CUBE_MAP_POSITIVE_X+Pe,zt+1,0,0,ve,_e,An.image[Pe]):t.texImage2D(i.TEXTURE_CUBE_MAP_POSITIVE_X+Pe,zt+1,Se,ve,_e,An.image[Pe])}}}C(_)&&_.mipmapsAutoUpdate===!0&&A(i.TEXTURE_CUBE_MAP),Ae.__version=oe.version,_.onUpdate&&_.onUpdate(_)}T.__version=_.version}function kt(T,_,O,pe,oe,Ae){let De=s.convert(O.format,O.colorSpace),re=s.convert(O.type),ne=E(O.internalFormat,De,re,O.normalized,O.colorSpace),Ce=n.get(_),R=n.get(O);if(R.__renderTarget=_,!Ce.__hasExternalTextures){let se=Math.max(1,_.width>>Ae),Q=Math.max(1,_.height>>Ae);oe===i.TEXTURE_3D||oe===i.TEXTURE_2D_ARRAY?t.texImage3D(oe,Ae,ne,se,Q,_.depth,0,De,re,null):t.texImage2D(oe,Ae,ne,se,Q,0,De,re,null)}t.bindFramebuffer(i.FRAMEBUFFER,T),Le(_)?o.framebufferTexture2DMultisampleEXT(i.FRAMEBUFFER,pe,oe,R.__webglTexture,0,Ft(_)):(oe===i.TEXTURE_2D||oe>=i.TEXTURE_CUBE_MAP_POSITIVE_X&&oe<=i.TEXTURE_CUBE_MAP_NEGATIVE_Z)&&i.framebufferTexture2D(i.FRAMEBUFFER,pe,oe,R.__webglTexture,Ae),t.bindFramebuffer(i.FRAMEBUFFER,null)}function ft(T,_,O){if(i.bindRenderbuffer(i.RENDERBUFFER,T),_.depthBuffer){let pe=_.depthTexture,oe=pe&&pe.isDepthTexture?pe.type:null,Ae=x(_.stencilBuffer,oe),De=_.stencilBuffer?i.DEPTH_STENCIL_ATTACHMENT:i.DEPTH_ATTACHMENT;Le(_)?o.renderbufferStorageMultisampleEXT(i.RENDERBUFFER,Ft(_),Ae,_.width,_.height):O?i.renderbufferStorageMultisample(i.RENDERBUFFER,Ft(_),Ae,_.width,_.height):i.renderbufferStorage(i.RENDERBUFFER,Ae,_.width,_.height),i.framebufferRenderbuffer(i.FRAMEBUFFER,De,i.RENDERBUFFER,T)}else{let pe=_.textures;for(let oe=0;oe<pe.length;oe++){let Ae=pe[oe],De=s.convert(Ae.format,Ae.colorSpace),re=s.convert(Ae.type),ne=E(Ae.internalFormat,De,re,Ae.normalized,Ae.colorSpace);Le(_)?o.renderbufferStorageMultisampleEXT(i.RENDERBUFFER,Ft(_),ne,_.width,_.height):O?i.renderbufferStorageMultisample(i.RENDERBUFFER,Ft(_),ne,_.width,_.height):i.renderbufferStorage(i.RENDERBUFFER,ne,_.width,_.height)}}i.bindRenderbuffer(i.RENDERBUFFER,null)}function ln(T,_,O){let pe=_.isWebGLCubeRenderTarget===!0;if(t.bindFramebuffer(i.FRAMEBUFFER,T),!(_.depthTexture&&_.depthTexture.isDepthTexture))throw new Error("THREE.WebGLTextures: renderTarget.depthTexture must be an instance of THREE.DepthTexture.");let oe=n.get(_.depthTexture);oe.__renderTarget=_;let Ae=pe?_.depthTexture.image[0]:_.depthTexture.image;(!oe.__webglTexture||Ae.width!==_.width||Ae.height!==_.height)&&(Ae.width=_.width,Ae.height=_.height,_.depthTexture.needsUpdate=!0),pe?Ue(_.depthTexture,0):Te(_.depthTexture,0);let De=oe.__webglTexture,re=Ft(_),ne=pe?i.TEXTURE_CUBE_MAP_POSITIVE_X+O:i.TEXTURE_2D,Ce=_.depthTexture.format===Jr?i.DEPTH_STENCIL_ATTACHMENT:i.DEPTH_ATTACHMENT;if(_.depthTexture.format===Xr)Le(_)?o.framebufferTexture2DMultisampleEXT(i.FRAMEBUFFER,Ce,ne,De,0,re):i.framebufferTexture2D(i.FRAMEBUFFER,Ce,ne,De,0);else if(_.depthTexture.format===Jr)Le(_)?o.framebufferTexture2DMultisampleEXT(i.FRAMEBUFFER,Ce,ne,De,0,re):i.framebufferTexture2D(i.FRAMEBUFFER,Ce,ne,De,0);else throw new Error("THREE.WebGLTextures: Unknown depthTexture format.")}function Cn(T){let _=n.get(T),O=T.isWebGLCubeRenderTarget===!0;if(_.__boundDepthTexture!==T.depthTexture){let pe=T.depthTexture;if(_.__depthDisposeCallback&&_.__depthDisposeCallback(),pe){let oe=()=>{delete _.__boundDepthTexture,delete _.__depthDisposeCallback,pe.removeEventListener("dispose",oe)};pe.addEventListener("dispose",oe),_.__depthDisposeCallback=oe}_.__boundDepthTexture=pe}if(T.depthTexture&&!_.__autoAllocateDepthBuffer)if(O)for(let pe=0;pe<6;pe++)ln(_.__webglFramebuffer[pe],T,pe);else T.texture.mipmaps.length>0?ln(_.__webglFramebuffer[0],T,0):ln(_.__webglFramebuffer,T,0);else if(O){_.__webglDepthbuffer=[];for(let pe=0;pe<6;pe++)if(t.bindFramebuffer(i.FRAMEBUFFER,_.__webglFramebuffer[pe]),_.__webglDepthbuffer[pe]===void 0)_.__webglDepthbuffer[pe]=i.createRenderbuffer(),ft(_.__webglDepthbuffer[pe],T,!1);else{let oe=T.stencilBuffer?i.DEPTH_STENCIL_ATTACHMENT:i.DEPTH_ATTACHMENT,Ae=_.__webglDepthbuffer[pe];i.bindRenderbuffer(i.RENDERBUFFER,Ae),i.framebufferRenderbuffer(i.FRAMEBUFFER,oe,i.RENDERBUFFER,Ae)}}else if(T.texture.mipmaps.length>0?t.bindFramebuffer(i.FRAMEBUFFER,_.__webglFramebuffer[0]):t.bindFramebuffer(i.FRAMEBUFFER,_.__webglFramebuffer),_.__webglDepthbuffer===void 0)_.__webglDepthbuffer=i.createRenderbuffer(),ft(_.__webglDepthbuffer,T,!1);else{let oe=T.stencilBuffer?i.DEPTH_STENCIL_ATTACHMENT:i.DEPTH_ATTACHMENT,Ae=_.__webglDepthbuffer;i.bindRenderbuffer(i.RENDERBUFFER,Ae),i.framebufferRenderbuffer(i.FRAMEBUFFER,oe,i.RENDERBUFFER,Ae)}t.bindFramebuffer(i.FRAMEBUFFER,null)}function Dn(T,_,O){let pe=n.get(T);_!==void 0&&kt(pe.__webglFramebuffer,T,T.texture,i.COLOR_ATTACHMENT0,i.TEXTURE_2D,0),O!==void 0&&Cn(T)}function Pn(T){let _=T.texture,O=n.get(T),pe=n.get(_);T.addEventListener("dispose",V),H(T);let oe=T.textures,Ae=T.isWebGLCubeRenderTarget===!0,De=oe.length>1;if(De||(pe.__webglTexture===void 0&&(pe.__webglTexture=i.createTexture()),pe.__version=_.version,a.memory.textures++),Ae){O.__webglFramebuffer=[];for(let re=0;re<6;re++)if(_.mipmaps.length>0){O.__webglFramebuffer[re]=[];for(let ne=0;ne<_.mipmaps.length;ne++)O.__webglFramebuffer[re][ne]=i.createFramebuffer()}else O.__webglFramebuffer[re]=i.createFramebuffer()}else{if(_.mipmaps.length>0){O.__webglFramebuffer=[];for(let re=0;re<_.mipmaps.length;re++)O.__webglFramebuffer[re]=i.createFramebuffer()}else O.__webglFramebuffer=i.createFramebuffer();if(De)for(let re=0,ne=oe.length;re<ne;re++){let Ce=n.get(oe[re]);Ce.__webglTexture===void 0&&(Ce.__webglTexture=i.createTexture(),a.memory.textures++)}if(T.samples>0&&Le(T)===!1){O.__webglMultisampledFramebuffer=i.createFramebuffer(),O.__webglColorRenderbuffer=[],t.bindFramebuffer(i.FRAMEBUFFER,O.__webglMultisampledFramebuffer);for(let re=0;re<oe.length;re++){let ne=oe[re];O.__webglColorRenderbuffer[re]=i.createRenderbuffer(),i.bindRenderbuffer(i.RENDERBUFFER,O.__webglColorRenderbuffer[re]);let Ce=s.convert(ne.format,ne.colorSpace),R=s.convert(ne.type),se=E(ne.internalFormat,Ce,R,ne.normalized,ne.colorSpace,T.isXRRenderTarget===!0),Q=Ft(T);i.renderbufferStorageMultisample(i.RENDERBUFFER,Q,se,T.width,T.height),i.framebufferRenderbuffer(i.FRAMEBUFFER,i.COLOR_ATTACHMENT0+re,i.RENDERBUFFER,O.__webglColorRenderbuffer[re])}i.bindRenderbuffer(i.RENDERBUFFER,null),T.depthBuffer&&(O.__webglDepthRenderbuffer=i.createRenderbuffer(),ft(O.__webglDepthRenderbuffer,T,!0)),t.bindFramebuffer(i.FRAMEBUFFER,null)}}if(Ae){t.bindTexture(i.TEXTURE_CUBE_MAP,pe.__webglTexture),nn(i.TEXTURE_CUBE_MAP,_);for(let re=0;re<6;re++)if(_.mipmaps.length>0)for(let ne=0;ne<_.mipmaps.length;ne++)kt(O.__webglFramebuffer[re][ne],T,_,i.COLOR_ATTACHMENT0,i.TEXTURE_CUBE_MAP_POSITIVE_X+re,ne);else kt(O.__webglFramebuffer[re],T,_,i.COLOR_ATTACHMENT0,i.TEXTURE_CUBE_MAP_POSITIVE_X+re,0);C(_)?A(i.TEXTURE_CUBE_MAP):_.mipmaps.length>0&&i.texParameteri(i.TEXTURE_CUBE_MAP,i.TEXTURE_MAX_LEVEL,_.mipmaps.length-1),t.unbindTexture()}else if(De){for(let re=0,ne=oe.length;re<ne;re++){let Ce=oe[re],R=n.get(Ce),se=i.TEXTURE_2D;(T.isWebGL3DRenderTarget||T.isWebGLArrayRenderTarget)&&(se=T.isWebGL3DRenderTarget?i.TEXTURE_3D:i.TEXTURE_2D_ARRAY),t.bindTexture(se,R.__webglTexture),nn(se,Ce),kt(O.__webglFramebuffer,T,Ce,i.COLOR_ATTACHMENT0+re,se,0),C(Ce)&&A(se)}t.unbindTexture()}else{let re=i.TEXTURE_2D;if((T.isWebGL3DRenderTarget||T.isWebGLArrayRenderTarget)&&(re=T.isWebGL3DRenderTarget?i.TEXTURE_3D:i.TEXTURE_2D_ARRAY),t.bindTexture(re,pe.__webglTexture),nn(re,_),_.mipmaps.length>0)for(let ne=0;ne<_.mipmaps.length;ne++)kt(O.__webglFramebuffer[ne],T,_,i.COLOR_ATTACHMENT0,re,ne);else kt(O.__webglFramebuffer,T,_,i.COLOR_ATTACHMENT0,re,0);C(_)?A(re):_.mipmaps.length>0&&i.texParameteri(re,i.TEXTURE_MAX_LEVEL,_.mipmaps.length-1),t.unbindTexture()}T.depthBuffer&&Cn(T)}function N(T){let _=T.textures;for(let O=0,pe=_.length;O<pe;O++){let oe=_[O];if(C(oe)&&oe.mipmapsAutoUpdate===!0){let Ae=P(T),De=n.get(oe).__webglTexture;t.bindTexture(Ae,De),A(Ae),t.unbindTexture()}}}let Sn=[];function cn(T){if(T.samples>0){if(Le(T)===!1){let _=T.textures,O=T.width,pe=T.height,oe=i.COLOR_BUFFER_BIT,Ae=T.stencilBuffer?i.DEPTH_STENCIL_ATTACHMENT:i.DEPTH_ATTACHMENT,De=n.get(T),re=_.length>1;if(re)for(let Ce=0;Ce<_.length;Ce++)t.bindFramebuffer(i.FRAMEBUFFER,De.__webglMultisampledFramebuffer),i.framebufferRenderbuffer(i.FRAMEBUFFER,i.COLOR_ATTACHMENT0+Ce,i.RENDERBUFFER,null),t.bindFramebuffer(i.FRAMEBUFFER,De.__webglFramebuffer),i.framebufferTexture2D(i.DRAW_FRAMEBUFFER,i.COLOR_ATTACHMENT0+Ce,i.TEXTURE_2D,null,0);t.bindFramebuffer(i.READ_FRAMEBUFFER,De.__webglMultisampledFramebuffer),T.texture.mipmaps.length>0?t.bindFramebuffer(i.DRAW_FRAMEBUFFER,De.__webglFramebuffer[0]):t.bindFramebuffer(i.DRAW_FRAMEBUFFER,De.__webglFramebuffer);for(let Ce=0;Ce<_.length;Ce++){if(T.resolveDepthBuffer&&(T.depthBuffer&&(oe|=i.DEPTH_BUFFER_BIT),T.stencilBuffer&&T.resolveStencilBuffer&&(oe|=i.STENCIL_BUFFER_BIT)),re){i.framebufferRenderbuffer(i.READ_FRAMEBUFFER,i.COLOR_ATTACHMENT0,i.RENDERBUFFER,De.__webglColorRenderbuffer[Ce]);let R=n.get(_[Ce]).__webglTexture;i.framebufferTexture2D(i.DRAW_FRAMEBUFFER,i.COLOR_ATTACHMENT0,i.TEXTURE_2D,R,0)}i.blitFramebuffer(0,0,O,pe,0,0,O,pe,oe,i.NEAREST),l===!0&&(Sn.length=0,Sn.push(i.COLOR_ATTACHMENT0+Ce),T.depthBuffer&&T.storeMultisampledDepthBuffer===!1&&Sn.push(Ae),i.invalidateFramebuffer(i.READ_FRAMEBUFFER,Sn))}if(t.bindFramebuffer(i.READ_FRAMEBUFFER,null),t.bindFramebuffer(i.DRAW_FRAMEBUFFER,null),re)for(let Ce=0;Ce<_.length;Ce++){t.bindFramebuffer(i.FRAMEBUFFER,De.__webglMultisampledFramebuffer),i.framebufferRenderbuffer(i.FRAMEBUFFER,i.COLOR_ATTACHMENT0+Ce,i.RENDERBUFFER,De.__webglColorRenderbuffer[Ce]);let R=n.get(_[Ce]).__webglTexture;t.bindFramebuffer(i.FRAMEBUFFER,De.__webglFramebuffer),i.framebufferTexture2D(i.DRAW_FRAMEBUFFER,i.COLOR_ATTACHMENT0+Ce,i.TEXTURE_2D,R,0)}t.bindFramebuffer(i.DRAW_FRAMEBUFFER,De.__webglMultisampledFramebuffer)}else if(T.depthBuffer&&T.storeMultisampledDepthBuffer===!1&&l){let _=T.stencilBuffer?i.DEPTH_STENCIL_ATTACHMENT:i.DEPTH_ATTACHMENT;i.invalidateFramebuffer(i.DRAW_FRAMEBUFFER,[_])}}}function Ft(T){return Math.min(r.maxSamples,T.samples)}function Le(T){let _=n.get(T);return T.samples>0&&e.has("WEBGL_multisampled_render_to_texture")===!0&&_.__useRenderToTexture!==!1}function un(T){let _=a.render.frame;d.get(T)!==_&&(d.set(T,_),T.update())}function ct(T,_){let O=T.colorSpace,pe=T.format,oe=T.type;return T.isCompressedTexture===!0||T.isVideoTexture===!0||O!==za&&O!==Kr&&(tn.getTransfer(O)===xn?(pe!==Ui||oe!==yi)&&bt("WebGLTextures: sRGB encoded textures have to use RGBAFormat and UnsignedByteType."):Ct("WebGLTextures: Unsupported texture color space:",O)),_}function G(T){return typeof HTMLImageElement<"u"&&T instanceof HTMLImageElement?(c.width=T.naturalWidth||T.width,c.height=T.naturalHeight||T.height):typeof VideoFrame<"u"&&T instanceof VideoFrame?(c.width=T.displayWidth,c.height=T.displayHeight):(c.width=T.width,c.height=T.height),c}this.allocateTextureUnit=it,this.resetTextureUnits=ce,this.getTextureUnits=fe,this.setTextureUnits=qe,this.setTexture2D=Te,this.setTexture2DArray=Ve,this.setTexture3D=at,this.setTextureCube=Ue,this.rebindTextures=Dn,this.setupRenderTarget=Pn,this.updateRenderTargetMipmap=N,this.updateMultisampleRenderTarget=cn,this.setupDepthRenderbuffer=Cn,this.setupFrameBufferTexture=kt,this.useMultisampledRTT=Le,this.dispose=X}function cv(i,e){function t(n,r=Kr){let s,a=tn.getTransfer(r);if(n===yi)return i.UNSIGNED_BYTE;if(n===Nl)return i.UNSIGNED_SHORT_4_4_4_4;if(n===Fl)return i.UNSIGNED_SHORT_5_5_5_1;if(n===Ru)return i.UNSIGNED_INT_5_9_9_9_REV;if(n===Cu)return i.UNSIGNED_INT_10F_11F_11F_REV;if(n===Au)return i.BYTE;if(n===Eu)return i.SHORT;if(n===ba)return i.UNSIGNED_SHORT;if(n===Dl)return i.INT;if(n===_r)return i.UNSIGNED_INT;if(n===yr)return i.FLOAT;if(n===Hi)return i.HALF_FLOAT;if(n===Pu)return i.ALPHA;if(n===Iu)return i.RGB;if(n===Ui)return i.RGBA;if(n===Xr)return i.DEPTH_COMPONENT;if(n===Jr)return i.DEPTH_STENCIL;if(n===Lu)return i.RED;if(n===Ul)return i.RED_INTEGER;if(n===As)return i.RG;if(n===Ol)return i.RG_INTEGER;if(n===Bl)return i.RGBA_INTEGER;if(n===no||n===io||n===ro||n===so)if(a===xn)if(s=e.get("WEBGL_compressed_texture_s3tc_srgb"),s!==null){if(n===no)return s.COMPRESSED_SRGB_S3TC_DXT1_EXT;if(n===io)return s.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT;if(n===ro)return s.COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT;if(n===so)return s.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT}else return null;else if(s=e.get("WEBGL_compressed_texture_s3tc"),s!==null){if(n===no)return s.COMPRESSED_RGB_S3TC_DXT1_EXT;if(n===io)return s.COMPRESSED_RGBA_S3TC_DXT1_EXT;if(n===ro)return s.COMPRESSED_RGBA_S3TC_DXT3_EXT;if(n===so)return s.COMPRESSED_RGBA_S3TC_DXT5_EXT}else return null;if(n===kl||n===zl||n===Vl||n===Gl)if(s=e.get("WEBGL_compressed_texture_pvrtc"),s!==null){if(n===kl)return s.COMPRESSED_RGB_PVRTC_4BPPV1_IMG;if(n===zl)return s.COMPRESSED_RGB_PVRTC_2BPPV1_IMG;if(n===Vl)return s.COMPRESSED_RGBA_PVRTC_4BPPV1_IMG;if(n===Gl)return s.COMPRESSED_RGBA_PVRTC_2BPPV1_IMG}else return null;if(n===Hl||n===Wl||n===Xl||n===ql||n===Yl||n===ao||n===Zl)if(s=e.get("WEBGL_compressed_texture_etc"),s!==null){if(n===Hl||n===Wl)return a===xn?s.COMPRESSED_SRGB8_ETC2:s.COMPRESSED_RGB8_ETC2;if(n===Xl)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ETC2_EAC:s.COMPRESSED_RGBA8_ETC2_EAC;if(n===ql)return s.COMPRESSED_R11_EAC;if(n===Yl)return s.COMPRESSED_SIGNED_R11_EAC;if(n===ao)return s.COMPRESSED_RG11_EAC;if(n===Zl)return s.COMPRESSED_SIGNED_RG11_EAC}else return null;if(n===Jl||n===Kl||n===$l||n===Ql||n===jl||n===ec||n===tc||n===nc||n===ic||n===rc||n===sc||n===ac||n===oc||n===lc)if(s=e.get("WEBGL_compressed_texture_astc"),s!==null){if(n===Jl)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR:s.COMPRESSED_RGBA_ASTC_4x4_KHR;if(n===Kl)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ASTC_5x4_KHR:s.COMPRESSED_RGBA_ASTC_5x4_KHR;if(n===$l)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ASTC_5x5_KHR:s.COMPRESSED_RGBA_ASTC_5x5_KHR;if(n===Ql)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ASTC_6x5_KHR:s.COMPRESSED_RGBA_ASTC_6x5_KHR;if(n===jl)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ASTC_6x6_KHR:s.COMPRESSED_RGBA_ASTC_6x6_KHR;if(n===ec)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ASTC_8x5_KHR:s.COMPRESSED_RGBA_ASTC_8x5_KHR;if(n===tc)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ASTC_8x6_KHR:s.COMPRESSED_RGBA_ASTC_8x6_KHR;if(n===nc)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ASTC_8x8_KHR:s.COMPRESSED_RGBA_ASTC_8x8_KHR;if(n===ic)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ASTC_10x5_KHR:s.COMPRESSED_RGBA_ASTC_10x5_KHR;if(n===rc)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ASTC_10x6_KHR:s.COMPRESSED_RGBA_ASTC_10x6_KHR;if(n===sc)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ASTC_10x8_KHR:s.COMPRESSED_RGBA_ASTC_10x8_KHR;if(n===ac)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ASTC_10x10_KHR:s.COMPRESSED_RGBA_ASTC_10x10_KHR;if(n===oc)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ASTC_12x10_KHR:s.COMPRESSED_RGBA_ASTC_12x10_KHR;if(n===lc)return a===xn?s.COMPRESSED_SRGB8_ALPHA8_ASTC_12x12_KHR:s.COMPRESSED_RGBA_ASTC_12x12_KHR}else return null;if(n===cc||n===uc||n===hc)if(s=e.get("EXT_texture_compression_bptc"),s!==null){if(n===cc)return a===xn?s.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT:s.COMPRESSED_RGBA_BPTC_UNORM_EXT;if(n===uc)return s.COMPRESSED_RGB_BPTC_SIGNED_FLOAT_EXT;if(n===hc)return s.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT}else return null;if(n===dc||n===fc||n===oo||n===pc)if(s=e.get("EXT_texture_compression_rgtc"),s!==null){if(n===dc)return s.COMPRESSED_RED_RGTC1_EXT;if(n===fc)return s.COMPRESSED_SIGNED_RED_RGTC1_EXT;if(n===oo)return s.COMPRESSED_RED_GREEN_RGTC2_EXT;if(n===pc)return s.COMPRESSED_SIGNED_RED_GREEN_RGTC2_EXT}else return null;return n===Vs?i.UNSIGNED_INT_24_8:i[n]!==void 0?i[n]:null}return{convert:t}}var uv=`
void main() {

	gl_Position = vec4( position, 1.0 );

}`,hv=`
uniform sampler2DArray depthColor;
uniform float depthWidth;
uniform float depthHeight;

void main() {

	vec2 coord = vec2( gl_FragCoord.x / depthWidth, gl_FragCoord.y / depthHeight );

	if ( coord.x >= 1.0 ) {

		gl_FragDepth = texture( depthColor, vec3( coord.x - 1.0, coord.y, 1 ) ).r;

	} else {

		gl_FragDepth = texture( depthColor, vec3( coord.x, coord.y, 0 ) ).r;

	}

}`,Qu=class{constructor(){this.texture=null,this.mesh=null,this.depthNear=0,this.depthFar=0}init(e,t){if(this.texture===null){let n=new Ka(e.texture);(e.depthNear!==t.depthNear||e.depthFar!==t.depthFar)&&(this.depthNear=e.depthNear,this.depthFar=e.depthFar),this.texture=n}}getMesh(e){if(this.texture!==null&&this.mesh===null){let t=e.cameras[0].viewport,n=new Ni({vertexShader:uv,fragmentShader:hv,uniforms:{depthColor:{value:this.texture},depthWidth:{value:t.z},depthHeight:{value:t.w}}});this.mesh=new Di(new Ms(20,20),n)}return this.mesh}reset(){this.texture=null,this.mesh=null}getDepthTexture(){return this.texture}},ju=class extends Pr{constructor(e,t){super();let n=this,r=null,s=1,a=null,o="local-floor",l=1,c=null,d=null,g=null,f=null,h=null,v=null,M=typeof XRWebGLBinding<"u",m=new Qu,p={},w=t.getContextAttributes(),C=null,A=null,P=[],E=[],x=new Dt,b=null,H=null,F=new Pi;F.viewport=new Tn;let U=new Pi;U.viewport=new Tn;let V=[F,U],K=new Cl,D=null,X=null;this.cameraAutoUpdate=!0,this.enabled=!1,this.isPresenting=!1,this.getController=function(te){let Te=P[te];return Te===void 0&&(Te=new ma,P[te]=Te),Te.getTargetRaySpace()},this.getControllerGrip=function(te){let Te=P[te];return Te===void 0&&(Te=new ma,P[te]=Te),Te.getGripSpace()},this.getHand=function(te){let Te=P[te];return Te===void 0&&(Te=new ma,P[te]=Te),Te.getHandSpace()};function ae(te){let Te=E.indexOf(te.inputSource);if(Te===-1)return;let Ve=P[Te];Ve!==void 0&&(Ve.update(te.inputSource,te.frame,c||a),Ve.dispatchEvent({type:te.type,data:te.inputSource}))}function W(){r.removeEventListener("select",ae),r.removeEventListener("selectstart",ae),r.removeEventListener("selectend",ae),r.removeEventListener("squeeze",ae),r.removeEventListener("squeezestart",ae),r.removeEventListener("squeezeend",ae),r.removeEventListener("end",W),r.removeEventListener("inputsourceschange",he);for(let te=0;te<P.length;te++){let Te=E[te];Te!==null&&(E[te]=null,P[te].disconnect(Te))}D=null,X=null,m.reset();for(let te in p)delete p[te];if(e.setRenderTarget(C),h=null,f=null,g=null,r=null,A=null,it.stop(),n.isPresenting=!1,e.setPixelRatio(b),e.setSize(x.width,x.height,!1),H!==null){let te=H.camera;te.fov=H.fov,te.zoom=H.zoom,te.updateProjectionMatrix(),H=null}n.dispatchEvent({type:"sessionend"})}this.setFramebufferScaleFactor=function(te){s=te,n.isPresenting===!0&&bt("WebXRManager: Cannot change framebuffer scale while presenting.")},this.setReferenceSpaceType=function(te){o=te,n.isPresenting===!0&&bt("WebXRManager: Cannot change reference space type while presenting.")},this.getReferenceSpace=function(){return c||a},this.setReferenceSpace=function(te){c=te},this.getBaseLayer=function(){return f!==null?f:h},this.getBinding=function(){return g===null&&M&&(g=new XRWebGLBinding(r,t)),g},this.getFrame=function(){return v},this.getSession=function(){return r},this.setSession=async function(te){if(r=te,r!==null){if(C=e.getRenderTarget(),r.addEventListener("select",ae),r.addEventListener("selectstart",ae),r.addEventListener("selectend",ae),r.addEventListener("squeeze",ae),r.addEventListener("squeezestart",ae),r.addEventListener("squeezeend",ae),r.addEventListener("end",W),r.addEventListener("inputsourceschange",he),w.xrCompatible!==!0&&await t.makeXRCompatible(),b=e.getPixelRatio(),e.getSize(x),M&&"createProjectionLayer"in XRWebGLBinding.prototype){let Ve=null,at=null,Ue=null;w.depth&&(Ue=w.stencil?t.DEPTH24_STENCIL8:t.DEPTH_COMPONENT24,Ve=w.stencil?Jr:Xr,at=w.stencil?Vs:_r);let ht={colorFormat:t.RGBA8,depthFormat:Ue,scaleFactor:s};g=this.getBinding(),f=g.createProjectionLayer(ht),r.updateRenderState({layers:[f]}),e.setPixelRatio(1),e.setSize(f.textureWidth,f.textureHeight,!1),A=new fi(f.textureWidth,f.textureHeight,{format:Ui,type:yi,depthTexture:new Yr(f.textureWidth,f.textureHeight,at,void 0,void 0,void 0,void 0,void 0,void 0,Ve),stencilBuffer:w.stencil,colorSpace:e.outputColorSpace,samples:w.antialias?4:0,resolveDepthBuffer:f.ignoreDepthValues===!1,resolveStencilBuffer:f.ignoreDepthValues===!1,storeMultisampledDepthBuffer:f.ignoreDepthValues===!1,storeMultisampledStencilBuffer:f.ignoreDepthValues===!1})}else{let Ve={antialias:w.antialias,alpha:!0,depth:w.depth,stencil:w.stencil,framebufferScaleFactor:s};h=new XRWebGLLayer(r,t,Ve),r.updateRenderState({baseLayer:h}),e.setPixelRatio(1),e.setSize(h.framebufferWidth,h.framebufferHeight,!1),A=new fi(h.framebufferWidth,h.framebufferHeight,{format:Ui,type:yi,colorSpace:e.outputColorSpace,stencilBuffer:w.stencil,resolveDepthBuffer:h.ignoreDepthValues===!1,resolveStencilBuffer:h.ignoreDepthValues===!1,storeMultisampledDepthBuffer:h.ignoreDepthValues===!1,storeMultisampledStencilBuffer:h.ignoreDepthValues===!1})}A.isXRRenderTarget=!0,this.setFoveation(l),c=null,a=await r.requestReferenceSpace(o),it.setContext(r),it.start(),n.isPresenting=!0,n.dispatchEvent({type:"sessionstart"})}},this.getEnvironmentBlendMode=function(){if(r!==null)return r.environmentBlendMode},this.getDepthTexture=function(){return m.getDepthTexture()};function he(te){for(let Te=0;Te<te.removed.length;Te++){let Ve=te.removed[Te],at=E.indexOf(Ve);at>=0&&(E[at]=null,P[at].disconnect(Ve))}for(let Te=0;Te<te.added.length;Te++){let Ve=te.added[Te],at=E.indexOf(Ve);if(at===-1){for(let ht=0;ht<P.length;ht++)if(ht>=E.length){E.push(Ve),at=ht;break}else if(E[ht]===null){E[ht]=Ve,at=ht;break}if(at===-1)break}let Ue=P[at];Ue&&Ue.connect(Ve)}}function $(te,Te){Te===null?te.matrixWorld.copy(te.matrix):te.matrixWorld.multiplyMatrices(Te.matrixWorld,te.matrix),te.matrixWorldInverse.copy(te.matrixWorld).invert()}this.updateCamera=function(te){if(r===null)return;let Te=te.near,Ve=te.far;m.texture!==null&&(m.depthNear>0&&(Te=m.depthNear),m.depthFar>0&&(Ve=m.depthFar)),K.near=U.near=F.near=Te,K.far=U.far=F.far=Ve,(D!==K.near||X!==K.far)&&(r.updateRenderState({depthNear:K.near,depthFar:K.far}),D=K.near,X=K.far),K.layers.mask=te.layers.mask|6,F.layers.mask=K.layers.mask&-5,U.layers.mask=K.layers.mask&-3;let at=te.parent,Ue=K.cameras;$(K,at);for(let ht=0;ht<Ue.length;ht++)$(Ue[ht],at);K.projectionMatrix.copy(F.projectionMatrix),K.projectionMatrixInverse.copy(F.projectionMatrixInverse),H===null&&te.isPerspectiveCamera&&(H={camera:te,fov:te.fov,zoom:te.zoom}),ce(te,K,at)};function ce(te,Te,Ve){Ve===null?te.matrix.copy(Te.matrixWorld):(te.matrix.copy(Ve.matrixWorld),te.matrix.invert(),te.matrix.multiply(Te.matrixWorld)),te.matrix.decompose(te.position,te.quaternion,te.scale),te.updateMatrixWorld(!0),te.projectionMatrix.copy(Te.projectionMatrix),te.projectionMatrixInverse.copy(Te.projectionMatrixInverse),te.isPerspectiveCamera&&(te.fov=cl*2*Math.atan(1/te.projectionMatrix.elements[5]),te.zoom=1)}this.getCamera=function(){return K},this.getFoveation=function(){if(!(f===null&&h===null))return l},this.setFoveation=function(te){l=te,f!==null&&(f.fixedFoveation=te),h!==null&&h.fixedFoveation!==void 0&&(h.fixedFoveation=te)},this.hasDepthSensing=function(){return m.texture!==null},this.getDepthSensingMesh=function(){return m.getMesh(K)},this.getCameraTexture=function(te){return p[te]};let fe=null;function qe(te,Te){if(d=Te.getViewerPose(c||a),v=Te,d!==null){let Ve=d.views;h!==null&&(e.setRenderTargetFramebuffer(A,h.framebuffer),e.setRenderTarget(A));let at=!1;Ve.length!==K.cameras.length&&(K.cameras.length=0,at=!0);for(let dt=0;dt<Ve.length;dt++){let nn=Ve[dt],jt=null;if(h!==null)jt=h.getViewport(nn);else{let Mn=g.getViewSubImage(f,nn);jt=Mn.viewport,dt===0&&(e.setRenderTargetTextures(A,Mn.colorTexture,Mn.depthStencilTexture),e.setRenderTarget(A))}let Et=V[dt];Et===void 0&&(Et=new Pi,Et.layers.enable(dt),Et.viewport=new Tn,V[dt]=Et),Et.matrix.fromArray(nn.transform.matrix),Et.matrix.decompose(Et.position,Et.quaternion,Et.scale),Et.projectionMatrix.fromArray(nn.projectionMatrix),Et.projectionMatrixInverse.copy(Et.projectionMatrix).invert(),Et.viewport.set(jt.x,jt.y,jt.width,jt.height),dt===0&&(K.matrix.copy(Et.matrix),K.matrix.decompose(K.position,K.quaternion,K.scale)),at===!0&&K.cameras.push(Et)}let Ue=r.enabledFeatures;if(Ue&&Ue.includes("depth-sensing")&&r.depthUsage=="gpu-optimized"&&M){g=n.getBinding();let dt=g.getDepthInformation(Ve[0]);dt&&dt.isValid&&dt.texture&&m.init(dt,r.renderState)}if(Ue&&Ue.includes("camera-access")&&M){e.state.unbindTexture(),g=n.getBinding();for(let dt=0;dt<Ve.length;dt++){let nn=Ve[dt].camera;if(nn){let jt=p[nn];jt||(jt=new Ka,p[nn]=jt);let Et=g.getCameraImage(nn);jt.sourceTexture=Et}}}}for(let Ve=0;Ve<P.length;Ve++){let at=E[Ve],Ue=P[Ve];at!==null&&Ue!==void 0&&Ue.update(at,Te,c||a)}fe&&fe(te,Te),Te.detectedPlanes&&n.dispatchEvent({type:"planesdetected",data:Te}),v=null}let it=new ff;it.setAnimationLoop(qe),this.setAnimationLoop=function(te){fe=te},this.dispose=function(){}}},dv=new Bn,bf=new Nt;bf.set(-1,0,0,0,1,0,0,0,1);function fv(i,e){function t(m,p){m.matrixAutoUpdate===!0&&m.updateMatrix(),p.value.copy(m.matrix)}function n(m,p){p.color.getRGB(m.fogColor.value,zu(i)),p.isFog?(m.fogNear.value=p.near,m.fogFar.value=p.far):p.isFogExp2&&(m.fogDensity.value=p.density)}function r(m,p,w,C,A){p.isNodeMaterial?p.uniformsNeedUpdate=!1:p.isMeshBasicMaterial?s(m,p):p.isMeshLambertMaterial?(s(m,p),p.envMap&&(m.envMapIntensity.value=p.envMapIntensity)):p.isMeshToonMaterial?(s(m,p),g(m,p)):p.isMeshPhongMaterial?(s(m,p),d(m,p),p.envMap&&(m.envMapIntensity.value=p.envMapIntensity)):p.isMeshStandardMaterial?(s(m,p),f(m,p),p.isMeshPhysicalMaterial&&h(m,p,A)):p.isMeshMatcapMaterial?(s(m,p),v(m,p)):p.isMeshDepthMaterial?s(m,p):p.isMeshDistanceMaterial?(s(m,p),M(m,p)):p.isMeshNormalMaterial?s(m,p):p.isLineBasicMaterial?(a(m,p),p.isLineDashedMaterial&&o(m,p)):p.isPointsMaterial?l(m,p,w,C):p.isSpriteMaterial?c(m,p):p.isShadowMaterial?(m.color.value.copy(p.color),m.opacity.value=p.opacity):p.isShaderMaterial&&(p.uniformsNeedUpdate=!1)}function s(m,p){m.opacity.value=p.opacity,p.color&&m.diffuse.value.copy(p.color),p.emissive&&m.emissive.value.copy(p.emissive).multiplyScalar(p.emissiveIntensity),p.map&&(m.map.value=p.map,t(p.map,m.mapTransform)),p.alphaMap&&(m.alphaMap.value=p.alphaMap,t(p.alphaMap,m.alphaMapTransform)),p.bumpMap&&(m.bumpMap.value=p.bumpMap,t(p.bumpMap,m.bumpMapTransform),m.bumpScale.value=p.bumpScale,p.side===Fi&&(m.bumpScale.value*=-1)),p.normalMap&&(m.normalMap.value=p.normalMap,t(p.normalMap,m.normalMapTransform),m.normalScale.value.copy(p.normalScale),p.side===Fi&&m.normalScale.value.negate()),p.displacementMap&&(m.displacementMap.value=p.displacementMap,t(p.displacementMap,m.displacementMapTransform),m.displacementScale.value=p.displacementScale,m.displacementBias.value=p.displacementBias),p.emissiveMap&&(m.emissiveMap.value=p.emissiveMap,t(p.emissiveMap,m.emissiveMapTransform)),p.specularMap&&(m.specularMap.value=p.specularMap,t(p.specularMap,m.specularMapTransform)),p.alphaTest>0&&(m.alphaTest.value=p.alphaTest);let w=e.get(p),C=w.envMap,A=w.envMapRotation;C&&(m.envMap.value=C,m.envMapRotation.value.setFromMatrix4(dv.makeRotationFromEuler(A)).transpose(),C.isCubeTexture&&C.isRenderTargetTexture===!1&&m.envMapRotation.value.premultiply(bf),m.reflectivity.value=p.reflectivity,m.ior.value=p.ior,m.refractionRatio.value=p.refractionRatio),p.lightMap&&(m.lightMap.value=p.lightMap,m.lightMapIntensity.value=p.lightMapIntensity,t(p.lightMap,m.lightMapTransform)),p.aoMap&&(m.aoMap.value=p.aoMap,m.aoMapIntensity.value=p.aoMapIntensity,t(p.aoMap,m.aoMapTransform))}function a(m,p){m.diffuse.value.copy(p.color),m.opacity.value=p.opacity,p.map&&(m.map.value=p.map,t(p.map,m.mapTransform))}function o(m,p){m.dashSize.value=p.dashSize,m.totalSize.value=p.dashSize+p.gapSize,m.scale.value=p.scale}function l(m,p,w,C){m.diffuse.value.copy(p.color),m.opacity.value=p.opacity,m.size.value=p.size*w,m.scale.value=C*.5,p.map&&(m.map.value=p.map,t(p.map,m.uvTransform)),p.alphaMap&&(m.alphaMap.value=p.alphaMap,t(p.alphaMap,m.alphaMapTransform)),p.alphaTest>0&&(m.alphaTest.value=p.alphaTest)}function c(m,p){m.diffuse.value.copy(p.color),m.opacity.value=p.opacity,m.rotation.value=p.rotation,p.map&&(m.map.value=p.map,t(p.map,m.mapTransform)),p.alphaMap&&(m.alphaMap.value=p.alphaMap,t(p.alphaMap,m.alphaMapTransform)),p.alphaTest>0&&(m.alphaTest.value=p.alphaTest)}function d(m,p){m.specular.value.copy(p.specular),m.shininess.value=Math.max(p.shininess,1e-4)}function g(m,p){p.gradientMap&&(m.gradientMap.value=p.gradientMap)}function f(m,p){m.metalness.value=p.metalness,p.metalnessMap&&(m.metalnessMap.value=p.metalnessMap,t(p.metalnessMap,m.metalnessMapTransform)),m.roughness.value=p.roughness,p.roughnessMap&&(m.roughnessMap.value=p.roughnessMap,t(p.roughnessMap,m.roughnessMapTransform)),p.envMap&&(m.envMapIntensity.value=p.envMapIntensity)}function h(m,p,w){m.ior.value=p.ior,p.diffuseRoughness>0&&(m.diffuseRoughness.value=p.diffuseRoughness,p.diffuseRoughnessMap&&(m.diffuseRoughnessMap.value=p.diffuseRoughnessMap,t(p.diffuseRoughnessMap,m.diffuseRoughnessMapTransform))),p.sheen>0&&(m.sheenColor.value.copy(p.sheenColor).multiplyScalar(p.sheen),m.sheenRoughness.value=p.sheenRoughness,p.sheenColorMap&&(m.sheenColorMap.value=p.sheenColorMap,t(p.sheenColorMap,m.sheenColorMapTransform)),p.sheenRoughnessMap&&(m.sheenRoughnessMap.value=p.sheenRoughnessMap,t(p.sheenRoughnessMap,m.sheenRoughnessMapTransform))),p.clearcoat>0&&(m.clearcoat.value=p.clearcoat,m.clearcoatRoughness.value=p.clearcoatRoughness,p.clearcoatMap&&(m.clearcoatMap.value=p.clearcoatMap,t(p.clearcoatMap,m.clearcoatMapTransform)),p.clearcoatRoughnessMap&&(m.clearcoatRoughnessMap.value=p.clearcoatRoughnessMap,t(p.clearcoatRoughnessMap,m.clearcoatRoughnessMapTransform)),p.clearcoatNormalMap&&(m.clearcoatNormalMap.value=p.clearcoatNormalMap,t(p.clearcoatNormalMap,m.clearcoatNormalMapTransform),m.clearcoatNormalScale.value.copy(p.clearcoatNormalScale),p.side===Fi&&m.clearcoatNormalScale.value.negate())),p.dispersion>0&&(m.dispersion.value=p.dispersion),p.retroreflectivity>0&&(m.retroreflectivity.value=p.retroreflectivity),p.iridescence>0&&(m.iridescence.value=p.iridescence,m.iridescenceIOR.value=p.iridescenceIOR,m.iridescenceThicknessMinimum.value=p.iridescenceThicknessMinimum,m.iridescenceThicknessMaximum.value=p.iridescenceThicknessMaximum,p.iridescenceMap&&(m.iridescenceMap.value=p.iridescenceMap,t(p.iridescenceMap,m.iridescenceMapTransform)),p.iridescenceThicknessMap&&(m.iridescenceThicknessMap.value=p.iridescenceThicknessMap,t(p.iridescenceThicknessMap,m.iridescenceThicknessMapTransform))),p.transmission>0&&(m.transmission.value=p.transmission,m.transmissionSamplerMap.value=w.texture,m.transmissionSamplerSize.value.set(w.width,w.height),p.transmissionMap&&(m.transmissionMap.value=p.transmissionMap,t(p.transmissionMap,m.transmissionMapTransform)),m.thickness.value=p.thickness,p.thicknessMap&&(m.thicknessMap.value=p.thicknessMap,t(p.thicknessMap,m.thicknessMapTransform)),m.attenuationDistance.value=p.attenuationDistance,m.attenuationColor.value.copy(p.attenuationColor)),p.anisotropy>0&&(m.anisotropyVector.value.set(p.anisotropy*Math.cos(p.anisotropyRotation),p.anisotropy*Math.sin(p.anisotropyRotation)),p.anisotropyMap&&(m.anisotropyMap.value=p.anisotropyMap,t(p.anisotropyMap,m.anisotropyMapTransform))),m.specularIntensity.value=p.specularIntensity,m.specularColor.value.copy(p.specularColor),p.specularColorMap&&(m.specularColorMap.value=p.specularColorMap,t(p.specularColorMap,m.specularColorMapTransform)),p.specularIntensityMap&&(m.specularIntensityMap.value=p.specularIntensityMap,t(p.specularIntensityMap,m.specularIntensityMapTransform))}function v(m,p){p.matcap&&(m.matcap.value=p.matcap)}function M(m,p){let w=e.get(p).light;m.referencePosition.value.setFromMatrixPosition(w.matrixWorld),m.nearDistance.value=w.shadow.camera.near,m.farDistance.value=w.shadow.camera.far}return{refreshFogUniforms:n,refreshMaterialUniforms:r}}function pv(i,e,t,n){let r={},s={};function a(w,C){let A=C.program;n.uniformBlockBinding(w,A,r[w.id])}function o(w,C){let A=r[w.id];A===void 0&&(v(w),A=l(w),r[w.id]=A,w.addEventListener("dispose",m));let P=C.program;n.updateUBOMapping(w,P);let E=e.render.frame;s[w.id]!==E&&(c(w),s[w.id]=E)}function l(w){let C=i.createBuffer(),A=w.__size,P=w.usage;return i.bindBuffer(i.UNIFORM_BUFFER,C),i.bufferData(i.UNIFORM_BUFFER,A,P),i.bindBuffer(i.UNIFORM_BUFFER,null),C}function c(w){let C=r[w.id],A=w.uniforms,P=w.__cache;i.bindBuffer(i.UNIFORM_BUFFER,C);for(let E=0,x=A.length;E<x;E++){let b=A[E];if(Array.isArray(b))for(let H=0,F=b.length;H<F;H++)d(b[H],E,H,P);else d(b,E,0,P)}i.bindBuffer(i.UNIFORM_BUFFER,null)}function d(w,C,A,P){if(f(w,C,A,P)===!0){let E=w.__offset,x=w.value;if(Array.isArray(x)){let b=0;for(let H=0;H<x.length;H++){let F=x[H],U=M(F,!0);g(F,w.__data,b),b+=U.storage/Float32Array.BYTES_PER_ELEMENT}}else g(x,w.__data,0);i.bufferSubData(i.UNIFORM_BUFFER,E,w.__data)}}function g(w,C,A){typeof w=="number"||typeof w=="boolean"?C[A]=w:w.isMatrix3?(C[A]=w.elements[0],C[A+1]=w.elements[1],C[A+2]=w.elements[2],C[A+3]=0,C[A+4]=w.elements[3],C[A+5]=w.elements[4],C[A+6]=w.elements[5],C[A+7]=0,C[A+8]=w.elements[6],C[A+9]=w.elements[7],C[A+10]=w.elements[8],C[A+11]=0):ArrayBuffer.isView(w)?C.set(w.subarray(0,C.length-A),A):w.toArray(C,A)}function f(w,C,A,P){let E=w.value,x=C+"_"+A;if(Array.isArray(E)){P[x]===void 0&&(P[x]=[]);let b=P[x],H=!1;for(let F=0;F<E.length;F++)h(E[F],b,F)===!0&&(H=!0);return H}return h(E,P,x)}function h(w,C,A){if(C[A]===void 0)return typeof w=="number"||typeof w=="boolean"?C[A]=w:ArrayBuffer.isView(w)?C[A]=w.slice():C[A]=w.clone(),!0;{let P=C[A];if(typeof w=="number"||typeof w=="boolean"){if(P!==w)return C[A]=w,!0}else{if(ArrayBuffer.isView(w))return!0;if(P.equals(w)===!1)return P.copy(w),!0}}return!1}function v(w){let C=w.uniforms,A=0,P=16;for(let x=0,b=C.length;x<b;x++){let H=Array.isArray(C[x])?C[x]:[C[x]];for(let F=0,U=H.length;F<U;F++){let V=H[F],K=Array.isArray(V.value)?V.value:[V.value],D=Array.isArray(C[x])||Array.isArray(V.value),X=A;for(let W=0,he=K.length;W<he;W++){let $=K[W],ce=M($,D),fe=A%P,qe=fe%ce.boundary,it=fe+qe;A+=qe,it!==0&&P-it<ce.storage&&(A+=P-it),W===0&&(X=A),A+=ce.storage}let ae=V.type==="int"?Int32Array:V.type==="uint"?Uint32Array:Float32Array;V.__data=new ae((A-X)/Float32Array.BYTES_PER_ELEMENT),V.__offset=X}}let E=A%P;return E>0&&(A+=P-E),w.__size=A,w.__cache={},this}function M(w,C){let A={boundary:0,storage:0};return typeof w=="number"||typeof w=="boolean"?(A.boundary=4,A.storage=4):w.isVector2?(A.boundary=8,A.storage=8):w.isVector3||w.isColor?(A.boundary=16,A.storage=12):w.isVector4?(A.boundary=16,A.storage=16):w.isMatrix3?(A.boundary=16,A.storage=48):w.isMatrix4?(A.boundary=16,A.storage=64):w.isTexture?bt("WebGLRenderer: Texture samplers can not be part of an uniforms group."):ArrayBuffer.isView(w)?(A.boundary=16,A.storage=w.byteLength):bt("WebGLRenderer: Unsupported uniform value type.",w),C===!0&&(A.boundary=16,A.storage=Math.ceil(A.storage/16)*16),A}function m(w){let C=w.target;C.removeEventListener("dispose",m),i.deleteBuffer(r[C.id]),delete r[C.id],delete s[C.id]}function p(){for(let w in r)i.deleteBuffer(r[w]);r={},s={}}return{bind:a,update:o,dispose:p}}var mv=new Uint16Array([12469,15057,12620,14925,13266,14620,13807,14376,14323,13990,14545,13625,14713,13328,14840,12882,14931,12528,14996,12233,15039,11829,15066,11525,15080,11295,15085,10976,15082,10705,15073,10495,13880,14564,13898,14542,13977,14430,14158,14124,14393,13732,14556,13410,14702,12996,14814,12596,14891,12291,14937,11834,14957,11489,14958,11194,14943,10803,14921,10506,14893,10278,14858,9960,14484,14039,14487,14025,14499,13941,14524,13740,14574,13468,14654,13106,14743,12678,14818,12344,14867,11893,14889,11509,14893,11180,14881,10751,14852,10428,14812,10128,14765,9754,14712,9466,14764,13480,14764,13475,14766,13440,14766,13347,14769,13070,14786,12713,14816,12387,14844,11957,14860,11549,14868,11215,14855,10751,14825,10403,14782,10044,14729,9651,14666,9352,14599,9029,14967,12835,14966,12831,14963,12804,14954,12723,14936,12564,14917,12347,14900,11958,14886,11569,14878,11247,14859,10765,14828,10401,14784,10011,14727,9600,14660,9289,14586,8893,14508,8533,15111,12234,15110,12234,15104,12216,15092,12156,15067,12010,15028,11776,14981,11500,14942,11205,14902,10752,14861,10393,14812,9991,14752,9570,14682,9252,14603,8808,14519,8445,14431,8145,15209,11449,15208,11451,15202,11451,15190,11438,15163,11384,15117,11274,15055,10979,14994,10648,14932,10343,14871,9936,14803,9532,14729,9218,14645,8742,14556,8381,14461,8020,14365,7603,15273,10603,15272,10607,15267,10619,15256,10631,15231,10614,15182,10535,15118,10389,15042,10167,14963,9787,14883,9447,14800,9115,14710,8665,14615,8318,14514,7911,14411,7507,14279,7198,15314,9675,15313,9683,15309,9712,15298,9759,15277,9797,15229,9773,15166,9668,15084,9487,14995,9274,14898,8910,14800,8539,14697,8234,14590,7790,14479,7409,14367,7067,14178,6621,15337,8619,15337,8631,15333,8677,15325,8769,15305,8871,15264,8940,15202,8909,15119,8775,15022,8565,14916,8328,14804,8009,14688,7614,14569,7287,14448,6888,14321,6483,14088,6171,15350,7402,15350,7419,15347,7480,15340,7613,15322,7804,15287,7973,15229,8057,15148,8012,15046,7846,14933,7611,14810,7357,14682,7069,14552,6656,14421,6316,14251,5948,14007,5528,15356,5942,15356,5977,15353,6119,15348,6294,15332,6551,15302,6824,15249,7044,15171,7122,15070,7050,14949,6861,14818,6611,14679,6349,14538,6067,14398,5651,14189,5311,13935,4958,15359,4123,15359,4153,15356,4296,15353,4646,15338,5160,15311,5508,15263,5829,15188,6042,15088,6094,14966,6001,14826,5796,14678,5543,14527,5287,14377,4985,14133,4586,13869,4257,15360,1563,15360,1642,15358,2076,15354,2636,15341,3350,15317,4019,15273,4429,15203,4732,15105,4911,14981,4932,14836,4818,14679,4621,14517,4386,14359,4156,14083,3795,13808,3437,15360,122,15360,137,15358,285,15355,636,15344,1274,15322,2177,15281,2765,15215,3223,15120,3451,14995,3569,14846,3567,14681,3466,14511,3305,14344,3121,14037,2800,13753,2467,15360,0,15360,1,15359,21,15355,89,15346,253,15325,479,15287,796,15225,1148,15133,1492,15008,1749,14856,1882,14685,1886,14506,1783,14324,1608,13996,1398,13702,1183]),Lr=null;function gv(){return Lr===null&&(Lr=new xa(mv,16,16,As,Hi),Lr.name="DFG_LUT",Lr.minFilter=Hn,Lr.magFilter=Hn,Lr.wrapS=Ii,Lr.wrapT=Ii,Lr.generateMipmaps=!1,Lr.needsUpdate=!0),Lr}var Ta=class{constructor(e={}){let{canvas:t=Ud(),context:n=null,depth:r=!0,stencil:s=!1,alpha:a=!1,antialias:o=!1,premultipliedAlpha:l=!0,preserveDrawingBuffer:c=!1,powerPreference:d="default",failIfMajorPerformanceCaveat:g=!1,reversedDepthBuffer:f=!1,outputBufferType:h=yi}=e;this.isWebGLRenderer=!0;let v;if(n!==null){if(typeof WebGLRenderingContext<"u"&&n instanceof WebGLRenderingContext)throw new Error("THREE.WebGLRenderer: WebGL 1 is not supported since r163.");v=n.getContextAttributes().alpha}else v=a;let M=h,m=new Set([Bl,Ol,Ul]),p=new Set([yi,_r,ba,Vs,Nl,Fl]),w=new Uint32Array(4),C=new Int32Array(4),A={textures:[],min:[],max:[],resolution:[]},P=null,E=null,x=[],b=[],H=null;this.domElement=t,this.debug={checkShaderErrors:!0,diagnostics:{keywords:!1},onShaderError:null},this.autoClear=!0,this.autoClearColor=!0,this.autoClearDepth=!0,this.autoClearStencil=!0,this.sortObjects=!0,this.clippingPlanes=[],this.localClippingEnabled=!1,this.toneMapping=hr,this.toneMappingExposure=1,this.transmissionResolutionScale=1;let F=this,U=!1,V=null,K=null,D=null,X=null;this._outputColorSpace=Ci;let ae=0,W=0,he=null,$=-1,ce=null,fe=new Tn,qe=new Tn,it=null,te=new $t(0),Te=0,Ve=t.width,at=t.height,Ue=1,ht=null,Wt=null,dt=new Tn(0,0,Ve,at),nn=new Tn(0,0,Ve,at),jt=!1,Et=new Us,Mn=new ml,mn=!1,kn=!1,kt=new Bn,ft=new J,ln=new Tn,Cn={background:null,fog:null,environment:null,overrideMaterial:null,isScene:!0},Dn=!1;function Pn(){return he===null?Ue:1}let N=n;function Sn(y,I){return t.getContext(y,I)}let cn,Ft,Le,un,ct,G,T,_,O,pe,oe,Ae,De,re,ne,Ce,R,se,Q,ve,_e,Se,Qe;try{let y={alpha:!0,depth:r,stencil:s,antialias:o,premultipliedAlpha:l,preserveDrawingBuffer:c,powerPreference:d,failIfMajorPerformanceCaveat:g};if("setAttribute"in t&&t.setAttribute("data-engine",`three.js r${"187"}`),t.addEventListener("webglcontextlost",ot,!1),t.addEventListener("webglcontextrestored",S,!1),t.addEventListener("webglcontextcreationerror",Pe,!1),N===null){let I="webgl2";if(N=Sn(I,y),N===null)throw Sn(I)?new Error("THREE.WebGLRenderer: Error creating WebGL context with your selected attributes."):new Error("THREE.WebGLRenderer: Error creating WebGL context.")}St()}catch(y){throw t.removeEventListener("webglcontextlost",ot,!1),t.removeEventListener("webglcontextrestored",S,!1),t.removeEventListener("webglcontextcreationerror",Pe,!1),Ct("WebGLRenderer: "+y.message),y}function St(){cn=new Eg(N),cn.init(),_e=new cv(N,cn),Ft=new gg(N,cn,e,_e),Le=new ov(N,cn),Ft.reversedDepthBuffer&&f&&Le.buffers.depth.setReversed(!0),K=N.createFramebuffer(),D=N.createFramebuffer(),X=N.createFramebuffer(),un=new Pg(N),ct=new Yx,G=new lv(N,cn,Le,ct,Ft,_e,un),T=new Ag(F),_=new Lp(N),Se=new pg(N,_),O=new Rg(N,_,un,Se),pe=new Lg(N,O,_,Se,un),se=new Ig(N,Ft,G),ne=new xg(ct),oe=new qx(F,T,cn,Ft,Se,ne),Ae=new fv(F,ct),De=new Jx,re=new tv(cn),R=new fg(F,T,Le,pe,v,l),Ce=new av(F,pe,Ft),Qe=new pv(N,un,Ft,Le),Q=new mg(N,cn,un),ve=new Cg(N,cn,un),un.programs=oe.programs,F.capabilities=Ft,F.extensions=cn,F.properties=ct,F.renderLists=De,F.shadowMap=Ce,F.state=Le,F.info=un}M!==yi&&(H=new Ng(M,t.width,t.height,o,r,s));let xe=new ju(F,N);this.xr=xe,this.getContext=function(){return N},this.getContextAttributes=function(){return N.getContextAttributes()},this.forceContextLoss=function(){let y=cn.get("WEBGL_lose_context");y&&y.loseContext()},this.forceContextRestore=function(){let y=cn.get("WEBGL_lose_context");y&&y.restoreContext()},this.getPixelRatio=function(){return Ue},this.setPixelRatio=function(y){y!==void 0&&(Ue=y,this.setSize(Ve,at,!1))},this.getSize=function(y){return y.set(Ve,at)},this.setSize=function(y,I,q=!0){if(xe.isPresenting){bt("WebGLRenderer: Can't change size while VR device is presenting.");return}Ve=y,at=I,t.width=Math.floor(y*Ue),t.height=Math.floor(I*Ue),q===!0&&(t.style.width=y+"px",t.style.height=I+"px"),H!==null&&H.setSize(t.width,t.height),this.setViewport(0,0,y,I)},this.getDrawingBufferSize=function(y){return y.set(Ve*Ue,at*Ue).floor()},this.setDrawingBufferSize=function(y,I,q){Ve=y,at=I,Ue=q,t.width=Math.floor(y*q),t.height=Math.floor(I*q),this.setViewport(0,0,y,I)},this.setEffects=function(y){if(M===yi){Ct("WebGLRenderer: setEffects() requires outputBufferType set to HalfFloatType or FloatType.");return}if(y){for(let I=0;I<y.length;I++)if(y[I].isOutputPass===!0){bt("WebGLRenderer: OutputPass is not needed in setEffects(). Tone mapping and color space conversion are applied automatically.");break}}H.setEffects(y||[])},this.getCurrentViewport=function(y){return y.copy(fe)},this.getViewport=function(y){return y.copy(dt)},this.setViewport=function(y,I,q,z){y.isVector4?dt.set(y.x,y.y,y.z,y.w):dt.set(y,I,q,z),Le.viewport(fe.copy(dt).multiplyScalar(Pn()).round())},this.getScissor=function(y){return y.copy(nn)},this.setScissor=function(y,I,q,z){y.isVector4?nn.set(y.x,y.y,y.z,y.w):nn.set(y,I,q,z),Le.scissor(qe.copy(nn).multiplyScalar(Pn()).round())},this.getScissorTest=function(){return jt},this.setScissorTest=function(y){Le.setScissorTest(jt=y)},this.setOpaqueSort=function(y){ht=y},this.setTransparentSort=function(y){Wt=y},this.getClearColor=function(y){return y.copy(R.getClearColor())},this.setClearColor=function(){R.setClearColor(...arguments)},this.getClearAlpha=function(){return R.getClearAlpha()},this.setClearAlpha=function(){R.setClearAlpha(...arguments)},this.clear=function(y=!0,I=!0,q=!0){let z=0;if(y){let k=!1;if(he!==null){let Ne=he.texture.format;k=m.has(Ne)}if(k){let Ne=he.texture.type,Ye=p.has(Ne),Ee=R.getClearColor(),Fe=R.getClearAlpha(),ze=Ee.r,$e=Ee.g,gt=Ee.b;Ye?(w[0]=ze,w[1]=$e,w[2]=gt,w[3]=Fe,N.clearBufferuiv(N.COLOR,0,w)):(C[0]=ze,C[1]=$e,C[2]=gt,C[3]=Fe,N.clearBufferiv(N.COLOR,0,C))}else z|=N.COLOR_BUFFER_BIT}I&&(z|=N.DEPTH_BUFFER_BIT,this.state.buffers.depth.setMask(!0)),q&&(z|=N.STENCIL_BUFFER_BIT,this.state.buffers.stencil.setMask(4294967295)),z!==0&&N.clear(z)},this.clearColor=function(){this.clear(!0,!1,!1)},this.clearDepth=function(){this.clear(!1,!0,!1)},this.clearStencil=function(){this.clear(!1,!1,!0)},this.setNodesHandler=function(y){y.setRenderer(this),V=y},this.dispose=function(){t.removeEventListener("webglcontextlost",ot,!1),t.removeEventListener("webglcontextrestored",S,!1),t.removeEventListener("webglcontextcreationerror",Pe,!1),R.dispose(),De.dispose(),re.dispose(),G.dispose(),ct.dispose(),T.dispose(),pe.dispose(),O.dispose(),Se.dispose(),Qe.dispose(),oe.dispose(),xe.dispose(),xe.removeEventListener("sessionstart",Xn),xe.removeEventListener("sessionend",ci),Wi.stop()};function ot(y){y.preventDefault(),Bu("WebGLRenderer: Context Lost."),U=!0}function S(){Bu("WebGLRenderer: Context Restored."),U=!1;let y=un.autoReset,I=Ce.enabled,q=Ce.autoUpdate,z=Ce.needsUpdate,k=Ce.type;St(),un.autoReset=y,Ce.enabled=I,Ce.autoUpdate=q,Ce.needsUpdate=z,Ce.type=k}function Pe(y){Ct("WebGLRenderer: A WebGL context could not be created. Reason: ",y.statusMessage)}function zt(y){let I=y.target;I.removeEventListener("dispose",zt),An(I)}function An(y){li(y),ct.remove(y)}function li(y){let I=ct.get(y).programs;I!==void 0&&(I.forEach(function(q){oe.releaseProgram(q)}),y.isShaderMaterial&&oe.releaseShaderCache(y))}this.renderBufferDirect=function(y,I,q,z,k,Ne){I===null&&(I=Cn);let Ye=k.isMesh&&k.matrixWorld.determinantAffine()<0,Ee=Xi(y,I,q,z,k);Le.setMaterial(z,Ye);let Fe=q.index,ze=1;if(z.wireframe===!0){if(Fe=O.getWireframeAttribute(q),Fe===void 0)return;ze=2}let $e=q.drawRange,gt=q.attributes.position,Ke=$e.start*ze,Ut=($e.start+$e.count)*ze;Ne!==null&&(Ke=Math.max(Ke,Ne.start*ze),Ut=Math.min(Ut,(Ne.start+Ne.count)*ze)),Fe!==null?(Ke=Math.max(Ke,0),Ut=Math.min(Ut,Fe.count)):gt!=null&&(Ke=Math.max(Ke,0),Ut=Math.min(Ut,gt.count));let rn=Ut-Ke;if(rn<0||rn===1/0)return;Se.setup(k,z,Ee,q,Fe);let en,an=Q;if(Fe!==null&&(en=_.get(Fe),an=ve,an.setIndex(en)),k.isMesh)z.wireframe===!0?(Le.setLineWidth(z.wireframeLinewidth*Pn()),an.setMode(N.LINES)):an.setMode(N.TRIANGLES);else if(k.isLine){let Nn=z.linewidth;Nn===void 0&&(Nn=1),Le.setLineWidth(Nn*Pn()),k.isLineSegments?an.setMode(N.LINES):k.isLineLoop?an.setMode(N.LINE_LOOP):an.setMode(N.LINE_STRIP)}else k.isPoints?an.setMode(N.POINTS):k.isSprite&&an.setMode(N.TRIANGLES);if(k.isBatchedMesh)if(cn.get("WEBGL_multi_draw"))an.renderMultiDraw(k._multiDrawStarts,k._multiDrawCounts,k._multiDrawCount);else{let Nn=k._multiDrawStarts,Be=k._multiDrawCounts,yt=k._multiDrawCount,ut=Fe?_.get(Fe).bytesPerElement:1,Yi=ct.get(z).currentProgram.getUniforms();for(let zn=0;zn<yt;zn++)Yi.setValue(N,"_gl_DrawID",zn),an.render(Nn[zn]/ut,Be[zn])}else if(k.isInstancedMesh)an.renderInstances(Ke,rn,k.count);else if(q.isInstancedBufferGeometry){let Nn=q._maxInstanceCount!==void 0?q._maxInstanceCount:1/0,Be=Math.min(q.instanceCount,Nn);an.renderInstances(Ke,rn,Be)}else an.render(Ke,rn)};function Wn(y,I,q,z){V!==null&&y.isNodeMaterial&&V.setObject(z,y),mn===!0&&ne.setState(y,q,!1),y.transparent===!0&&y.side===Ir&&y.forceSinglePass===!1?(y.side=Fi,y.needsUpdate=!0,ui(y,I,z),y.side=Ts,y.needsUpdate=!0,ui(y,I,z),y.side=Ir):ui(y,I,z)}this.compile=function(y,I,q=null){q===null&&(q=y),V!==null&&V.renderStart(y,I,q),E=re.get(q),E.init(I),b.push(E),q.traverseVisible(function(k){k.isLight&&k.layers.test(I.layers)&&(E.pushLight(k),k.castShadow&&E.pushShadow(k))}),y!==q&&y.traverseVisible(function(k){k.isLight&&k.layers.test(I.layers)&&(E.pushLight(k),k.castShadow&&E.pushShadow(k))}),E.setupLights(),V!==null&&V.updateLights(E.state.lightsArray),kn=this.localClippingEnabled,mn=ne.init(this.clippingPlanes,kn),mn===!0&&ne.setGlobalState(this.clippingPlanes,I),V!==null&&Ce.render(E.state.shadowsArray,q,I);let z=new Set;return y.traverse(function(k){if(!(k.isMesh||k.isPoints||k.isLine||k.isSprite))return;let Ne=k.material;if(Ne)if(Array.isArray(Ne))for(let Ye=0;Ye<Ne.length;Ye++){let Ee=Ne[Ye];Wn(Ee,q,I,k),z.add(Ee)}else Wn(Ne,q,I,k),z.add(Ne)}),E=b.pop(),V!==null&&V.renderEnd(),z},this.compileAsync=function(y,I,q=null){let z=this.compile(y,I,q);return new Promise(k=>{function Ne(){if(z.forEach(function(Ye){let Fe=ct.get(Ye).currentProgram;(Fe===void 0||Fe.isReady())&&z.delete(Ye)}),z.size===0){k(y);return}setTimeout(Ne,10)}cn.get("KHR_parallel_shader_compile")!==null?Ne():setTimeout(Ne,10)})};let Oi=null;function tr(y){Oi&&Oi(y)}function Xn(){Wi.stop()}function ci(){Wi.start()}let Wi=new ff;Wi.setAnimationLoop(tr),typeof self<"u"&&Wi.setContext(self),this.setAnimationLoop=function(y){Oi=y,xe.setAnimationLoop(y),y===null?Wi.stop():Wi.start()},xe.addEventListener("sessionstart",Xn),xe.addEventListener("sessionend",ci),this.render=function(y,I){if(I!==void 0&&I.isCamera!==!0){Ct("WebGLRenderer.render: camera is not an instance of THREE.Camera.");return}if(U===!0)return;V!==null&&V.renderStart(y,I);let q=xe.enabled===!0&&xe.isPresenting===!0,z=H!==null&&(he===null||q)&&H.begin(F,he);if(y.matrixWorldAutoUpdate===!0&&y.updateMatrixWorld(),I.parent===null&&I.matrixWorldAutoUpdate===!0&&I.updateMatrixWorld(),xe.enabled===!0&&xe.isPresenting===!0&&(H===null||H.isCompositing()===!1)&&(xe.cameraAutoUpdate===!0&&xe.updateCamera(I),I=xe.getCamera()),y.isScene===!0&&y.onBeforeRender(F,y,I,he),E=re.get(y,b.length),E.init(I),E.state.textureUnits=G.getTextureUnits(),b.push(E),kt.multiplyMatrices(I.projectionMatrix,I.matrixWorldInverse),I.isArrayCamera?Mn.setFromArrayCamera(I):Et.setFromProjectionMatrix(kt,lr,I.reversedDepth),kn=this.localClippingEnabled,mn=ne.init(this.clippingPlanes,kn),P=De.get(y,x.length),P.init(),x.push(P),this.info.render.frame++,xe.enabled===!0&&xe.isPresenting===!0){let Ye=F.xr.getDepthSensingMesh();Ye!==null&&Yt(Ye,I,-1/0,F.sortObjects)}Yt(y,I,0,F.sortObjects),P.finish(),V!==null&&V.updateLights(E.state.lightsArray),F.sortObjects===!0&&P.sort(ht,Wt),Dn=xe.enabled===!1||xe.isPresenting===!1||xe.hasDepthSensing()===!1,Dn&&R.addToRenderList(P,y),this.info.autoReset===!0&&this.info.reset(),mn===!0&&ne.beginShadows();let k=E.state.shadowsArray;if(Ce.render(k,y,I),mn===!0&&ne.endShadows(),(z&&H.hasRenderPass())===!1){let Ye=P.opaque,Ee=P.transmissive;if(E.setupLights(),I.isArrayCamera){let Fe=I.cameras;if(Ee.length>0)for(let ze=0,$e=Fe.length;ze<$e;ze++){let gt=Fe[ze];Ht(Ye,Ee,y,gt)}Dn&&R.render(y);for(let ze=0,$e=Fe.length;ze<$e;ze++){let gt=Fe[ze];Gt(P,y,gt,gt.viewport)}}else Ee.length>0&&Ht(Ye,Ee,y,I),Dn&&R.render(y),Gt(P,y,I)}he!==null&&W===0&&(G.updateMultisampleRenderTarget(he),G.updateRenderTargetMipmap(he)),z&&H.end(F),y.isScene===!0&&y.onAfterRender(F,y,I),Se.resetDefaultState(),$=-1,ce=null,b.pop(),b.length>0?(E=b[b.length-1],G.setTextureUnits(E.state.textureUnits),mn===!0&&ne.setGlobalState(F.clippingPlanes,E.state.camera)):E=null,x.pop(),x.length>0?P=x[x.length-1]:P=null,V!==null&&V.renderEnd()};function Yt(y,I,q,z){if(y.visible===!1)return;if(y.layers.test(I.layers)){if(y.isGroup)q=y.renderOrder;else if(y.isLOD)y.autoUpdate===!0&&y.update(I);else if(y.isLight)E.pushLight(y),y.castShadow&&E.pushShadow(y);else if(y.isSprite){let Ye=I.isArrayCamera?Mn:Et;if(!y.frustumCulled||y.intersectsFrustum(Ye)){z&&ln.setFromMatrixPosition(y.matrixWorld).applyMatrix4(kt);let Ee=pe.update(y),Fe=y.material;Fe.visible&&P.push(y,Ee,Fe,q,ln.z,null,I)}}else if(y.isMesh||y.isLine||y.isPoints){let Ye=I.isArrayCamera?Mn:Et;if(!y.frustumCulled||y.intersectsFrustum(Ye)){let Ee=pe.update(y),Fe=y.material;if(z&&(y.boundingSphere!==void 0?(y.boundingSphere===null&&y.computeBoundingSphere(),ln.copy(y.boundingSphere.center)):(Ee.boundingSphere===null&&Ee.computeBoundingSphere(),ln.copy(Ee.boundingSphere.center)),ln.applyMatrix4(y.matrixWorld).applyMatrix4(kt)),Array.isArray(Fe)){let ze=Ee.groups;for(let $e=0,gt=ze.length;$e<gt;$e++){let Ke=ze[$e],Ut=Fe[Ke.materialIndex];Ut&&Ut.visible&&P.push(y,Ee,Ut,q,ln.z,Ke,I)}}else Fe.visible&&P.push(y,Ee,Fe,q,ln.z,null,I)}}}let Ne=y.children;for(let Ye=0,Ee=Ne.length;Ye<Ee;Ye++)Yt(Ne[Ye],I,q,z)}function Gt(y,I,q,z){let{opaque:k,transmissive:Ne,transparent:Ye}=y;E.setupLightsView(q),mn===!0&&ne.setGlobalState(F.clippingPlanes,q),z&&Le.viewport(fe.copy(z)),k.length>0&&tt(k,I,q),Ne.length>0&&tt(Ne,I,q),Ye.length>0&&tt(Ye,I,q),Le.buffers.depth.setTest(!0),Le.buffers.depth.setMask(!0),Le.buffers.color.setMask(!0),Le.setPolygonOffset(!1)}function Ht(y,I,q,z){if((q.isScene===!0?q.overrideMaterial:null)!==null)return;if(E.state.transmissionRenderTarget[z.id]===void 0){let Ke=cn.has("EXT_color_buffer_half_float")||cn.has("EXT_color_buffer_float");E.state.transmissionRenderTarget[z.id]=new fi(1,1,{generateMipmaps:!0,type:Ke?Hi:yi,minFilter:Zr,samples:Math.max(4,Ft.samples),stencilBuffer:s,resolveDepthBuffer:!1,resolveStencilBuffer:!1,storeMultisampledDepthBuffer:!1,storeMultisampledStencilBuffer:!1,colorSpace:tn.workingColorSpace})}let Ne=E.state.transmissionRenderTarget[z.id],Ye=z.viewport||fe;Ne.setSize(Ye.z*F.transmissionResolutionScale,Ye.w*F.transmissionResolutionScale);let Ee=F.getRenderTarget(),Fe=F.getActiveCubeFace(),ze=F.getActiveMipmapLevel();F.setRenderTarget(Ne),F.getClearColor(te),Te=F.getClearAlpha(),Te<1&&F.setClearColor(16777215,.5),F.clear(),Dn&&R.render(q);let $e=F.toneMapping;F.toneMapping=hr;let gt=z.viewport;if(z.viewport!==void 0&&(z.viewport=void 0),E.setupLightsView(z),mn===!0&&ne.setGlobalState(F.clippingPlanes,z),tt(y,q,z),G.updateMultisampleRenderTarget(Ne),G.updateRenderTargetMipmap(Ne),cn.has("WEBGL_multisampled_render_to_texture")===!1){let Ke=!1;for(let Ut=0,rn=I.length;Ut<rn;Ut++){let en=I[Ut],{object:an,geometry:Nn,material:Be,group:yt}=en;if(Be.side===Ir&&an.layers.test(z.layers)){let ut=Be.side;Be.side=Fi,Be.needsUpdate=!0,lt(an,q,z,Nn,Be,yt),Be.side=ut,Be.needsUpdate=!0,Ke=!0}}Ke===!0&&(G.updateMultisampleRenderTarget(Ne),G.updateRenderTargetMipmap(Ne))}F.setRenderTarget(Ee,Fe,ze),F.setClearColor(te,Te),gt!==void 0&&(z.viewport=gt),F.toneMapping=$e}function tt(y,I,q){let z=I.isScene===!0?I.overrideMaterial:null;for(let k=0,Ne=y.length;k<Ne;k++){let Ye=y[k],{object:Ee,geometry:Fe,group:ze}=Ye,$e=Ye.material;$e.allowOverride===!0&&z!==null&&($e=z),Ee.layers.test(q.layers)&&lt(Ee,I,q,Fe,$e,ze)}}function lt(y,I,q,z,k,Ne){V!==null&&k.isNodeMaterial&&V.setObject(y,k),y.onBeforeRender(F,I,q,z,k,Ne),y.modelViewMatrix.multiplyMatrices(q.matrixWorldInverse,y.matrixWorld),y.normalMatrix.getNormalMatrix(y.modelViewMatrix),k.onBeforeRender(F,I,q,z,y,Ne),k.transparent===!0&&k.side===Ir&&k.forceSinglePass===!1?(k.side=Fi,k.needsUpdate=!0,F.renderBufferDirect(q,I,z,k,y,Ne),k.side=Ts,k.needsUpdate=!0,F.renderBufferDirect(q,I,z,k,y,Ne),k.side=Ir):F.renderBufferDirect(q,I,z,k,y,Ne),y.onAfterRender(F,I,q,z,k,Ne)}function pi(y){let I=0;for(let q of y)q.texture!==null&&I++;return I}function ui(y,I,q){I.isScene!==!0&&(I=Cn);let z=ct.get(y),k=E.state.lights,Ne=E.state.shadowsArray,Ye=k.state.version,Ee=oe.getParameters(y,k.state,Ne,I,q,E.state.lightProbeGridArray),Fe=oe.getProgramCacheKey(Ee),ze=z.programs;z.environment=y.isMeshStandardMaterial||y.isMeshLambertMaterial||y.isMeshPhongMaterial?I.environment:null,z.fog=I.fog;let $e=y.isMeshStandardMaterial||y.isMeshLambertMaterial&&!y.envMap||y.isMeshPhongMaterial&&!y.envMap;z.envMap=T.get(y.envMap||z.environment,$e),z.envMapRotation=z.environment!==null&&y.envMap===null?I.environmentRotation:y.envMapRotation,ze===void 0&&(y.addEventListener("dispose",zt),ze=new Map,z.programs=ze,z.programVariants=new Map);let gt=ze.get(Fe);if(gt!==void 0){if(z.currentProgram===gt&&z.lightsStateVersion===Ye)return dr(y,Ee),gt}else Ee.uniforms=oe.getUniforms(y),V!==null&&y.isNodeMaterial&&V.build(y,q,Ee),y.onBeforeCompile(Ee,F),gt=oe.acquireProgram(Ee,Fe),ze.set(Fe,gt),z.uniforms=Ee.uniforms;let Ke=z.uniforms;return(!y.isShaderMaterial&&!y.isRawShaderMaterial||y.clipping===!0)&&(Ke.clippingPlanes=ne.uniform),dr(y,Ee),z.needsLights=bi(y),z.lightsStateVersion=Ye,z.needsLights&&(Ke.ambientLightColor.value=k.state.ambient,Ke.lightProbe.value=k.state.probe,Ke.sunLights.value=k.state.sun,Ke.sunLightShadows.value=k.state.sunShadow,Ke.directionalLights.value=k.state.directional,Ke.directionalLightShadows.value=k.state.directionalShadow,Ke.spotLights.value=k.state.spot,Ke.spotLightShadows.value=k.state.spotShadow,Ke.rectAreaLights.value=k.state.rectArea,Ke.ltc_1.value=k.state.rectAreaLTC1,Ke.ltc_2.value=k.state.rectAreaLTC2,Ke.pointLights.value=k.state.point,Ke.pointLightShadows.value=k.state.pointShadow,Ke.hemisphereLights.value=k.state.hemi,Ke.sunShadowMatrix.value=k.state.sunShadowMatrix,Ke.sunShadowCascade.value=k.state.sunShadowCascade,Ke.directionalShadowMatrix.value=k.state.directionalShadowMatrix,Ke.spotLightMatrix.value=k.state.spotLightMatrix,Ke.spotLightMap.value=k.state.spotLightMap,Ke.pointShadowMatrix.value=k.state.pointShadowMatrix),z.numLightProbeGrids=pi(E.state.lightProbeGridArray),z.currentProgram=gt,z.uniformsList=null,gt}function Si(y,I,q,z,k){let Ne=ct.get(y),Ye=Ne.currentProgram.id+","+z+","+k,Ee=Ne.programVariants.get(Ye);return Ee===void 0?(Ee=ui(y,I,q),Ne.programVariants.set(Ye,Ee)):(Ne.currentProgram=Ee,Ne.uniformsList=null,Ne.outputColorSpace=z,Ne.toneMapping=k),Ee}function nr(y){if(y.uniformsList===null){let I=y.currentProgram.getUniforms();y.uniformsList=wa.seqWithValue(I.seq,y.uniforms)}return y.uniformsList}function dr(y,I){let q=ct.get(y);q.outputColorSpace=I.outputColorSpace,q.batching=I.batching,q.batchingColor=I.batchingColor,q.instancing=I.instancing,q.instancingColor=I.instancingColor,q.instancingMorph=I.instancingMorph,q.skinning=I.skinning,q.morphTargets=I.morphTargets,q.morphNormals=I.morphNormals,q.morphColors=I.morphColors,q.morphTargetsCount=I.morphTargetsCount,q.numClippingPlanes=I.numClippingPlanes,q.numIntersection=I.numClipIntersection,q.vertexAlphas=I.vertexAlphas,q.vertexTangents=I.vertexTangents,q.toneMapping=I.toneMapping}function Xi(y,I,q,z,k){I.isScene!==!0&&(I=Cn),G.resetTextureUnits();let Ne=I.fog,Ye=z.isMeshStandardMaterial||z.isMeshLambertMaterial||z.isMeshPhongMaterial?I.environment:null,Ee=he===null?F.outputColorSpace:he.isXRRenderTarget===!0?he.texture.colorSpace:tn.workingColorSpace,Fe=z.isMeshStandardMaterial||z.isMeshLambertMaterial&&!z.envMap||z.isMeshPhongMaterial&&!z.envMap,ze=T.get(z.envMap||Ye,Fe),$e=z.vertexColors===!0&&!!q.attributes.color&&q.attributes.color.itemSize===4,gt=!!q.attributes.tangent&&(!!z.normalMap||z.anisotropy>0),Ke=!!q.morphAttributes.position,Ut=!!q.morphAttributes.normal,rn=!!q.morphAttributes.color,en=hr;z.toneMapped&&(he===null||he.isXRRenderTarget===!0)&&(en=F.toneMapping);let an=q.morphAttributes.position||q.morphAttributes.normal||q.morphAttributes.color,Nn=an!==void 0?an.length:0,Be=ct.get(z),yt=E.state.lights;if(mn===!0&&(kn===!0||y!==ce)){let on=y===ce&&z.id===$;ne.setState(z,y,on)}let ut=!1,Yi=!1;z.version===Be.__version?Be.needsLights&&Be.lightsStateVersion!==yt.state.version||k.isBatchedMesh&&Be.batching===!1||!k.isBatchedMesh&&Be.batching===!0||k.isBatchedMesh&&Be.batchingColor===!0&&k._colorsTexture===null||k.isBatchedMesh&&Be.batchingColor===!1&&k._colorsTexture!==null||k.isInstancedMesh&&Be.instancing===!1||!k.isInstancedMesh&&Be.instancing===!0||k.isSkinnedMesh&&Be.skinning===!1||!k.isSkinnedMesh&&Be.skinning===!0||k.isInstancedMesh&&Be.instancingColor===!0&&k.instanceColor===null||k.isInstancedMesh&&Be.instancingColor===!1&&k.instanceColor!==null||k.isInstancedMesh&&Be.instancingMorph===!0&&k.morphTexture===null||k.isInstancedMesh&&Be.instancingMorph===!1&&k.morphTexture!==null||Be.envMap!==ze||z.fog===!0&&Be.fog!==Ne||Be.numClippingPlanes!==void 0&&(Be.numClippingPlanes!==ne.numPlanes||Be.numIntersection!==ne.numIntersection)||Be.vertexAlphas!==$e||Be.vertexTangents!==gt||Be.morphTargets!==Ke||Be.morphNormals!==Ut||Be.morphColors!==rn||Be.morphTargetsCount!==Nn||Be.numLightProbeGrids!==pi(E.state.lightProbeGridArray)?ut=!0:(Be.outputColorSpace!==Ee||Be.toneMapping!==en)&&(Yi=!0):(ut=!0,Be.__version=z.version);let zn=Be.currentProgram;(ut===!0||Yi===!0)&&(zn=Yi===!0?Si(z,I,k,Ee,en):ui(z,I,k),V&&z.isNodeMaterial&&V.onUpdateProgram(z,zn,Be));let vn=!1,hn=!1,Vn=!1,wt=zn.getUniforms(),_n=Be.uniforms;if(Le.useProgram(zn.program)&&(vn=!0,hn=!0,Vn=!0),z.id!==$&&($=z.id,hn=!0),vn||ce!==y){Le.buffers.depth.getReversed()&&y.reversedDepth!==!0&&(y._reversedDepth=!0,y.updateProjectionMatrix()),wt.setValue(N,"projectionMatrix",y.projectionMatrix),wt.setValue(N,"viewMatrix",y.matrixWorldInverse);let gn=wt.map.cameraPosition;gn!==void 0&&gn.setValue(N,ft.setFromMatrixPosition(y.matrixWorld)),Ft.logarithmicDepthBuffer&&wt.setValue(N,"logDepthBufFC",2/(Math.log(y.far+1)/Math.LN2)),(z.isMeshPhongMaterial||z.isMeshToonMaterial||z.isMeshLambertMaterial||z.isMeshBasicMaterial||z.isMeshStandardMaterial||z.isShaderMaterial)&&wt.setValue(N,"isOrthographic",y.isOrthographicCamera===!0),ce!==y&&(ce=y,hn=!0,Vn=!0)}if(Be.needsLights&&(yt.state.sunShadowMap.length>0&&wt.setValue(N,"sunShadowMap",yt.state.sunShadowMap,G),yt.state.directionalShadowMap.length>0&&wt.setValue(N,"directionalShadowMap",yt.state.directionalShadowMap,G),yt.state.spotShadowMap.length>0&&wt.setValue(N,"spotShadowMap",yt.state.spotShadowMap,G),yt.state.pointShadowMap.length>0&&wt.setValue(N,"pointShadowMap",yt.state.pointShadowMap,G)),k.isSkinnedMesh){wt.setOptional(N,k,"bindMatrix"),wt.setOptional(N,k,"bindMatrixInverse");let on=k.skeleton;on&&(on.boneTexture===null&&on.computeBoneTexture(),wt.setValue(N,"boneTexture",on.boneTexture,G))}k.isBatchedMesh&&(wt.setOptional(N,k,"batchingTexture"),wt.setValue(N,"batchingTexture",k._matricesTexture,G),wt.setOptional(N,k,"batchingIdTexture"),wt.setValue(N,"batchingIdTexture",k._indirectTexture,G),wt.setOptional(N,k,"batchingColorTexture"),k._colorsTexture!==null&&wt.setValue(N,"batchingColorTexture",k._colorsTexture,G));let dn=q.morphAttributes;if((dn.position!==void 0||dn.normal!==void 0||dn.color!==void 0)&&se.update(k,q,zn),(hn||Be.receiveShadow!==k.receiveShadow)&&(Be.receiveShadow=k.receiveShadow,wt.setValue(N,"receiveShadow",k.receiveShadow)),(z.isMeshStandardMaterial||z.isMeshLambertMaterial||z.isMeshPhongMaterial)&&z.envMap===null&&I.environment!==null&&(_n.envMapIntensity.value=I.environmentIntensity),_n.dfgLUT!==void 0&&(_n.dfgLUT.value=gv()),hn){if(wt.setValue(N,"toneMappingExposure",F.toneMappingExposure),Be.needsLights&&qi(_n,Vn),Ne&&z.fog===!0&&Ae.refreshFogUniforms(_n,Ne),Ae.refreshMaterialUniforms(_n,z,Ue,at,E.state.transmissionRenderTarget[y.id]),Be.needsLights&&Be.numLightProbeGrids>0){let on=A,gn=0;for(let wi of E.state.lightProbeGridArray)wi.texture!==null&&(on.textures[gn]=wi.texture,on.min[gn]=wi.boundingBox.min,on.max[gn]=wi.boundingBox.max,on.resolution[gn]=wi.resolution,gn++);for(let wi in on)on[wi].length=gn;_n.probesSH.value=on.textures,_n.probesMin.value=on.min,_n.probesMax.value=on.max,_n.probesResolution.value=on.resolution}wa.upload(N,nr(Be),_n,G)}if(z.isShaderMaterial&&z.uniformsNeedUpdate===!0&&(wa.upload(N,nr(Be),_n,G),z.uniformsNeedUpdate=!1),z.isSpriteMaterial&&wt.setValue(N,"center",k.center),wt.setValue(N,"modelViewMatrix",k.modelViewMatrix),wt.setValue(N,"normalMatrix",k.normalMatrix),wt.setValue(N,"modelMatrix",k.matrixWorld),z.uniformsGroups!==void 0){let on=z.uniformsGroups;for(let gn=0,wi=on.length;gn<wi;gn++){let ki=on[gn];Qe.update(ki,zn),Qe.bind(ki,zn)}}return zn}function qi(y,I){y.ambientLightColor.needsUpdate=I,y.lightProbe.needsUpdate=I,y.sunLights.needsUpdate=I,y.sunLightShadows.needsUpdate=I,y.directionalLights.needsUpdate=I,y.directionalLightShadows.needsUpdate=I,y.pointLights.needsUpdate=I,y.pointLightShadows.needsUpdate=I,y.spotLights.needsUpdate=I,y.spotLightShadows.needsUpdate=I,y.rectAreaLights.needsUpdate=I,y.hemisphereLights.needsUpdate=I}function bi(y){return y.isMeshLambertMaterial||y.isMeshToonMaterial||y.isMeshPhongMaterial||y.isMeshStandardMaterial||y.isShadowMaterial||y.isShaderMaterial&&y.lights===!0}this.getActiveCubeFace=function(){return ae},this.getActiveMipmapLevel=function(){return W},this.getRenderTarget=function(){return he},this.setRenderTargetTextures=function(y,I,q){let z=ct.get(y);z.__autoAllocateDepthBuffer=y.resolveDepthBuffer===!1,z.__autoAllocateDepthBuffer===!1&&(z.__useRenderToTexture=!1),ct.get(y.texture).__webglTexture=I,ct.get(y.depthTexture).__webglTexture=z.__autoAllocateDepthBuffer?void 0:q,z.__hasExternalTextures=!0},this.setRenderTargetFramebuffer=function(y,I){let q=ct.get(y);q.__webglFramebuffer=I,q.__useDefaultFramebuffer=I===void 0},this.setRenderTarget=function(y,I=0,q=0){he=y,ae=I,W=q;let z=null,k=!1,Ne=!1;if(y){let Ee=ct.get(y);if(Ee.__useDefaultFramebuffer!==void 0){Le.bindFramebuffer(N.FRAMEBUFFER,Ee.__webglFramebuffer),fe.copy(y.viewport),qe.copy(y.scissor),it=y.scissorTest,Le.viewport(fe),Le.scissor(qe),Le.setScissorTest(it),$=-1;return}else if(Ee.__webglFramebuffer===void 0)G.setupRenderTarget(y);else if(Ee.__hasExternalTextures)G.rebindTextures(y,ct.get(y.texture).__webglTexture,ct.get(y.depthTexture).__webglTexture);else if(y.depthBuffer){let $e=y.depthTexture;if(Ee.__boundDepthTexture!==$e){if($e!==null&&ct.has($e)&&(y.width!==$e.image.width||y.height!==$e.image.height))throw new Error("THREE.WebGLRenderer: Attached DepthTexture is initialized to the incorrect size.");G.setupDepthRenderbuffer(y)}}let Fe=y.texture;(Fe.isData3DTexture||Fe.isDataArrayTexture||Fe.isCompressedArrayTexture)&&(Ne=!0);let ze=ct.get(y).__webglFramebuffer;y.isWebGLCubeRenderTarget?(Array.isArray(ze[I])?z=ze[I][q]:z=ze[I],k=!0):y.samples>0&&G.useMultisampledRTT(y)===!1?z=ct.get(y).__webglMultisampledFramebuffer:Array.isArray(ze)?z=ze[q]:z=ze,fe.copy(y.viewport),qe.copy(y.scissor),it=y.scissorTest}else fe.copy(dt).multiplyScalar(Ue).floor(),qe.copy(nn).multiplyScalar(Ue).floor(),it=jt;if(q!==0&&(z=K),Le.bindFramebuffer(N.FRAMEBUFFER,z)&&Le.drawBuffers(y,z),Le.viewport(fe),Le.scissor(qe),Le.setScissorTest(it),k){let Ee=ct.get(y.texture);N.framebufferTexture2D(N.FRAMEBUFFER,N.COLOR_ATTACHMENT0,N.TEXTURE_CUBE_MAP_POSITIVE_X+I,Ee.__webglTexture,q)}else if(Ne){let Ee=I;for(let Fe=0;Fe<y.textures.length;Fe++){let ze=ct.get(y.textures[Fe]);N.framebufferTextureLayer(N.FRAMEBUFFER,N.COLOR_ATTACHMENT0+Fe,ze.__webglTexture,q,Ee)}}else if(y!==null&&q!==0){let Ee=ct.get(y.texture);N.framebufferTexture2D(N.FRAMEBUFFER,N.COLOR_ATTACHMENT0,N.TEXTURE_2D,Ee.__webglTexture,q)}$=-1};function Bi(y){let I=ct.get(y);return(I.__readFormat!==y.format||I.__readType!==y.type)&&(I.__readFormat=y.format,I.__readType=y.type,I.__formatReadable=Ft.textureFormatReadable(y.format),I.__typeReadable=Ft.textureTypeReadable(y.type)),I}this.readRenderTargetPixels=function(y,I,q,z,k,Ne,Ye,Ee=0){if(!(y&&y.isWebGLRenderTarget)){Ct("WebGLRenderer.readRenderTargetPixels: renderTarget is not THREE.WebGLRenderTarget.");return}let Fe=ct.get(y).__webglFramebuffer;if(y.isWebGLCubeRenderTarget&&Ye!==void 0&&(Fe=Fe[Ye],Array.isArray(Fe)&&(Fe=Fe[0])),Fe){Le.bindFramebuffer(N.FRAMEBUFFER,Fe);try{let ze=y.textures[Ee],$e=ze.format,gt=ze.type;y.textures.length>1&&N.readBuffer(N.COLOR_ATTACHMENT0+Ee);let Ke=Bi(ze);if(Ke.__formatReadable===!1){Ct("WebGLRenderer.readRenderTargetPixels: renderTarget is not in RGBA or implementation defined format.");return}if(Ke.__typeReadable===!1){Ct("WebGLRenderer.readRenderTargetPixels: renderTarget is not in UnsignedByteType or implementation defined type.");return}I>=0&&I<=y.width-z&&q>=0&&q<=y.height-k&&N.readPixels(I,q,z,k,_e.convert($e),_e.convert(gt),Ne)}finally{let ze=he!==null?ct.get(he).__webglFramebuffer:null;Le.bindFramebuffer(N.FRAMEBUFFER,ze)}}},this.readRenderTargetPixelsAsync=async function(y,I,q,z,k,Ne,Ye,Ee=0){if(!(y&&y.isWebGLRenderTarget))throw new Error("THREE.WebGLRenderer.readRenderTargetPixels: renderTarget is not THREE.WebGLRenderTarget.");let Fe=ct.get(y).__webglFramebuffer;if(y.isWebGLCubeRenderTarget&&Ye!==void 0&&(Fe=Fe[Ye],Array.isArray(Fe)&&(Fe=Fe[0])),Fe)if(I>=0&&I<=y.width-z&&q>=0&&q<=y.height-k){Le.bindFramebuffer(N.FRAMEBUFFER,Fe);let ze=y.textures[Ee],$e=ze.format,gt=ze.type;y.textures.length>1&&N.readBuffer(N.COLOR_ATTACHMENT0+Ee);let Ke=Bi(ze);if(Ke.__formatReadable===!1)throw new Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: renderTarget is not in RGBA or implementation defined format.");if(Ke.__typeReadable===!1)throw new Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: renderTarget is not in UnsignedByteType or implementation defined type.");let Ut=N.createBuffer();N.bindBuffer(N.PIXEL_PACK_BUFFER,Ut),N.bufferData(N.PIXEL_PACK_BUFFER,Ne.byteLength,N.STREAM_READ),N.readPixels(I,q,z,k,_e.convert($e),_e.convert(gt),0),N.bindBuffer(N.PIXEL_PACK_BUFFER,null);let rn=he!==null?ct.get(he).__webglFramebuffer:null;Le.bindFramebuffer(N.FRAMEBUFFER,rn);let en=N.fenceSync(N.SYNC_GPU_COMMANDS_COMPLETE,0);return N.flush(),await Bd(N,en,4),N.bindBuffer(N.PIXEL_PACK_BUFFER,Ut),N.getBufferSubData(N.PIXEL_PACK_BUFFER,0,Ne),N.bindBuffer(N.PIXEL_PACK_BUFFER,null),N.deleteBuffer(Ut),N.deleteSync(en),Ne}else throw new Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: requested read bounds are out of range.")},this.copyFramebufferToTexture=function(y,I=null,q=0){let z=Math.pow(2,-q),k=Math.floor(y.image.width*z),Ne=Math.floor(y.image.height*z),Ye=I!==null?I.x:0,Ee=I!==null?I.y:0;G.setTexture2D(y,0),N.copyTexSubImage2D(N.TEXTURE_2D,q,0,0,Ye,Ee,k,Ne),Le.unbindTexture()},this.copyTextureToTexture=function(y,I,q=null,z=null,k=0,Ne=0){let Ye,Ee,Fe,ze,$e,gt,Ke,Ut,rn,en=y.isCompressedTexture?y.mipmaps[Ne]:y.image;if(q!==null)Ye=q.max.x-q.min.x,Ee=q.max.y-q.min.y,Fe=q.isBox3?q.max.z-q.min.z:1,ze=q.min.x,$e=q.min.y,gt=q.isBox3?q.min.z:0;else{let wt=Math.pow(2,-k);Ye=Math.floor(en.width*wt),Ee=Math.floor(en.height*wt),y.isDataArrayTexture?Fe=en.depth:y.isData3DTexture?Fe=Math.floor(en.depth*wt):Fe=1,ze=0,$e=0,gt=0}z!==null?(Ke=z.x,Ut=z.y,rn=z.z):(Ke=0,Ut=0,rn=0);let an=_e.convert(I.format),Nn=_e.convert(I.type),Be;I.isData3DTexture?(G.setTexture3D(I,0),Be=N.TEXTURE_3D):I.isDataArrayTexture||I.isCompressedArrayTexture?(G.setTexture2DArray(I,0),Be=N.TEXTURE_2D_ARRAY):(G.setTexture2D(I,0),Be=N.TEXTURE_2D),Le.activeTexture(N.TEXTURE0),Le.pixelStorei(N.UNPACK_FLIP_Y_WEBGL,I.flipY),Le.pixelStorei(N.UNPACK_PREMULTIPLY_ALPHA_WEBGL,I.premultiplyAlpha),Le.pixelStorei(N.UNPACK_ALIGNMENT,I.unpackAlignment);let yt=Le.getParameter(N.UNPACK_ROW_LENGTH),ut=Le.getParameter(N.UNPACK_IMAGE_HEIGHT),Yi=Le.getParameter(N.UNPACK_SKIP_PIXELS),zn=Le.getParameter(N.UNPACK_SKIP_ROWS),vn=Le.getParameter(N.UNPACK_SKIP_IMAGES);Le.pixelStorei(N.UNPACK_ROW_LENGTH,en.width),Le.pixelStorei(N.UNPACK_IMAGE_HEIGHT,en.height),Le.pixelStorei(N.UNPACK_SKIP_PIXELS,ze),Le.pixelStorei(N.UNPACK_SKIP_ROWS,$e),Le.pixelStorei(N.UNPACK_SKIP_IMAGES,gt);let hn=y.isDataArrayTexture||y.isData3DTexture,Vn=I.isDataArrayTexture||I.isData3DTexture;if(y.isDepthTexture){let wt=ct.get(y),_n=ct.get(I),dn=ct.get(wt.__renderTarget),on=ct.get(_n.__renderTarget);Le.bindFramebuffer(N.READ_FRAMEBUFFER,dn.__webglFramebuffer),Le.bindFramebuffer(N.DRAW_FRAMEBUFFER,on.__webglFramebuffer);for(let gn=0;gn<Fe;gn++)hn&&(N.framebufferTextureLayer(N.READ_FRAMEBUFFER,N.COLOR_ATTACHMENT0,ct.get(y).__webglTexture,k,gt+gn),N.framebufferTextureLayer(N.DRAW_FRAMEBUFFER,N.COLOR_ATTACHMENT0,ct.get(I).__webglTexture,Ne,rn+gn)),N.blitFramebuffer(ze,$e,ze+Ye,$e+Ee,Ke,Ut,Ke+Ye,Ut+Ee,N.DEPTH_BUFFER_BIT,N.NEAREST);Le.bindFramebuffer(N.READ_FRAMEBUFFER,null),Le.bindFramebuffer(N.DRAW_FRAMEBUFFER,null)}else if(k!==0||y.isRenderTargetTexture||ct.has(y)){let wt=ct.get(y),_n=ct.get(I);Le.bindFramebuffer(N.READ_FRAMEBUFFER,D),Le.bindFramebuffer(N.DRAW_FRAMEBUFFER,X);for(let dn=0;dn<Fe;dn++)hn?N.framebufferTextureLayer(N.READ_FRAMEBUFFER,N.COLOR_ATTACHMENT0,wt.__webglTexture,k,gt+dn):N.framebufferTexture2D(N.READ_FRAMEBUFFER,N.COLOR_ATTACHMENT0,N.TEXTURE_2D,wt.__webglTexture,k),Vn?N.framebufferTextureLayer(N.DRAW_FRAMEBUFFER,N.COLOR_ATTACHMENT0,_n.__webglTexture,Ne,rn+dn):N.framebufferTexture2D(N.DRAW_FRAMEBUFFER,N.COLOR_ATTACHMENT0,N.TEXTURE_2D,_n.__webglTexture,Ne),k!==0?N.blitFramebuffer(ze,$e,ze+Ye,$e+Ee,Ke,Ut,Ke+Ye,Ut+Ee,N.COLOR_BUFFER_BIT,N.NEAREST):Vn?N.copyTexSubImage3D(Be,Ne,Ke,Ut,rn+dn,ze,$e,Ye,Ee):N.copyTexSubImage2D(Be,Ne,Ke,Ut,ze,$e,Ye,Ee);Le.bindFramebuffer(N.READ_FRAMEBUFFER,null),Le.bindFramebuffer(N.DRAW_FRAMEBUFFER,null)}else Vn?y.isDataTexture||y.isData3DTexture?N.texSubImage3D(Be,Ne,Ke,Ut,rn,Ye,Ee,Fe,an,Nn,en.data):I.isCompressedArrayTexture?N.compressedTexSubImage3D(Be,Ne,Ke,Ut,rn,Ye,Ee,Fe,an,en.data):N.texSubImage3D(Be,Ne,Ke,Ut,rn,Ye,Ee,Fe,an,Nn,en):y.isDataTexture?N.texSubImage2D(N.TEXTURE_2D,Ne,Ke,Ut,Ye,Ee,an,Nn,en.data):y.isCompressedTexture?N.compressedTexSubImage2D(N.TEXTURE_2D,Ne,Ke,Ut,en.width,en.height,an,en.data):N.texSubImage2D(N.TEXTURE_2D,Ne,Ke,Ut,Ye,Ee,an,Nn,en);Le.pixelStorei(N.UNPACK_ROW_LENGTH,yt),Le.pixelStorei(N.UNPACK_IMAGE_HEIGHT,ut),Le.pixelStorei(N.UNPACK_SKIP_PIXELS,Yi),Le.pixelStorei(N.UNPACK_SKIP_ROWS,zn),Le.pixelStorei(N.UNPACK_SKIP_IMAGES,vn),Ne===0&&I.generateMipmaps===!0&&I.mipmapsAutoUpdate===!0&&N.generateMipmap(Be),Le.unbindTexture()},this.initRenderTarget=function(y){ct.get(y).__webglFramebuffer===void 0&&G.setupRenderTarget(y)},this.initTexture=function(y){y.isCubeTexture?G.setTextureCube(y,0):y.isData3DTexture?G.setTexture3D(y,0):y.isDataArrayTexture||y.isCompressedArrayTexture?G.setTexture2DArray(y,0):G.setTexture2D(y,0),Le.unbindTexture()},this.resetState=function(){ae=0,W=0,he=null,Le.reset(),Se.reset()},typeof __THREE_DEVTOOLS__<"u"&&__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}get coordinateSystem(){return lr}get outputColorSpace(){return this._outputColorSpace}set outputColorSpace(e){this._outputColorSpace=e;let t=this.getContext();t.drawingBufferColorSpace=tn._getDrawingBufferColorSpace(e),t.unpackColorSpace=tn._getUnpackColorSpace()}};var vv={boost120:6,active60:13.5,idle30:28.5,paused:Number.POSITIVE_INFINITY},yc=8,_v=5,yv=6.8,Mv=5.8,Sv=6,bv=12e3;function wv(){if(typeof navigator>"u")return!1;let i=typeof navigator.hardwareConcurrency=="number"?navigator.hardwareConcurrency:8,e=navigator;return i<=2||!!e.connection?.saveData}function wf(i){let e=i?.now??(typeof performance<"u"?performance.now():0),t=i?.allowHighRefresh!==void 0?i.allowHighRefresh:!wv();return{detectedRefreshHz:t?120:60,allowHighRefresh:t,fpsTier:t?"boost120":"active60",budgetGuardActive:!1,budgetGuardUntilNow:0,slowFrameStreak:0,emaWorkMs:0,lastRawRafNow:0,lastCommitNow:0,lastActivityNow:e,lastHighActivityNow:e,sampleIntervals:new Array(yc).fill(0),sampleScratch:new Array(yc).fill(0),sampleCount:0,sampleCursor:0,committedFrames:0,skippedFrames:0}}function Tf(i,e){if(i.lastRawRafNow>0){let t=e-i.lastRawRafNow;if(t>=3.2&&t<=45&&(i.sampleIntervals[i.sampleCursor]=t,i.sampleCursor=(i.sampleCursor+1)%yc,i.sampleCount<yc&&(i.sampleCount+=1),i.sampleCount>=_v)){let n=i.sampleCount,r=i.sampleScratch;for(let a=0;a<n;a+=1)r[a]=i.sampleIntervals[a];for(let a=1;a<n;a+=1){let o=r[a],l=a-1;for(;l>=0&&r[l]>o;)r[l+1]=r[l],l-=1;r[l+1]=o}let s=r[n>>1];s<=9.8?i.detectedRefreshHz=120:s<=13.4?i.detectedRefreshHz=90:i.detectedRefreshHz=60}}return i.lastRawRafNow=e,i.detectedRefreshHz}function $n(i,e,t=!1){i.lastActivityNow=e,t&&(i.lastHighActivityNow=e)}function Tv(i){return vv[i]}function Af(i,e,t){if(t.paused)return i.fpsTier="paused","paused";i.budgetGuardActive&&e>=i.budgetGuardUntilNow&&(i.budgetGuardActive=!1,i.slowFrameStreak=0);let n=t.boostHoldMs??650,r=t.idleHoldMs??1800;return i.allowHighRefresh&&!i.budgetGuardActive&&i.detectedRefreshHz>60&&(t.isBoostActive||e-i.lastHighActivityNow<=n)?(i.fpsTier="boost120","boost120"):t.isBoostActive||t.isStandardActive||e-i.lastActivityNow<=r?(i.fpsTier="active60","active60"):(i.fpsTier="idle30","idle30")}function Ef(i,e,t){if(t==="paused")return!1;if(i.lastCommitNow<=0)return!0;let n=e-i.lastCommitNow;return!Number.isFinite(n)||n<0?(i.lastCommitNow=0,!0):t==="active60"&&i.detectedRefreshHz<=60?n>=4:n>=Tv(t)}function Rf(i,e,t,n){!Number.isFinite(e)||e<0||(i.emaWorkMs=i.emaWorkMs<=0?e:i.emaWorkMs*.82+e*.18,n==="boost120"&&(e>yv||i.emaWorkMs>Mv?(i.slowFrameStreak+=1,i.slowFrameStreak>=Sv&&(i.budgetGuardActive=!0,i.budgetGuardUntilNow=t+bv,i.slowFrameStreak=0)):i.slowFrameStreak>0&&(i.slowFrameStreak-=1)))}function eh(i,e){i.lastRawRafNow=0,i.lastCommitNow=0,i.slowFrameStreak=0,i.budgetGuardActive&&e>=i.budgetGuardUntilNow&&(i.budgetGuardActive=!1)}function Cf(){return typeof navigator>"u"?null:navigator}function Av(i=Cf()){if(!i)return!1;let e=i.userAgent??"";if(/iPhone|iPad|iPod/i.test(e))return!0;let t=i.platform??"",n=typeof i.maxTouchPoints=="number"?i.maxTouchPoints:0;return(t==="MacIntel"||/Macintosh/i.test(e))&&n>1}function Pf(i=Cf()){if(!i||!Av(i))return!1;let e=i.userAgent??"";return/AppleWebKit/i.test(e)||e.length===0}var po=14,mo=8;function Ze(i,e,t){return Math.min(t,Math.max(e,i))}function Lf(i){try{let e=i.getContext(),t=e.getExtension("WEBGL_debug_renderer_info");if(t){let r=String(e.getParameter(t.UNMASKED_RENDERER_WEBGL)||"").trim();if(r)return r.slice(0,56)}return String(e.getParameter(e.RENDERER)||"").trim().slice(0,56)}catch{return""}}function Ev(i){let e=Lf(i).toLowerCase();return e.includes("swiftshader")||e.includes("llvmpipe")||e.includes("softpipe")||e.includes("basic render")||e.includes("software")}function Rv(i){try{let e=i.getContext();if(!(i.capabilities.isWebGL2?!!(e.getExtension("EXT_color_buffer_float")||e.getExtension("EXT_color_buffer_half_float")):!!(e.getExtension("OES_texture_half_float")&&(e.getExtension("EXT_color_buffer_half_float")||e.getExtension("OES_texture_half_float_linear")))))return!1;let r=new fi(4,4,{type:Hi,format:Ui,minFilter:Hn,magFilter:Hn,depthBuffer:!1,stencilBuffer:!1}),s=i.getRenderTarget();i.setRenderTarget(r);let a=e.checkFramebufferStatus(e.FRAMEBUFFER);return i.setRenderTarget(s),r.dispose(),a===e.FRAMEBUFFER_COMPLETE}catch{return!1}}var If=`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`,Cv=`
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
`,Pv=`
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
`,Iv=`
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
  uniform vec4 uTrailPts[${po}];
  uniform vec4 uTrailBounds; // (minU, minV, maxU, maxV) expanded by halo radius for fast GPU early-out
  uniform float uTrailActive;

  // High-precision analytical concentric ripple buffer (used whenever HalfFloat FBO is unavailable)
  uniform float uUseFluidFbo;
  uniform vec4 uAnalyticWaves[${mo}];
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

    for (int i = 0; i < ${po-1}; i++) {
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

    for (int i = 0; i < ${mo}; i++) {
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

    // Calm studio softbox lighting (zero gyro shift \u2014 steady fashion stage)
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

    // Organic flowing dye variation across the draped silk \u2014 visibly warps inward down the gravity funnel!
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
`,Lv=`
  precision highp float;
  uniform sampler2D uBackdropTex;
  varying vec2 vUv;
  void main() {
    gl_FragColor = texture2D(uBackdropTex, vUv);
  }
`,Dv=`
  precision highp float;

  varying vec3 vWorldNormal;
  varying vec3 vLocalPos;

  void main() {
    vLocalPos = normalize(position);
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`,Nv=`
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
`;function Df(i,e){let{safeMode:t=!1,initialMarbleControlMode:n="free",onMarbleStep:r,onFloorBounce:s,onOverlayRender:a,onOverlayResize:o,onOverlayDispose:l,onOverlayContextRestored:c,onContextLostChange:d,onBootDiagnostics:g,onEarlyContextLoss:f}=e,h=!!e.reducedMotion,v=Pf(),M;try{t?M=new Ta({canvas:i,antialias:!1,alpha:!1,powerPreference:"default",failIfMajorPerformanceCaveat:!1,preserveDrawingBuffer:!1}):M=new Ta({canvas:i,antialias:!0,alpha:!1,powerPreference:"default",failIfMajorPerformanceCaveat:!1,preserveDrawingBuffer:!1})}catch(B){try{M=new Ta({canvas:i,antialias:!1,alpha:!1,powerPreference:"default",failIfMajorPerformanceCaveat:!1,preserveDrawingBuffer:!1})}catch(ee){let ge=B instanceof Error?B.message:String(B),ye=ee instanceof Error?ee.message:String(ee);return g?.(`webgl2_init_failed:${ye||ge}`),null}}let m=M.getContext();if(!m||m.isContextLost())return g?.(m?"context_lost_on_init":"gl_context_null"),M.dispose(),null;i.style.opacity="";let p=!!m.getExtension("KHR_parallel_shader_compile");M.debug.onShaderError=()=>{throw new Error("shader link failed")};let w=Lf(M),C=Ev(M),P=t?1:C?1:v?2:1.75,E=v?.85:.9,x=Math.min(window.devicePixelRatio||1,(matchMedia('(pointer:coarse)').matches?Math.min(1.25,P):P));M.setPixelRatio(x),M.outputColorSpace=Ci,M.toneMapping=hr;let b=!t&&!C&&Rv(M),H=b?Hi:yi,F=b?0:1,U=Math.max(2,i.clientWidth||window.innerWidth||1280),V=Math.max(2,i.clientHeight||window.innerHeight||720),K=(B,ee)=>{let ge=C?.28:v?.3:.36,ye=v?160:192,ke=C||v?256:360;return{sw:Ze(Math.round(B*ge),ye,ke),sh:Ze(Math.round(ee*ge),ye,ke)}},{sw:D,sh:X}=K(U,V),ae=new xa(new Uint8Array([128,128,128,255]),1,1);ae.needsUpdate=!0;let W=(B,ee)=>new fi(B,ee,{type:H,format:Ui,minFilter:Hn,magFilter:Hn,wrapS:Ii,wrapT:Ii,depthBuffer:!1,stencilBuffer:!1}),he=b?W(D,X):null,$=b?W(D,X):null,ce=t?null:new fi(Math.max(2,Math.round(U*x*E)),Math.max(2,Math.round(V*x*E)),{type:yi,format:Ui,minFilter:Hn,magFilter:Hn,wrapS:Ii,wrapT:Ii,depthBuffer:!1,stencilBuffer:!1}),fe=B=>{if(!B)return;let ee=M.getRenderTarget();M.setRenderTarget(B),b?M.setClearColor(0,0):M.setClearColor(8421504,.5),M.clear(!0,!1,!1),M.setRenderTarget(ee)};fe(he),fe($);let qe=new Ms(2,2),it=new Os(-1,1,1,-1,0,1),te=new _s,Te=new Ni({uniforms:{uPrevState:{value:he?he.texture:ae},uTexelSize:{value:new Dt(1/D,1/X)},uEncodedByte:{value:F},uDecay:{value:.976},uAspect:{value:U/V},uBurstPos:{value:new Dt(.5,.5)},uBurstStrength:{value:0},uBurstRadius:{value:.028},uMarbleWavePos:{value:new Dt(.5,.36)},uMarbleWaveStrength:{value:0},uMarbleWaveRadius:{value:.032}},vertexShader:If,fragmentShader:Cv,depthTest:!1,depthWrite:!1});te.add(new Di(qe,Te));let Ve=new _s,at=new $t(0),Ue=new $t(15724008),ht=new $t(e.initialDark?0:15724008);Ve.background=ht;let Wt=new Pi(42,U/V,.1,40);Wt.position.set(0,0,7.6);let dt=t?48:C?52:v?72:84,nn=new Ms(20,18,dt,dt),jt=e.initialVariant==="aurora"?1:0,Et=Array.from({length:po},()=>new Tn(.5,.36,1,0)),Mn=Array.from({length:mo},()=>new Tn(.5,.5,1,0)),mn=0,kn=(B,ee,ge)=>{Mn[mn].set(Ze(B,.01,.99),Ze(ee,.01,.99),0,Ze(ge,0,1)),mn=(mn+1)%mo},kt={};b&&(kt.USE_FLUID_FBO=1),t&&(kt.SAFE_MODE=1);let ft=new Ni({defines:kt,uniforms:{uFluidTex:{value:he?he.texture:ae},uFluidTexel:{value:new Dt(1/D,1/X)},uEncodedByte:{value:F},uUseFluidFbo:{value:b?1:0},uAnalyticWaves:{value:Mn},uAnalyticActive:{value:0},uTime:{value:0},uAspect:{value:U/V},uThemeDark:{value:e.initialDark?1:0},uAuthBlend:{value:e.initialStage==="auth"?1:0},uSurge:{value:e.initialStage==="portal"?1:0},uPointer:{value:new Dt(0,0)},uMarbleUv:{value:new Dt(.5,.36)},uMarbleRadius:{value:.031},uMarbleOpacity:{value:1},uMarbleClothPos:{value:new Dt(0,-.95)},uMarbleClothRadius:{value:.36},uMarbleSink:{value:1},uMarbleVel:{value:new Dt(0,0)},uTrailPts:{value:Et},uTrailBounds:{value:new Tn(0,0,1,1)},uTrailActive:{value:0},uPrevVariant:{value:jt},uNextVariant:{value:jt},uVariantOrigin:{value:new Dt(.14,.92)},uVariantSweep:{value:2.2}},vertexShader:Pv,fragmentShader:Iv,depthWrite:!1}),ln=new Di(nn,ft);ln.position.set(0,0,-.6),ln.rotation.set(-.14,.06,0),Ve.add(ln);let Cn=new _s,Dn=new Ni({uniforms:{uBackdropTex:{value:ce?ce.texture:ae}},vertexShader:If,fragmentShader:Lv,depthTest:!1,depthWrite:!1});Cn.add(new Di(qe,Dn));let Pn=new _s,N=U/V,Sn=new Os(-N,N,1,-1,-10,10);Sn.position.set(0,0,5);let cn=new $a(1,t||C?28:44,t||C?20:32),Ft=new Ni({uniforms:{uBackdropTex:{value:ce?ce.texture:ae},uResolution:{value:new Dt(U*x,V*x)},uAspect:{value:N},uTime:{value:0},uThemeDark:{value:e.initialDark?1:0},uMarbleRadius:{value:.031},uMarbleOpacity:{value:1},uMarbleAurora:{value:jt},uMarbleSink:{value:1},uSafeMode:{value:t?1:0}},vertexShader:Dv,fragmentShader:Nv,transparent:!0,depthTest:!1,depthWrite:!1}),Le=new Di(cn,Ft);Pn.add(Le);let un=new J,ct=new cr,G=new Bn,T=new J,_=new J,O=new J,pe=new J,oe=new Dt,Ae=new Dt,De=U,re=V,ne=!!e.initialExternalMarbleHidden,Ce=!1,R=N,se=e.initialDark?1:0,Q=se,ve=e.initialStage==="auth"?1:0,_e=ve,Se=e.initialStage==="portal"?1:0,Qe=Se,St=jt,xe=jt,ot=.14,S=.92,Pe=2.2,zt=0,An=0,li=0,Wn=0,Oi=0,tr=0,Xn=0,ci=0,Wi=B=>B<.78?.029:.031,Yt=Wi(N),Gt=0,Ht=-.28,tt=0,lt=0,pi=ne?0:1,ui=h?1.24:.22,Si=h?0:4.25,nr=0,dr=-.95,Xi=0,qi=0,bi=0,Bi=0,y=n,I=!1,q=0,z=-.28,k=!1,Ne=0,Ye=0,Ee=-.28,Fe=0,ze=!1,$e=!1,gt=!1,Ke=0,Ut=-.28,rn=0,en=-.28,an=0,Nn=-.28,Be=0,yt=[],ut={u:.5,v:.36,radiusNormY:Yt,vx:0,vy:0,speed:0,aspect:N,isGrabbing:!1,userDriven:!1,elapsed:0},Yi=(B,ee)=>{let ge=performance.now();for(yt.push({x:B,y:ee,t:ge});yt.length>8;)yt.shift()},zn=()=>{if(yt.length<2)return[0,0];let B=yt[yt.length-1],ee=yt[0];for(let nt=yt.length-2;nt>=0&&(ee=yt[nt],!(B.t-ee.t>=45));nt-=1);let ge=(B.t-ee.t)/1e3;if(ge<.006||ge>.25)return[0,0];let ye=(B.x-ee.x)/ge,ke=(B.y-ee.y)/ge;return[Ze(ye,-3.6,3.6),Ze(ke,-3.6,3.6)]},vn=1/60,hn=0,Vn=0,wt=.5,_n=.36,dn=.55,on=.032,gn=.5,wi=.36,ki=0,Mr=3.2,Qn=!1,$r=!1,ir=typeof document<"u"?document.hidden:!1,Zi=!1,jn=!1,ei=0,qn=0,hi=0,Qr=null,Ti=0,Sr=performance.now(),Xt=wf({allowHighRefresh:!C&&!v,now:Sr}),u=B=>Ze(.5+B/(2*Math.max(.25,R)),.01,.99),Z=B=>Ze(.5+B*.5,.01,.99),Y=(B,ee)=>[u(B),Z(ee)],Me=(B,ee)=>1-Math.exp(-B*ee),Ie=(B,ee)=>[Ze(B,-1,1)*R,Ze(ee,-1,1)],Ge=(B,ee,ge)=>{for(let ye=po-1;ye>0;ye-=1)Et[ye].copy(Et[ye-1]);Et[0].set(B,ee,0,ge)},Re=(B,ee,ge)=>{let ye=Ze((ge-B)/Math.max(1e-4,ee-B),0,1);return ye*ye*(3-2*ye)},xt=(B,ee,ge)=>{if(T.set(B,ee,.5).unproject(Wt),_.copy(Wt.position).applyMatrix4(G),O.copy(T).applyMatrix4(G),pe.subVectors(O,_),Math.abs(pe.z)<1e-5)return!1;let ye=-_.z/pe.z;return ye<=0?!1:(ge.set(_.x+pe.x*ye,_.y+pe.y*ye),!0)},We=(B,ee,ge,ye)=>{let ke=Math.sin(ee*.34-ge*.24)*.95+Math.cos(B*.28+ge*.19)*.55,nt=(B*.8211+ee*.5708)*.78+ke*.85+ge*.42,rt=(B*-.4789+ee*.8779)*1.05-ke*.55-ge*.34+1.2,Xe=(B*.9403+ee*-.3402)*1.48+ke*.4+ge*.5+2.4,Mt=(B*.349+ee*.9371)*2.05-ge*.38+.7;return(Math.sin(nt)*.62+Math.sin(rt)*.36+Math.sin(Xe)*.18+Math.sin(Mt)*.09)*ye},Tt=(B,ee)=>{if(Qn||B<=0||ee<=0)return;De=B,re=ee;let ge=Math.min(window.devicePixelRatio||1,(matchMedia('(pointer:coarse)').matches?Math.min(1.25,P):P));M.setPixelRatio(ge),M.setSize(B,ee,!1);let ye=B/ee;R=ye,Yt=Wi(ye),Wt.aspect=ye,Wt.fov=ye<.82?48:41,Wt.updateProjectionMatrix(),Sn.left=-ye,Sn.right=ye,Sn.top=1,Sn.bottom=-1,Sn.updateProjectionMatrix();let ke=M.getDrawingBufferSize(new Dt),nt=Math.max(2,Math.round(ke.x||B*ge)),rt=Math.max(2,Math.round(ke.y||ee*ge));if(ce){let vt=Math.max(2,Math.round(nt*E)),Jt=Math.max(2,Math.round(rt*E));ce.setSize(vt,Jt)}Te.uniforms.uAspect.value=ye,ft.uniforms.uAspect.value=ye,ft.uniforms.uMarbleRadius.value=Yt,Ft.uniforms.uAspect.value=ye,Ft.uniforms.uMarbleRadius.value=Yt,Ft.uniforms.uResolution.value.set(nt,rt);let Xe=Yt*2.35,Mt=Yt*2.35;if(Gt=Ze(Gt,-ye+bi+Xe,ye-Bi-Xe),Ht=Ze(Ht,-1+Xi+Mt,1-qi-Mt),b&&he&&$){let vt=K(B,ee);(Math.abs(vt.sw-D)>32||Math.abs(vt.sh-X)>32)&&(D=vt.sw,X=vt.sh,he.dispose(),$.dispose(),he=W(D,X),$=W(D,X),fe(he),fe($),Te.uniforms.uPrevState.value=he.texture,ft.uniforms.uFluidTex.value=he.texture,Te.uniforms.uTexelSize.value.set(1/D,1/X),ft.uniforms.uFluidTexel.value.set(1/D,1/X))}o?.(B,ee,M,C||t)},je=!1,Vt=!1,we=B=>{if(Qn)return;se+=(Q-se)*Me(B,9),ve+=(_e-ve)*Me(B,4.5),Se+=(Qe-Se)*Me(B,3.8),li+=(zt-li)*Me(B,6),Wn+=(An-Wn)*Me(B,6),Xn+=(Oi-Xn)*Me(B,9.5),ci+=(tr-ci)*Me(B,9.5),Pe<2.2&&(Pe=Math.min(2.2,Pe+B*2.15)),ht.copy(Ue).lerp(at,se);let ee=Gt,ge=Ht;if(!h&&!ne){let pn=B;if(k){let Un=performance.now();pn=Fe>0?Ze((Un-Fe)/1e3,B,.55):B,Fe=Un;let On=Ye-Gt,ni=Ee-Ht,Gn=Math.hypot(On,ni);if(Gn>.003){let gi=Ze(2.6+Gn*1.5,2.6,4.1),pr=On/Gn*gi,Xs=ni/Gn*gi,is=1-Math.exp(-pn*18);tt+=(pr-tt)*is,lt+=(Xs-lt)*is,$n(Xt,Un,!0)}}else if(y==="click")if(I){let Un=q-Gt,On=z-Ht,ni=Math.hypot(Un,On),Gn=18,gi=8.8;tt+=(Un*Gn-tt*gi)*B,lt+=(On*Gn-lt*gi)*B,ni<.004&&Math.hypot(tt,lt)<.02?(Gt=q,Ht=z,tt=0,lt=0,I=!1):$n(Xt,performance.now(),!0)}else{let Un=Math.exp(-B*4.5);tt*=Un,lt*=Un,Math.hypot(tt,lt)<.005&&(tt=0,lt=0)}else{let Un=Math.hypot(Xn,ci);if(Un>.045){let On=(Un-.045)/.955,ni=Xn/Un*On,Gn=ci/Un*On,gi=3.15;tt+=ni*gi*B,lt+=Gn*gi*B}if(!$e){let On=1-ve*.26,ni=Ti*.85,Gn=.16,gi=(We(nr+Gn,dr,ni,On)-We(nr-Gn,dr,ni,On))/(2*Gn),pr=(We(nr,dr+Gn,ni,On)-We(nr,dr-Gn,ni,On))/(2*Gn),Xs=.26;tt+=-gi*Xs*B,lt+=-pr*Xs*B}if(ze&&$e){let On=Ke-Gt,ni=Ut-Ht,Gn=54,gi=10.2;tt+=(On*Gn-tt*gi)*B,lt+=(ni*Gn-lt*gi)*B}else{let On=Math.exp(-B*1.32);tt*=On,lt*=On}}let _t=Math.hypot(tt,lt),yn=k?4.2:3.5;if(_t>yn){let Un=yn/_t;tt*=Un,lt*=Un}if(k){let Un=tt*pn,On=lt*pn,ni=Math.hypot(Ye-Gt,Ee-Ht);Math.hypot(Un,On)>=ni?(Gt=Ye,Ht=Ee):(Gt+=Un,Ht+=On)}else Gt+=tt*B,Ht+=lt*B;let zi=-R+bi+Yt*2.2,Tr=R-Bi-Yt*2.2,Ca=-1+Xi+Yt*2.2,yo=1-qi-Yt*2.2,Vi=0,Ki=0;Gt<zi?(Gt=zi,Vi=Math.max(Vi,Math.abs(tt)),tt=Math.abs(tt)*.56):Gt>Tr&&(Gt=Tr,Vi=Math.max(Vi,Math.abs(tt)),tt=-Math.abs(tt)*.56),Ht<Ca?(Ht=Ca,Ki=Math.abs(lt),Vi=Math.max(Vi,Ki),lt=Math.abs(lt)*.56):Ht>yo&&(Ht=yo,Vi=Math.max(Vi,Math.abs(lt)),lt=-Math.abs(lt)*.56),Ki>.08&&s?.(),Vi>.14&&(wt=u(Gt),_n=Z(Ht),dn=Ze(Vi*.68,.3,.98),on=Yt*1.22,Si+=Ze(Vi*2.15,.65,2.9))}let ye=Gt-ee,ke=Ht-ge,nt=Math.hypot(ye,ke),rt=B>1e-4?nt/B:0;if(nt>5e-5){un.set(-ke,ye,0).normalize();let pn=nt/Math.max(.015,Yt*1.6);ct.setFromAxisAngle(un,pn),Le.quaternion.premultiply(ct)}let Xe=ne?0:Ze((1-Se*1.35)*(1-ve*.35),0,1);ne?pi=0:pi+=(Xe-pi)*(1-Math.exp(-B*8)),r&&!h&&!ne&&pi>.08&&Qe<.5&&(ut.u=u(Gt),ut.v=Z(Ht),ut.radiusNormY=Yt,ut.vx=tt,ut.vy=lt,ut.speed=Math.hypot(tt,lt),ut.aspect=R,ut.isGrabbing=$e,ut.userDriven=gt,ut.elapsed=Ti,r(ut));let Mt=u(Gt),vt=Z(Ht),Jt=0;if(rt>.035&&pi>.05){Vn+=nt;let pn=Ze((rt-.035)/1.35,0,1),_t=Yt*1.45;Vn>=_t?(Vn=Vn%_t,Jt=Ze(.32+pn*.72,.32,1)):Jt=Ze(pn*.3,.05,.3),Mr=4.2}let Yn=h?1.24:ze&&$e?1.62:Ze(1.3-rt*.14,.88,1.3);if(h)ui=Yn,Si=0;else{let yn=(Yn-ui)*26-Si*5.4;Si+=yn*B,ui=Ze(ui+Si*B,.15,1.88)}let si=B/1.55,ti=0,rr=1,Zn=1,Ai=0,Ur=0;for(let pn=0;pn<po;pn+=1){let _t=Et[pn];if(_t.w>.001)if(_t.z=Math.min(1,_t.z+si),_t.z>=1)_t.w=0;else{let yn=(1-_t.z)*_t.w;yn>ti&&(ti=yn),_t.x<rr&&(rr=_t.x),_t.x>Ai&&(Ai=_t.x),_t.y<Zn&&(Zn=_t.y),_t.y>Ur&&(Ur=_t.y)}}if(rt>.04&&pi>.05){let pn=Ze(rt*.56,.18,.88),_t=Et[0],yn=Math.hypot(Mt-_t.x,vt-_t.y);_t.w<=.001||yn>=.011?(Ge(Mt,vt,pn),ti=Math.max(ti,pn)):(_t.set(Mt,vt,0,Math.max(_t.w*.92,pn)),ti=Math.max(ti,_t.w)),Mt<rr&&(rr=Mt),Mt>Ai&&(Ai=Mt),vt<Zn&&(Zn=vt),vt>Ur&&(Ur=vt)}let ns=!ne&&pi>.01,Or=ns&&ti>.004;if(ft.uniforms.uTrailActive.value=Or?1:0,Or){let _t=.22/Math.max(.25,R);ft.uniforms.uTrailBounds.value.set(rr-_t,Zn-.22,Ai+_t,Ur+.22)}if(!ns)ft.uniforms.uUseFluidFbo.value=0,ft.uniforms.uAnalyticActive.value=0,hn=0,dn=0,ki=0;else if(b&&he&&$)if(ft.uniforms.uUseFluidFbo.value=1,Jt>.001&&(gn=Mt,wi=vt,ki=Math.max(ki,Jt)),(dn>.001||ki>.001)&&(Mr=4.5),Mr>0){Mr=Math.max(0,Mr-B),hn=Math.min(hn+B,vn*2.5),dn>.001&&hn<vn&&(hn=vn);let pn=Math.min(2,Math.floor(hn/vn)),_t=he,yn=$;for(let zi=0;zi<pn;zi+=1){hn-=vn,Te.uniforms.uPrevState.value=_t.texture,Te.uniforms.uDecay.value=.976+Se*.008,Te.uniforms.uBurstPos.value.set(wt,_n),Te.uniforms.uBurstStrength.value=dn,Te.uniforms.uBurstRadius.value=on,Te.uniforms.uMarbleWavePos.value.set(gn,wi),Te.uniforms.uMarbleWaveStrength.value=ki,Te.uniforms.uMarbleWaveRadius.value=Yt*.92,M.setRenderTarget(yn),M.render(te,it);let Tr=_t;_t=yn,yn=Tr,dn=0,ki=0}he=_t,$=yn}else hn=0,dn=0,ki=0;else{ft.uniforms.uUseFluidFbo.value=0;let pn=B/2.1,_t=!1;for(let yn=0;yn<mo;yn+=1){let zi=Mn[yn];zi.w>.001&&(zi.z=Math.min(1,zi.z+pn),zi.z>=1?zi.w=0:_t=!0)}dn>.001&&(kn(wt,_n,dn),_t=!0),Jt>=.31&&(kn(Mt,vt,Jt*.85),_t=!0),ft.uniforms.uAnalyticActive.value=_t?1:0,dn=0}Wt.position.x=li*.14,Wt.position.y=Wn*.1,Wt.position.z=(Wt.aspect<.82?8.2:7.3)+ve*.5,Wt.lookAt(0,0,-.4),Wt.updateMatrixWorld(),ln.updateMatrixWorld();let sr=.36;if(ns){G.copy(ln.matrixWorld).invert();let pn=Mt*2-1,_t=vt*2-1;xt(pn,_t,oe)&&(nr=oe.x,dr=oe.y,xt(pn,_t+Yt*2,Ae)&&(sr=Ze(oe.distanceTo(Ae),.18,.95)))}let wr=ns?ui*pi:0;if(ft.uniforms.uFluidTex.value=he?he.texture:ae,ft.uniforms.uTime.value=Ti,ft.uniforms.uThemeDark.value=se,ft.uniforms.uAuthBlend.value=ve,ft.uniforms.uSurge.value=Se,ft.uniforms.uVariantSweep.value=Pe,ft.uniforms.uPointer.value.set(li,Wn),ft.uniforms.uMarbleUv.value.set(Mt,vt),ft.uniforms.uMarbleOpacity.value=ns?pi:0,ft.uniforms.uMarbleClothPos.value.set(nr,dr),ft.uniforms.uMarbleClothRadius.value=sr,ft.uniforms.uMarbleSink.value=wr,ft.uniforms.uMarbleVel.value.set(tt,lt),ns){ce?(M.setRenderTarget(ce),M.render(Ve,Wt),M.setRenderTarget(null),M.autoClear=!0,M.render(Cn,it)):(M.setRenderTarget(null),M.autoClear=!0,M.render(Ve,Wt));let pn=Math.hypot((Mt-ot)*R,vt-S),_t=1-Re(Pe-.26,Pe+.04,pn),yn=St+(xe-St)*_t,zi=1-Ze(ui,0,1.85)*.072,Tr=Yt*2*zi;Le.position.set(Gt,Ht,0),Le.scale.set(Tr,Tr,Tr),Ft.uniforms.uTime.value=Ti,Ft.uniforms.uThemeDark.value=se,Ft.uniforms.uMarbleOpacity.value=pi,Ft.uniforms.uMarbleAurora.value=yn,Ft.uniforms.uMarbleSink.value=ui,M.autoClear=!1,M.render(Pn,Sn),M.autoClear=!0}else M.setRenderTarget(null),M.autoClear=!0,M.render(Ve,Wt);if(a){M.autoClear=!1,M.clearDepth();try{Ce=!!a({renderer:M,width:De,height:re,dt:B,elapsed:Ti,reducedMotion:h,isSoftwareGl:C||t})}finally{M.autoClear=!0}}else Ce=!1},me=B=>{if(!(Qn||jn)){if(je){Vt=!0;return}je=!0;try{we(B)}finally{je=!1}if(Vt&&!Qn&&!jn&&!ir&&!Zi){Vt=!1,je=!0;try{we(.001)}finally{je=!1}}}},et=()=>Qn||h||ir||Zi||jn,Rt=()=>{if(hi&&(window.cancelAnimationFrame(hi),hi=0),Qr){let B=M.getContext();if(typeof WebGL2RenderingContext<"u"&&B instanceof WebGL2RenderingContext)try{B.deleteSync(Qr)}catch{}Qr=null}},pt=()=>{ei&&(window.cancelAnimationFrame(ei),ei=0),qn&&(window.clearTimeout(qn),qn=0),Rt()},At=B=>{if(et())return;let ee=M.getContext();if(typeof WebGL2RenderingContext<"u"&&ee instanceof WebGL2RenderingContext){Rt();let ge=ee.fenceSync(ee.SYNC_GPU_COMMANDS_COMPLETE,0);if(ge){Qr=ge,ee.flush();let ye=()=>{if(hi=0,et()||Qr!==ge){Rt();return}if(ee.clientWaitSync(ge,0,0)===ee.TIMEOUT_EXPIRED){hi=window.requestAnimationFrame(ye);return}Rt(),qn=window.setTimeout(()=>{qn=0,B()},k?16:80)};hi=window.requestAnimationFrame(ye);return}}qn=window.setTimeout(()=>{qn=0,B()},k?16:80)},bn=()=>{et()||(C?At(()=>{et()||jr(performance.now())}):ei||(ei=window.requestAnimationFrame(jr)))},fn=()=>{if($r){if(et()){Xt.fpsTier="paused",pt();return}if(!ei&&!qn&&!hi){let B=performance.now();Sr=B,eh(Xt,B),bn()}}},Ji=!1,Fn=B=>{!t&&!Ji&&Xt.committedFrames<=5&&(Ji=!0,f?.(B))},Kt=B=>{B.preventDefault(),jn=!0,i.style.opacity="0",d?.(!0),fn(),Fn(`context_lost_frame_${Xt.committedFrames}`)},En=()=>{if(jn=!1,fe(he),fe($),hn=0,Sr=performance.now(),eh(Xt,Sr),c?.(M),!$r){ts().catch(Rs);return}mi(.016),i.style.opacity="",d?.(!1),fn()};i.addEventListener("webglcontextlost",Kt,!1),i.addEventListener("webglcontextrestored",En,!1);let br=()=>{ir=document.hidden,fn()};document.addEventListener("visibilitychange",br);let fr=null,Hs=0,mi=B=>{if($r)try{me(B)}catch(ee){fr=ee instanceof Error?ee.message:String(ee)}},jr=B=>{if(ei=0,et())return;let ee=performance.now(),ge=typeof B=="number"&&Number.isFinite(B)&&Math.abs(B-ee)<500?B:ee;if(!C){Tf(Xt,ge);let rt=Math.hypot(tt,lt),Xe=ze||$e||k||I||rt>.08||Math.abs(Si)>.055||Pe<2.15||Math.abs(Q-se)>.01||Math.abs(_e-ve)>.01||Math.abs(Qe-Se)>.01,Mt=Ce||rt>.018||Math.abs(Si)>.015||Math.hypot(Oi,tr)>.05||Math.hypot(zt-li,An-Wn)>.012||Mr>.05||dn>.001,vt=Af(Xt,ge,{paused:!1,isBoostActive:Xe,isStandardActive:Mt,boostHoldMs:650,idleHoldMs:1800});if(!Ef(Xt,ge,vt)){Xt.skippedFrames+=1,bn();return}let Jt=performance.now(),Yn=(ge-Sr)/1e3,si=Number.isFinite(Yn)?Ze(Yn,.001,.05):.016;Sr=ge,Xt.lastCommitNow=ge,Xt.committedFrames+=1,Ti+=si,mi(si),Rf(Xt,Math.max(0,performance.now()-Jt),ge,vt),bn();return}let ye=(ge-Sr)/1e3,ke=Number.isFinite(ye)?Ze(ye,.001,.05):.016;Sr=ge,Xt.lastCommitNow=ge,Xt.committedFrames+=1,Ti+=ke,mi(ke),(ze||$e||k||I||Math.hypot(tt,lt)>.018||Math.hypot(zt-li,An-Wn)>.012)&&(Ne=ge+1200),ge<Ne&&bn()};Tt(U,V),i.style.opacity="0";let Ws=()=>{if($r=!0,mi(.016),M.getContext()?.isContextLost()||fr){jn=!!M.getContext()?.isContextLost(),i.style.opacity="0",jn&&($r=!1);let B=fr?`initial_render_error:${fr}`:"context_lost_after_first_frame";g?.(B),d?.(!0),Fn(B);return}i.style.transition=i.style.transition||"opacity 400ms ease",i.style.opacity="",d?.(!1),e.onFirstFrame?.(C),fn()},Es=[[te,it,$],[Ve,Wt,ce],[Ve,Wt,null],[Cn,it,null],[Pn,Sn,null]],es=0,ts=async()=>{let B=++es,ee=performance.now(),ge=()=>Qn||jn||B!==es;e.onFirstFrame&&Da.mark("base compile");let ye=[];for(let[ke,nt,rt]of Es){if(ge())return;if(!(!rt&&(ke===te||ke===Cn&&!ce))){M.setRenderTarget(rt);try{ye.push(M.compileAsync(ke,nt).catch(()=>!1))}finally{M.setRenderTarget(null)}await new Promise(Xe=>window.setTimeout(Xe,0))}}await Fh(M,ye,ee,ge),ge()||Ws()},Rs=()=>{Qn||jn||M.getContext()?.isContextLost()||(i.style.opacity="",g?.("compile failed or timed out"),d?.(!0))};return ts().catch(Rs),{setTheme(B,ee=!1){Q=B?1:0,$n(Xt,performance.now(),!0),(ee||h)&&(se=Q,mi(.001))},setStage(B){_e=B==="auth"?1:0,Qe=B==="portal"?1:0,$n(Xt,performance.now(),!0),h&&(ve=_e,Se=Qe,mi(.001))},setPaused(B){Zi!==B&&(Zi=B,fn())},setReducedMotion(B){let ee=!!B;h!==ee&&(h=ee,h&&(se=Q,ve=_e,Se=Qe,Pe=2.2,St=xe,ft.uniforms.uPrevVariant.value=xe,tt=0,lt=0,I=!1,k=!1,ui=1.24,Si=0),fn(),!Qn&&!jn&&!ir&&!Zi&&mi(.001))},setVariant(B,ee,ge){let ye=B==="aurora"?1:0;if(ye===xe&&Pe>=2)return;$n(Xt,performance.now(),!0);let ke=typeof ee=="number"&&Number.isFinite(ee)?Ze(ee*.5+.5,.02,.98):.14,nt=typeof ge=="number"&&Number.isFinite(ge)?Ze(ge*.5+.5,.02,.98):.92;if(St=xe,xe=ye,ot=ke,S=nt,ft.uniforms.uPrevVariant.value=St,ft.uniforms.uNextVariant.value=xe,ft.uniforms.uVariantOrigin.value.set(ke,nt),h)Pe=2.2,St=ye,ft.uniforms.uPrevVariant.value=ye,mi(.001);else{Pe=.01,wt=ke,_n=nt,dn=.92,on=.038;let[rt,Xe]=Ie(ke*2-1,nt*2-1),Mt=Gt-rt,vt=Ht-Xe,Jt=Math.hypot(Mt,vt)||1;tt+=Mt/Jt*.35,lt+=vt/Jt*.35}},setMarbleControlMode(B){y!==B&&(y=B,I=!1,k=!1,ze=!1,$e=!1,yt.length=0,Be=0,B==="click"&&(Oi=0,tr=0,Xn=0,ci=0,tt*=.35,lt*=.35),$n(Xt,performance.now(),!0))},launchMarbleStrike(B,ee){if(ne||h||Qn||jn)return null;let ge=performance.now();$n(Xt,ge,!0),!et()&&!ei&&!qn&&!hi&&fn();let[ye,ke]=Ie(B,ee),nt=Yt*2.2,rt=Ze(ye,-R+bi+nt,R-Bi-nt),Xe=Ze(ke,-1+Xi+nt,1-qi-nt);I=!1,ze=!1,$e=!1,yt.length=0,Be=0,Ye=rt,Ee=Xe,Fe=ge,k=!0,gt=!0;let Mt=rt-Gt,vt=Xe-Ht,Jt=Math.hypot(Mt,vt);if(Jt>.004){let ti=Ze(2.35+Jt*1.45,2.35,3.9);tt=Mt/Jt*ti,lt=vt/Jt*ti;let[rr,Zn]=Y(Gt,Ht);wt=rr,_n=Zn,dn=.44,on=Yt*1.05,Si+=.85}let[Yn,si]=Y(rt,Xe);return{u:Yn,v:si}},cancelMarbleStrike(){k=!1,Fe=0},setPointer(B,ee,ge){let ye=Ze(B,-1,1),ke=Ze(ee,-1,1);zt=ye,An=ke;let[nt,rt]=Ie(ye,ke),Xe=nt-rn,Mt=rt-en;if(rn=nt,en=rt,Ke=nt,Ut=rt,y==="click"||k)return;let vt=Math.hypot(Xe,Mt);if(ze){if($n(Xt,performance.now(),!0),Be+=vt,Yi(nt,rt),vt>8e-4&&(gt=!0),h&&!ne&&vt>8e-4){let Jt=Yt*2.2,Yn=$e?nt:Gt+Xe,si=$e?rt:Ht+Mt;Gt=Ze(Yn,-R+bi+Jt,R-Bi-Jt),Ht=Ze(si,-1+Xi+Jt,1-qi-Jt),!Qn&&!jn&&!ir&&!Zi&&mi(.016)}else!$e&&vt>8e-4&&(tt=Ze(tt+Xe*12.5,-3.4,3.4),lt=Ze(lt+Mt*12.5,-3.4,3.4));!et()&&!ei&&!qn&&!hi&&fn()}else if(vt>.0015){let Jt=Math.hypot(nt-Gt,rt-Ht),Yn=Yt*3.4,si=Jt<Yn;if($n(Xt,performance.now(),si||vt>.018),si){gt=!0;let ti=.35+.65*(1-Jt/Yn);tt=Ze(tt+Xe*14.5*ti,-3.2,3.2),lt=Ze(lt+Mt*14.5*ti,-3.2,3.2),!et()&&!ei&&!qn&&!hi&&fn()}}},setPointerDown(B,ee,ge){if($n(Xt,performance.now(),!0),!et()&&!ei&&!qn&&!hi&&fn(),B&&(k=!1),y==="click"){if(B&&typeof ee=="number"&&typeof ge=="number"){let[ye,ke]=Ie(ee,ge),nt=Yt*2.2,rt=Ze(ye,-R+bi+nt,R-Bi-nt),Xe=Ze(ke,-1+Xi+nt,1-qi-nt);q=rt,z=Xe,I=!0,gt=!0,Ke=rt,Ut=Xe,rn=rt,en=Xe,an=rt,Nn=Xe;let[Mt,vt]=Y(rt,Xe);wt=Mt,_n=vt,dn=.78,on=.028,h&&!ne&&(Gt=rt,Ht=Xe,tt=0,lt=0,I=!1,!Qn&&!jn&&!ir&&!Zi&&mi(.016))}ze=!1,$e=!1,yt.length=0,Be=0;return}if(B){if(ze=!0,yt.length=0,Be=0,typeof ee=="number"&&typeof ge=="number"){let[ye,ke]=Ie(ee,ge);Ke=ye,Ut=ke,rn=ye,en=ke,an=ye,Nn=ke,Yi(ye,ke),$e=Math.hypot(ye-Gt,ke-Ht)<=Yt*4.6,$e&&(gt=!0)}}else{if(ze){let[ye,ke]=zn(),nt=Math.hypot(ye,ke);if(Be<.04&&nt<.18&&!$e){gt=!0;let[rt,Xe]=Y(an,Nn);wt=rt,_n=Xe,dn=.72,on=.026;let Mt=an-Gt,vt=Nn-Ht,Jt=Math.hypot(Mt,vt);if(Jt>Yt*1.4){let Yn=Ze(Jt*1.35,.45,1.75);tt+=Mt/Jt*Yn,lt+=vt/Jt*Yn}}else if(nt>.08){gt=!0;let rt=$e?.92:.72;tt=Ze(tt*(1-rt)+ye*rt,-3.5,3.5),lt=Ze(lt*(1-rt)+ke*rt,-3.5,3.5)}}ze=!1,$e=!1,yt.length=0,Be=0}},pushDirectionalSwipe(B,ee){if(y==="click"||!Number.isFinite(B)||!Number.isFinite(ee))return;$n(Xt,performance.now(),!0),gt=!0;let ge=B*R,ye=ee;tt=Ze(tt+ge*12,-3.4,3.4),lt=Ze(lt+ye*12,-3.4,3.4),!et()&&!ei&&!qn&&!hi&&fn()},pushScrollImpulse(B,ee){if(y==="click"||!Number.isFinite(ee)||ee===0)return;$n(Xt,performance.now(),Math.abs(ee)>12),gt=!0;let ge=Ze(-ee/240,-1.15,1.15);lt=Ze(lt+ge*.95,-2.6,2.6),tt=Ze(tt+Math.sin(Ti*2.1)*Math.abs(ge)*.22,-2.6,2.6)},setTilt(B,ee,ge,ye){if(y==="click"){Oi=0,tr=0;return}Oi=Ze(B,-1,1),tr=Ze(ee,-1,1);let ke=Math.hypot(Oi,tr);ke>.05&&($n(Xt,performance.now(),ke>.16),!et()&&!ei&&!qn&&!hi&&fn()),ke>.09&&(gt=!0)},bounceMarble(B,ee,ge,ye,ke=.85,nt=.62){$n(Xt,performance.now(),!0);let rt=Math.hypot(B,ee)||1,Xe=B/rt,Mt=ee/rt;$e=!1,I=!1,k=!1;let vt=Yt*2.2;Gt=Ze(Gt+ge,-R+bi+vt,R-Bi-vt),Ht=Ze(Ht+ye,-1+Xi+vt,1-qi-vt);let Jt=tt*Xe+lt*Mt,Yn=.68;Jt<0&&(tt-=(1+Yn)*Jt*Xe,lt-=(1+Yn)*Jt*Mt);let si=tt*Xe+lt*Mt;if(si<nt){let Zn=nt-si;tt+=Xe*Zn,lt+=Mt*Zn}tt=Ze(tt,-3.5,3.5),lt=Ze(lt,-3.5,3.5);let[ti,rr]=Y(Gt,Ht);wt=ti,_n=rr,dn=Ze(ke,.35,1.05),on=Yt*1.38,Si+=Ze(ke*2.1,.75,2.6),Mr=4.5},setPlayBounds(B){typeof B.bottomInsetWorld=="number"&&Number.isFinite(B.bottomInsetWorld)&&(Xi=Ze(B.bottomInsetWorld,0,1.2)),typeof B.topInsetWorld=="number"&&Number.isFinite(B.topInsetWorld)&&(qi=Ze(B.topInsetWorld,0,1.2)),typeof B.leftInsetWorld=="number"&&Number.isFinite(B.leftInsetWorld)&&(bi=Ze(B.leftInsetWorld,0,Math.max(.2,R*.6))),typeof B.rightInsetWorld=="number"&&Number.isFinite(B.rightInsetWorld)&&(Bi=Ze(B.rightInsetWorld,0,Math.max(.2,R*.6)));let ee=Yt*2.2;Gt=Ze(Gt,-R+bi+ee,R-Bi-ee),Ht=Ze(Ht,-1+Xi+ee,1-qi-ee)},setExternalMarbleHidden(B){ne!==B&&(ne=B,B&&(pi=0,ze=!1,$e=!1,I=!1,k=!1),$n(Xt,performance.now(),!0),!Qn&&!jn&&!ir&&!Zi&&mi(.001))},resetHeroMarble(){let B=Yt*2.2;Gt=Ze(0,-R+bi+B,R-Bi-B),Ht=Ze(-.28,-1+Xi+B,1-qi-B),tt=0,lt=0,I=!1,k=!1,ze=!1,$e=!1,gt=!1,ui=1.24,Si=0,$n(Xt,performance.now(),!0)},getMarbleSnapshot(B){return ut.u=u(Gt),ut.v=Z(Ht),ut.radiusNormY=Yt,ut.vx=tt,ut.vy=lt,ut.speed=Math.hypot(tt,lt),ut.aspect=R,ut.isGrabbing=$e,ut.userDriven=gt,ut.elapsed=Ti,B?Object.assign(B,ut):{...ut}},getDiagnostics(){let[B,ee]=Y(Gt,Ht);try{let ge=M.getContext(),ye=ge?ge.getError():-1;ye!==0&&(Hs=ye)}catch{}return{committedFrames:Xt.committedFrames,skippedFrames:Xt.skippedFrames,fpsTier:Xt.fpsTier,detectedRefreshHz:Xt.detectedRefreshHz,reducedMotion:h,paused:Zi,isDocHidden:ir,isContextLost:jn,isSoftwareGl:C,isIosSafari:v,safeMode:t,useHalfFloat:b,antialias:!!M.getContextAttributes?.()?.antialias,dpr:M.getPixelRatio(),canvasW:i.width,canvasH:i.height,marbleU:Number(B.toFixed(3)),marbleV:Number(ee.toFixed(3)),marbleSpeed:Number(Math.hypot(tt,lt).toFixed(3)),elapsed:Number(Ti.toFixed(2)),glError:Hs,glRenderer:w,parallelCompile:p,lastError:fr}},requestRender(){$n(Xt,performance.now(),!0),h&&!Qn&&!jn&&!ir&&!Zi?mi(.016):C&&qn&&!et()?(window.clearTimeout(qn),qn=0,ei||(ei=window.requestAnimationFrame(jr))):!et()&&!ei&&!qn&&!hi&&fn()},triggerPulse(B,ee,ge=.72){$n(Xt,performance.now(),!0);let ye=Ze(B*.5+.5,.02,.98),ke=Ze(ee*.5+.5,.02,.98);wt=ye,_n=ke,dn=Ze(ge,.22,1.05),on=.026,h&&mi(.016)},triggerLoginSurge(B,ee){$n(Xt,performance.now(),!0),Qe=1},resize:Tt,dispose(){Qn=!0,pt(),i.removeEventListener("webglcontextlost",Kt),i.removeEventListener("webglcontextrestored",En),i.style.opacity="",document.removeEventListener("visibilitychange",br),l?.(),he?.dispose(),$?.dispose(),ce?.dispose(),ae.dispose(),qe.dispose(),Te.dispose(),nn.dispose(),ft.dispose(),Dn.dispose(),cn.dispose(),Ft.dispose(),M.dispose()}}}function Nf(i,e,t){let n=Math.max(1,t.width),r=Math.max(1,t.height),s=(i-t.left)/n*2-1,a=1-(e-t.top)/r*2;return{nx:s,ny:a}}var Qt=(i,e,t)=>Math.max(e,Math.min(t,i)),Je=(i,e,t)=>i+(e-i)*t,qt=(i,e,t)=>{let n=Qt((t-i)/(e-i),0,1);return n*n*(3-2*n)},Ra=i=>{let e=Math.sin(i*127.1+311.7)*43758.5453;return e-Math.floor(e)},_o=i=>{let e=Math.floor(i),t=i-e,n=t*t*(3-2*t);return Je(Ra(e),Ra(e+1),n)},Fv=i=>_o(i)*.62+_o(i*2.4+11.3)*.26+_o(i*5.2+27.1)*.12,Uv=[0,5,9,14],Ea=300,Mc=380,th=120,Ov=40,Ff=100,Bv=74,kv=12;function zv({top:i,bottom:e,right:t,lastRight:n}){let r=Math.min(e-i-4,60),s=r*Bv/Ff,a=t-s;return r<=0||a<n+12?null:{left:a,bottom:e-3,width:s,height:r}}function Vv(i,e,t){let n=t&&i-2<4,r=Math.min(e-i-3,n?4:1/0);return{peak:n?Math.max(0,r):t?i-2:1/0,front:r,rim:n}}function Gv({left:i,top:e,width:t,height:n},r){let s=r?.tops??[],a=Math.min(1,...s),o=(r?.bottom??0)-a;if(o<=0)return{x:i,y:e,w:t,front:n*.15,offsets:[0]};let l=h=>h<=a+o*.22,c=s.findIndex(l),d=s.findLastIndex(l),g=n*o*.15,f=s.slice(c,d+1).map(h=>Math.min(g,(h-a)*n));return{x:i+t*c/s.length,y:e+a*n,w:t*f.length/s.length,front:g,offsets:f}}var nh=new WeakMap;function Hv(i){if(!i.complete||!i.naturalWidth)return null;if(nh.has(i))return nh.get(i);let e=null;try{if(new URL(i.src).origin===location.origin){let t=document.createElement("canvas"),n=t.width=160,r=t.height=Math.round(n*i.naturalHeight/i.naturalWidth),s=t.getContext("2d");s.drawImage(i,0,0,n,r);let{data:a}=s.getImageData(0,0,n,r),o=Array(n).fill(1),l=0;for(let c=0;c<n*r;c++){if(a[c*4+3]<64)continue;let d=Math.floor(c/n);o[c%n]===1&&(o[c%n]=d/r),l=(d+1)/r}e={tops:o,bottom:l}}}catch{}return nh.set(i,e),e}function Wv(i){return .45+.55*qt(0,13,Math.abs(i))}function Xv(i,e,t,n){let r=10+t;for(let s of n){let a=Math.max(s.left-i,i-s.right,0),o=Math.max(s.top-e,e-s.bottom,0);if(!(a>=r||o>=r)&&(r=Math.min(r,Math.hypot(a,o)),r<=t))return 0}return qt(0,10,r-t)}var Uf=220,ih=.18,oh=2.2,Nr=1.5,qv=.26,Yv=.16,Zv=1.3,Of=1.2,Jv=.5,Kv=.45,Sc=5,$v=.05,Qv=3,jv=8,go=9,xo=16,rh=40,sh=70,e_=4,t_=.9;function n_(i){return Math.imul(i|0,1664525)+1013904223>>>0}function i_(i){return(i>>>0)/4294967296}function r_(i,e,t=Uf,n=null){let r=n||{x:0,y:0};if(!Number.isFinite(i)||!Number.isFinite(e)||!Number.isFinite(t)||t<=0)return r.x=0,r.y=0,r;let s=Math.hypot(i,e);if(s<=1e-6)return r.x=0,r.y=0,r;let a=Math.tanh(s/t);return r.x=i/s*a,r.y=e/s*a,r}function ah(i,e,t,n,r,s=null){let a=s||{value:0,velocity:0},o=Number.isFinite(i)?i:0,l=Number.isFinite(e)?e:0,c=Number.isFinite(t)?t:0;if(!Number.isFinite(r)||r<=0)return a.value=o,a.velocity=l,a;if(!Number.isFinite(n)||n<=1e-5)return a.value=c,a.velocity=0,a;let d=2/n,g=Math.exp(-d*r),f=o-c,h=(l+d*f)*r,v=(l-d*h)*g,M=c+(f+h)*g,m=c-o,p=M-c;return(m*p>0||m===0&&p!==0)&&(M=c,v=0),a.value=M,a.velocity=v,a}function s_(i,e,t=null){let n=t||{yaw:0,pitch:0,eyeX:0,eyeY:0,glintX:0,glintY:0},r=Number.isFinite(i)?Qt(i,-1,1):0,s=Number.isFinite(e)?Qt(e,-1,1):0;return n.yaw=r*qv,n.pitch=s*Yv,n.eyeX=r*Zv,n.eyeY=s*Of,n.glintX=r*Jv,n.glintY=s*Kv,n}function vo(i,e,t,n,r,s=null){let a=s||{x:0,y:0,z:0,scaleX:1,scaleY:1},o=Number.isFinite(t)&&t>1e-4?t:1,l=Number.isFinite(n)?Qt(n,-1.2,1.2):0,c=Number.isFinite(r)?Qt(r,-1.2,1.2):0,d=Number.isFinite(i)?i:0,g=Number.isFinite(e)?e:0,f=o*.985,h=d*d+g*g;if(h>f*f){let U=f/Math.sqrt(h);d*=U,g*=U}let v=Math.sqrt(Math.max(0,o*o-d*d-g*g)),M=Math.cos(l),m=Math.sin(l),p=Math.cos(c),w=Math.sin(c),C=d*M+v*m,A=-d*m+v*M,P=g*p+A*w,E=-g*w+A*p,x=Math.asin(Qt(d/o,-.985,.985)),b=Math.asin(Qt(g/o,-.985,.985)),H=Math.max(.2,Math.cos(x)),F=Math.max(.2,Math.cos(b));return a.x=C,a.y=P,a.z=E,a.scaleX=Qt(Math.cos(Qt(x+l,-1.4,1.4))/H,.35,1.15),a.scaleY=Qt(Math.cos(Qt(b+c,-1.4,1.4))/F,.35,1.15),a}function a_(i,e=oh,t=null){let n=t||{gazeX:0,gazeY:0,tilt:0};if(!Number.isFinite(i)||!Number.isFinite(e)||e<=0||i<=0||i>=e)return n.gazeX=0,n.gazeY=0,n.tilt=0,n;let r=i/e,s=0,a=0,o=0;if(r<.16){let l=qt(0,.16,r);s=-.78*l,a=-.06*l,o=.05*l}else if(r<.39)s=-.78,a=-.06,o=.05;else if(r<.57){let l=qt(.39,.57,r);s=Je(-.78,.78,l),a=Je(-.06,-.04,l),o=Je(.05,-.05,l)}else if(r<.8)s=.78,a=-.04,o=-.05;else{let l=qt(.8,1,r);s=Je(.78,0,l),a=Je(-.04,0,l),o=Je(-.05,0,l)}return n.gazeX=s,n.gazeY=a,n.tilt=o,n}function o_(i,e=Nr){if(!Number.isFinite(i)||!Number.isFinite(e)||e<=0||i<=0||i>=e)return 0;let t=i/e,n=qt(0,.22,t),r=1-qt(.78,1,t),s=n*r,a=Qt((t-.16)/.68,0,1)*Math.PI*6;return s*(1.18+.28*Math.sin(a))}var l_=[".site-landing-title",".site-hero-title",".site-hero-eyebrow",".site-hero-subtitle",".site-hero-tech",".site-hero-inception",".site-bottombar",".site-hero-motion-strip"].join(", ");function Bf({onFailure:i,canvas:e,stage:t,dock:n=null,getCapElements:r,getDockButtons:s,getGazePoint:a=null,manButton:o=null,reducedMotion:l=!1,theme:c="dark",level:d=3,showFlakes:g=!1,onFirstFrame:f}){let h=!!l,v=!1,M=!1,m=!1,p=0,w=0,C=!1,A=!1,P=!1,E=!0,x=1,b=!0,H=null,F=null,U=null,V=0,K=0,D=!1,X=!0,ae=!1,W=!0,he=0,$=0,ce=0,fe=1369949137,qe=(u,Z)=>(fe=n_(fe),Je(u,Z,i_(fe))),it=!1,te=!1,Te=0,Ve=0,at=0,Ue=0,ht=!1,Wt=0,dt=0,nn=0,jt=0,Et=0,Mn=0,mn=0,kn=0,kt=0,ft=qe(go,xo),ln=qe(rh,sh),Cn=0,Dn="",Pn=!1,N=0,Sn=null,cn={x:0,y:0},Ft={value:0,velocity:0},Le={gazeX:0,gazeY:0,tilt:0},un={yaw:0,pitch:0,eyeX:0,eyeY:0,glintX:0,glintY:0},ct=u=>{let Y=typeof u=="string"?{stop:0,light:1,medium:2,strong:3}[u.toLowerCase()]??+u:+u;return Qt(Math.round(Y)||0,0,3)},G={level:ct(d),theme:c==="light"?"light":"dark",showFlakes:!!g,W:0,H:0,dockRect:{x:0,y:0,w:0,h:0},el:0,intro:{active:!1,t:0,dur:4.35}},T=(u=G.W)=>Math.min(devicePixelRatio||1,(u||innerWidth)<520?1.25:2),_=()=>G.W<620?Ov:th,O=[],pe=[],oe=document.createElement("canvas");oe.width=oe.height=32;function Ae(){let u=oe.getContext("2d");if(!u)return;u.clearRect(0,0,32,32);let Z=u.createRadialGradient(16,16,0,16,16,16),Y=G.theme==="light";Z.addColorStop(0,Y?"#a88c57":"#fff"),Z.addColorStop(Y?.62:.72,Y?"#a88c57":"#fff"),Z.addColorStop(Y?.82:.86,Y?"rgba(168,140,87,.3)":"rgba(255,255,255,.5)"),Z.addColorStop(1,Y?"rgba(168,140,87,0)":"rgba(255,255,255,0)"),u.fillStyle=Z,u.fillRect(0,0,32,32)}Ae();let De=()=>G.theme==="light"?2.2:1,re={x:0,y:0,diameter:0,alpha:0};function ne(u){let Z=u.x*G.W,Y=u.y*G.H,Me=(G.W<620?1.5:2)*(1+u.sz)*De();return re.x=Z,re.y=Y,re.diameter=Me,re.alpha=Xv(Z,Y,Me/2,pe),re}function Ce({w:u,h:Z,r:Y,kind:Me,front:Ie,offsets:Ge=null},Re){let xt=.5-.5*Math.cos(Math.PI*Re),We=Me==="logo"?0:Math.min(Y,Z/2,u/2),Tt=We*.24,je=Tt+xt*(u-2*Tt),Vt=Math.min(je,u-je),we=Qt((Vt-Tt)/Math.max(4,We*.68),0,1),me=Math.sqrt(we*(2-we)),et=We-Math.sqrt(Math.max(0,We**2-Math.max(0,We-Vt)**2));if(Ge){let pt=Math.round(xt*(Ge.length-1)),At=bn=>Ge[Qt(pt+bn,0,Ge.length-1)];et=(At(-2)+2*At(-1)+3*At(0)+2*At(1)+At(2))/9}let Rt=1-Math.sqrt(1-Qt(1-(Vt-Tt)/5,0,1)**2);return{dx:je,dropY:Math.min(et,Ie),edge:me,tip:Rt}}function R(u,Z){let{front:Y,rim:Me,peak:Ie}=u.rect,{dx:Ge,dropY:Re,edge:xt,tip:We}=u.profile[Z],Tt=Math.min(Ie,u.h[Z]),je=u.kind==="logo",Vt=je?1+2*_o(Ge/4+u.seed):1+Tt*(.22+.3*_o(Ge/17+u.seed)),we=Me?Y:Re,me=We*Math.min(4,.32*u.h[u.segs/2],Math.max(0,Ie-Tt)),et=we-Tt-me-(je?.65*we*xt*Math.min(1,Tt/3):0),Rt=Math.min(Y,we+Vt*xt*Math.min(1,Tt))-me;return{dx:Ge,top:et,bottom:Rt}}function se(u){u.height=Math.max(...u.h),u.sections=u.profile.map((Z,Y)=>R(u,Y)),u.dirty=!1}function Q(u,Z){if(G.level===0)return 0;let{dx:Y,edge:Me}=u.profile[Z],{rim:Ie,peak:Ge,tail:Re,w:xt}=u.rect,We=Y/xt,Tt=u.kind==="logo"?.38+.32*Math.sin(Math.PI*We):u.kind==="circle"?.76:u.kind==="dock"?1:.84,je=G.W<620&&u.kind!=="dock",Vt=Uv[G.level]*Tt*(je?.65:1),we=.72+.56*Fv(Y/23+u.seed),me=Re==null?1:Wv(Y-Re);return(Ie?Ge:Math.min(Ge,Vt*we))*Me*me}let ve=Array.from({length:Ea},()=>({a:0,x:0,y:0,z:0,vx:0,vy:0,vz:0,sx:1,sy:1,sz:1,rx:0,ry:0,rz:0,vr:0,landed:0})),_e=Array.from({length:Mc},()=>({a:0,x:0,y:0,z:0,vx:0,vy:0,size:3})),Se=Array.from({length:th},()=>({x:Math.random(),y:Math.random(),s:24+Math.random()*44,w:Math.random()*6.28,amp:10+Math.random()*18,sz:Math.random()})),Qe=0,St=0;function xe(u,Z,Y,Me,Ie,Ge,Re=14){if(!h){(Ie>0||Ge>0)&&(ae=!0);for(let xt=0;xt<Ie;xt++){let We=ve[Qe++%Ea];We.a=.9+Math.random()*.45,We.x=u+(Math.random()-.5)*Re,We.y=Z+Math.random()*4,We.z=(Math.random()-.3)*18,We.vx=Y+(Math.random()-.5)*145,We.vy=Me+65+Math.random()*175,We.vz=(Math.random()-.3)*70;let Tt=1.6+Math.random()**1.7*3.8;We.sx=Tt*(.7+Math.random()*.85),We.sy=Tt*(.45+Math.random()*.65),We.sz=Tt*(.65+Math.random()*.75),We.rx=Math.random()*6.28,We.ry=Math.random()*6.28,We.rz=Math.random()*6.28,We.vr=(Math.random()-.5)*11,We.landed=0}for(let xt=0;xt<Ge;xt++){let We=_e[St++%Mc];We.a=.7+Math.random()*.5,We.x=u+(Math.random()-.5)*(Re+8),We.y=Z+Math.random()*5,We.z=(Math.random()-.3)*20,We.vx=Y*.65+(Math.random()-.5)*130,We.vy=Me*.55+30+Math.random()*110,We.size=2+Math.random()*3.6}}}function ot(u,Z=null){let{x:Y,y:Me,w:Ie}=u.rect,Ge=Z??Y+Ie*.5;for(let Re=0;Re<=u.segs;Re++){let{dx:xt}=u.profile[Re],We=xt/Ie,Tt=Y+xt,je=u.h[Re];if(je>.35){let Vt=(Tt-Ge)/Math.max(24,Ie*.5),we=Z===null?.06:Qt(Math.abs(Vt)*.18,0,.22),me=je*(1-we);if(u.h[Re]=je*we,u.cool[Re]=1.1+Math.random()*.9,me>.7&&Re%2===0&&!h){let et=Z===null?(We-.5)*2:Math.sign(Tt-Ge||Math.random()-.5),Rt=Z===null?65:150*(1.25-Qt(Math.abs(Vt)*.55,0,.85));xe(Tt,-Me+2,et*Rt,Z===null?55:95,Math.min(3,Math.ceil(me/2.2)),Math.min(4,Math.ceil(me/1.4)),8)}}else u.cool[Re]=.9}u.dirty=!0,X=!0}let S={growth:0,targetGrowth:0,x:0,y:0,scale:1,angle:0,angVel:0,scarfAngle:0,scarfVel:0,nodAngle:0,nodVel:0,lookY:0,targetLookY:0,armLift:0,armLiftVel:0,waveTimer:0,waveDuration:Nr,waveAngle:0,recoilX:0,recoilVel:0,squash:0,squashVel:0,gazeX:0,gazeY:0,gazeVelX:0,gazeVelY:0,headYaw:0,headPitch:0,headRoll:0,blink:1,leftLift:0,rightLift:0,headTilt:0,headTiltVel:0,eyeX:0,eyeY:0,glintX:0,glintY:0};function Pe(){let Z=(s?s():[])[3];F=Z?O.find(xt=>xt.el===Z):null;let Y=F?.rect;if((!Y||!Y.w)&&Z&&Z.isConnected){let xt=t.getBoundingClientRect(),We=Z.getBoundingClientRect();We.width>0&&We.height>0&&(Y={x:We.left-xt.left,y:We.top-xt.top,w:We.width,h:We.height})}if(!Y||!Y.w)return{x:G.W*.82,y:-G.H+60,scale:1};let Me=G.W<520,Ie=Me?.98:1.6,Ge=Y.x+Y.w*(Me?.55:.72),Re=-Y.y+1;return{x:Ge,y:Re,scale:Ie}}let zt={y:0,width:0,height:0};function An(u,Z){let Y=Je(17.8,25.8,qt(1,3,u));if(!b||!F)return zt.y=0,zt.width=Y*1.65,zt.height=6,zt;let Me=S.x+S.recoilX-F.rect.x,Ie=0;for(;Ie<F.segs&&F.profile[Ie].dx<Me;)Ie++;let Ge=-(F.rect.y+S.y+F.sections[Ie].top)/Z;return zt.y=Qt(Ge,0,16),zt.width=Y*2.24,zt.height=10,zt}function li(u){let Z=t.querySelector?.(".site-bottombar-tray"),Y=Z?.querySelector(".site-bottombar");if(!Y)return null;let Me=Z.getBoundingClientRect(),Ie=getComputedStyle(Z);if(!Me.width||!Me.height||Ie.visibility!=="visible"||+Ie.opacity==0)return null;let Ge=Me.left+parseFloat(Ie.paddingLeft);for(let We of Y.querySelectorAll(".site-bottombar-rights, a, button")){let Tt=We.getBoundingClientRect();if(!Tt.width||!Tt.height)continue;let je=getComputedStyle(We);je.visibility==="visible"&&+je.opacity>0&&(Ge=Math.max(Ge,Tt.right))}let Re=zv({top:Me.top+parseFloat(Ie.borderTopWidth)+parseFloat(Ie.paddingTop),bottom:Me.bottom-parseFloat(Ie.borderBottomWidth)-parseFloat(Ie.paddingBottom),right:Me.right-parseFloat(Ie.paddingRight),lastRight:Ge}),xt=u.top+G.dockRect.y+G.dockRect.h;return!Re||Re.bottom>u.bottom||Re.bottom-Re.height<xt?null:{x:Re.left+Re.width/2-u.left,y:u.top-Re.bottom,scale:Re.height/Ff}}function Wn(){return b?S.growth:U&&A&&G.level?3:0}function Oi(){let u=b?H:U;u&&Object.assign(S,u),W=!0}function tr(){b=E,x=1,Oi(),ci()}let Xn={hidden:null,left:NaN,top:NaN,width:NaN,height:NaN};function ci(){if(!o)return;let u=!E||!b||!(S.growth>.3);if(Xn.hidden!==u&&(Xn.hidden=u,o.hidden=u),!u){let Z=56*S.scale,Y=Je(62,98,qt(1,3,S.growth))*S.scale,Me=Math.round(S.x-Z*.5),Ie=Math.round(-S.y-Y),Ge=Math.round(Z),Re=Math.round(Y);Xn.left!==Me&&(Xn.left=Me,o.style.left=`${Me}px`),Xn.top!==Ie&&(Xn.top=Ie,o.style.top=`${Ie}px`),Xn.width!==Ge&&(Xn.width=Ge,o.style.width=`${Ge}px`),Xn.height!==Re&&(Xn.height=Re,o.style.height=`${Re}px`)}}function Wi(){kt>0&&(kt=0,ft=qe(go,xo)),S.waveTimer=0,S.waveAngle=0,S.leftLift=S.armLift,S.headRoll-=S.headTilt,S.headTilt=S.headTiltVel=0,Dn="",N=0}function Yt(u=Nr,Z="click",Y=!0){return v||h||Wn()<2.5?!1:(kt>0&&(kt=0,ft=qe(go,xo)),S.waveDuration=u,S.waveTimer=u,S.waveAngle=0,S.leftLift=S.armLift,S.headRoll-=S.headTilt,S.headTilt=S.headTiltVel=0,Dn=Z,Y&&(Cn=e_),yt(),!0)}function Gt(u,Z=.65,Y=!0){if(h||S.growth<.25)return;Wi();let Me=Y?1:-1,Ie=S.growth;if(Ie<1.5){let Ge=Me*Qt(u*.0135,3.8,7.6)*(.75+.4*Z);S.angVel=Qt(S.angVel-Ge,-10.5,10.5),S.squashVel+=3.2}else if(Ie<2.5){let Ge=Me*Qt(u*.0075,2.1,4.4);S.angVel=Qt(S.angVel-Ge,-7.2,7.2),S.scarfVel+=Ge*1.15,S.squashVel+=2}else{let Ge=Me*Qt(u*.0042,1.1,2.6);S.angVel=Qt(S.angVel-Ge,-4.5,4.5),S.recoilVel+=Me*32,S.scarfVel+=Ge*1.5,S.armLiftVel+=4.5,S.squashVel+=1.2}}function Ht(u){h||S.growth<.35||(S.nodVel+=4.2,S.targetLookY=u<S.x?-.28:.22)}function tt(u){if(v||h||!M||document.hidden||!E||!b||(yt(),Wi(),K=1.4,D=u===3&&S.growth>=2.5,u===3))return;Pn=!1;let Y=(s?s():[])[u];if(!Y)return;let Me=O.find(Ge=>Ge.el===Y),Ie;if(Me&&Me.rect.w>0)Ie=Me.rect.x+Me.rect.w*.5;else if(Y.isConnected){let Ge=t.getBoundingClientRect(),Re=Y.getBoundingClientRect();Ie=Re.left-Ge.left+Re.width*.5}else return;Ht(Ie)}function lt(u,Z,Y=600){if(v||h||!M||document.hidden)return;yt(),K=0;let Ie=(s?s():[])[u],Ge=Ie?O.find(Re=>Re.el===Ie):null;if(Ge&&ot(Ge,Z??null),u===3&&E&&b&&S.growth>=.4){let Re=Pn&&S.growth>=2.5;Pn=!1,V=.6;let xt=S.growth>=2.5,We=Z==null?!0:Z<=S.x;Gt(Y,xt?.9:.65,We),Re&&(N=t_);let Tt=xt?S.x-36.4*S.scale:S.x-(S.growth<1.5?25:27)*S.scale,je=xt?S.y+53.5*S.scale:S.y+(S.growth<1.5?35:46)*S.scale;xe(Tt,je,xt?-95:-45,75,10,14,10)}}function pi(u){if(v||h||!M||document.hidden||!u)return;yt();let Z=O.find(Y=>Y.el===u);Z&&ot(Z)}function ui(u){if(!v&&(G.level=ct(u),y(),G.intro.active=!1,X=!0,yt(),A&&(S.targetGrowth=G.level,(h||!E)&&(S.growth=G.level)),h)){for(let Z of O){Z.cool.fill(0);for(let Y=0;Y<=Z.segs;Y++)Z.h[Y]=Q(Z,Y);Z.dirty=!0}X=!1,ci(),W=!0,rn()}}function Si(u){v||(yt(),G.theme=u==="light"?"light":"dark",Ae(),vn?.applyTheme?.(),h&&(W=!0,rn()))}function nr(){K=0,V=0,Pn=!1,N=0,kt=0,Dn="",Mn=0,mn=0,kn=0,S.angle=0,S.angVel=0,S.scarfAngle=0,S.scarfVel=0,S.nodAngle=0,S.nodVel=0,S.lookY=0,S.targetLookY=0,S.armLift=0,S.armLiftVel=0,S.waveTimer=0,S.waveDuration=Nr,S.waveAngle=0,S.recoilX=0,S.recoilVel=0,S.squash=0,S.squashVel=0,S.gazeX=0,S.gazeY=0,S.gazeVelX=0,S.gazeVelY=0,S.headRoll=0,S.blink=1,S.leftLift=0,S.rightLift=0,S.headYaw=0,S.headPitch=0,S.headTilt=0,S.headTiltVel=0,S.eyeX=0,S.eyeY=0,S.glintX=0,S.glintY=0}function dr(u){v||E===u||(E=u,V=0,u||(nr(),G.intro.active&&bi(),A&&(S.growth=S.targetGrowth=G.level)),h||!M?tr():ci(),h?rn():yt())}function Xi(u){v||(yt(),G.showFlakes=!!u)}function qi(u){if(v)return;let Z=!!u;if(Z!==h)if(h=Z,h){Cn=0,Be(!1),tr(),te=!1,ht=!1,G.intro.active=!1,G.intro.t=0,nr();for(let Y of ve)Y.a=0,Y.landed=0;for(let Y of _e)Y.a=0;ae=!1,A&&(S.growth=S.targetGrowth=G.level);for(let Y of O){Y.cool.fill(0);for(let Me=0;Me<=Y.segs;Me++)Y.h[Me]=Q(Y,Me);Y.dirty=!0}X=!1,ci(),W=!0,rn()}else M&&(Ue=0,ft=qe(go,xo),ln=qe(rh,sh),yt())}function bi(){if(!v){yt(),A=!0,G.intro.active=!1,S.growth=S.targetGrowth=G.level;for(let u of O){u.cool.fill(0);for(let Z=0;Z<=u.segs;Z++)u.h[Z]=Q(u,Z);u.dirty=!0}X=!h,!P&&!h&&Wn()>=2.5&&(P=!0,Yt(Nr,"first",!1)),ci(),W=!0,h&&rn()}}function Bi(){if(!v){if(yt(),A=!0,h){bi();return}if(G.level===0){G.intro.active=!1,G.intro.t=0,S.targetGrowth=0,X=!0,W=!0;return}P=G.level===3,G.intro.active=!0,G.intro.t=0,S.growth=.05,S.targetGrowth=.1,S.waveTimer=0,S.waveAngle=0,X=!0,W=!0}}function y(){if(!v)try{Ne()}catch{i("layout error")}}function I(u,Z,Y){let Me=Z.getBoundingClientRect(),Ie=parseFloat(getComputedStyle(Z,"::after").left);u.rect.tail=Me.left-Y.left-u.rect.x+Ie;let Ge=0;for(let we=0;we<=u.segs;we++)Ge=Math.max(Ge,Q(u,we));let Re=parseFloat(getComputedStyle(u.el).borderTopWidth);t.style.setProperty("--snow-gap",Ge+8+Re+"px"),t.style.setProperty("--snow-entry","0px");let xt=Z.getBoundingClientRect(),We=xt.left-Y.left-1,Tt=xt.right-Y.left+1,je=xt.top-Y.top-1,Vt=xt.bottom-Y.top+7;pe.push({left:We,right:Tt,top:je,bottom:Vt}),q(We,je,Tt,Vt)}function q(u,Z,Y,Me){let Ie=(xt,We)=>xt+"px "+We+"px",Ge=Ie(u,Z),Re=[Ge,Ie(Y,Z),Ie(Y,Me),Ie(u,Me),Ge];t.style.setProperty("--snow-clip","polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, "+Re.join(", ")+")")}function z(){if(v||G.showFlakes)return;t.style.removeProperty?.("--snow-clip");let u=t.getBoundingClientRect(),Z=t.querySelector?.('.site-hud-panel, .site-live-app-stage[data-hidden="false"] .site-live-app-phone');if(Z!==wi&&(ki?.disconnect(),wi=Z,Z&&ki?.observe(Z)),!Z)return;let Y=Z.getBoundingClientRect();!Y.width||!Y.height||q(Y.left-u.left-1,Y.top-u.top-13,Y.right-u.left+1,Y.bottom-u.top-kv)}function k(){for(let u of["--snow-gap","--snow-entry","--snow-clip"])t.style.removeProperty?.(u)}function Ne(){X=!1;let u=t.getBoundingClientRect();if($=u.left,ce=u.top,G.W=u.width,G.H=u.height,n){let je=n.getBoundingClientRect();G.dockRect={x:je.left-u.left,y:je.top-u.top,w:je.width,h:je.height}}let Z=r?r()||[]:[],Y=new Map;for(let je of O)Y.set(je.el,je);let Me=new Set,Ie=[];pe.length=0;let Ge=t.querySelector?.(".site-view--home"),Re=Ge&&getComputedStyle(Ge).transform,xt=Re&&Re!=="none"?new DOMMatrixReadOnly(Re).m42:0,We=(je,Vt=0)=>!je.width||!je.height?1/0:(pe.push({left:je.left-u.left,right:je.right-u.left,top:je.top-u.top-Vt,bottom:je.bottom-u.top-Vt}),je.top-u.top-Vt);for(let je of t.querySelectorAll?.(l_)??[])We(je.getBoundingClientRect(),Ge?.contains(je)?xt:0);let Tt=t.querySelector?.(".site-dock-pill-bubble");(!Tt||!G.level)&&k(),G.showFlakes||z();for(let je of Z){if(!je||!je.el||Me.has(je.el)||!je.el.isConnected)continue;let Vt=je.el,we=je.kind,me=Vt.getBoundingClientRect();if(me.width<=0||me.height<=0||Vt.hidden)continue;let et=getComputedStyle(Vt);if(et.display==="none"||et.visibility==="hidden"||et.visibility==="collapse"||parseFloat(et.opacity)===0)continue;Me.add(Vt);let Rt=parseFloat(et.borderTopLeftRadius)||0,pt=Ge?.contains(Vt)?xt:0,At=1/0;for(let Kt of Vt.childNodes??[])if(Kt!==Tt){if(Kt instanceof Element){if(!Kt.textContent.trim()&&!Kt.matches("svg, img")&&!Kt.querySelector("svg, img"))continue;At=Math.min(At,We(Kt.getBoundingClientRect(),pt))}else if(Kt.nodeType===Node.TEXT_NODE&&Kt.textContent.trim()){let En=document.createRange();En.selectNodeContents(Kt),At=Math.min(At,We(En.getBoundingClientRect(),pt))}}let bn=me.top-u.top-pt,fn=Vv(bn,At,!!Vt.closest?.(".site-topbar")),Ji={x:me.left-u.left,y:bn,w:me.width,h:me.height,r:Rt,kind:we,...fn};if(we==="logo"){let Kt=Vt.querySelector(".site-logo-img.is-visible");if(!Kt)continue;let En=Kt.getBoundingClientRect();if(!En.width||!En.height)continue;let br=Gv(En,Hv(Kt));Object.assign(Ji,br,{x:br.x-u.left,y:br.y-u.top,peak:Math.max(0,br.y-u.top-2),rim:!1})}let Fn=Y.get(Vt);if(Fn&&Fn.kind===we)Fn.rect=Ji,Fn.dirty=!0,Y.delete(Vt);else{let Kt=he++,En=we==="logo"?60:we==="circle"?24:44;Fn={el:Vt,idx:Kt,kind:we,segs:En,rect:Ji,h:new Float32Array(En+1),cool:new Float32Array(En+1),seed:Kt*7.31+1.7,dirty:!0,mesh:null},vn?.createCapMesh?.(Fn)}Fn.profile=Array.from({length:Fn.segs+1},(Kt,En)=>Ce(Ji,En/Fn.segs)),G.level&&Tt?.parentElement===Vt&&I(Fn,Tt,u);for(let Kt=0;Kt<=Fn.segs;Kt++){let En=Q(Fn,Kt);Fn.h[Kt]=h?En:Math.min(En,Fn.h[Kt]),(Fn.cool[Kt]>0||En-Fn.h[Kt]>.02)&&(X=!0)}Ie.push(Fn)}for(let je of Y.values())vn?.disposeCapMesh?.(je);O.length=0,O.push(...Ie),H=Pe(),U=li(u),Oi(),ci(),G.W>0&&G.H>0&&(vn?.resize?.(G.W,G.H),Vn?.resize(G.W,G.H)),C&&(h||!G.showFlakes)&&rn(),C&&!G.showFlakes&&Fe()&&!te&&!ht?Be(!0):yt()}function Ye(u,Z,Y){let Me=null,Ie=null,Ge=null,Re=null,xt=null,We=null,Tt=null,je=null,Vt=null,we=null,me=null,et=null,Rt=null,pt=null,At=null,bn=[];function fn(){let ee=new Set,ge=new Set,ye=new Set,ke=Xe=>{Xe&&!ee.has(Xe)&&(ee.add(Xe),Xe.dispose())},nt=Xe=>{Xe&&!ye.has(Xe)&&(ye.add(Xe),Xe.dispose())},rt=Xe=>{if(!(!Xe||ge.has(Xe))){ge.add(Xe);for(let Mt of["map","bumpMap","normalMap","roughnessMap","metalnessMap","emissiveMap","alphaMap","envMap"])Xe[Mt]&&nt(Xe[Mt]);Xe.dispose()}};Ge?.dispose(),nt(Ie?.environment),Ie&&Ie.traverse(Xe=>{Xe.geometry&&ke(Xe.geometry),Array.isArray(Xe.material)?Xe.material.forEach(rt):Xe.material&&rt(Xe.material)});for(let Xe of[je,Vt,we,me,et,Rt,pt,At,...bn])rt(Xe);for(let Xe of[xt,We,Tt])nt(Xe);Ie&&(Ie.environment=null),Re?.shadow?.map&&(Re.shadow.map.dispose(),Re.shadow.map=null),Re?.shadow?.mapPass&&(Re.shadow.mapPass.dispose(),Re.shadow.mapPass=null),Ie&&Ie.clear(),Me&&(Me.dispose(),Me=null)}try{let Mt=function(L){let j=(L.segs+1)*Xe,ue=new u.BufferGeometry;ue.setAttribute("position",new u.BufferAttribute(new Float32Array(j*3),3)),ue.setAttribute("color",new u.BufferAttribute(new Float32Array(j*4),4));let ie=[];for(let le=0;le<L.segs;le++)for(let de=0;de<Xe-1;de++){let be=le*Xe+de;ie.push(be,be+Xe,be+1,be+1,be+Xe,be+Xe+1)}ue.setIndex(ie),L.mesh=new u.Mesh(ue,Vt),L.mesh.frustumCulled=!1,Ie.add(L.mesh),L.dirty=!0},vt=function(L){L.mesh&&(Ie.remove(L.mesh),L.mesh.geometry.dispose(),L.mesh=null)},rr=function(L){let{x:j,y:ue}=L.rect,ie=G.theme==="light",{position:le,color:de}=L.mesh.geometry.attributes,be=L===F;L.mesh.position.z=be?74:8,L.mesh.renderOrder=be?1:0,se(L);for(let st=0;st<=L.segs;st++){let{dx:Ot,top:Pt,bottom:Oe}=L.sections[st],It=Oe-Pt,mt=ie?Math.min(1,It/4):0,Lt=Math.min(.75,It/4),Bt=(In,Rn,wn,Jn=1)=>{let di=st*Xe+In;le.setXYZ(di,j+Ot,-ue-Rn,0),de.setXYZW(di,wn.r,wn.g,wn.b,Jn)};Bt(0,Oe+4*mt,ti,0),Bt(1,Oe+1.5*mt,ti,.07*mt),Bt(2,Oe,ti,.18*mt),Bt(3,Oe,ie?si:Yn),Bt(4,Oe-Lt,ie?si:Yn),Bt(5,Oe-It*(ie?.34:.75),Jt),Bt(6,Pt+Lt,Jt),Bt(7,Pt,ie&&!be?si:Jt)}L.mesh.visible=L.height>=.12,le.needsUpdate=de.needsUpdate=!0},On=function(L,j,ue,ie,le){let de=Math.floor(le*.5)*(ie+1),be=[0,0,0],st=Oe=>[j[Oe*3],j[Oe*3+1],j[Oe*3+2]];for(let Oe=0;Oe<ie;Oe++)st(de+Oe).forEach((It,mt)=>be[mt]+=It/ie);L.computeVertexNormals();let Ot=L.attributes.normal,Pt=0;for(let Oe=1;Oe<ie;Oe++){let It=st(de+Oe);Pt+=Ot.getX(de+Oe)*(It[0]-be[0])+Ot.getY(de+Oe)*(It[1]-be[1])+Ot.getZ(de+Oe)*(It[2]-be[2])}if(Pt<0){for(let Oe=0;Oe<ue.length;Oe+=3){let It=ue[Oe];ue[Oe]=ue[Oe+1],ue[Oe+1]=It}L.setIndex(ue)}},ni=function(L,j,ue){let ie=L.attributes.position,le=L.attributes.normal;for(let de=0;de<=ue;de++){let be=de*(j+1),st=be+j;if(Math.abs(ie.getX(be)-ie.getX(st))+Math.abs(ie.getY(be)-ie.getY(st))+Math.abs(ie.getZ(be)-ie.getZ(st))>.001)return;let Ot=le.getX(be)+le.getX(st),Pt=le.getY(be)+le.getY(st),Oe=le.getZ(be)+le.getZ(st),It=Math.hypot(Ot,Pt,Oe)||1;le.setXYZ(be,Ot/It,Pt/It,Oe/It),le.setXYZ(st,Ot/It,Pt/It,Oe/It)}},hh=function(L){if(Math.abs(L-uh)<.0015)return;uh=L;let j=Qt(L,1,3)-1,ue=Math.min(1,Math.floor(j)),ie=qt(0,1,j-ue),le=pn[ue],de=pn[ue+1],be=Ur[ue],st=Ur[ue+1];rs.hdY=Je(be.hd[0],st.hd[0],ie),rs.hdR=Je(be.hd[1],st.hd[1],ie),rs.neck=Je(be.neck,st.neck,ie);let Ot=pr.attributes.position,Pt=pr.attributes.color;for(let Oe=0;Oe<=sr;Oe++){let It=Je(le[Oe].y,de[Oe].y,ie),mt=Je(le[Oe].r,de[Oe].r,ie),Lt=Gn(Math.pow(Je(le[Oe].ao,de[Oe].ao,ie),1.1));is[Oe].y=It,is[Oe].r=mt;for(let Bt=0;Bt<=wr;Bt++){let In=Oe*(wr+1)+Bt,Rn=Bt/wr*Math.PI*2,wn=mt+gi[In===Oe*(wr+1)+wr?Oe*(wr+1):In];Ot.setXYZ(In,Math.sin(Rn)*wn,It,Math.cos(Rn)*wn),Pt.setXYZ(In,...Lt)}}Ot.needsUpdate=Pt.needsUpdate=!0,pr.computeVertexNormals(),ni(pr,wr,sr),pr.attributes.normal.needsUpdate=!0,pr.computeBoundingSphere()},qs=function(L){let j=is[sr].y,ue=Qt(L/j,0,1)*sr,ie=Math.min(sr-1,Math.floor(ue));return Je(is[ie].r,is[ie+1].r,ue-ie)},Sh=function(L,j,ue,ie){let le=[],de=[],be=[],st=[],Ot=(mt,Lt,Bt,In)=>{let Rn=le.length/3;for(let wn=0;wn<=Lt;wn++)for(let Jn=0;Jn<=mt;Jn++){let di=Bt(Jn/mt,wn/Lt);if(le.push(di[0],di[1],di[2]),de.push(di[1]/L+.5,di[0]*1),be.push(...In(di)),Jn<mt&&wn<Lt){let Ei=Rn+wn*(mt+1)+Jn;st.push(Ei,Ei+mt+1,Ei+1,Ei+1,Ei+mt+1,Ei+mt+2)}}};Ot(24,40,(mt,Lt)=>{let Bt=mt*Math.PI*2,In=Math.cos(Bt),Rn=Math.sin(Bt),wn=Math.sign(In)*Math.pow(Math.abs(In),.55)*L*.5,Jn=Math.sign(Rn)*Math.pow(Math.abs(Rn),.75)*j*.5,di=qt(1,.965,Lt);return[Lt,wn,Jn*Je(.35,1,di)]},()=>Mh);let Pt=9;for(let mt=0;mt<Pt;mt++){let Lt=Je(-.44,.44,mt/(Pt-1))*L,Bt=.86+.28*Ra(mt*3.7+L);Ot(8,7,(In,Rn)=>{let wn=In*Math.PI*2,Jn=.7*Math.sqrt(Math.max(0,1-Math.pow(Math.max(0,Rn-.72)/.28,2)))*(.8+.35*Rn);return[.985+1*Rn*Bt,Lt+Math.cos(wn)*Jn+(Ra(mt+9)-.5)*Rn*1.1,Math.sin(wn)*Jn]},()=>Mh)}let Oe=new u.BufferGeometry;Oe.setAttribute("position",new u.Float32BufferAttribute(le.slice(),3)),Oe.setAttribute("uv",new u.Float32BufferAttribute(de,2)),Oe.setAttribute("color",new u.Float32BufferAttribute(be,3)),Oe.setIndex(st),Oe.setAttribute("normal",new u.BufferAttribute(new Float32Array(le.length),3));let It=Ki(new u.Mesh(Oe,ie));return It.frustumCulled=!1,as.add(It),{mesh:It,geo:Oe,P:le,width:L,thick:j,fr:ue}},Th=function(L,j,ue,ie,le,de,be,st){let Ot=ie+L.fr;Ec=st;let Pt=$i.position.y-st,Oe=$i.position.x,It=$i.scale.x;for(let mt=0;mt<=Er;mt++){let Lt=mt/Er,Bt=le*qt(0,.3,Lt)+de*Lt*Lt;if(mt===0)os[0]=j,ls[0]=ue;else{let Ri=Ot/Er;os[mt]=os[mt-1]+Math.sin(Bt)*Ri,ls[mt]=ls[mt-1]-Math.cos(Bt)*Ri}let In=os[mt],Rn=ls[mt],wn=qs(st+Rn),Jn=Qt(Math.abs(Rn)/vh,0,1),di=gh+xh*Math.pow(1-Math.pow(Jn,2.4),.42),Ei=Math.sqrt(Math.max(9,wn*wn-In*In));Jn<1&&(Ei=Math.max(Ei,Math.sqrt(Math.max(9,di*di-In*In))+.1));let La=qt(12.5,9,Math.abs(In-Oe))*qt(9,5,Math.abs(Rn-Pt))*It;xi[mt]=Ei+L.thick*.5+be+La*2.2+Lt*Lt*Math.abs(de)*2}for(let mt=0;mt<24;mt++)for(let Lt=2;Lt<Er;Lt++)xi[Lt]=Math.max(xi[Lt],(xi[Lt-1]+xi[Lt+1])*.5-.03);for(let mt=0;mt<3;mt++)for(let Lt=2;Lt<Er;Lt++)xi[Lt]=Math.max(xi[Lt],xi[Lt]*.5+(xi[Lt-1]+xi[Lt+1])*.25);return xi[0]=xi[2]-5,xi[1]=xi[2]-.9,Ot},Rc=function(L,j,ue,ie,le){let de=Qt(L/j,0,.9999)*Er,be=Math.min(Er-1,Math.floor(de)),st=de-be,Ot=os[be+1]-os[be],Pt=ls[be+1]-ls[be],Oe=Math.hypot(Ot,Pt)||1,It=-Pt/Oe,mt=Ot/Oe,Lt=Je(os[be],os[be+1],st),Bt=Je(xi[be],xi[be+1],st),In=Qt(-Lt/Math.max(9,Bt),-.62,.62);le[0]=Lt+It*ue*.97-In*ie,le[1]=Je(ls[be],ls[be+1],st)+mt*ue,le[2]=Bt+In*ue-ue*ue*.018+ie;let Rn=qs(Ec+le[1]);le[2]=Math.max(le[2],Math.sqrt(Math.max(0,Rn*Rn-le[0]*le[0]))+.9+wh+ie);let wn=Math.hypot(le[0]-$i.position.x,Ec+le[1]-$i.position.y),Jn=qt(7.5,4.2,wn)*$i.scale.x;return Jn>0&&(le[2]=Math.max(le[2],Je(le[2],$i.position.z+2.3+wh+ie,Jn))),le},Ah=function(L,j,ue){let ie=L.geo.attributes.position.array,le=L.P;for(let de=0;de<le.length;de+=3){let be=le[de],st=be<=1?be*j:j+(be-1)*L.fr;Rc(st,ue,le[de+1],le[de+2],cs),ie[de]=cs[0],ie[de+1]=cs[1],ie[de+2]=cs[2]}L.geo.attributes.position.needsUpdate=!0,L.geo.computeVertexNormals()},Ph=function(L){yn.uLight.value=L,we.color.setHex(L?15986924:15133685),we.envMapIntensity=L?.34:.26,yn.uShade.value.setHex(L?12170156:8362704),yn.uShadeAmt.value=.2,yn.uRimAmt.value=L?.16:1.5,yn.uCoolAmt.value=L?0:.3;for(let j of bn)j.color.setHex(L?7303285:8816525)},Ih=function(){let L=G.theme==="light";je.color.setHex(L?16777215:16185596),je.emissive.setHex(L?15330286:4544120),je.emissiveIntensity=L?1:.07,To.visible=L,Ph(L),Pa.material.color.setHex(L?6708308:2107708),Fc.needsUpdate=!0,At.opacity=L?.98:.85,ge.color.setHex(L?16777215:16054271),ge.groundColor.setHex(L?14276307:8096168),rt.color.setHex(L?16775925:12768757),rt.intensity=L?.65:.57;for(let j of O)j.dirty=!0},Lh=function(L,j){let ue=T(L);Me.setPixelRatio(ue),Me.setSize(L,j,!1);let ie=L<520;ie!==ke&&(ke=ie,nt(ie)),ee.left=0,ee.right=L,ee.top=0,ee.bottom=-j,ee.updateProjectionMatrix()},Nh=function(){for(let le of O)le.dirty&&le.mesh&&rr(le);let L=Wn();if(Zn.visible=L>.02&&x>0,Dh!==x){Dh=x,Zn.scale.setScalar(Je(.8,1,x)),Re.shadow.intensity=.72*x;for(let[le,de]of Uc){let be=de.transparent||x<1;le.transparent!==be&&(le.transparent=be,le.needsUpdate=!0),le.opacity=de.opacity*x}W=!0}if(Zn.visible){yn.uTime.value=G.el,hh(L);let le=qt(0,.9,L),de=S.scale*Je(.16,1,le),be=Je(.7,1,le),st=Je(1.25,1,le),Ot=1-Qt(S.squash,-.18,.22);Zn.position.set(S.x+S.recoilX,S.y,18);let Pt=.66*Math.tanh(S.angle/.66);Ai.position.y=(-.6+Je(13,19,qt(1,3,L))*(1-Math.cos(Pt)))*de,Ai.scale.set(de*st*(1+(1-Ot)*.5),de*be*Ot,de),Ai.rotation.set(.09,-.1+Math.sin(G.el*.8)*.035,Pt);let Oe=An(L,de*Zn.scale.x);Pa.scale.set(Oe.width*de,Oe.height*de,1),Pa.position.set(0,Oe.y*de,b?60:-40),Re.target.position.set(S.x,S.y+45*S.scale,18),Re.position.copy(Re.target.position).add(ye);let It=rs.hdR/ss;Ar.position.set(-S.angVel*.12,rs.hdY+Math.sin(G.el*1.6)*.18,0),Ar.scale.setScalar(It),Ar.rotation.set(S.headPitch-.02,S.headYaw,S.headRoll);let mt=S.blink,Lt=Je(1.16,1,qt(1,3,L));for(let Ri of fh){let hs=Ri.side,Ks=hs*6.9+S.eyeX,Co=-.3-S.eyeY;Ri.group.position.set(Ks,Co,Mo(Ks,Co)-.3),Ri.group.rotation.set(.02+S.eyeY/ss,hs*.42+S.eyeX/ss,0),Ri.group.scale.set(Lt,Math.max(.08,mt)*Lt,1);let Cs=-.72-hs*.25+S.glintX,Br=.95-S.glintY,$s=Math.hypot(Cs/1.72,Br/1.8);$s>1&&(Cs/=$s,Br/=$s),Ri.g1.position.set(Cs,Br,Math.sqrt(Math.max(.2,1-(Cs/2.4)**2-(Br/2.5)**2))*1.38);let ar=.8-hs*.25+S.glintX*.8,Po=-.95-S.glintY*.8,Oc=Math.hypot(ar/1.92,Po/2.02);Oc>1&&(ar/=Oc,Po/=Oc),Ri.g2.position.set(ar,Po,Math.sqrt(Math.max(.2,1-(ar/2.4)**2-(Po/2.5)**2))*1.38)}Ys.scale.setScalar(Je(.6,.78,qt(1,2,L))*Je(1,1.18,qt(2,3,L)));let Bt=qt(2,3,L),In=qt(1.2,1.9,L);$i.visible=In>.02;let Rn=Je(19.5,25.8,Bt),wn=Je(-1.6,-1.2,Bt),Jn=qs(Rn),di=Math.sqrt(Math.max(1,Jn*Jn-wn*wn));$i.scale.setScalar(Math.max(.001,In*Je(.86,1,Bt))),$i.position.set(wn,Rn,di-.1),$i.rotation.set(-Math.atan2(qs(Rn-1)-qs(Rn+1),2),wn/di,0);let Ei=qt(1.12,1.9,L);if(as.visible=Ei>.02,as.visible){let Ri=Je(.91,1,Bt);as.position.set(0,rs.neck,0),as.scale.set(Je(.78,1,Ei),Ei,Je(.78,1,Ei)),Ac.scale.set(Ri,Je(.84,1,Bt),Ri);let hs=Math.sin(G.el*2.1)*.03,Ks=Je(17.5,29.5,Bt),Co=Qt(-S.scarfVel*.14,-.7,.7),Cs=Th(bo,Je(8.6,10.4,Bt),Je(4.8,5.9,Bt),Ks,.1+S.scarfAngle*.8+hs,Co,.15,rs.neck);if(Ah(bo,Ks,Cs),Zs.visible=Bt>.25,Zs.visible){let Br=Ia.attributes.position.array,$s=qt(.25,.9,Bt);for(let ar=0;ar<Br.length;ar+=3)Rc(Ks*.83-bh[ar+1]*4*$s,Cs,bh[ar]*9.8*$s,bo.thick*.5+.35,cs),Br[ar]=cs[0],Br[ar+1]=cs[1],Br[ar+2]=cs[2];Ia.attributes.position.needsUpdate=!0,Ia.computeVertexNormals()}}let La=qt(2.1,2.95,L);Cc.visible=Pc.visible=La>.02;for(let[Ri,hs]of[[Cc,-1],[Pc,1]])Ri.position.set(hs*(Eh[0]-9*(1-La)),rs.neck+Eh[1],0),Ri.scale.setScalar(Je(.3,1,La));Cc.rotation.z=-S.leftLift,Pc.rotation.z=S.rightLift}let j=0;for(let le=0;le<Ea;le++){let de=ve[le];if(de.a>.01){let be=Math.min(1,de.a*2.2);Js.position.set(de.x,de.y,de.z+14),To.visible&&be>.3&&Dc.setXYZ(j++,de.x,de.y-1,de.z+8),Js.rotation.set(de.rx,de.ry,de.rz),Js.scale.set(de.sx*be,de.sy*be,de.sz*be)}else Js.scale.set(0,0,0);Js.updateMatrix(),wo.setMatrixAt(le,Js.matrix)}wo.instanceMatrix.needsUpdate=!0,Lc.setDrawRange(0,j),Dc.needsUpdate=j>0;let ue=h||!G.showFlakes?0:Math.round(_()*[0,.28,.62,1][G.level]);for(let le=0;le<ue;le++){let{x:de,y:be,diameter:st,alpha:Ot}=ne(Se[le]);Ro.setW(le,Ot),Eo.setX(le,st),Ao[le*3]=de,Ao[le*3+1]=-be,Ao[le*3+2]=52}let ie=ue;for(let le of _e)le.a<=.02||(Ro.setW(ie,Math.min(1,le.a)),Eo.setX(ie,le.size*De()),us.attributes.position.setXYZ(ie++,le.x,le.y,le.z+22));Ro.needsUpdate=Eo.needsUpdate=!0,us.setDrawRange(0,ie),us.attributes.position.needsUpdate=!0,Me.shadowMap.needsUpdate=W||Zn.visible&&(K>0||G.intro.active||!Fe()||(Wf++&1)===0),W=!1,Me.render(Ie,ee)};var Ji=Mt,Fn=vt,Kt=rr,En=On,br=ni,fr=hh,Hs=qs,mi=Sh,jr=Th,Ws=Rc,Es=Ah,es=Ph,ts=Ih,Rs=Lh,B=Nh;Me=new u.WebGLRenderer({canvas:Z,context:Y,alpha:!0,antialias:!0}),Me.debug.onShaderError=()=>{throw new Error("shader link failed")},Me.setPixelRatio(T(G.W||innerWidth)),Me.toneMapping=u.ACESFilmicToneMapping,Me.toneMappingExposure=1.06,Ie=new u.Scene;let ee=new u.OrthographicCamera(0,1,0,-1,-500,500);Ie.environment=u.createLightweightStudioCubeEnvMap();let ge=new u.HemisphereLight(16185855,7308980,.5);Re=new u.DirectionalLight(16774888,2.6);let ye=new u.Vector3(-330,330,250).multiplyScalar(.78);Re.position.copy(ye),Me.shadowMap.enabled=!0,Me.shadowMap.type=u.VSMShadowMap,Re.castShadow=!0;let ke=(G.W||innerWidth)<520,nt=L=>{Re.shadow.mapSize.setScalar(L?512:1024),Re.shadow.radius=L?4.5:9,Re.shadow.blurSamples=L?8:14,Re.shadow.map&&(Re.shadow.map.dispose(),Re.shadow.map=null),Re.shadow.mapPass&&(Re.shadow.mapPass.dispose(),Re.shadow.mapPass=null),W=!0};nt(ke),Re.shadow.bias=-6e-4,Re.shadow.normalBias=1.2,Re.shadow.intensity=.72,Object.assign(Re.shadow.camera,{left:-110,right:110,top:120,bottom:-120,near:120,far:720}),Ie.add(Re.target);let rt=new u.DirectionalLight(12768757,.85);rt.position.set(240,160,180),Ie.add(ge,Re,rt),xt=(()=>{let j=new Uint8Array(16384);for(let ie=0;ie<4096;ie++){let le=165+Math.random()*90;j.set([le,le,le,255],ie*4)}let ue=new u.DataTexture(j,64,64);return ue.wrapS=ue.wrapT=u.RepeatWrapping,ue.needsUpdate=!0,ue})(),je=new u.MeshPhysicalMaterial({color:16185596,roughness:.86,metalness:0,bumpMap:xt,bumpScale:.65,sheen:.45,sheenColor:new u.Color(16777215),sheenRoughness:.65,emissive:new u.Color(4873602),emissiveIntensity:.07}),Vt=new u.MeshBasicMaterial({vertexColors:!0,toneMapped:!1,transparent:!0,depthWrite:!1});let Xe=8,Jt=new u.Color(16777215),Yn=new u.Color(14476530),si=new u.Color(15330286),ti=new u.Color(6708308),Zn=new u.Group;Ie.add(Zn);let Ai=new u.Group;Zn.add(Ai);let Ur=[{lo:[13.4,17.8],hd:[36.6,18.6],neck:24.5},{lo:[16.4,21.6],hd:[48,20.2],neck:33},{lo:[19.4,25.8],hd:[60,21.6],neck:41.6}],ns=(L,j,ue)=>{let ie=Math.max(ue-Math.abs(L-j),0)/ue;return Math.min(L,j)-ie*ie*ue*.25},Or=(L,j,ue)=>{let ie=(le,de)=>Math.hypot(j,ue-le)-de;return ns(ie(L.lo[0],L.lo[1]),ie(L.hd[0],L.hd[1]-1.8),3.4)},sr=40,wr=64,pn=Ur.map(L=>{let j=L.neck+3.5,ue=[];for(let ie=0;ie<=sr;ie++){let le=j*ie/sr,de=0,be=40;for(let st=0;st<26;st++){let Ot=(de+be)/2;Or(L,Ot,le)<0?de=Ot:be=Ot}ue.push({y:le,r:(de+be)/2})}for(let ie of ue){let de=Or(L,ie.r+.05,ie.y)-Or(L,ie.r-.05,ie.y),be=Or(L,ie.r,ie.y+.05)-Or(L,ie.r,ie.y-.05),st=Math.hypot(de,be)||1;de/=st,be/=st;let Ot=0;for(let Pt of[3,7,12]){let Oe=ie.r+de*Pt,It=ie.y+be*Pt;Ot+=Qt(Math.min(Or(L,Oe,It),It+1.5)/Pt,0,1)/3}ie.ao=Ot}return ue}),_t=(L,j,ue)=>{let ie=Math.floor(L),le=Math.floor(j),de=Math.floor(ue),be=It=>It*It*(3-2*It),st=be(L-ie),Ot=be(j-le),Pt=be(ue-de),Oe=(It,mt,Lt)=>Ra(It*1.7+mt*57.3+Lt*113.9);return Je(Je(Je(Oe(ie,le,de),Oe(ie+1,le,de),st),Je(Oe(ie,le+1,de),Oe(ie+1,le+1,de),st),Ot),Je(Je(Oe(ie,le,de+1),Oe(ie+1,le,de+1),st),Je(Oe(ie,le+1,de+1),Oe(ie+1,le+1,de+1),st),Ot),Pt)-.5},yn={uShade:{value:new u.Color(9414351)},uShadeAmt:{value:.3},uRim:{value:new u.Color(16768164)},uRimAmt:{value:.8},uCool:{value:new u.Color(10468592)},uCoolAmt:{value:.25},uLight:{value:!1},uSpark:{value:1},uTime:{value:0}};we=((L=1)=>{let j=new u.MeshPhysicalMaterial({color:16251389,roughness:.78,metalness:0,vertexColors:!0,sheen:.5,sheenRoughness:.5,sheenColor:new u.Color(15266047),envMapIntensity:.55});return j.onBeforeCompile=ue=>{Object.assign(ue.uniforms,yn),ue.vertexShader=ue.vertexShader.replace("#include <common>",`#include <common>
varying vec3 vObj;`).replace("#include <begin_vertex>",`#include <begin_vertex>
vObj = position * `+L.toFixed(3)+";"),ue.fragmentShader=ue.fragmentShader.replace("#include <common>",`#include <common>
          varying vec3 vObj;
          uniform bool uLight; uniform vec3 uShade, uRim, uCool; uniform float uShadeAmt, uRimAmt, uCoolAmt, uSpark, uTime;
          float h31(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
          float vn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
            return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
                       mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
          float snowH(vec3 p){ return vn(p * .30) * 1.25 + vn(p * .85 + 7.) * .34 + vn(p * 2.3 + 19.) * .07; }`).replace("#include <normal_fragment_maps>",`#include <normal_fragment_maps>
          { float e = .25; float h0 = snowH(vObj);
            vec3 g = vec3(snowH(vObj + vec3(e,0,0)) - h0, snowH(vObj + vec3(0,e,0)) - h0, snowH(vObj + vec3(0,0,e)) - h0) / e;
            normal = normalize(normal - (normalMatrixF * g) * .42); }`).replace("#include <opaque_fragment>",`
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
          #include <opaque_fragment>`).replace("#include <tonemapping_fragment>",`if (uLight) {
            // Preserve the modelling and grain but keep the shaded side warm.
            float lightness = dot(gl_FragColor.rgb, vec3(.3, .59, .11));
            vec3 mid = vec3(.896, .880, .855);
            gl_FragColor.rgb = mix(uShade, mid, smoothstep(.06, .62, lightness));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.), smoothstep(.62, 1.25, lightness));
          } else {
            #include <tonemapping_fragment>
          }`).replace("varying vec3 vObj;",`#define IS_ORTHO_SNOW
uniform mat3 normalMatrix;
#define normalMatrixF normalMatrix
varying vec3 vObj;`)},j})(),me=new u.MeshPhysicalMaterial({color:15318889,metalness:1,roughness:.34,clearcoat:.35,clearcoatRoughness:.25,envMapIntensity:2.9});let Tr=(()=>{let L=document.createElement("canvas");L.width=L.height=128;let j=L.getContext("2d");j.fillStyle="#4a4a4a",j.fillRect(0,0,128,128);for(let ue=0;ue<2;ue++)for(let ie=-1;ie<5;ie++)for(let le=-1;le<=1;le+=2){let de=32+ue*64+le*14,be=ie*32+16;j.save(),j.translate(de,be),j.rotate(le*-.5);let st=j.createRadialGradient(-3,-4,1,0,0,22);st.addColorStop(0,"#ffffff"),st.addColorStop(.6,"#cfcfcf"),st.addColorStop(1,"#6a6a6a"),j.fillStyle=st,j.beginPath(),j.ellipse(0,0,11,21,0,0,6.29),j.fill(),j.restore()}return L})(),Ca=(L,j,ue)=>{let ie=new u.CanvasTexture(Tr);return ie.wrapS=ie.wrapT=u.RepeatWrapping,ie.repeat.set(L,j),ie.anisotropy=4,ue&&(ie.colorSpace=u.SRGBColorSpace),ie},yo=(L,j)=>new u.MeshPhysicalMaterial({color:6711148,map:Ca(L,j,!0),bumpMap:Ca(L,j),bumpScale:2.2,vertexColors:!0,roughness:.95,sheen:1,sheenRoughness:.45,sheenColor:new u.Color(9408662),envMapIntensity:.6}),Vi=(L,j)=>{let ue=yo(L,j);return bn.push(ue),ue},Ki=(L,j=!0)=>(L.castShadow=!0,L.receiveShadow=j,L),Un=(L,j,ue,ie,le)=>{let de=[],be=[],st=[],Ot=[];for(let Oe=0;Oe<=j;Oe++)for(let It=0;It<=L;It++){let mt=It/L,Lt=Oe/j;if(de.push(...ue(mt,Lt)),be.push(mt,Lt),st.push(...ie?ie(mt,Lt):[1,1,1]),It<L&&Oe<j){let Bt=Oe*(L+1)+It;Ot.push(Bt,Bt+1,Bt+L+1,Bt+1,Bt+L+2,Bt+L+1)}}let Pt=new u.BufferGeometry;return Pt.setAttribute("position",new u.Float32BufferAttribute(de,3)),Pt.setAttribute("uv",new u.Float32BufferAttribute(be,2)),Pt.setAttribute("color",new u.Float32BufferAttribute(st,3)),Pt.setIndex(Ot),le||On(Pt,de,Ot,L,j),Pt.computeVertexNormals(),ni(Pt,L,j),Pt},Gn=L=>[Je(.52,1,L),Je(.59,1,L),Je(.76,1,L)],gi=[],pr=Un(wr,sr,(L,j)=>{let ue=L*Math.PI*2;return gi.push(_t(Math.cos(ue)*1.2+9,j*3,Math.sin(ue)*1.2+5)*1.5),[Math.sin(ue),j,Math.cos(ue)]}),Xs=Ki(new u.Mesh(pr,we));Ai.add(Xs);let is=Array.from({length:sr+1},()=>({y:0,r:0})),rs={hdY:0,hdR:0,neck:0},uh=-1;We=(()=>{let L=document.createElement("canvas");L.width=L.height=64;let j=L.getContext("2d"),ue=j.createRadialGradient(32,32,2,32,32,32);return ue.addColorStop(0,"rgba(255,255,255,1)"),ue.addColorStop(.5,"rgba(255,255,255,.5)"),ue.addColorStop(1,"rgba(255,255,255,0)"),j.fillStyle=ue,j.fillRect(0,0,64,64),new u.CanvasTexture(L)})();let Pa=new u.Mesh(new u.PlaneGeometry(1,1),new u.MeshBasicMaterial({map:We,color:2699587,toneMapped:!1,transparent:!0,opacity:.12,depthWrite:!1}));Pa.renderOrder=2,Zn.add(Pa);let Ar=new u.Group;Ai.add(Ar);let ss=15,dh=1.03,wc=.975,Mo=(L,j)=>Math.sqrt(Math.max(0,1-(L/(ss*dh))**2-(j/(ss*wc))**2))*ss,Gf=Un(60,38,(L,j)=>{let ue=L*Math.PI*2,ie=(j-.5)*Math.PI,le=Math.cos(ie),de=Math.sin(ue)*le,be=Math.sin(ie),st=Math.cos(ue)*le,Ot=qt(.45,.9,st),Pt=ss+_t(de*1.6+5,be*1.6+3,st*1.6+9)*.95*(1-Ot);return[de*Pt*dh,be*Pt*wc,st*Pt]},(L,j)=>Gn(qt(.06,.34,j)));Ar.add(Ki(new u.Mesh(Gf,we))),et=new u.MeshPhysicalMaterial({color:723984,roughness:.12,clearcoat:1,clearcoatRoughness:.02,envMapIntensity:1.3}),Rt=new u.MeshBasicMaterial({color:16777215,toneMapped:!1});let fh=[];for(let L=-1;L<=1;L+=2){let j=L*6.9,ue=-.3,ie=new u.Group;ie.position.set(j,ue,Mo(j,ue)-.3),ie.rotation.set(.02,L*.42,0);let le=new u.Mesh(new u.SphereGeometry(1,28,20),et);le.scale.set(2.4,2.5,1.5),ie.add(le);let de=new u.Mesh(new u.SphereGeometry(.66,14,10),Rt);de.position.set(-.72-L*.25,.95,1.22),de.scale.z=.5;let be=new u.Mesh(new u.SphereGeometry(.34,10,8),Rt);be.position.set(.8-L*.25,-.95,1.22),be.scale.z=.5,ie.add(de,be),Ar.add(ie),fh.push({group:ie,side:L,g1:de,g2:be})}let Tc=Array.from({length:9},(L,j)=>{let ue=Je(-1.75,1.75,j/8),ie=-4.75+.8*(ue/1.75)**2;return new u.Vector3(ue,ie,Mo(ue,ie)+.1)});Ar.add(new u.Mesh(new u.TubeGeometry(new u.CatmullRomCurve3(Tc),24,.3,10,!1),et));for(let L of[Tc[0],Tc[8]]){let j=new u.Mesh(new u.SphereGeometry(.3,10,8),et);j.position.copy(L),Ar.add(j)}pt=new u.MeshBasicMaterial({map:We,color:15242606,transparent:!0,opacity:.2,depthWrite:!1});for(let L=-1;L<=1;L+=2){let j=L*9.6,ue=-4.4,ie=new u.Mesh(new u.PlaneGeometry(6.2,4.4),pt);ie.position.set(j,ue,Mo(j,ue)+.9),ie.rotation.y=L*.62,ie.rotation.x=.28,Ar.add(ie)}let Ys=new u.Group;Ys.position.set(0,ss*wc-.6,0),Ar.add(Ys);let So=[new u.Vector3(0,-1,0),new u.Vector3(0,1.5,0),new u.Vector3(0,3.6,0)];for(let L=0;L<=12;L++){let j=Je(-1.25,3.35,L/12);So.push(new u.Vector3(Math.cos(j)*3.9,8.6+Math.sin(j)*3.9,0))}let Hf=new u.CatmullRomCurve3(So,!1,"centripetal");Ys.add(Ki(new u.Mesh(new u.TubeGeometry(Hf,72,.98,16,!1),me)));let ph=new u.Mesh(new u.SphereGeometry(1.35,18,14),me);ph.position.copy(So[So.length-1]),Ys.add(ph);let mh=Ki(new u.Mesh(new u.CylinderGeometry(1.7,2.1,1.7,28),me));mh.position.y=.7,Ys.add(mh);let $i=Ki(new u.Mesh(new u.LatheGeometry([[3.5,-1.4],[3.5,.5],[3.3,.95],[2.7,1.3],[1.5,1.6],[0,1.7]].map(L=>new u.Vector2(L[0],L[1])),40),me));$i.geometry.rotateX(Math.PI/2),Ai.add($i);let as=new u.Group;Ai.add(as);let gh=16.6,xh=4.7,vh=6.7,_h=(L,j)=>Math.sign(L)*Math.pow(Math.abs(L),j),yh=Un(112,30,(L,j)=>{let ue=L*Math.PI*2,ie=j*Math.PI*2,le=Math.cos(ie),de=Math.sin(ie),be=_t(Math.cos(ue)*1.7+2.1,3,Math.sin(ue)*1.7),st=Math.max(0,le),Ot=(Math.exp(-Math.pow((de-.28-be*.35)/.13,2))+Math.exp(-Math.pow((de+.36+be*.4)/.13,2)))*.85*st,Pt=gh+_h(le,.72)*xh-Ot+be*.7;return[Math.sin(ue)*Pt,_h(de,.8)*vh*(1+be*.1)+Math.sin(ue+2.4)*.5+be*.6,Math.cos(ue)*Pt]},(L,j)=>{let ue=Math.cos(j*Math.PI*2),ie=Math.sin(j*Math.PI*2),le=Je(.5,1,qt(-.6,.4,ue))*Je(.72,1,qt(-1,-.35,ie));return[le,le,le]},!0);{let L=yh.attributes.uv;for(let j=0;j<L.count;j++)L.setXY(j,L.getY(j),L.getX(j))}let Ac=Ki(new u.Mesh(yh,Vi(6,15)));as.add(Ac);let Mh=[1,1,1],bo=Sh(13.2,3.1,6.2,Vi(2.5,5.2));Tt=(()=>{let L=document.createElement("canvas");L.width=512,L.height=208;let j=L.getContext("2d");j.fillStyle="#f6f3ec",j.fillRect(0,0,512,208),j.fillStyle="rgba(120,110,90,.10)";for(let ie=0;ie<208;ie+=6)j.fillRect(0,ie,512,2);j.strokeStyle="#b98f3e",j.lineWidth=7,j.setLineDash([20,12]),j.strokeRect(15,15,482,178),j.setLineDash([]),j.fillStyle="#15161a",j.textAlign="center",j.textBaseline="middle",j.font='800 118px "Helvetica Neue",Arial,"Segoe UI",sans-serif',j.fillText("iNVTRY",256,110,440);let ue=new u.CanvasTexture(L);return ue.colorSpace=u.SRGBColorSpace,ue.anisotropy=8,ue})();let Ia=new u.PlaneGeometry(1,1,10,4),bh=Ia.attributes.position.array.slice(),Zs=new u.Mesh(Ia,new u.MeshStandardMaterial({map:Tt,roughness:.7,envMapIntensity:.5,side:u.DoubleSide}));Zs.receiveShadow=!0,Zs.frustumCulled=!1,as.add(Zs);let Er=24,xi=new Float32Array(Er+1),os=new Float32Array(Er+1),ls=new Float32Array(Er+1),Ec=0,wh=bo.thick*.5,cs=[0,0,0],Eh=[15.5,-4.6],Rh=L=>{let j=new u.Group,ue=new u.CatmullRomCurve3([[-3,1],[3,.4],[9,-1.8],[14.2,-6],[17.6,-11.6]].map(be=>new u.Vector3(L*be[0],be[1],0)),!1,"centripetal");j.add(Ki(new u.Mesh(new u.TubeGeometry(ue,30,1.12,12,!1),me)));let ie=Ki(new u.Mesh(new u.CapsuleGeometry(1.72,3,8,18),me)),le=ue.getPoint(1),de=ue.getTangent(1);return ie.position.copy(le).addScaledVector(de,.8),ie.quaternion.setFromUnitVectors(new u.Vector3(0,1,0),de),j.add(ie),Ai.add(j),j},Cc=Rh(-1),Pc=Rh(1),Ic=new u.IcosahedronGeometry(1,0);{let L=Ic.attributes.position;for(let j=0;j<L.count;j++){let ue=L.getX(j),ie=L.getY(j),le=L.getZ(j),de=.78+.44*Ra(ue*13.1+ie*29.7+le*47.3);L.setXYZ(j,ue*de,ie*de,le*de)}Ic.computeVertexNormals()}let wo=new u.InstancedMesh(Ic,je,Ea);wo.frustumCulled=!1,Ie.add(wo);let Js=new u.Object3D;je.onBeforeCompile=L=>{L.uniforms.uLight=yn.uLight,L.fragmentShader=`uniform bool uLight;
`+L.fragmentShader.replace("#include <tonemapping_fragment>",`if (uLight) {
          gl_FragColor.rgb = mix(diffuse, emissive, smoothstep(.3, 1., -normal.y));
        } else {
          #include <tonemapping_fragment>
        }`)};let Lc=new u.BufferGeometry,Dc=new u.BufferAttribute(new Float32Array(Ea*3),3);Lc.setAttribute("position",Dc);let To=new u.Points(Lc,new u.PointsMaterial({map:We,color:6708308,size:13,sizeAttenuation:!1,transparent:!0,opacity:.18,toneMapped:!1,depthWrite:!1}));To.frustumCulled=!1,Ie.add(To);let Nc=th+Mc,us=new u.BufferGeometry,Ao=new Float32Array(Nc*3);us.setAttribute("position",new u.BufferAttribute(Ao,3));let Eo=new u.BufferAttribute(new Float32Array(Nc),1),Ro=new u.BufferAttribute(new Float32Array(Nc*4).fill(1),4);us.setAttribute("diameter",Eo),us.setAttribute("color",Ro);let Fc=new u.CanvasTexture(oe);Fc.colorSpace=u.SRGBColorSpace,At=new u.PointsMaterial({map:Fc,size:1,vertexColors:!0,sizeAttenuation:!1,transparent:!0,toneMapped:!1,depthWrite:!1}),At.onBeforeCompile=L=>{L.vertexShader=`attribute float diameter;
`+L.vertexShader.replace("gl_PointSize = size;","gl_PointSize = size * diameter;")};let Ch=new u.Points(us,At);Ch.frustumCulled=!1,Ie.add(Ch);let Uc=new Map;Zn.traverse(({material:L})=>{L&&Uc.set(L,{opacity:L.opacity,transparent:L.transparent})});let Dh=1,Wf=0;return Me.shadowMap.autoUpdate=!1,Ge=u.snowWarmup(Me,Ie,ee,Uc,new u.Mesh(us,Vt),Ac.material,Zs),{isWebGL:!0,compile:Ge.compile,resize:Lh,applyTheme:Ih,render:Nh,createCapMesh:Mt,disposeCapMesh:vt,dispose:fn,info:()=>Me?{triangles:Me.info.render.triangles,calls:Me.info.render.calls}:{triangles:0,calls:0}}}catch(ee){throw fn(),ee}}function Ee(){let u=e.getContext("2d");if(!u)return null;let Z=T(G.W||innerWidth),Y={x:0,y:0,z:0,scaleX:1,scaleY:1},Me={x:0,y:0,z:0,scaleX:1,scaleY:1},Ie={x:0,y:0,z:0,scaleX:1,scaleY:1},Ge={x:0,y:0,z:0,scaleX:1,scaleY:1},Re=(we,me,et,Rt,pt)=>{typeof u.roundRect=="function"?u.roundRect(we,me,et,Rt,pt):u.rect(we,me,et,Rt)};function xt(we,me){Z=T(we),e.width=Math.max(1,Math.round(we*Z)),e.height=Math.max(1,Math.round(me*Z))}function We(){u.shadowColor="rgba(102,92,84,.18)",u.shadowBlur=3*Z,u.shadowOffsetY=Z}function Tt(we,me,et){let Rt=u.createLinearGradient(0,we,0,me);return Rt.addColorStop(0,"#fff"),et&&Rt.addColorStop(.66,"#fff"),Rt.addColorStop(1,et?"#e9ebee":"#dce4f2"),Rt}function je(we,me){let{x:et,y:Rt}=we.rect;if(we.dirty&&se(we),we.height<.12)return;u.save(),u.beginPath();let pt=0;for(let At=0;At<=we.segs;At++){let{dx:bn,top:fn}=we.sections[At];At?u.lineTo(et+bn,Rt+fn):u.moveTo(et+bn,Rt+fn)}for(let At=we.segs;At>=0;At--){let{dx:bn,bottom:fn}=we.sections[At];u.lineTo(et+bn,Rt+fn),pt=Math.max(pt,fn)}u.closePath(),me&&We(),u.fillStyle=Tt(Rt-we.height,Rt+pt,me),u.fill(),me&&we!==F&&(u.shadowColor="transparent",u.strokeStyle="rgba(102,92,84,.09)",u.lineWidth=.75,u.lineJoin="round",u.stroke()),u.restore()}function Vt(){u.setTransform(Z,0,0,Z,0,0),u.clearRect(0,0,G.W,G.H);let we=G.theme==="light",me=Wn(),et=S.scale*Je(.8,1,x)*Je(.16,1,qt(0,.9,me));if(me>.05&&x>0){let pt=qt(1,2,me),At=qt(2,3,me),bn=(ee,ge,ye)=>Je(Je(ee,ge,pt),ye,At),fn=bn(12.8,15.8,18.8),Ji=bn(17.8,21.6,25.8),Fn=bn(36,47.4,59.4),Kt=bn(18.6,20.2,21.6),En=bn(24,32.4,41),br=(ee,ge,ye)=>{let ke=u.createRadialGradient(ee-ye*.4,ge-ye*.5,ye*.1,ee,ge,ye*1.15);return ke.addColorStop(0,"#ffffff"),ke.addColorStop(.55,we?"#f3f1ee":"#edf2fa"),ke.addColorStop(1,we?"#d9d6d3":"#b8c7e2"),ke},fr=(ee,ge,ye,ke)=>{u.fillStyle=ke||br(ee,ge,ye),u.beginPath(),u.arc(ee,ge,ye,0,6.29),u.fill()},Hs=we?"#4a4b50":"#5d5e64",mi=we?"#38393d":"#47484d",jr="#cfa34e";u.save(),u.globalAlpha=x,u.translate(S.x+S.recoilX,-S.y),u.scale(et,et),u.save(),u.beginPath(),u.rect(-60,-120,120,120),u.clip(),u.rotate(-.66*Math.tanh(S.angle/.66));let Ws=qt(2.1,2.95,me);if(Ws>.05)for(let ee=-1;ee<=1;ee+=2){let ge=ee<0?S.leftLift:S.rightLift;u.save(),u.translate(ee*15.5,-En+4.6),u.scale(Ws,Ws),u.rotate(-ee*ge),u.strokeStyle=jr,u.lineCap="round",u.lineWidth=2.2,u.beginPath(),u.moveTo(-ee*3,-1),u.quadraticCurveTo(ee*12,.5,ee*17.6,11.6),u.stroke(),u.lineWidth=3.4,u.beginPath(),u.moveTo(ee*17.2,10.8),u.lineTo(ee*18.6,13.6),u.stroke(),u.restore()}fr(0,-fn,Ji),fr(0,-Fn,Kt);let Es=Kt/15,es=S.blink;u.save(),u.translate(0,-Fn),S.headRoll&&u.rotate(-S.headRoll);let ts=bn(.8,1.05,1.32),Rs=-Kt+.5;u.strokeStyle=jr,u.lineWidth=2*ts,u.lineCap="round",u.beginPath(),u.moveTo(0,Rs),u.lineTo(0,Rs-4*ts),u.arc(0,Rs-8.6*ts,3.9*ts,1.3,2.95,!0),u.stroke();for(let ee=-1;ee<=1;ee+=2){let ge=(ee*6.9+S.eyeX)*Es,ye=.4+S.eyeY*Es;if(vo(ge,ye,Kt,S.headYaw,S.headPitch,Y),Y.z>0&&(u.fillStyle="#0d0e12",u.beginPath(),u.ellipse(Y.x,Y.y,3.2*Y.scaleX,3.4*Y.scaleY*Math.max(.08,es),0,0,6.29),u.fill(),es>.25)){let ke=-1.1+S.glintX*Es,nt=-1.2+S.glintY*Es,rt=Math.hypot(ke/2.1,nt/2.25);rt>1&&(ke/=rt,nt/=rt),fr(Y.x+ke*Y.scaleX,Y.y+nt*Y.scaleY*es,.95*Math.min(es,Y.scaleX),"#fff")}vo(ee*13.4,6.4,Kt,S.headYaw,S.headPitch,Y),Y.z>0&&(u.fillStyle="rgba(232,149,110,.22)",u.beginPath(),u.ellipse(Y.x,Y.y,2.7*Y.scaleX,1.8*Y.scaleY,0,0,6.29),u.fill())}if(vo(-2.34,5.33,Kt,S.headYaw,S.headPitch,Me),vo(0,6.8,Kt,S.headYaw,S.headPitch,Ie),vo(2.34,5.33,Kt,S.headYaw,S.headPitch,Ge),Ie.z>0){let ee=2*Ie.x-.5*(Me.x+Ge.x),ge=2*Ie.y-.5*(Me.y+Ge.y);u.strokeStyle="#0d0e12",u.lineWidth=1,u.beginPath(),u.moveTo(Me.x,Me.y),u.quadraticCurveTo(ee,ge,Ge.x,Ge.y),u.stroke()}u.restore();let B=qt(1.15,1.95,me);if(B>.05){fr(-1.4,-Je(19,25.2,At),3.4*B,jr);let ee=(ye,ke,nt,rt,Xe)=>{u.save(),u.translate(ye,-En+2),u.rotate(-rt-S.scarfAngle),u.fillStyle=Xe,u.beginPath(),Re(-ke/2,0,ke,nt,1.5),u.fill(),u.strokeStyle=Xe,u.lineWidth=1.1,u.beginPath();for(let Mt=0;Mt<8;Mt++){let vt=Je(-ke*.43,ke*.43,Mt/7);u.moveTo(vt,nt-.5),u.lineTo(vt,nt+5.4)}u.stroke(),ke>11&&At>.5&&(u.fillStyle="#f6f3ec",u.fillRect(-ke*.38,nt*.78,ke*.76,4),u.fillStyle="#15161a",u.font="800 2.5px Arial,sans-serif",u.textAlign="center",u.textBaseline="middle",u.fillText("iNVTRY",0,nt*.78+2.1)),u.restore()},ge=Je(19.4,21.3,At)*B;u.fillStyle=mi,u.beginPath(),Re(-ge,-En-6.4,ge*2,12.8,5.5),u.fill(),u.strokeStyle=Hs,u.lineWidth=1;for(let ye of[-2.2,2.2])u.beginPath(),u.moveTo(-ge+1,-En+ye),u.lineTo(ge-1,-En+ye),u.stroke();u.save(),u.translate(0,-8),ee(Je(8.6,10.4,At),13.2,Je(17.5,29.5,At)*B,.1,Hs),u.restore()}u.restore(),u.restore()}for(let pt of O)je(pt,we);if(me>.05&&x>0){let pt=An(me,et);u.save(),u.translate(S.x+S.recoilX,-S.y-pt.y*et),u.scale(pt.width*et/2,pt.height*et/2),u.globalAlpha=x*.12;let At=u.createRadialGradient(0,0,0,0,0,1);At.addColorStop(0,we?"#665c54":"#20293c"),At.addColorStop(1,we?"rgba(102,92,84,0)":"rgba(32,41,60,0)"),u.fillStyle=At,u.fillRect(-1,-1,2,2),u.restore()}u.save(),we&&We();for(let pt of ve)pt.a<=.02||(u.save(),u.globalAlpha=Math.min(1,pt.a),u.translate(pt.x,-pt.y),u.rotate(pt.rz),u.fillStyle=Tt(-pt.sy,pt.sy,we),u.beginPath(),Re(-pt.sx,-pt.sy,pt.sx*2,pt.sy*2,Math.min(pt.sx,pt.sy)*.65),u.fill(),u.restore());u.restore();for(let pt of _e){if(pt.a<=.02)continue;let At=pt.size*De();u.globalAlpha=Math.min(1,pt.a)*(we?.98:.85),u.drawImage(oe,pt.x-At/2,-pt.y-At/2,At,At)}let Rt=h||!G.showFlakes?0:Math.round(_()*[0,.28,.62,1][G.level]);for(let pt=0;pt<Rt;pt++){let{x:At,y:bn,diameter:fn,alpha:Ji}=ne(Se[pt]);Ji&&(u.globalAlpha=Ji*(we?.98:.85),u.drawImage(oe,At-fn/2,bn-fn/2,fn,fn))}u.globalAlpha=1}return{isWebGL:!1,resize:xt,applyTheme(){},render:Vt,createCapMesh(we){},disposeCapMesh(we){},dispose(){e.width=e.height=0},info:()=>({triangles:0,calls:0})}}function Fe(){return!(b!==E||x<1||G.showFlakes&&G.level>0||G.intro.active||K>0||V>0||S.waveTimer>0||N>0||kt>0||S.blink<1||!it&&ht&&b&&Wn()>.05||X||ae||Math.abs(S.targetGrowth-S.growth)>.005||Math.abs(S.angle)>.004||Math.abs(S.angVel)>.01||Math.abs(S.scarfAngle)>.004||Math.abs(S.scarfVel)>.01||Math.abs(S.nodAngle)>.004||Math.abs(S.nodVel)>.01||Math.abs(S.lookY)>.004||Math.abs(S.targetLookY)>.004||Math.abs(S.armLift)>.004||Math.abs(S.armLiftVel)>.01||Math.abs(S.recoilX)>.05||Math.abs(S.recoilVel)>.1||Math.abs(S.squash)>.004||Math.abs(S.squashVel)>.01||Math.abs(S.gazeX-Mn)>.004||Math.abs(S.gazeVelX)>.01||Math.abs(S.gazeY-mn)>.004||Math.abs(S.gazeVelY)>.01||Math.abs(S.headTilt-kn)>.003||Math.abs(S.headTiltVel)>.01)}function ze(u){if(it)return te&&(at+=u),te&&at<=Sc;if(!a||!b||!E)return ht=!1,!1;if(Ue-=u,Et+=u,Ue<=1e-9){Ue=$v;let Z=a();ht=!!(Z&&Number.isFinite(Z.x)&&Number.isFinite(Z.y)),ht&&(Wt=Z.x,dt=Z.y,Math.hypot(Z.x-nn,Z.y-jt)>jv&&(nn=Z.x,jt=Z.y,Et=0))}return ht}function $e(u){let Z=Je(Je(36,47.4,qt(1,2,u)),59.4,qt(2,3,u)),Y=S.scale*Je(.16,1,qt(0,.9,u)),Me=.66*Math.tanh(S.angle/.66),Ie=$+S.x+S.recoilX-Math.sin(Me)*Z*Y,Ge=ce-S.y-Math.cos(Me)*Z*Y,Re=(it?Te:Wt)-Ie,xt=(it?Ve:dt)-Ge;r_(Re,xt,Uf,cn),Mn=cn.x,mn=cn.y}function gt(u,Z){if(ft-=u,Z&&(ln-=u),Z&&ln<=0){ln=qe(rh,sh),ft=Math.max(ft,3),Yt(Nr,"idle",!1);return}ft<=0&&(ft=qe(go,xo),kt=1e-6),!(kt<=0)&&(kt+=u,a_(kt,oh,Le),Mn=Le.gazeX,mn=Le.gazeY,kn=Le.tilt,kt>=oh&&(kt=0))}function Ke(u){let Z=Wn(),Y=Z>.05&&ze(u);Mn=mn=kn=0;let Me=Y&&!it&&Et>Qv;Z>=1.5&&(!Y||Me)&&!G.intro.active&&K<=0&&V<=0&&N<=0&&S.waveTimer<=0&&b===E&&x>=1?gt(u,Z>=2.5):kt=0,Y&&kt<=0&&S.waveTimer<=0&&$e(Z),ah(S.gazeX,S.gazeVelX,Mn,ih,u,Ft),S.gazeX=Ft.value,S.gazeVelX=Ft.velocity,ah(S.gazeY,S.gazeVelY,mn,ih,u,Ft),S.gazeY=Ft.value,S.gazeVelY=Ft.velocity,ah(S.headTilt,S.headTiltVel,kn,ih,u,Ft),S.headTilt=Ft.value,S.headTiltVel=Ft.velocity,s_(S.gazeX,S.gazeY,un),S.headYaw=Qt(S.lookY+un.yaw,-.38,.38),S.headPitch=Qt(S.nodAngle+un.pitch,-.22,.16+.08*qt(2,3,Z)),S.eyeX=un.eyeX,S.eyeY=S.headPitch>.16?Math.min(un.eyeY,Math.max(0,Of-(S.headPitch-.16)*15)):un.eyeY,S.glintX=un.glintX,S.glintY=un.glintY,S.headRoll=Math.sin(G.el*1.1)*.022-S.angVel*.012+S.headTilt;let Ge=G.el%4.3;S.blink=Ge<.16?Math.abs(Ge/.08-1):1;let Re=Math.sin(G.el*1.4)*.03-S.angVel*.02;S.leftLift=S.armLift+S.waveAngle-Re,S.rightLift=S.armLift*.12+Re}function Ut(u){if(G.el+=u,b!==E?(x=Math.max(0,x-u/.18),x||(b=E,Oi())):x=Math.min(1,x+u/.18),G.intro.active){G.intro.t+=u;let we=G.intro.t,me=G.level;me<=0?(G.intro.active=!1,S.targetGrowth=0):we<.75?S.targetGrowth=Je(.1,1,qt(0,.75,we)):me<=1?(S.targetGrowth=1,G.intro.active=!1):we<2.05?S.targetGrowth=Je(1,2,qt(.85,2.05,we)):me<=2?(S.targetGrowth=2,G.intro.active=!1):we<3.35?S.targetGrowth=Je(2,3,qt(2.15,3.35,we)):(S.targetGrowth=3,S.waveTimer<=0&&we<3.55&&K<=0&&V<=0&&(S.waveDuration=1.05,S.waveTimer=1.05,Dn="intro",S.nodVel+=3.2),we>=G.intro.dur&&(G.intro.active=!1,S.targetGrowth=G.level))}let Z=!1;for(let we of O){let me=!1;for(let et=0;et<=we.segs;et++){if(we.cool[et]>0){we.cool[et]-=u,Z=!0;continue}let pt=Q(we,et)-we.h[et];if(Math.abs(pt)>.02){let At=pt>0?G.intro.active?1.4:.34:.95;we.h[et]+=pt*Math.min(1,u*At),me=!0,Z=!0}}me&&(we.dirty=!0)}X=Z;let Y=G.intro.active?4.2:2.1;S.growth+=(S.targetGrowth-S.growth)*Math.min(1,u*Y),!P&&Wn()>=2.5&&!G.intro.active&&(P=!0,K<=0&&V<=0&&Yt(Nr,"first",!1));let Me=S.growth,Ie=Me<1.5?26:Me<2.5?52:80,Ge=Me<1.5?2.4:Me<2.5?4.3:6.4;S.angVel+=(-Ie*S.angle-Ge*S.angVel)*u,S.angle+=S.angVel*u;let Re=-38*(S.scarfAngle+S.angle*.85)-3.6*S.scarfVel-S.angVel*5.2;S.scarfVel+=Re*u,S.scarfAngle=Qt(S.scarfAngle+S.scarfVel*u,-1.15,1.15),S.nodVel+=(-55*S.nodAngle-7.5*S.nodVel)*u,S.nodAngle+=S.nodVel*u,S.targetLookY*=Math.max(0,1-u*1.4),S.lookY+=(S.targetLookY-S.lookY)*Math.min(1,u*6),u>0&&K<=0&&(Pn=!1),V>0&&(V=Math.max(0,V-u)),Cn>0&&(Cn=Math.max(0,Cn-u)),K>0&&(K=Math.max(0,K-u),K===0&&(Pn=!1));let xt=D&&K>0?1.2:0;S.armLiftVel+=(68*(xt-S.armLift)-9.5*S.armLiftVel)*u,S.armLift=Qt(S.armLift+S.armLiftVel*u,-.15,1.5),S.recoilVel+=(-90*S.recoilX-11*S.recoilVel)*u,S.recoilX+=S.recoilVel*u,S.squashVel+=(-110*S.squash-12*S.squashVel)*u,S.squash+=S.squashVel*u,N>0&&(N=Math.max(0,N-u),N===0&&K<=0&&b===E&&Yt(Nr,"click",!0)),S.waveTimer>0?(S.waveTimer=Math.max(0,S.waveTimer-u),S.waveAngle=S.waveTimer>0?o_(S.waveDuration-S.waveTimer,S.waveDuration):0,S.waveTimer===0&&(Dn="")):S.waveAngle=0,Ke(u),ci();let We=!1,Tt=-G.dockRect.y,je=Math.exp(-1.2*u);for(let we=0;we<Ea;we++){let me=ve[we];me.a<=0||(me.landed||(me.vy-=580*u,me.vx*=je,me.x+=me.vx*u,me.y+=me.vy*u,me.z+=me.vz*u,me.rx+=me.vr*u,me.ry+=me.vr*.7*u,me.rz+=me.vr*.5*u,me.x>=G.dockRect.x+8&&me.x<=G.dockRect.x+G.dockRect.w-8&&me.vy<0&&me.y<=Tt+2&&me.y>=Tt-18?(me.y=Tt+2,Math.abs(me.vy)>95?(me.vy=-me.vy*.22,me.vx*=.5):(me.vy=0,me.vx=0,me.landed=1)):me.y<-G.H+4&&(me.y=-G.H+4,me.vy=0,me.vx*=.3,me.landed=1)),me.a-=u*(me.landed?.75:.38),me.a>.01&&(We=!0))}let Vt=Math.exp(-3.4*u);for(let we=0;we<Mc;we++){let me=_e[we];me.a<=0||(me.vy-=130*u,me.vx*=Vt,me.vy*=Math.exp(-1.5*u),me.x+=(me.vx+Math.sin(G.el*2+we)*8)*u,me.y+=me.vy*u,me.a-=u*.72,me.a>.02&&(We=!0))}if(ae=We,!h&&G.showFlakes&&G.level>0&&G.H>0){let we=[0,.75,1,1.25][G.level],me=_();for(let et=0;et<me;et++){let Rt=Se[et];Rt.x+=Math.sin(G.el*.9+Rt.w)*Rt.amp*u/Math.max(1,G.W),Rt.y+=Rt.s*we*u/Math.max(1,G.H),Rt.y>1.03&&(Rt.y=-.03,Rt.x=Math.random()),Rt.x<-.02?Rt.x=1.02:Rt.x>1.02&&(Rt.x=-.02)}}}function rn(){if(!(!M||document.hidden||!vn||v)){try{vn.render(),Vn?.render()}catch{i("render error");return}C||(C=!0,f?.())}}function en(){Sn!==null&&(clearTimeout(Sn),Sn=null)}function an(){if(en(),v||h||!M||document.hidden||G.showFlakes)return;let u=Wn();if(u<=.05)return;let Z=it&&te&&at<=Sc;if(!Z&&(u<1.5||!it&&ht))return;let Y=Z?Math.max(.05,Sc-at+.02):Math.min(Math.max(.1,ft),u>=2.5?Math.max(.1,ln):1/0);Number.isFinite(Y)&&(Sn=setTimeout(()=>{Sn=null,!(v||h||!M||document.hidden||G.showFlakes)&&(Z?it&&te&&(at=Sc+.02):(ft=Math.max(0,ft-Y),Wn()>=2.5&&(ln=Math.max(0,ln-Y))),yt())},Math.round(Y*1e3)))}function Nn(u){if(!m||v)return;if(p=requestAnimationFrame(Nn),document.hidden){Be(!1);return}let Z=Fe()?31.5:15.5;if(w&&u-w<Z)return;let Y=w?Math.min(.045,Math.max(0,(u-w)/1e3)):0;w=u,Ut(Y),rn(),!G.showFlakes&&Fe()&&Be(!0)}function Be(u=!1){u&&!m&&Sn!==null||(m=!1,p&&(cancelAnimationFrame(p),p=0),u?an():en())}function yt(){v||h||!M||document.hidden||(en(),!m&&(m=!0,w=0,p=requestAnimationFrame(Nn)))}function ut(){if(!v){if(M=!0,h){rn();return}yt()}}function Yi(){M=!1,clearTimeout(wt),Vn?.dispose(),Vn=null,tr(),V=0,K=0,Pn=!1,N=0,kt=0,te=!1,Be(!1)}let zn=t.getBoundingClientRect();$=zn.left,ce=zn.top,G.W=zn.width,G.H=zn.height;let vn=Ee();if(!vn)return null;let hn=null,Vn=null,wt=0;async function _n(u,Z,Y){let Me=performance.now();hn=Ye(u,Z.canvas,Z),await hn.compile(Y,Me)}function dn(){if(!(v||!hn)){hn.resize(G.W,G.H);for(let u of O)hn.createCapMesh(u);hn.applyTheme(),W=!0,hn.render(),Vn=vn,vn=hn,hn=null,wt=window.setTimeout(()=>{Vn?.dispose(),Vn=null},300)}}function on(){clearTimeout(wt);let u=hn||(vn.isWebGL?vn:null);hn=null;try{vn.isWebGL&&(vn=Vn||Ee(),Vn=null,vn.resize(G.W,G.H),vn.render())}finally{for(let Z of O)Z.mesh=null;u?.dispose()}}let gn=t.querySelector?.(".site-stage"),wi=null,ki=typeof ResizeObserver>"u"?null:new ResizeObserver(z),Mr=typeof MutationObserver>"u"?null:new MutationObserver(z);function Qn(u){u.target.matches(".site-view--home")&&(u.animationName==="siteRise"||u.animationName==="siteFadeUp")&&y()}function $r(u){u.target.matches?.(".site-brand-pill .site-logo-img.is-visible")&&y()}t.addEventListener("load",$r,!0),gn&&(gn.addEventListener("animationend",Qn),gn.addEventListener("animationcancel",Qn),Mr?.observe(gn,{childList:!0}),gn.addEventListener("animationend",z)),Ne();for(let u of O){let Z=h?1:.85;for(let Y=0;Y<=u.segs;Y++)u.h[Y]=Q(u,Y)*Z;u.dirty=!0}ci();function ir(u){if(v||h||!M||document.hidden||u.pointerType!=="mouse")return;let Z=u.clientX,Y=u.clientY;!Number.isFinite(Z)||!Number.isFinite(Y)||(!it||!te||Z!==Te||Y!==Ve)&&(it=!0,te=!0,Te=Z,Ve=Y,at=0,yt())}function Zi(u){v||u.pointerType!=="mouse"||u.relatedTarget===null&&te&&(te=!1,M&&!h&&!document.hidden&&yt())}function jn(u){v||u.pointerType!=="mouse"||te&&(te=!1,M&&!h&&!document.hidden&&yt())}function ei(){v||!te||(te=!1,M&&!h&&!document.hidden&&yt())}function qn(u){v||h||!M||document.hidden||(u.pointerType==="touch"&&(it=!1,te=!1,Ue=0),yt())}function hi(u){v||h||!M||document.hidden||u.pointerType==="mouse"&&(!E||!b||Wn()<2.5||G.intro.active||K>0||V>0||N>0||S.waveTimer>0||Cn>0||Yt(Nr,"hover",!0))}function Qr(){if(v||h||!M||document.hidden||!E||!b||Wn()<2.5||K>0||N>0)return;let u=S.waveTimer>0&&Dn==="hover";Cn>0&&!u||(Pn=!0,!G.intro.active&&S.waveTimer<=0&&Yt(Nr,"click",!0))}t.addEventListener("pointerdown",qn,!0),addEventListener("resize",y),addEventListener("pointermove",ir,{passive:!0}),addEventListener("pointerout",Zi,{passive:!0}),addEventListener("blur",ei,{passive:!0}),document.documentElement?.addEventListener("pointerleave",jn,{passive:!0}),o?.addEventListener("pointerenter",hi,{passive:!0}),o?.addEventListener("click",Qr);let Ti=typeof ResizeObserver<"u"?new ResizeObserver(y):null;Ti&&(t&&Ti.observe(t),n&&n!==t&&Ti.observe(n));function Sr(){v||(v=!0,k(),Yi(),t.removeEventListener("pointerdown",qn,!0),removeEventListener("resize",y),removeEventListener("pointermove",ir),removeEventListener("pointerout",Zi),removeEventListener("blur",ei),document.documentElement?.removeEventListener("pointerleave",jn),o?.removeEventListener("pointerenter",hi),o?.removeEventListener("click",Qr),Ti?.disconnect(),Mr?.disconnect(),ki?.disconnect(),t.removeEventListener("load",$r,!0),gn?.removeEventListener("animationend",Qn),gn?.removeEventListener("animationcancel",Qn),gn?.removeEventListener("animationend",z),clearTimeout(wt),en(),Vn?.dispose(),hn?.dispose(),vn?.dispose?.(),vn=null,O.length=0,o&&Xn.hidden!==!0&&(Xn.hidden=!0,o.hidden=!0))}function Xt(u){return(...Z)=>{try{u(...Z)}catch{i("interaction error")}}}return{prepare3d:_n,swap:dn,fallback:on,busy:()=>!C||G.intro.active||K>0||V>0||N>0||Dn==="hover"||Dn==="click",hitDock:Xt(lt),expectHit:Xt(tt),shake:Xt(pi),setTheme:Si,setLevel:ui,setManVisible:dr,setShowFlakes:Xi,setReducedMotion:qi,playIntro:Bi,showAdult:bi,start:ut,stop:Yi,measure:y,dispose:Sr,info:()=>vn?.info?.()??{triangles:0,calls:0},debug:{man:S,state:G,caps:O,advance(u,Z=1/60){if(!(!M||v||document.hidden||h||!(Z>0)||!Number.isFinite(u))){for(let Y=0;Y*Z<u;Y++)Ut(Math.min(Z,u-Y*Z));W=!0,rn()}}}}}var c_=Date.parse("2027-01-02T00:00:00+09:00");var _b=900*1e3;function u_(i){if(typeof i!="number"||!Number.isFinite(i))return 0;switch(i){case 71:case 77:case 85:return 1;case 73:return 2;case 75:case 86:return 3;default:return 0}}function lh({nowMs:i=Date.now(),weatherCode:e}={}){return Number.isFinite(i)&&i<c_?3:u_(e)}var ch=document.documentElement,Fr=document.querySelector(".sitebg"),[kf,zf]=[...Fr.querySelectorAll("canvas")],Vf=matchMedia("(prefers-color-scheme:dark)"),bc=()=>ch.dataset.theme?ch.dataset.theme==="dark":Vf.matches,h_=()=>{let i=()=>Fr.classList.remove("silk"),e=Df(kf,{initialDark:bc(),initialStage:"intro",initialVariant:"luxury",reducedMotion:!1,initialExternalMarbleHidden:!0,initialMarbleControlMode:"click",onFirstFrame:()=>Fr.classList.add("silk"),onOverlayRender:()=>(window.__onSilk?.(kf),!1),onContextLostChange:a=>Fr.classList.toggle("silk",!a),onBootDiagnostics:i}),t=Bf({onFailure:()=>{zf.hidden=!0},canvas:zf,stage:Fr,dock:null,getCapElements:()=>[],getDockButtons:()=>[],manButton:null,reducedMotion:!1,theme:bc()?"dark":"light",level:lh(),showFlakes:!0,onFirstFrame:()=>Fr.classList.add("snow")});t?.setManVisible(!1);let n=()=>{e?.resize(Fr.clientWidth,Fr.clientHeight),t?.measure()},r=()=>{e?.setTheme(bc()),t?.setTheme(bc()?"dark":"light")},s=()=>{document.hidden?t?.stop():(t?.setLevel(lh()),t?.start())};new ResizeObserver(n).observe(Fr),new MutationObserver(r).observe(ch,{attributes:!0,attributeFilter:["data-theme"]}),Vf.addEventListener("change",r),document.addEventListener("visibilitychange",s),addEventListener("pointermove",a=>{let o=Nf(a.clientX,a.clientY,Fr.getBoundingClientRect());o&&e?.setPointer(o.nx,o.ny,0)},{passive:!0}),s(),window.__sitebg={ctrl:e,flakes:t}};h_();})();
/*! Bundled license information:

three/build/three.core.js:
three/build/three.module.js:
  (**
   * @license
   * Copyright 2010-2026 Three.js Authors
   * SPDX-License-Identifier: MIT
   *)
*/
