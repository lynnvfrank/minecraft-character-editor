/**
 * The village's light, after Schematic Stamp's "Pretty" view (CC0, same author): a warm sun with
 * shadows across the whole scene, corners and roofed places in shade, lamps that light what is
 * around them, a sky that fades into haze, and water that mirrors it.
 *
 * It patches the stock materials, so characters and blocks share the scene's lights. Everything is
 * neutral while `villageOn` is 0: thumbnails, recorded intros and the other lighting presets draw as
 * they always have. viewer/villageView.ts draws the frame.
 */
import * as THREE from 'three';
import type { LightVolume } from '../lib/lightVolume';

const volumeTexture = (data: Uint8Array<ArrayBuffer>, [w, h, d]: readonly [number, number, number]): THREE.Data3DTexture => {
  const map = new THREE.Data3DTexture(data, w, h, d);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
};

/** Shared by every patched material: setting one here changes them all. */
export const villageUniforms = {
  villageOn: { value: 0 },
  lightMap3d: { value: volumeTexture(new Uint8Array([0, 255, 0, 255]), [1, 1, 1]) },
  lightMin: { value: new THREE.Vector3() },
  lightSize: { value: new THREE.Vector3(1, 1, 1) },
  /** 0 by day, 1 at night. */
  lampStrength: { value: 0 },
  horizonColor: { value: new THREE.Color() },
  zenithColor: { value: new THREE.Color() },
  sunGlow: { value: new THREE.Color() },
  toSun: { value: new THREE.Vector3(0, 1, 0) },
  /** Seconds, for ripples. */
  villageTime: { value: 0 },
};

/** Light the blocks by this volume from now on. */
export function setVillageLight({ data, size, min }: LightVolume): void {
  villageUniforms.lightMap3d.value.dispose();
  villageUniforms.lightMap3d.value = volumeTexture(data, size);
  villageUniforms.lightMin.value.set(...min);
  villageUniforms.lightSize.value.set(...size);
}

const scratch = new THREE.Color();

/** The sky's colors around the one the theme and the time of day ask for. */
export function setVillageSky(sky: THREE.Color, sunColor: THREE.Color, sunIntensity: number, toSun: THREE.Vector3): void {
  villageUniforms.horizonColor.value.copy(sky).multiply(scratch.setRGB(0.8, 0.86, 0.92));
  villageUniforms.zenithColor.value.copy(sky).multiply(scratch.setRGB(0.16, 0.36, 0.8));
  villageUniforms.sunGlow.value.copy(sunColor).multiplyScalar(Math.min(1, sunIntensity / 5));
  villageUniforms.toSun.value.copy(toSun).normalize();
}

const SKY = /* glsl */ `
  uniform vec3 horizonColor;
  uniform vec3 zenithColor;
  uniform vec3 sunGlow;
  uniform vec3 toSun;
  vec3 skyToward(vec3 direction) {
    float near = max(dot(direction, toSun), 0.0);
    return mix(horizonColor, zenithColor, smoothstep(-0.3, 0.55, direction.y)) + sunGlow * (0.18 * pow(near, 6.0) + 0.35 * pow(near, 60.0));
  }
`;

/** Brings bright colors under 1, mostly each channel by itself so that they turn golden and creamy. */
export const VILLAGE_TONE = /* glsl */ `
  vec3 villageTone(vec3 color) {
    color = max(color, 0.0);
    float most = max(max(color.r, color.g), color.b);
    vec3 curved = mix(color, 0.4 + 0.52 * (1.0 - exp((0.4 - color) / 0.52)), step(0.4, color));
    float whole = most <= 0.4 ? most : 0.4 + 0.52 * (1.0 - exp((0.4 - most) / 0.52));
    return mix(color * whole / max(most, 1e-4), curved, 0.75);
  }
`;

const BLOCK_LIGHT = /* glsl */ `
  uniform float villageOn;
  uniform highp sampler3D lightMap3d;
  uniform vec3 lightMin;
  uniform vec3 lightSize;
  uniform float lampStrength;
  varying vec3 villageAt;
  varying vec3 villageNormal;
  float reach(float level) { return level / (4.0 - 3.0 * level); }
`;

