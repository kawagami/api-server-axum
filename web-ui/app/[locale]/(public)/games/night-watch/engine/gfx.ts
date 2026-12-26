// 手繪風渲染：所有物件共用一支「墨線＋排線」材質，再由後製畫輪廓線與紙紋。
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

type IUniform<T> = { value: T };
export type XZ = { x: number; z: number };
export const MAX_L = 10;
export const U = {
    uTime: { value: 0 },
    uBoil: { value: 0 },
    uPx: { value: 0.001 },
    uSun: { value: new THREE.Vector3(0.5, 0.7, 0.3).normalize() },
    uSunI: { value: 0.8 },
    uAmb: { value: 0.35 },
    uPaper: { value: new THREE.Color() },
    uDark: { value: new THREE.Color() },
    uInk: { value: new THREE.Color() },
    uFog: { value: new THREE.Color() },
    uFogD: { value: 0.012 },
    uNight: { value: 0 },
    uL: { value: Array.from({ length: MAX_L }, () => new THREE.Vector4(0, -99, 0, 1)) },
    uLC: { value: Array.from({ length: MAX_L }, () => new THREE.Vector4(1, 0.6, 0.2, 0)) },
    uShadow: { value: null as THREE.Texture | null },
    uShadowM: { value: new THREE.Matrix4() },
};

const NOISE = `
float h1(vec2 p){ p=fract(p*vec2(.1031,.1030)); p+=dot(p,p.yx+33.33); return fract((p.x+p.y)*p.x*1.7+p.y); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ return vn(p)*.5+vn(p*2.1+7.)*.3+vn(p*4.3+3.)*.2; }`;

const VERT = `
in vec4 aCol; out vec4 vC; out vec3 vW,vN,vO,vON; out float vD;
void main(){
  vec4 p=vec4(position,1.); vec3 n=normal;
  #ifdef USE_INSTANCING
  p=instanceMatrix*p; n=mat3(instanceMatrix)*n;
  #endif
  vec4 w=modelMatrix*p; vW=w.xyz; vN=mat3(modelMatrix)*n; vO=p.xyz; vON=n; vC=aCol;
  vec4 v=viewMatrix*w; vD=-v.z; gl_Position=projectionMatrix*v;
}`;

