import * as THREE from 'three/webgpu';
import {
  pass,
  mrt,
  output,
  emissive,
  renderOutput,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  float,
  mix,
  smoothstep,
  pow,
  dot,
  normalize,
  length,
  clamp,
  sin,
  cos,
  abs,
  max,
  fract,
  normalView,
  normalWorld,
  positionViewDirection,
  positionWorld,
  time,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';

export interface RenderSystem {
  renderer: THREE.WebGPURenderer;
  renderPipeline: THREE.RenderPipeline;
  boostUniform: { value: number };
  setSize: (w: number, h: number) => void;
  render: () => void;
  backendName: string;
}

export async function createRenderSystem(
  canvas: HTMLCanvasElement,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera
): Promise<RenderSystem> {
  const renderer = new THREE.WebGPURenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  await renderer.init();

  const backendName = (renderer.backend as unknown as { isWebGPUBackend?: boolean })?.isWebGPUBackend
    ? 'WebGPU'
    : 'WebGL2';

  // r183+ RenderPipeline (NOT deprecated EffectComposer or PostProcessing alias)
  const renderPipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera);

  // Single-pass Selective Bloom via MRT: only emissive objects glow!
  scenePass.setMRT(
    mrt({
      output,
      emissive,
    })
  );

  const scenePassColor = scenePass.getTextureNode('output');
  const emissivePass = scenePass.getTextureNode('emissive');

  // Tuned restrained selective bloom (zero haze over white hull or planet!)
  const bloomPass = bloom(emissivePass, 0.44, 0.42, 0.18);
  const hdrComposite = scenePassColor.add(bloomPass);

  // Dynamic boost uniform for subtle radial chromatic aberration
  const boostUniform = uniform(0.0);

  // Apply tone mapping & color transform first before AA
  renderPipeline.outputColorTransform = false;
  const toned = renderOutput(hdrComposite);

  // Subtle filmic radial vignette + extremely restrained grain + boost edge CA
  const screenUv = uv();
  const centered = screenUv.sub(vec2(0.5, 0.5));
  const dist = length(centered);
  const vignette = float(1.0).sub(smoothstep(float(0.42), float(0.95), dist).mul(0.30));

  // Subtle grain (high-frequency pseudo-random noise modulated gently)
  const grainSeed = dot(screenUv.add(vec2(fract(time.mul(3.17)), fract(time.mul(5.41)))), vec2(12.9898, 78.233));
  const grain = fract(sin(grainSeed).mul(43758.5453)).sub(0.5).mul(0.018);

  // Apply subtle RGB edge shift only during boost (uses sample offsets from toned texture?
  // Wait: toned is a Color/RenderOutput node, so apply subtle edge cyan-amber shift cleanly
  // without breaking node graph on WebGL2 fallback, plus direct brightness/vignette modulation.)
  const caTint = vec3(
    smoothstep(float(0.35), float(0.85), dist).mul(boostUniform).mul(0.045),
    float(0.0),
    smoothstep(float(0.35), float(0.85), dist).mul(boostUniform).mul(0.075)
  );
  const graded = vec4(
    clamp(toned.rgb.mul(vignette).add(vec3(grain)).add(caTint), vec3(0.0), vec3(1.0)),
    float(1.0)
  );

  // FXAA anti-aliasing on display-referred output
  renderPipeline.outputNode = fxaa(graded);

  return {
    renderer,
    renderPipeline,
    boostUniform,
    backendName,
    setSize: (w: number, h: number) => {
      renderer.setSize(w, h, false);
    },
    render: () => {
      renderPipeline.render();
    },
  };
}