const WATER = /* glsl */ `
  uniform float villageTime;
  vec2 scatter(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
  /** Thin lines where cells of wandering points meet, 0 to 1. */
  float ripples(vec2 p) {
    vec2 cell = floor(p);
    float first = 8.0;
    float second = 8.0;
    for (int x = -1; x <= 1; x++)
      for (int y = -1; y <= 1; y++) {
        vec2 other = cell + vec2(x, y);
        float found = length(other + 0.5 + 0.4 * sin(villageTime * 0.6 + 6.2832 * scatter(other)) - p);
        if (found < first) { second = first; first = found; }
        else second = min(second, found);
      }
    return 1.0 - smoothstep(0.03, 0.085, second - first);
  }
`;

/** Shiny surfaces: the sky mirrored at a slant, and the sun's glint. Water also moves. */
const mirror = (water: boolean) => /* glsl */ `
  if (villageOn > 0.5) {
    vec3 faceUp = normalize(villageNormal);
    vec3 toEye = normalize(cameraPosition - villageAt);
    ${water ? /* glsl */ `
    if (faceUp.y > 0.5) {
      vec2 p = villageAt.xz;
      vec2 slope = vec2(cos(p.x * 2.1 + p.y * 0.7 + villageTime * 1.1) + 0.6 * cos(p.x * 4.3 - p.y * 3.1 + villageTime * 1.7),
                        cos(p.y * 2.4 - p.x * 0.9 + villageTime * 0.9) + 0.6 * cos(p.y * 4.9 + p.x * 2.7 - villageTime * 1.4));
      faceUp = normalize(vec3(slope.x * 0.05, 1.0, slope.y * 0.05));
      // In pixels, like everything else, and only here and there.
      vec2 pixel = (floor(p * 16.0) + 0.5) / 16.0;
      float foam = ripples(pixel * 0.9 + slope * 0.12) * smoothstep(0.1, 0.9, sin(pixel.x * 0.9 + villageTime * 0.2) * sin(pixel.y * 0.7 - pixel.x * 0.3) + 0.45);
      outgoingLight *= 1.0 + 1.1 * foam;
    }` : ''}
    vec3 mirrored = reflect(-toEye, faceUp);
    float shine = ${water ? '0.03 + 0.62' : '0.06 + 0.5'} * pow(1.0 - clamp(dot(faceUp, toEye), 0.0, 1.0), 4.0);
    outgoingLight = mix(outgoingLight, skyToward(mirrored), shine) + sunGlow * min(3.0 * pow(max(dot(mirrored, toSun), 0.0), ${water ? '240.0' : '500.0'}), 4.0);
    diffuseColor.a = mix(diffuseColor.a, 1.0, shine);
  }
`;

/** Shared by the materials of schematic worlds (viewer/schematicWorld.ts). */
export const schematicUniforms = {
  /** Strength of faces that glow by themselves. */
  lampGlow: { value: 1 },
  /** Blocks nearer than `cutRadius` to the line from the camera to the character are left out. 0 is off. */
  cutEye: { value: new THREE.Vector3() },
  cutFocus: { value: new THREE.Vector3() },
  cutRadius: { value: 0 },
};

/** Blocks whose middle is this near to the camera are left out. */
const EYE_ROOM = 1.5;

const SCHEMATIC = /* glsl */ `
  uniform float lampGlow;
  uniform vec3 cutEye;
  uniform vec3 cutFocus;
  uniform float cutRadius;
  varying float faceGlow;
  /** Right around the camera, so that it can be among branches or in a wall and still see. Not the ground under it. */
  bool isAtEye(vec3 middle) { return middle.y > cameraPosition.y - 1.0 && distance(middle, cameraPosition) < ${EYE_ROOM.toFixed(1)}; }
  bool isCutAway(vec3 middle) {
    vec3 along = cutFocus - cutEye;
    float t = dot(middle - cutEye, along) / dot(along, along);
    // Only what is on this side of the character, and never the floor.
    return t < 0.96 && middle.y > cutFocus.y - 0.9 && distance(middle, cutEye + along * max(t, 0.0)) < cutRadius;
  }
`;

const along = new THREE.Vector3();
const nearest = new THREE.Vector3();

