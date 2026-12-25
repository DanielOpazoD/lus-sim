import {
  BackSide,
  Color,
  Matrix4,
  MeshPhysicalMaterial,
  ShaderChunk,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  type MeshPhysicalMaterialParameters,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import type { BodyMaterial } from './asset';

/**
 * Los materiales del cuerpo: el físico de Three.js con la oclusión y la curvatura horneadas, textura procedural y, en la piel, una difusa
 * envolvente por canal (el rojo entra más bajo la piel que el azul: lo que la hace parecer viva y no plástico), la ventana que se abre bajo
 * la sonda, la huella de la sonda y las zonas del protocolo. Todo es presentación. Unidades en los shaders: mm en los ejes del visor.
 */
export interface SharedUniforms {
  /** Centro (mm, ejes del visor) y radio de la ventana abierta en la piel; radio 0, cerrada. */
  opening: { value: Vector4 };
  /** 1, piel opaca; 0, vidrio. */
  skinOpacity: { value: number };
  /** Hasta dónde se dibujan los huesos por arriba (mm), y en cuánto se desvanecen. */
  boneFade: { value: Vector2 };
  /** Del visor (m) a los ejes de la sonda (mm: x lateral, y por el mango, z en elevación), y sus medidas (radio, semiancho, semigrosor). */
  toProbe: { value: Matrix4 };
  probeSize: { value: Vector3 };
  /** Elipse del modelo y alturas que cubre el mapa de zonas. */
  torso: { value: Vector4 };
  zoneMap: { value: Texture | null };
  zonePalette: { value: Texture | null };
  zonesOn: { value: number };
}

export function createUniforms(): SharedUniforms {
  return {
    opening: { value: new Vector4(0, 0, 0, 0) },
    skinOpacity: { value: 1 },
    boneFade: { value: new Vector2(232, 290) },
    toProbe: { value: new Matrix4() },
    probeSize: { value: new Vector3(0, 0, 0) },
    torso: { value: new Vector4(160, 113, -200, 225) },
    zoneMap: { value: null },
    zonePalette: { value: null },
    zonesOn: { value: 1 },
  };
}

const LOOK: Record<BodyMaterial, MeshPhysicalMaterialParameters> = {
  skin: { color: 0xcb9a80, roughness: 0.56, specularIntensity: 0.42, sheen: 0.22, sheenRoughness: 0.55, sheenColor: 0xe7a892 },
  bone: { color: 0xe6dac0, roughness: 0.6, specularIntensity: 0.4 },
  lung: { color: 0xd49a92, roughness: 0.46, clearcoat: 0.22, clearcoatRoughness: 0.42 },
  viscera: { color: 0xffffff, roughness: 0.42, clearcoat: 0.32, clearcoatRoughness: 0.35 },
  diaphragm: { color: 0xa9574b, roughness: 0.55 },
};

const NOISE = `
float tHash(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float tNoise(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(tHash(i),tHash(i+vec3(1,0,0)),f.x),mix(tHash(i+vec3(0,1,0)),tHash(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(tHash(i+vec3(0,0,1)),tHash(i+vec3(1,0,1)),f.x),mix(tHash(i+vec3(0,1,1)),tHash(i+vec3(1,1,1)),f.x),f.y),f.z);}
vec3 tCell(vec3 x){vec3 i=floor(x),f=fract(x);vec2 d=vec2(9.);float id=0.;
 for(int k=-1;k<=1;k++)for(int j=-1;j<=1;j++)for(int l=-1;l<=1;l++){vec3 g=vec3(l,j,k);
  vec3 o=vec3(tHash(i+g),tHash(i+g+31.),tHash(i+g+67.));float r=length(g+o-f);
  if(r<d.x){d.y=d.x;d.x=r;id=o.x;}else if(r<d.y)d.y=r;}return vec3(d,id);}`;

/** La huella: cuánto hay que bajar un punto de la piel para que se amolde a la lente y al borde de la carcasa (mm, por el mango). */
const PRESS = `
uniform mat4 toProbe;uniform vec3 probeSize;
vec4 tPress(vec3 p){
 vec3 q=(toProbe*vec4(p,1.)).xyz;
 float x=min(abs(q.x),probeSize.y),lens=probeSize.x-sqrt(max(probeSize.x*probeSize.x-x*x,0.));
 // la huella tiene las esquinas redondas
 vec2 out2=vec2(abs(q.x)-probeSize.y,abs(q.z)-probeSize.z)+7.;float away=max(length(max(out2,0.))-7.,0.);
 return vec4(q,away)+vec4(0.,-lens,0.,0.);}
vec3 tMold(vec3 p,vec3 face){
 if(probeSize.x<=0.)return p;
 vec4 q=tPress(p);float over=q.y-q.w*.85-q.w*q.w*.02;
 if(over<-6.||q.w>28.||over>24.)return p;
 float k=5.,h=max(k-abs(over),0.)/k,down=max(over,0.)+h*h*k*.25;
 // bajo la huella, algo más hondo que la lente: que no se disputen la misma profundidad
 down+=.8*(1.-smoothstep(0.,3.,q.w))*smoothstep(-6.,0.,over);
 down*=(1.-smoothstep(11.,28.,q.w))*(1.-smoothstep(9.,24.,over));
 vec3 axis=vec3(toProbe[0].y,toProbe[1].y,toProbe[2].y);
 // el pliegue de la axila mira hacia abajo, no a la sonda: ese no se hunde
 down*=smoothstep(.45,.8,dot(face,axis)/length(axis));
 return p-axis*(down/dot(axis,axis));}`;

const VERTEX_HEAD = `
attribute vec4 extra;varying vec4 vExtra;varying vec3 vAt;varying vec3 vFace;
#ifdef T_SKIN
${PRESS}
#endif`;

const FRAGMENT_HEAD = `
varying vec4 vExtra;varying vec3 vAt;varying vec3 vFace;
uniform vec4 opening;uniform vec2 boneFade;uniform float skinOpacity;
float tOpen(){return opening.w>0.?distance(vAt,opening.xyz)/opening.w:9.;}
${NOISE}
#ifdef T_SKIN
uniform vec4 torso;uniform sampler2D zoneMap;uniform sampler2D zonePalette;uniform float zonesOn;
${PRESS}
float tPhi(vec2 p){float a=torso.x,b=torso.y,f=atan(p.y/b,p.x/a);
 for(int i=0;i<4;i++){float c=cos(f),s=sin(f);
  f-=clamp(((a*a-b*b)*c*s-p.x*a*s+p.y*b*c)/((a*a-b*b)*(c*c-s*s)-p.x*a*c-p.y*b*s),-.3,.3);}return f;}
#endif`;

const COLOR: Record<BodyMaterial, string> = {
  skin: `
 float tBig=tNoise(vAt*.021+7.),tMid=tNoise(vAt*.07),tFine=tNoise(vAt*.55);
 diffuseColor.rgb*=mix(vec3(.93,.91,.90),vec3(1.06,1.065,1.06),tMid*.6+tFine*.4);
 diffuseColor.rgb*=mix(vec3(1.),vec3(1.045,.90,.86),smoothstep(.45,.85,tBig)*.55);
 float tBend=vExtra.z*2.-1.;
 diffuseColor.rgb*=mix(vec3(1.),vec3(1.06,.86,.80),clamp(-tBend*1.7,0.,1.)*.55);
 diffuseColor.rgb*=mix(vec3(1.),vec3(1.03,1.035,1.0),clamp(tBend*1.3,0.,1.));
 diffuseColor.rgb*=mix(vec3(.90,.74,.68),vec3(1.),smoothstep(.15,.85,vExtra.x));
 vec3 tMole=tCell(vAt*.026+3.);
 // lunares: pardos y tenues, de borde difuso; más rojos que la piel parecían puntos de láser
 if(tMole.z>.84){float r=tMole.x/.026-6.6*(tMole.z-.84);diffuseColor.rgb*=mix(vec3(.60,.56,.52),vec3(1.),smoothstep(.2,1.9,r));}
 float tAreola=vExtra.y*(.82+.36*tNoise(vAt*.45));
 diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.66,.42,.38),clamp(tAreola,0.,1.)*.9);
 float tGel=0.,tBead=0.;vec3 tAway=vec3(0.);
 if(probeSize.x>0.){vec4 q=tPress(vAt/1000.);
  float tReach=q.w+4.*(tNoise(vAt*.07+9.)-.5),tNear=1.-smoothstep(5.,11.,abs(q.y-q.w*.4));
  tGel=(1.-smoothstep(3.4,5.8,tReach))*tNear;tBead=exp(-pow((tReach-4.4)/1.5,2.))*tNear;
  vec3 o=vec3(sign(q.x)*max(abs(q.x)-probeSize.y+7.,0.),0.,sign(q.z)*max(abs(q.z)-probeSize.z+7.,0.));
  tAway=normalize((viewMatrix*vec4(transpose(mat3(toProbe))*(o+vec3(0.,1e-3,0.)),0.)).xyz);
  diffuseColor.rgb*=1.-.08*tGel;}`,
  bone: `
 float tSoft=smoothstep(.15,.85,vExtra.y+.22*(tNoise(vAt*.55)-.5)*step(.02,vExtra.y)*step(vExtra.y,.98));
 float tGrain=tNoise(vAt*vec3(.5,.22,.5))*.55+tNoise(vAt*.11)*.45;
 diffuseColor.rgb*=mix(vec3(.90,.865,.80),vec3(1.05,1.045,1.03),tGrain);
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.60,.665,.685)*mix(.95,1.06,tNoise(vAt*.16)),tSoft);`,
  lung: `
 vec3 tLob=tCell(vAt*.125+.5*tNoise(vAt*.09));float tSeam=smoothstep(.0,.16,tLob.y-tLob.x);
 diffuseColor.rgb*=mix(vec3(.88,.80,.80),vec3(1.),tSeam)*mix(.965,1.035,tLob.z);
 diffuseColor.rgb*=mix(vec3(.93,.90,.91),vec3(1.05,1.04,1.04),tNoise(vAt*.035)*.6+tNoise(vAt*.4)*.4);
 diffuseColor.rgb*=1.+.05*(vExtra.y-.5);`,
  viscera: `
 float tPatch=tNoise(vAt*.09)*.6+tNoise(vAt*.4)*.4;
 vec3 tHeart=mix(vec3(.36,.045,.035),vec3(.62,.36,.16),smoothstep(.52,.74,tNoise(vAt*vec3(.055,.045,.055)+4.))*.55);
 vec3 tLiver=vec3(.165,.032,.024),tSpleen=vec3(.150,.026,.042);
 diffuseColor.rgb=mix(tHeart,mix(tLiver,tSpleen,smoothstep(.6,.9,vExtra.y)),smoothstep(.15,.4,vExtra.y))*mix(.84,1.16,tPatch);`,
  diaphragm: `
 float tFar=length(vAt.xz-vec2(0.,10.));
 diffuseColor.rgb=mix(vec3(.60,.39,.27),diffuseColor.rgb,smoothstep(36.,72.,tFar));
 diffuseColor.rgb*=.93+.12*sin(atan(vAt.z-10.,vAt.x)*70.)*smoothstep(45.,90.,tFar);`,
};

const BUMP: Partial<Record<BodyMaterial, [scale: number, depth: number]>> = { skin: [0.75, 0.085], bone: [0.42, 0.06], lung: [0.5, 0.07] };

/** Difusa de la piel: cada color envuelve la forma un poco más allá del terminador, y más donde la piel se curva. */
const SKIN_DIFFUSE = `
 vec3 tWrap=vec3(.34,.13,.075)*(.75+.7*abs(vExtra.z*2.-1.));
 float tNl=dot(geometryNormal,directLight.direction);
 vec3 tSoftLight=clamp((tNl+tWrap)/((1.+tWrap)*(1.+tWrap)),0.,1.)*directLight.color;
 reflectedLight.directDiffuse+=tSoftLight*diffuseBRDF*(1.-F);`;

const OCCLUSION: Partial<Record<BodyMaterial, string>> = {
  skin: `
 float tAo=vExtra.x;
 if(probeSize.x>0.){vec4 q=tPress(vAt/1000.);
  tAo*=mix(1.,mix(.38,1.,1.-exp(-max(q.w+.6,0.)*.24)),(1.-smoothstep(6.,20.,abs(q.y-q.w*.6)))*(1.-smoothstep(16.,30.,q.w)));}
 vec3 tBleed=mix(vec3(.62,.30,.24),vec3(1.),tAo);
 reflectedLight.indirectDiffuse*=tAo*mix(tBleed,vec3(1.),.5);reflectedLight.indirectSpecular*=tAo*tAo;
 reflectedLight.directDiffuse*=mix(tBleed,vec3(1.),.35)*mix(.6,1.,tAo);reflectedLight.directSpecular*=tAo;`,
};
const PLAIN_OCCLUSION = `
 float tAo=pow(vExtra.x,.75);reflectedLight.indirectDiffuse*=tAo;reflectedLight.indirectSpecular*=tAo*tAo;
 reflectedLight.directDiffuse*=mix(.55,1.,tAo);reflectedLight.directSpecular*=tAo;`;

const SKIN_OUTPUT = `
 float tEdge=1.-abs(dot(normalize(vNormal),normalize(vViewPosition)));
 float tFade=smoothstep(-262.,-208.,vAt.y)*(1.-smoothstep(214.,298.,vAt.y));
 float tGlass=mix(mix(.09,.72,pow(tEdge,2.4)),1.,skinOpacity);
 float tHole=tOpen(),tIn=1.-smoothstep(.90,1.,tHole);
 tGlass*=mix(1.,.05+.55*pow(tEdge,2.4),tIn);
 float tRim=smoothstep(.055,.0,abs(tHole-.965));
 outgoingLight=mix(outgoingLight,vec3(1.,.93,.88)*.55,tRim*.35);
 float tAlpha=clamp(tGlass,0.,1.)*tFade;
 if(zonesOn>0.&&vAt.y>torso.z&&vAt.y<torso.w){
  float tU=tPhi(vAt.xz)/6.28318531;vec2 tV=vec2(tU,(vAt.y-torso.z)/(torso.w-torso.z));
  vec4 tz=textureLod(zoneMap,vec2(fract(tV.x),tV.y),0.);
  float tDeep=tz.r*16.-4.;vec2 tSize=vec2(textureSize(zoneMap,0));
  int tId=int(texelFetch(zoneMap,ivec2(fract(tV.x)*tSize.x,tV.y*tSize.y),0).g*255.+.5);
  if(tId>0){
   vec4 tFill=texelFetch(zonePalette,ivec2(tId,0),0),tLine=texelFetch(zonePalette,ivec2(tId,1),0);
   float tWidth=texelFetch(zonePalette,ivec2(tId,2),0).r*4.,tPx=max(fwidth(tDeep),.05);
   // lo que cambia la distancia por mm de piel: donde el mapa se estira (la axila), el trazo no engorda
   vec3 tA=dFdx(vAt),tB=dFdy(vAt);float tSa=dFdx(tDeep),tSb=dFdy(tDeep),tAa=dot(tA,tA),tBb=dot(tB,tB),tAb=dot(tA,tB);
   float tRate=sqrt(max((tSa*tSa*tBb-2.*tSa*tSb*tAb+tSb*tSb*tAa)/max(tAa*tBb-tAb*tAb,1e-9),0.));
   bool tBold=tWidth>1.2;tWidth*=clamp(tRate,.2,1.);
   float tInside=smoothstep(-tPx,tPx,tDeep-1.2);
   float tBand=tInside*(1.-smoothstep(-tPx,tPx,tDeep-1.2-max(tWidth,tPx*1.1)));
   float tGlow=tInside*exp(-max(tDeep-1.2,0.)*.42)*(tBold?.42:0.);
   // de refilo, una línea se amontona en garabatos: se desvanece; la de la zona activa aguanta más
   float tFacing=abs(dot(normalize(vNormal),normalize(vViewPosition)));
   float tFront=(tBold?smoothstep(.06,.28,tFacing):smoothstep(.16,.46,tFacing))*zonesOn*tFade;
   float tTint=clamp((tFill.a+tGlow*tLine.a)*tInside,0.,1.)*tFront;
   vec3 tLit=tFill.rgb*(.42+1.9*dot(outgoingLight,vec3(.3333)));
   outgoingLight=mix(outgoingLight,tLit,tTint);tAlpha=max(tAlpha,tTint*mix(.55,1.,skinOpacity));
   outgoingLight=mix(outgoingLight,tLine.rgb*(.72+.5*dot(outgoingLight,vec3(.3333))),tBand*tLine.a*tFront);tAlpha=max(tAlpha,tBand*tLine.a*tFront);
  }}
 // el marcador, también sobre la piel: el mismo punto que la imagen lleva en su borde izquierdo, a la vista aunque el mango tape la barra
 if(probeSize.x>0.){vec3 q=(toProbe*vec4(vAt/1000.,1.)).xyz;float d=length(vec2(q.x-probeSize.y-8.,q.z));
  if(d<6.&&abs(q.y)<40.){float px=max(fwidth(d),.05);
   float tHalo=1.-smoothstep(3.1-px,3.1+px,d),tDot=1.-smoothstep(2.2-px,2.2+px,d);
   outgoingLight=mix(mix(outgoingLight,vec3(.004,.02,.026),tHalo*.7),vec3(.10,.80,.95),tDot);tAlpha=max(tAlpha,tHalo);}}
 diffuseColor.a*=tAlpha;`;
const INNER_OUTPUT = `
 diffuseColor.a*=(1.-smoothstep(boneFade.x,boneFade.y,vAt.y))*smoothstep(-236.,-186.,vAt.y);
 if(diffuseColor.a<.01)discard;`;

/**
 * La sombra de Three.js reparte cinco muestras al azar por píxel, y sobre el pulmón se ve punteada. Aquí, veinticinco en rejilla con peso de
 * campana: una penumbra lisa. Solo la pagan las capas de dentro.
 */
const NOISY_TAPS = /float phi = interleavedGradientNoise[\s\S]*?\) \* 0\.2;/;
export const SMOOTH_SHADOW = ShaderChunk.shadowmap_pars_fragment.replace(
  NOISY_TAPS,
  `shadow=0.;for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){vec2 o=vec2(i,j);
 shadow+=texture(shadowMap,vec3(shadowCoord.xy+o*.5*radius,shadowCoord.z))*(3.-abs(o.x))*(3.-abs(o.y));}
shadow/=81.;`,
);