const FRAG = `
precision highp float; precision highp sampler2DShadow;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
in vec4 vC; in vec3 vW,vN,vO,vON; in float vD;
uniform float uTime,uBoil,uPx,uSunI,uAmb,uFogD,uNight,uFlash,uTele,uFlat;
uniform vec3 uSun,uPaper,uDark,uInk,uFog; uniform vec4 uL[${MAX_L}],uLC[${MAX_L}];
uniform sampler2D uShadow; uniform mat4 uShadowM;
${NOISE}
float hl(vec2 q,float f,float w,float s){
  q*=f; float n=vn(q*vec2(.3,.1)+s); float y=q.y+(n-.5)*.9;
  float d=abs(fract(y)-.5)*2.; float br=vn(vec2(q.x*.22+floor(y)*7.3,floor(y)*3.1+s));
  float ww=w*smoothstep(.1,.5,br+w*.6); return ww<.02?0.:1.-smoothstep(ww-.28,ww+.28,d); }
vec2 rot(vec2 p,float a){ float c=cos(a),s=sin(a); return vec2(c*p.x-s*p.y,s*p.x+c*p.y); }
float hatch(vec2 q,float t){
  float l=log2(1./(6.5*max(uPx*vD,.0004))); float f=exp2(floor(l)),b=smoothstep(.2,.8,fract(l));
  float w1=smoothstep(.82,.3,t)*.62,w2=smoothstep(.48,.12,t)*.6,h=0.;
  vec2 a=rot(q,.72); h=mix(hl(a,f,w1,1.),hl(a,f*2.,w1,1.),b);
  if(w2>.01){ vec2 c=rot(q,-.5); h=max(h,mix(hl(c,f,w2,5.),hl(c,f*2.,w2,5.),b)); }
  return h; }
float shadow(vec3 n){
  vec4 s=uShadowM*vec4(vW+n*.06,1.); vec3 p=s.xyz*.5+.5;
  if(p.x<.01||p.x>.99||p.y<.01||p.y>.99||p.z>1.) return 1.;
  float r=0.; vec2 px=1.2/vec2(textureSize(uShadow,0));
  for(int i=0;i<4;i++){ vec2 o=vec2(float(i&1)-.5,float(i>>1)-.5)*px*1.6; r+=step(p.z-.0016,texture(uShadow,p.xy+o).r); }
  return r*.25; }
void main(){
  vec3 N=normalize(vN); if(!gl_FrontFacing) N=-N;
  vec3 col=vC.rgb; float em=vC.a; float id=uFlat>.5?.33:fract(dot(vC.rgb,vec3(3.17,7.31,11.7)));
  if(uTele>=0.){ // 地面預警圈：外框＋由內往外填滿的斜線
    float r=length(vO.xz); float ring=step(.93,r);
    float fill=step(r,uTele)*step(.45,fract((vO.x+vO.z)*5.+vn(vO.xz*6.)*.5));
    if(ring+fill<.5) discard;
    o0=vec4(mix(vec3(.85,.16,.1),vec3(1.,.4,.2),uNight),1.); o1=vec4(0.,0.,vD,.77); return; }
  float sun=max(dot(N,uSun),0.); if(sun>0.) sun*=shadow(N);
  float t=uAmb*(.8+.2*N.y)+uSunI*sun; float warm=0.; vec3 wc=vec3(0.);
  for(int i=0;i<${MAX_L};i++){ if(uLC[i].a<=0.) continue;
    vec3 d=uL[i].xyz-vW; float l=length(d); float a=clamp(1.-l/uL[i].w,0.,1.); a*=a;
    float k=a*uLC[i].a*(.35+.65*max(dot(N,d/l),0.)); warm+=k; wc+=uLC[i].rgb*k; }
  t+=warm; t=max(t,em);
  vec3 an=abs(vON); vec2 q=an.y>an.x&&an.y>an.z?vO.xz:(an.x>an.z?vO.zy:vO.xy);
  float h=hatch(q,t);
  vec3 lit=mix(uPaper,col*1.05,.8); vec3 drk=mix(uDark,col*uDark*2.2,.55);
  float k=smoothstep(.08,.75,t+(vn(q*3.)-.5)*.1);
  vec3 c=mix(drk,lit,k);
  if(warm>.001) c=mix(c,c*(wc/warm)*1.35+.03,clamp(warm*1.1,0.,.75)*(.35+.65*uNight));
  c=mix(c,mix(uInk,c*.35,.45),h*(1.-em)*.72);
  c=mix(c,col,step(.5,em)); 
  c=mix(c,vec3(1.,.97,.9),uFlash);
  float fg=1.-exp(-pow(vD*uFogD,1.6)); c=mix(c,uFog,fg*(1.-em*.6));
  o0=vec4(c,1.);
  o1=vec4((viewMatrix*vec4(N,0.)).xy,vD,id);
}`;

export type InkMaterial = THREE.ShaderMaterial & { uniforms: { uFlash: { value: number }; uTele: { value: number } } };
export function inkMat(opt: { side?: THREE.Side; tele?: number; flat?: boolean } = {}): InkMaterial {
    return new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERT,
        fragmentShader: FRAG,
        side: opt.side ?? THREE.FrontSide,
        uniforms: { ...U, uFlash: { value: 0 }, uTele: { value: opt.tele ?? -1 }, uFlat: { value: opt.flat ? 1 : 0 } },
    }) as InkMaterial;
}
export const MAT = inkMat();
export const MAT2 = inkMat({ side: THREE.DoubleSide });

