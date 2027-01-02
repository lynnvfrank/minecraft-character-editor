/**
 * Draws a frame of the scene. With the village look on (viewer/villageLook.ts) that is the sky, the
 * scene, a glow around what is brighter than white (lamps, glints), and the tone curve; without it
 * the renderer draws straight to the screen as before.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { isVillageLookOn } from './scene';
import { createVillageSky, VILLAGE_TONE, villageUniforms } from './villageLook';

const GLOW = { strength: 0.3, radius: 0.55, threshold: 2.2 };

const TONE_SHADER = {
  name: 'VillageTone',
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse;\nvarying vec2 vUv;\n${VILLAGE_TONE}
    void main() { gl_FragColor = sRGBTransferOETF(vec4(villageTone(texture2D(tDiffuse, vUv).rgb), 1.0)); }`,
};

type View = { scene: THREE.Scene; camera: THREE.Camera; renderer: THREE.WebGLRenderer };

let composer: EffectComposer | null = null;
let scenePass: RenderPass | null = null;
let sky: THREE.Mesh | null = null;
let calmWater: MediaQueryList | null = null;
const size = new THREE.Vector2();
const drawnSize = new THREE.Vector3();

function prepare({ scene, camera, renderer }: View): EffectComposer {
  renderer.getSize(size);
  const pixelRatio = renderer.getPixelRatio();
  if (!composer) {
    // Half floats keep what is brighter than white for the glow.
    composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    scenePass = new RenderPass(scene, camera);
    composer.addPass(scenePass);
    composer.addPass(new UnrealBloomPass(size.clone(), GLOW.strength, GLOW.radius, GLOW.threshold));
    composer.addPass(new ShaderPass(TONE_SHADER));
  }
  scenePass!.scene = scene;
  scenePass!.camera = camera;
  if (drawnSize.x !== size.x || drawnSize.y !== size.y || drawnSize.z !== pixelRatio) {
    drawnSize.set(size.x, size.y, pixelRatio);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(size.x, size.y);
  }
  return composer;
}

export function drawView(view: View): void {
  const { scene, camera, renderer } = view;
  if (!isVillageLookOn() || !renderer.extensions.has('EXT_color_buffer_float')) {
    renderer.render(scene, camera);
    return;
  }
  calmWater ??= window.matchMedia('(prefers-reduced-motion: reduce)');
  villageUniforms.villageTime.value = calmWater.matches ? 0 : (performance.now() / 1000) % 3600;
  // In the scene for this frame only: captures draw their own background.
  sky ??= createVillageSky();
  scene.add(sky);
  try {
    prepare(view).render();
  } finally {
    scene.remove(sky);
  }
}
