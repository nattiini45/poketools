/**
 * The page the bake renders in (headless Chrome, WebGL): three.js loads one GLB, swaps its
 * materials for a three-step toon ramp, frames it from the front and returns a PNG with alpha.
 */

export const BAKE_ORIGIN = 'http://bake.local';
export const RENDER_SIZE = 768;

export const BAKE_PAGE = `<!doctype html><html><head><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
</head><body style="margin:0;background:transparent">
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
const SIZE = ${RENDER_SIZE};
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(SIZE, SIZE);
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);
const draco = new DRACOLoader().setDecoderPath('/three/examples/jsm/libs/draco/gltf/');
const loader = new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
const ramp = new THREE.DataTexture(new Uint8Array([96, 176, 255]), 3, 1, THREE.RedFormat);
ramp.minFilter = THREE.NearestFilter;
ramp.magFilter = THREE.NearestFilter;
ramp.needsUpdate = true;
window.renderPlate = async (url) => {
  const gltf = await loader.loadAsync(url);
  const root = gltf.scene;
  const idle = gltf.animations.find((a) => /idle/i.test(a.name));
  if (idle) {
    const mixer = new THREE.AnimationMixer(root);
    mixer.clipAction(idle).play();
    mixer.update(0.5);
  }
  root.traverse((o) => {
    if (!o.isMesh) return;
    const toon = (m) => new THREE.MeshToonMaterial({ map: m.map ?? null, color: m.color ? m.color.clone() : new THREE.Color(1, 1, 1), gradientMap: ramp, transparent: !!m.transparent, alphaTest: m.alphaTest || 0, side: m.side, opacity: m.opacity ?? 1 });
    o.material = Array.isArray(o.material) ? o.material.map(toon) : toon(o.material);
    o.frustumCulled = false;
  });
  const scene = new THREE.Scene();
  scene.add(root);
  scene.add(new THREE.AmbientLight(0xffffff, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(1.2, 2, 3);
  scene.add(key);
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root, true);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const camera = new THREE.PerspectiveCamera(20, 1, 0.001, 10000);
  const elevation = (8 * Math.PI) / 180;
  const radius = Math.max(size.x, size.y, size.z) * 0.5 * Math.SQRT2;
  const dist = (radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.02;
  camera.position.set(center.x, center.y + Math.sin(elevation) * dist, center.z + Math.cos(elevation) * dist);
  camera.lookAt(center);
  camera.near = dist / 100;
  camera.far = dist * 10;
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  const png = renderer.domElement.toDataURL('image/png');
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry.dispose();
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      m.map?.dispose();
      m.dispose();
    }
  });
  return { png, posed: !!idle };
};
window.bakeReady = true;
</script></body></html>`;