// ---------- 幾何工具：每個零件烘進位置與顏色，再併成一個網格 ----------
const _c = new THREE.Color();
const jit = (x: number, y: number, z: number, s: number) => {
    const v = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + s) * 43758.5453;
    return v - Math.floor(v) - 0.5;
};
type Vec3 = [number, number, number];
interface PartOptions { p?: number[]; r?: number[]; s?: number[] | number; em?: number; j?: number }
export function part(geo: THREE.BufferGeometry, color: string, { p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1], em = 0, j = 0 }: PartOptions = {}) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal") g.deleteAttribute(k);
    if (j) {
        const a = g.attributes.position;
        for (let i = 0; i < a.count; i++) {
            const x = +a.getX(i).toFixed(3),
                y = +a.getY(i).toFixed(3),
                z = +a.getZ(i).toFixed(3);
            a.setXYZ(i, x + jit(x, y, z, 1) * j, y + jit(x, y, z, 2) * j, z + jit(x, y, z, 3) * j);
        }
        g.computeVertexNormals();
    }
    if (typeof s === "number") s = [s, s, s];
    g.applyMatrix4(
        new THREE.Matrix4().compose(
            new THREE.Vector3(...(p as Vec3)),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(...(r as Vec3))),
            new THREE.Vector3(...(s as Vec3)),
        ),
    );
    _c.set(color).convertLinearToSRGB(); // 全程用螢幕色計算，不走線性空間
    const n = g.attributes.position.count,
        c = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) c.set([_c.r, _c.g, _c.b, em], i * 4);
    g.setAttribute("aCol", new THREE.BufferAttribute(c, 4));
    return g;
}
export const merge = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts);
export const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
export const cyl = (a: number, b: number, h: number, n = 8) => new THREE.CylinderGeometry(a, b, h, n);
export const sph = (r: number, a = 12, b = 8) => new THREE.SphereGeometry(r, a, b);
export const cone = (r: number, h: number, n = 8) => new THREE.ConeGeometry(r, h, n);
export const rgb = (hex: string) => {
    _c.set(hex).convertLinearToSRGB();
    return [_c.r, _c.g, _c.b] as const;
};
const setS = (col: THREE.Color, hex: string) => col.set(hex).convertLinearToSRGB();

// ---------- 後製 ----------
const POST = `
precision highp float; out vec4 o; in vec2 vUv;
uniform sampler2D tC,tG; uniform vec2 uRes; uniform float uBoil,uNight,uHurt,uTime,uLow,uTh; uniform vec3 uInk,uPaper;
${NOISE}
float edge(vec2 uv,float th){
  vec2 p=th/uRes; vec4 c=texture(tG,uv),a=texture(tG,uv+vec2(p.x,0)),b=texture(tG,uv-vec2(p.x,0)),d=texture(tG,uv+vec2(0,p.y)),e=texture(tG,uv-vec2(0,p.y));
  float m=min(c.z,min(min(a.z,b.z),min(d.z,e.z)));
  float dz=(abs(1./a.z+1./b.z-2./c.z)+abs(1./d.z+1./e.z-2./c.z))*m;
  float dn=length(a.xy-b.xy)+length(d.xy-e.xy);
  float di=step(.004,abs(a.w-b.w))+step(.004,abs(d.w-e.w));
  float r=smoothstep(.05,.16,dz); r=max(r,smoothstep(.55,1.1,dn)*.75*smoothstep(60.,18.,m)); r=max(r,min(di,1.)*.6*smoothstep(70.,25.,m));
  return r*mix(1.,.45,smoothstep(20.,110.,m)); }
void main(){
  vec2 px=1./uRes; vec2 q=gl_FragCoord.xy/uTh;
  vec2 w1=(vec2(vn(q*.035+uBoil*13.),vn(q*.035+40.+uBoil*17.))-.5)*3.4*uTh;
  vec2 w2=(vec2(vn(q*.02+90.+uBoil*11.),vn(q*.02+140.+uBoil*7.))-.5)*7.*uTh;
  vec3 c=texture(tC,vUv+w1*.35*px).rgb;
  float e=edge(vUv+w1*px,uTh)*(.65+.45*vn(q*.06+3.));
  e=max(e,edge(vUv+w2*px,uTh*.7)*.42);
  float lum=dot(c,vec3(.3,.6,.1));
  vec3 ln=mix(uInk,vec3(.62,.70,.86),uNight*smoothstep(.36,.14,lum)*.8);
  c=mix(c,ln,clamp(e,0.,1.)*.92);
  float g=vn(q*.9)*.5+vn(q*vec2(.25,1.3))*.3+vn(q*vec2(1.3,.25)+9.)*.2; c*=.94+.12*g; 
  c+= (fbm(q*.008)-.5)*.035;
  vec2 v=vUv-.5; float r=dot(v,v);
  c*=1.-r*mix(.28,.75,uNight);
  float bd=max(abs(v.x),abs(v.y)*1.02)*2.+(fbm(q*.02)-.5)*.12;
  float hs=step(.4,fract((q.x+q.y)*.07+vn(q*.03)*.8));
  float hu=max(uHurt,uLow*(.55+.25*sin(uTime*5.))); c=mix(c,vec3(.72,.10,.07),hs*smoothstep(1.02-hu*.5,1.08,bd+hu*.12)*min(hu*1.6,.9));
  o=vec4(c,1.);
}`;

