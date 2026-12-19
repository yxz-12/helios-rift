import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createHullPanelMaps } from './proceduralTextures';

export interface LoadedShip {
  root: THREE.Group;
  size: THREE.Vector3;
  emissiveIon: THREE.MeshStandardMaterial[];
  emissiveNav: THREE.MeshStandardMaterial[];
  source: 'glb' | 'procedural';
}

export interface LoadedRingModule {
  root: THREE.Group;
  size: THREE.Vector3;
  source: 'glb' | 'procedural';
}

function centerObjectAtOrigin(obj: THREE.Object3D): THREE.Vector3 {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  obj.position.sub(center);
  obj.updateMatrixWorld(true);
  return size;
}

function tuneLoadedMaterial(
  mat: THREE.Material,
  meshName: string,
  anisotropy: number,
  ionMats: THREE.MeshStandardMaterial[],
  navMats: THREE.MeshStandardMaterial[]
): void {
  if (!(mat instanceof THREE.MeshStandardMaterial)) return;
  if (mat.map) mat.map.anisotropy = anisotropy;
  if (mat.roughnessMap) mat.roughnessMap.anisotropy = anisotropy;
  if (mat.normalMap) mat.normalMap.anisotropy = anisotropy;
  if (mat.metalnessMap) mat.metalnessMap.anisotropy = anisotropy;

  const nm = (meshName + ' ' + mat.name).toLowerCase();
  if (nm.includes('emissive') || nm.includes('ioncore') || nm.includes('nav')) {
    if (nm.includes('ion')) {
      mat.emissiveIntensity = 1.9;
      ionMats.push(mat);
    } else if (nm.includes('nav')) {
      mat.emissiveIntensity = 1.75;
      navMats.push(mat);
    } else if (nm.includes('blue')) {
      mat.emissiveIntensity = 1.5;
    } else if (nm.includes('amber')) {
      mat.emissiveIntensity = 1.65;
    } else {
      mat.emissiveIntensity = 1.4;
    }
  } else {
    // Keep non-emissive hull & armor crisp with zero bloom bleed
    mat.emissiveIntensity = 0.0;
    if (nm.includes('ceramic')) {
      mat.envMapIntensity = 0.95;
    } else if (nm.includes('canopy')) {
      mat.envMapIntensity = 1.65;
      mat.roughness = 0.08;
      mat.metalness = 0.88;
    } else if (nm.includes('titanium') || nm.includes('nozzle')) {
      mat.envMapIntensity = 1.25;
    } else if (nm.includes('ring_armor') || nm.includes('ringarmor')) {
      mat.envMapIntensity = 1.0;
    }
  }
  mat.needsUpdate = true;
}

/** Procedural fallback ship (used only if public/models/ship.glb fails to load). */
export function buildProceduralShip(): LoadedShip {
  const root = new THREE.Group();
  const cMaps = createHullPanelMaps(512, 'ceramic');
  const tMaps = createHullPanelMaps(512, 'titanium');
  const ceramic = new THREE.MeshStandardMaterial({
    map: cMaps.map,
    roughnessMap: cMaps.roughnessMap,
    bumpMap: cMaps.bumpMap,
    bumpScale: 0.03,
    roughness: 0.56,
    metalness: 0.08,
  });
  const titanium = new THREE.MeshStandardMaterial({
    map: tMaps.map,
    roughnessMap: tMaps.roughnessMap,
    bumpMap: tMaps.bumpMap,
    bumpScale: 0.025,
    roughness: 0.34,
    metalness: 0.82,
  });
  const ionMat = new THREE.MeshStandardMaterial({
    color: 0x3ec8ff,
    emissive: 0x26b4ff,
    emissiveIntensity: 2.0,
    roughness: 0.2,
  });

  const hull = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.72, 6.2), ceramic);
  root.add(hull);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(1.1, 2.2, 6), ceramic);
  nose.rotation.x = -Math.PI / 2;
  nose.position.z = -4.2;
  root.add(nose);

  const wingGeo = new THREE.BoxGeometry(6.4, 0.16, 2.8);
  const wings = new THREE.Mesh(wingGeo, ceramic);
  wings.position.set(0, -0.05, 1.3);
  root.add(wings);

  for (const sx of [-0.62, 0.62]) {
    const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 1.1, 20), titanium);
    noz.rotation.x = Math.PI / 2;
    noz.position.set(sx, 0.05, 3.4);
    root.add(noz);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.1, 16), ionMat);
    core.rotation.x = Math.PI / 2;
    core.position.set(sx, 0.05, 3.92);
    root.add(core);
  }

  const size = centerObjectAtOrigin(root);
  return { root, size, emissiveIon: [ionMat], emissiveNav: [], source: 'procedural' };
}

/** Procedural fallback Dyson ring segment (used only if GLB fails to load). */
export function buildProceduralRingModule(): LoadedRingModule {
  const root = new THREE.Group();
  const tMaps = createHullPanelMaps(512, 'titanium');
  const mat = new THREE.MeshStandardMaterial({
    map: tMaps.map,
    roughnessMap: tMaps.roughnessMap,
    bumpMap: tMaps.bumpMap,
    bumpScale: 0.04,
    roughness: 0.44,
    metalness: 0.7,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(15, 3.2, 5.2), mat);
  root.add(body);
  const size = centerObjectAtOrigin(root);
  return { root, size, source: 'procedural' };
}

export async function loadShipAsset(anisotropy = 4): Promise<LoadedShip> {
  const loader = new GLTFLoader();
  try {
    const gltf = await loader.loadAsync('./models/ship.glb');
    const wrapper = new THREE.Group();
    const model = gltf.scene;
    const ionMats: THREE.MeshStandardMaterial[] = [];
    const navMats: THREE.MeshStandardMaterial[] = [];

    model.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          tuneLoadedMaterial(m, child.name, anisotropy, ionMats, navMats);
        }
      }
    });

    wrapper.add(model);
    const size = centerObjectAtOrigin(model);
    // Normalize ship visual scale cleanly to ~6.4m wingspan
    const targetSpan = 6.2;
    const scale = targetSpan / Math.max(size.x, 1e-3);
    wrapper.scale.setScalar(scale);
    size.multiplyScalar(scale);

    return { root: wrapper, size, emissiveIon: ionMats, emissiveNav: navMats, source: 'glb' };
  } catch (err) {
    console.warn('[assets] ship.glb fallback to procedural:', err);
    return buildProceduralShip();
  }
}

export async function loadRingModuleAsset(anisotropy = 4): Promise<LoadedRingModule> {
  const loader = new GLTFLoader();
  try {
    const gltf = await loader.loadAsync('./models/ring_module.glb');
    const wrapper = new THREE.Group();
    const model = gltf.scene;
    const dummyA: THREE.MeshStandardMaterial[] = [];
    const dummyB: THREE.MeshStandardMaterial[] = [];

    model.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = false;
        child.receiveShadow = true;
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          tuneLoadedMaterial(m, child.name, anisotropy, dummyA, dummyB);
        }
      }
    });

    wrapper.add(model);
    const size = centerObjectAtOrigin(model);
    return { root: wrapper, size, source: 'glb' };
  } catch (err) {
    console.warn('[assets] ring_module.glb fallback to procedural:', err);
    return buildProceduralRingModule();
  }
}