/** Deep-space restrained sky dome shader (cold deep blue-black + subtle solar dust haze). */
export function createSpaceBackdropMaterial(sunDir: THREE.Vector3): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
  });
  const dir = normalize(positionWorld);
  const sDir = vec3(sunDir.x, sunDir.y, sunDir.z);

  // Base ultra-deep cold indigo-black (not pure #000, not purple neon!)
  const baseDark = vec3(0.010, 0.016, 0.030);
  const upperCold = vec3(0.016, 0.028, 0.052);
  const horizonBand = pow(float(1.0).sub(abs(dir.y.sub(0.06))), float(3.8));

  // Very subtle galactic plane dust scatter
  const bandTilt = dir.y.mul(0.75).add(dir.x.mul(0.42)).sub(dir.z.mul(0.18));
  const milky = pow(clamp(float(1.0).sub(abs(bandTilt).mul(1.85)), 0.0, 1.0), float(2.8));
  const wisp = sin(dir.x.mul(7.0).add(dir.z.mul(4.5))).mul(0.5).add(0.5);
  const nebulaColor = vec3(0.024, 0.044, 0.078).mul(milky).mul(wisp.mul(0.55).add(0.45));

  // Warm gold solar scatter concentrated softly around Helios direction
  const sunDot = max(dot(dir, normalize(sDir)), float(0.0));
  const warmGlow = pow(sunDot, float(14.0)).mul(0.24);
  const warmWide = pow(sunDot, float(3.6)).mul(0.065);
  const sunScatter = vec3(0.95, 0.68, 0.36).mul(warmGlow.add(warmWide));

  const col = mix(baseDark, upperCold, horizonBand.mul(0.55)).add(nebulaColor).add(sunScatter);
  mat.colorNode = col;
  return mat;
}

/** Gas giant Fresnel atmospheric rim shell lit cleanly by sun direction. */
export function createAtmosphereRimMaterial(sunDir: THREE.Vector3): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    roughness: 1.0,
    metalness: 0.0,
  });
  const ndv = clamp(dot(normalize(normalView), normalize(positionViewDirection)), 0.0, 1.0);
  const rim = pow(float(1.0).sub(ndv), float(3.1));

  const sDir = normalize(vec3(sunDir.x, sunDir.y, sunDir.z));
  const sunLit = smoothstep(float(-0.28), float(0.55), dot(normalize(normalWorld), sDir));
  const dayColor = vec3(0.52, 0.72, 0.98);
  const terminatorColor = vec3(0.96, 0.68, 0.36);
  const rimTint = mix(terminatorColor, dayColor, smoothstep(float(0.05), float(0.62), sunLit));

  const alpha = rim.mul(sunLit.mul(0.92).add(0.08)).mul(0.95);
  mat.colorNode = vec3(0.0);
  mat.emissiveNode = rimTint.mul(alpha).mul(0.92);
  mat.opacityNode = alpha;
  return mat;
}

/** Translucent icy planetary rings with analytic planet-sphere shadow projection! */
export function createPlanetRingMaterial(
  ringTex: THREE.Texture,
  planetCenter: THREE.Vector3,
  planetRadius: number,
  sunDir: THREE.Vector3,
  innerRadius: number,
  outerRadius: number
): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const pCenter = vec3(planetCenter.x, planetCenter.y, planetCenter.z);
  const sDir = normalize(vec3(sunDir.x, sunDir.y, sunDir.z));

  const rel = positionWorld.sub(pCenter);
  const rDist = length(rel);
  const radialT = clamp(
    rDist.sub(float(innerRadius)).div(float(outerRadius - innerRadius)),
    0.0,
    1.0
  );

  // Sample procedural Cassini ringlet texture by radial distance
  const ringSample = uv();
  // Use custom geometry UVs mapped linearly (inner->outer = u 0->1)
  void radialT;
  const texCol = texture(ringTex, ringSample);

  // Analytic ray-sphere shadow cast by the gas giant onto its own rings!
  const proj = dot(rel, sDir);
  const perp = rel.sub(sDir.mul(proj));
  const perpDist = length(perp);
  // Shadow applies when point is on opposite side of planet from sun (proj < 0)
  const inShadowSide = smoothstep(float(2.0), float(-8.0), proj);
  const inCylinder = float(1.0).sub(
    smoothstep(float(planetRadius * 0.90), float(planetRadius * 1.03), perpDist)
  );
  const shadow = float(1.0).sub(inShadowSide.mul(inCylinder).mul(0.90));

  // Subtle warm golden forward scatter from Helios backlight
  const viewDir = normalize(positionViewDirection);
  const backGlow = pow(max(dot(viewDir.negate(), sDir), float(0.0)), float(4.0)).mul(0.28);
  const litColor = texCol.rgb.mul(vec3(1.02, 0.94, 0.84)).mul(shadow.mul(0.88).add(0.12));
  const finalCol = litColor.add(vec3(0.96, 0.72, 0.42).mul(backGlow).mul(texCol.a).mul(shadow));

  mat.colorNode = finalCol;
  mat.opacityNode = texCol.a.mul(0.90);
  return mat;
}