const SKY_F = `
precision highp float; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; in vec3 vP;
uniform float uNight,uBoil,uTime; uniform vec3 uFog,uSun,uInk;
${NOISE}
void main(){
  vec3 d=normalize(vP); float h=max(d.y,0.); vec2 q=vec2(atan(d.x,d.z),h);
  vec3 day=mix(vec3(.95,.87,.70),vec3(.72,.80,.80),smoothstep(0.,.55,h));
  vec3 ngt=mix(vec3(.20,.22,.36),vec3(.07,.08,.17),smoothstep(0.,.5,h));
  vec3 c=mix(day,ngt,uNight);
  vec2 cp=d.xz/(h+.22); float cl=fbm(vec2(cp.x*1.1+uTime*.006,cp.y*1.1)+20.); float band=smoothstep(.04,.14,h)*smoothstep(.62,.3,h);
  float m=smoothstep(.545,.555,cl)*band; c=mix(c,mix(vec3(.99,.96,.87),vec3(.19,.21,.34),uNight),m*.85);
  float ed=smoothstep(2.2*fwidth(cl),.6*fwidth(cl),abs(cl-.55))*band; c=mix(c,mix(uInk,vec3(.45,.5,.68),uNight),ed*.6);
  float ha=smoothstep(.75,.95,fract((d.x*.8+h)*46.+vn(d.xy*20.)))*m*smoothstep(.60,.56,cl); c=mix(c,uInk,ha*.35);
  float s=dot(d,uSun); float an=acos(clamp(s,-1.,1.)); float R=mix(.075,.062,uNight);
  float wob=vn(d.xy*40.+uBoil*3.)*.004; vec3 disc=mix(vec3(.93,.45,.24),vec3(.97,.95,.84),uNight);
  if(an<R+wob){ c=disc; vec3 k=normalize(cross(uSun,vec3(0,1,0))); float x=dot(d,k)/R; c=mix(c,c*.72,smoothstep(.0,.5,x+vn(d.xy*60.)*.3)*step(.4,fract((d.x+d.y)*150.))); }
  c=mix(c,uInk,smoothstep(.005,.002,abs(an-R-wob))*.8);
  c+=mix(vec3(.10,.05,.0),vec3(.10,.12,.2),uNight)*smoothstep(.5,.0,an);
  vec2 g=vec2(q.x*26.,h*38.); vec2 id=floor(g); float r=h1(id+3.); vec2 f=fract(g)-.5;
  float st=step(.86,r)*smoothstep(.09,.0,min(abs(f.x)+abs(f.y)*3.,abs(f.x)*3.+abs(f.y))*.6)*(.6+.4*sin(uTime*2.+r*90.)); c+=st*uNight*(1.-m)*smoothstep(.05,.2,h);
  c=mix(uFog,c,smoothstep(0.,.10,d.y+.01));
  o0=vec4(c,1.); o1=vec4(0.,0.,400.,0.);
}`;