/** El tórax por dentro, tras los órganos: por la ventana se ve músculo y grasa, no el hueco de un maniquí. */
export function innerWallMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    side: BackSide,
    transparent: true,
    vertexShader: `varying vec3 vAt,vN,vV;
void main(){vAt=position*1000.;vec4 p=modelViewMatrix*vec4(position,1.);vN=normalMatrix*normal;vV=-p.xyz;gl_Position=projectionMatrix*p;}`,
    fragmentShader: `varying vec3 vAt,vN,vV;${NOISE}
void main(){float facing=abs(dot(normalize(vN),normalize(vV)));
 float fiber=tNoise(vAt*vec3(.05,.42,.05)+tNoise(vAt*.03)*3.)*.6+tNoise(vAt*vec3(.12,.9,.12))*.4;
 vec3 c=mix(vec3(.10,.022,.018),vec3(.24,.075,.055),fiber)*mix(.35,1.,facing);
 c=mix(c,vec3(.26,.17,.10),smoothstep(.62,.85,tNoise(vAt*.045+5.))*.45);
 gl_FragColor=vec4(c,smoothstep(-262.,-208.,vAt.y)*(1.-smoothstep(222.,262.,vAt.y)));
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`,
  });
}

export function bodyMaterial(kind: BodyMaterial, uniforms: SharedUniforms, detail: boolean): MeshPhysicalMaterial {
  const material = new MeshPhysicalMaterial({ ...LOOK[kind], color: new Color(LOOK[kind].color), transparent: true });
  const bump = detail ? BUMP[kind] : undefined;
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, uniforms);
    const skin = kind === 'skin';
    const define = skin ? '#define T_SKIN\n' : '';
    shader.vertexShader = (define + shader.vertexShader)
      .replace('#include <common>', `#include <common>${VERTEX_HEAD}`)
      .replace(
        '#include <beginnormal_vertex>',
        skin
          ? `vec3 tFlat=normal,tMolded=tMold(position,normal);
 if(probeSize.x>0.&&distance(tMolded,position)>1e-5){
  vec3 t1=normalize(cross(tFlat,abs(tFlat.y)<.9?vec3(0.,1.,0.):vec3(1.,0.,0.))),t2=cross(tFlat,t1);const float e=.0015;
  vec3 n=cross(tMold(position+t1*e,normal)-tMolded,tMold(position+t2*e,normal)-tMolded);if(dot(n,n)>0.)tFlat=normalize(n);}
 vec3 objectNormal=tFlat;`
          : '#include <beginnormal_vertex>',
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed=${skin ? 'tMolded' : 'position'};vExtra=extra;vAt=${skin ? 'tMolded' : 'position'}*1000.;vFace=objectNormal;`,
      );
    shader.fragmentShader = (define + shader.fragmentShader)
      .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`)
      .replace('#include <color_fragment>', COLOR[kind])
      .replace(
        '#include <normal_fragment_maps>',
        bump
          ? `{float s=${bump[0].toFixed(3)},e=.4;vec3 q=vAt*s;
 float near=1.-smoothstep(.35,1.6,length(fwidth(q)));
 if(near>0.){float o=tNoise(q)+.5*tNoise(q*2.3);
 vec3 g=vec3(tNoise(q+vec3(e,0,0))+.5*tNoise((q+vec3(e,0,0))*2.3),tNoise(q+vec3(0,e,0))+.5*tNoise((q+vec3(0,e,0))*2.3),tNoise(q+vec3(0,0,e))+.5*tNoise((q+vec3(0,0,e))*2.3))-o;
 normal=normalize(normal-(viewMatrix*vec4(g,0.)).xyz*${bump[1].toFixed(3)}/e*near);}}`
          : '',
      )
      .replace(
        '#include <clearcoat_normal_fragment_begin>',
        `${skin ? ' normal=normalize(mix(normal,nonPerturbedNormal,.92*tGel)+tAway*tBead*.45);' : ''}\n#include <clearcoat_normal_fragment_begin>`,
      )
      .replace('#include <shadowmap_pars_fragment>', SMOOTH_SHADOW)
      .replace(
        '#include <roughnessmap_fragment>',
        kind === 'bone'
          ? 'float roughnessFactor=roughness*mix(1.,.72,smoothstep(.2,.8,vExtra.y));'
          : skin
            ? 'float roughnessFactor=mix(roughness*mix(.92,1.1,tMid),.16,tGel);'
            : 'float roughnessFactor=roughness;',
      )
      .replace(
        '#include <lights_physical_pars_fragment>',
        skin
          ? ShaderChunk.lights_physical_pars_fragment.replace(
              'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );',
              SKIN_DIFFUSE,
            )
          : '#include <lights_physical_pars_fragment>',
      )
      .replace('#include <aomap_fragment>', OCCLUSION[kind] ?? PLAIN_OCCLUSION)
      .replace('#include <opaque_fragment>', `${skin ? SKIN_OUTPUT : INNER_OUTPUT}\n#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `thorax-${kind}-${detail}`;
  return material;
}