/** Sun core + smooth multi-falloff golden corona disc (drives selective bloom!). */
export function createCoronaHaloMaterial(): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    roughness: 1.0,
    metalness: 0.0,
  });
  const d = length(uv().sub(vec2(0.5, 0.5))).mul(2.0);
  const core = pow(clamp(float(1.0).sub(d.mul(4.2)), 0.0, 1.0), float(2.6));
  const innerCorona = pow(clamp(float(1.0).sub(d.mul(1.65)), 0.0, 1.0), float(3.8)).mul(0.78);
  const outerCorona = pow(clamp(float(1.0).sub(d), 0.0, 1.0), float(5.2)).mul(0.28);

  // Razor-thin cinematic horizontal anamorphic streak (NO fat triangular pinch!)
  const p = uv().sub(vec2(0.5, 0.5));
  const anamorphic = pow(clamp(float(1.0).sub(abs(p.y).mul(92.0)), 0.0, 1.0), float(2.4))
    .mul(pow(clamp(float(1.0).sub(abs(p.x).mul(2.1)), 0.0, 1.0), float(2.2)))
    .mul(0.36);

  const colCore = vec3(1.0, 0.95, 0.84).mul(core.mul(2.3));
  const colMid = vec3(1.0, 0.68, 0.30).mul(innerCorona);
  const colOut = vec3(0.84, 0.42, 0.16).mul(outerCorona);
  const colStreak = vec3(1.0, 0.82, 0.54).mul(anamorphic);
  const total = colCore.add(colMid).add(colOut).add(colStreak);

  mat.colorNode = vec3(0.0);
  mat.emissiveNode = total;
  mat.opacityNode = clamp(core.add(innerCorona).add(outerCorona).add(anamorphic), 0.0, 1.0);
  return mat;
}

/** Animated ion engine thruster plume material (stretches & heats up on boost!). */
export function createIonPlumeMaterial(boostNode: { value: number }): {
  material: THREE.MeshStandardNodeMaterial;
  intensityUniform: { value: number };
} {
  const mat = new THREE.MeshStandardNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    roughness: 1.0,
    metalness: 0.0,
  });
  const intensityUniform = uniform(1.0);
  void boostNode;
  const vUv = uv();
  // Cone UV after rotateX(PI/2) + translate: v=1 at nozzle lip (z=0), v=0 at tapered tail tip (z=+length)
  const along = clamp(vUv.y, 0.0, 1.0);
  const flicker = sin(along.mul(30.0).sub(time.mul(38.0))).mul(0.10).add(0.90);
  const shockDiamond = pow(sin(along.mul(24.0).add(time.mul(26.0))).mul(0.5).add(0.5), float(4.0)).mul(0.52);

  // Smooth exponential taper to zero at tail so plumes NEVER cut off flat!
  const tailFade = pow(along, float(2.65)).mul(smoothstep(float(0.0), float(0.22), along));
  const lipSoft = smoothstep(float(1.0), float(0.92), along);
  const fade = tailFade.mul(lipSoft);

  // Rich electric sapphire-cyan outer sheath + tight hot white-cyan plasma core near nozzle
  const coreCol = vec3(0.76, 0.96, 1.0);
  const edgeCol = vec3(0.05, 0.44, 0.96);
  const col = mix(edgeCol, coreCol, pow(along, float(2.4)).mul(0.72).add(shockDiamond.mul(0.28).mul(along)));
  const finalCol = col.mul(fade).mul(flicker).mul(intensityUniform).mul(1.75);

  mat.colorNode = vec3(0.0);
  mat.emissiveNode = finalCol;
  mat.opacityNode = clamp(fade.mul(0.88).mul(intensityUniform), 0.0, 1.0);
  return { material: mat, intensityUniform };
}

/** Bright energy gate ring shader (restrained cyan-gold industrial beacon). */
export function createEnergyGateMaterial(): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    roughness: 1.0,
    metalness: 0.0,
  });
  const pulse = sin(time.mul(3.2).add(uv().x.mul(18.0))).mul(0.15).add(0.85);
  const col = vec3(0.28, 0.84, 1.0).mul(pulse).mul(1.5);
  mat.colorNode = vec3(0.0);
  mat.emissiveNode = col;
  mat.opacityNode = float(0.95);
  return mat;
}