type Light = [x: number, y: number, z: number, radius: number, power: number, color: number[]];
export class Gfx {
    readonly r: THREE.WebGLRenderer;
    readonly scene = new THREE.Scene();
    readonly cam: THREE.PerspectiveCamera;
    /** 解析度倍率，跟不上時由 session 調低 */
    quality = 1;
    readonly post: THREE.ShaderMaterial;
    private readonly lights: Light[] = [];
    private readonly srt: THREE.WebGLRenderTarget;
    private readonly scam: THREE.OrthographicCamera;
    private readonly smat: THREE.MeshBasicMaterial;
    private readonly pscene = new THREE.Scene();
    private readonly pcam = new THREE.Camera();
    private readonly sky: THREE.Mesh;
    private rt!: THREE.WebGLRenderTarget;
    private H = 1;
    constructor(canvas: HTMLCanvasElement) {
        this.r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
        this.r.outputColorSpace = THREE.LinearSRGBColorSpace;
        this.r.autoClear = false;
        this.cam = new THREE.PerspectiveCamera(62, 1, 0.1, 600);
        this.cam.layers.enable(1);
        const S = 1536;
        this.srt = new THREE.WebGLRenderTarget(S, S, {
            depthTexture: new THREE.DepthTexture(S, S, THREE.UnsignedIntType),
            minFilter: THREE.NearestFilter,
            magFilter: THREE.NearestFilter,
        });
        this.scam = new THREE.OrthographicCamera(-30, 30, 30, -30, 1, 140);
        this.smat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false });
        U.uShadow.value = this.srt.depthTexture;
        this.post = new THREE.ShaderMaterial({
            glslVersion: THREE.GLSL3,
            depthTest: false,
            depthWrite: false,
            vertexShader: "out vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }",
            fragmentShader: POST,
            uniforms: {
                tC: { value: null },
                tG: { value: null },
                uRes: { value: new THREE.Vector2() },
                uBoil: U.uBoil,
                uNight: U.uNight,
                uTime: U.uTime,
                uInk: U.uInk,
                uPaper: U.uPaper,
                uHurt: { value: 0 },
                uLow: { value: 0 },
                uTh: { value: 1 },
            },
        });
        const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.post);
        quad.frustumCulled = false;
        this.pscene.add(quad);
        this.sky = new THREE.Mesh(
            new THREE.SphereGeometry(450, 32, 20),
            new THREE.ShaderMaterial({
                glslVersion: THREE.GLSL3,
                side: THREE.BackSide,
                depthWrite: false,
                fragmentShader: SKY_F,
                vertexShader: "out vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
                uniforms: { uNight: U.uNight, uBoil: U.uBoil, uTime: U.uTime, uFog: U.uFog, uSun: U.uSun, uInk: U.uInk },
            }),
        );
        this.sky.renderOrder = -10;
        this.sky.frustumCulled = false;
        this.sky.layers.set(1);
        this.scene.add(this.sky);
        this.setNight(0);
        this.resize();
    }
    resize() {
        const w = innerWidth,
            h = innerHeight,
            pr = Math.min(devicePixelRatio, 1.5) * this.quality;
        this.r.setPixelRatio(1);
        this.r.setSize(Math.round(w * pr), Math.round(h * pr), false);
        const W = Math.round(w * pr),
            H = Math.round(h * pr);
        this.rt?.dispose();
        this.rt = new THREE.WebGLRenderTarget(W, H, {
            count: 2,
            type: THREE.HalfFloatType,
            samples: 0,
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
        });
        this.rt.textures[1].minFilter = this.rt.textures[1].magFilter = THREE.NearestFilter;
        this.post.uniforms.tC.value = this.rt.textures[0];
        this.post.uniforms.tG.value = this.rt.textures[1];
        this.post.uniforms.uRes.value.set(W, H);
        this.post.uniforms.uTh.value = Math.max(0.7, H / 900);
        this.H = H;
        this.cam.aspect = w / h;
        this.cam.updateProjectionMatrix();
    }
    // n: 0 白天 → 1 夜晚
    setNight(n: number) {
        const L = (a: number, b: number) => a + (b - a) * n;
        U.uNight.value = n;
        const mix = (u: IUniform<THREE.Color>, a: string, b: string) => setS(u.value, a).lerp(setS(new THREE.Color(), b), n);
        mix(U.uPaper, "#f3e6c8", "#c9cbd8");
        mix(U.uDark, "#7d6a58", "#1b2140");
        mix(U.uInk, "#2c2320", "#0d1024");
        mix(U.uFog, "#ecd9b2", "#2c3150");
        U.uSunI.value = L(0.72, 0.3);
        U.uAmb.value = L(0.34, 0.13);
        U.uFogD.value = L(0.0085, 0.0125);
        const a = L(0.9, 2.2),
            e = L(0.62, 0.5);
        U.uSun.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)).normalize();
    }
    light(x: number, y: number, z: number, rad: number, i: number, c = [1, 0.62, 0.28]) {
        this.lights.push([x, y, z, rad, i, c]);
    }
    render(focus: XZ, time: number) {
        U.uTime.value = time;
        U.uBoil.value = Math.floor(time * 7) % 97;
        U.uPx.value = (2 * Math.tan((this.cam.fov * Math.PI) / 360)) / this.H;
        const cp = this.cam.position;
        this.sky.position.copy(cp);
        this.lights.sort((a, b) => Math.hypot(a[0] - focus.x, a[2] - focus.z) - a[3] - (Math.hypot(b[0] - focus.x, b[2] - focus.z) - b[3]));
        for (let i = 0; i < MAX_L; i++) {
            const l = this.lights[i];
            if (l) {
                U.uL.value[i].set(l[0], l[1], l[2], l[3]);
                U.uLC.value[i].set(l[5][0], l[5][1], l[5][2], l[4]);
            } else U.uLC.value[i].w = 0;
        }
        this.lights.length = 0;
        const s = this.scam,
            g = (60 / 1536) * 4,
            fx = Math.round(focus.x / g) * g,
            fz = Math.round(focus.z / g) * g;
        s.position
            .copy(U.uSun.value)
            .multiplyScalar(70)
            .add(new THREE.Vector3(fx, 0, fz));
        s.lookAt(fx, 0, fz);
        s.updateMatrixWorld();
        U.uShadowM.value.multiplyMatrices(s.projectionMatrix, s.matrixWorldInverse);
        U.uShadow.value = null; // 避免一邊寫一邊讀
        this.scene.overrideMaterial = this.smat;
        this.r.setRenderTarget(this.srt);
        this.r.clear();
        this.r.render(this.scene, s);
        this.scene.overrideMaterial = null;
        U.uShadow.value = this.srt.depthTexture;
        this.r.setRenderTarget(this.rt);
        this.r.clear();
        this.r.render(this.scene, this.cam);
        this.r.setRenderTarget(null);
        this.r.render(this.pscene, this.pcam);
    }
    /** 離開頁面時把顯示卡資源還回去；瀏覽器同時能開的 WebGL 畫面有上限 */
    dispose() {
        this.rt.dispose();
        this.srt.dispose();
        this.r.dispose();
        this.r.forceContextLoss();
    }
}
