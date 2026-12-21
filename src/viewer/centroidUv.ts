import * as THREE from 'three';

const toCentroid = (chunk: string) => chunk.replace(/varying vec2 (vMapUv|vAlphaMapUv);/g, 'centroid varying vec2 $1;');
const CENTROID_UV_VERTEX = toCentroid(THREE.ShaderChunk.uv_pars_vertex);
const CENTROID_UV_FRAGMENT = toCentroid(THREE.ShaderChunk.uv_pars_fragment);

/**
 * Make `mat` read its textures at a point inside each triangle. With antialiasing, a pixel a
 * triangle only partly covers is otherwise shaded at the pixel centre, outside the triangle; on a
 * face seen nearly edge-on that lands far across the skin or armor sheet and draws a dotted line
 * of stray pixels along the box edges.
 */
export function sampleInsideTriangles(mat: THREE.Material): void {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <uv_pars_vertex>', CENTROID_UV_VERTEX);
    shader.fragmentShader = shader.fragmentShader.replace('#include <uv_pars_fragment>', CENTROID_UV_FRAGMENT);
  };
  mat.customProgramCacheKey = () => 'centroid-uv';
}