/** Is the block around `middle` left out of the picture seen from `eye`? As in the shader above. */
export function isLeftOut(middle: THREE.Vector3, eye: THREE.Vector3): boolean {
  if (middle.y > eye.y - 1 && middle.distanceTo(eye) < EYE_ROOM) return true;
  const { cutEye: { value: from }, cutFocus: { value: focus }, cutRadius: { value: radius } } = schematicUniforms;
  if (radius <= 0) return false;
  along.subVectors(focus, from);
  const t = nearest.subVectors(middle, from).dot(along) / along.lengthSq();
  return t < 0.96 && middle.y > focus.y - 0.9 && middle.distanceTo(nearest.copy(from).addScaledVector(along, Math.max(t, 0))) < radius;
}

/** Light a block material by the volume. `shiny` is for the see-through ones. */
export function lightByVillage(material: THREE.MeshStandardMaterial, shiny: 'water' | 'glass' | null = null, schematic = false): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, villageUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 villageAt;\nvarying vec3 villageNormal;')
      .replace('#include <project_vertex>', /* glsl */ `#include <project_vertex>
        vec4 placed = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          placed = instanceMatrix * placed;
        #endif
        villageAt = (modelMatrix * placed).xyz;
        // Blocks are never turned, so their faces point the same way in the world.
        villageNormal = normal;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${BLOCK_LIGHT}\n${shiny ? SKY : ''}\n${shiny === 'water' ? WATER : ''}`)
      .replace('#include <aomap_fragment>', /* glsl */ `#include <aomap_fragment>
        if (villageOn > 0.5) {
          vec3 cell = texture(lightMap3d, (villageAt + 0.5 * villageNormal - lightMin) / lightSize).rgb;
          float open = pow(1.0 - cell.r, 1.4);
          float shade = open * mix(0.16, 1.0, reach(cell.g));
          reflectedLight.indirectDiffuse *= shade;
          reflectedLight.indirectSpecular *= shade;
          reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(1.0, 0.58, 0.24) * lampStrength * 1.3 * pow(reach(cell.b), 1.3) * (0.4 + 0.6 * open);
          totalEmissiveRadiance *= 3.0;
        }`);
    if (schematic) {
      Object.assign(shader.uniforms, schematicUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float glow;\nvarying float faceGlow;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nfaceGlow = glow;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${SCHEMATIC}`)
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nvec3 blockAt = floor(villageAt - 0.01 * villageNormal) + 0.5;\nif (isAtEye(blockAt) || (cutRadius > 0.0 && isCutAway(blockAt))) discard;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * faceGlow * lampGlow;');
    }
    if (shiny) shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `${mirror(shiny === 'water')}\n#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `village-${shiny ?? 'block'}${schematic ? '-schematic' : ''}`;
}

/** The sky, drawn behind everything whatever the camera does. */
export function createVillageSky(): THREE.Mesh {
  const ahead = { value: new THREE.Matrix4() };
  const { horizonColor, zenithColor, sunGlow, toSun } = villageUniforms;
  const material = new THREE.ShaderMaterial({
    uniforms: { horizonColor, zenithColor, sunGlow, toSun, ahead },
    vertexShader: /* glsl */ `
      uniform mat4 ahead;
      varying vec3 toward;
      void main() {
        vec4 far = ahead * vec4(position.xy, 1.0, 1.0);
        toward = far.xyz / far.w - cameraPosition;
        gl_Position = vec4(position.xy, 1.0, 1.0);
      }`,
    fragmentShader: `varying vec3 toward;\n${SKY}\nvoid main() { gl_FragColor = vec4(skyToward(normalize(toward)), 1.0); }`,
    depthTest: false,
    depthWrite: false,
  });
  const triangle = new THREE.BufferGeometry();
  triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const sky = new THREE.Mesh(triangle, material);
  sky.name = 'village-sky';
  sky.frustumCulled = false;
  sky.renderOrder = -1000;
  sky.onBeforeRender = (_renderer, _scene, camera) => {
    ahead.value.multiplyMatrices(camera.matrixWorld, (camera as THREE.PerspectiveCamera).projectionMatrixInverse);
  };
  return sky;
}
