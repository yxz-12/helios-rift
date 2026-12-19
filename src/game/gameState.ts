import * as THREE from 'three/webgpu';
import {
  createGasGiantTexture,
  createPlanetRingTexture,
} from '../assets/proceduralTextures';
import {
  LoadedRingModule,
  LoadedShip,
  loadRingModuleAsset,
  loadShipAsset,
} from '../assets/modelLoader';
import {
  createAtmosphereRimMaterial,
  createCoronaHaloMaterial,
  createEnergyGateMaterial,
  createIonPlumeMaterial,
  createPlanetRingMaterial,
  createSpaceBackdropMaterial,
} from '../render/pipeline';
import { SoundEngine } from '../audio/soundEngine';
import { HudController } from '../ui/hud';

type GamePhase = 'title' | 'playing' | 'gameover';

interface GateEntity {
  group: THREE.Group;
  z: number;
  x: number;
  y: number;
  radius: number;
  collected: boolean;
  ringMesh: THREE.Mesh;
}

interface ObstacleEntity {
  group: THREE.Group;
  halfSize: THREE.Vector3;
  spinSpeed: number;
  nearMissed: boolean;
  hit: boolean;
  isCoronaPulse?: boolean;
}

function createEquirectangularEnv(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Deep cool steel space gradient
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#182840');
  grad.addColorStop(0.45, '#1e2c3e');
  grad.addColorStop(0.55, '#0b1018');
  grad.addColorStop(1.0, '#05080f');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Warm gold solar key reflection lobe (matches sun direction)
  const sun = ctx.createRadialGradient(w * 0.72, h * 0.28, 4, w * 0.72, h * 0.28, 120);
  sun.addColorStop(0.0, 'rgba(255, 224, 174, 0.95)');
  sun.addColorStop(0.28, 'rgba(235, 170, 96, 0.45)');
  sun.addColorStop(1.0, 'rgba(235, 170, 96, 0.0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, w, h);

  // Cool blue planet bounce lobe
  const planet = ctx.createRadialGradient(w * 0.22, h * 0.42, 8, w * 0.22, h * 0.42, 130);
  planet.addColorStop(0.0, 'rgba(130, 176, 226, 0.62)');
  planet.addColorStop(0.45, 'rgba(84, 122, 168, 0.25)');
  planet.addColorStop(1.0, 'rgba(84, 122, 168, 0.0)');
  ctx.fillStyle = planet;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRadialRingGeometry(innerR: number, outerR: number, segs = 128): THREE.BufferGeometry {
  const geo = new THREE.RingGeometry(innerR, outerR, segs, 4);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uvAttr = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const r = Math.sqrt(x * x + y * y);
    const u = (r - innerR) / (outerR - innerR);
    const theta = (Math.atan2(y, x) + Math.PI) / (Math.PI * 2);
    uvAttr.setXY(i, u, theta);
  }
  uvAttr.needsUpdate = true;
  geo.rotateX(-Math.PI / 2);
  return geo;
}

export class HeliosRiftGame {
  public scene: THREE.Scene;
  public camera: THREE.PerspectiveCamera;
  private boostUniform: { value: number };
  private hud: HudController;
  private sound: SoundEngine;

  private phase: GamePhase = 'title';
  private shipGroup = new THREE.Group();
  private shipAsset: LoadedShip | null = null;
  private ringTemplate: LoadedRingModule | null = null;

  private plumeMeshes: THREE.Mesh[] = [];
  private plumeIntensity: { value: number } | null = null;

  private backdropRingGroup = new THREE.Group();
  private planetGroup = new THREE.Group();
  private gates: GateEntity[] = [];
  private obstacles: ObstacleEntity[] = [];
  private debrisMesh: THREE.InstancedMesh | null = null;
  private debrisMeta: Array<{ pos: THREE.Vector3; rot: THREE.Euler; scale: number; spin: number }> = [];
  private starLines: THREE.LineSegments | null = null;
  private starSeeds: Float32Array = new Float32Array(0);
  private bgStars: THREE.Points | null = null;

  // Ship physics state
  private shipPos = new THREE.Vector3(0, 0, 0);
  private shipVel = new THREE.Vector2(0, 0);
  private shipBank = 0;
  private shipPitch = 0;
  private steerTarget = new THREE.Vector2(0, 0);
  private keys = new Set<string>();
  private pointerBoosting = false;
  private pointerActive = false;

  // Run telemetry
  private speed = 64; // world units/s
  private distance = 0;
  private score = 0;
  private bestScore = 0;
  private multiplier = 1;
  private gateCount = 0;
  private energy = 1.0;
  private shields = 4;
  private readonly maxShields = 4;
  private invulnTimer = 0;
  private slingshotTimer = 0;
  private hitShake = 0;
  private timeScale = 1.0;
  private boostSmooth = 0;
  private elapsed = 0;
  private nextSpawnZ = -110;
  private spawnCounter = 0;
  private gateMat: THREE.MeshStandardNodeMaterial;
  private gateFrameMat: THREE.MeshStandardMaterial;
  private coronaMat: THREE.MeshStandardMaterial;
  private inShadowMode = true;
  private sunDir = new THREE.Vector3(0.54, 0.20, -0.82).normalize();

  private projVec = new THREE.Vector3();

  constructor(boostUniform: { value: number }) {
    this.boostUniform = boostUniform;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(54, window.innerWidth / window.innerHeight, 0.4, 1600);
    this.camera.position.set(0.8, 3.0, 12.2);
    this.camera.lookAt(0, 0.6, -24);

    try {
      this.bestScore = Number(localStorage.getItem('helios_rift_best') || '0') || 0;
    } catch {
      this.bestScore = 0;
    }

    this.sound = new SoundEngine();
    this.hud = new HudController(
      () => this.startGame(),
      () => this.sound.toggleMute()
    );

    this.gateMat = createEnergyGateMaterial();
    this.gateFrameMat = new THREE.MeshStandardMaterial({
      color: 0x3b4452,
      metalness: 0.85,
      roughness: 0.34,
    });
    this.coronaMat = new THREE.MeshStandardMaterial({
      color: 0x000000,
      emissive: 0xe68436,
      emissiveIntensity: 1.9,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.bindInputs();
  }

  public async init(anisotropy: number): Promise<void> {
    this.scene.environment = createEquirectangularEnv();
    this.scene.fog = new THREE.FogExp2(0x050912, 0.00145);

    this.buildLights();
    this.buildCosmicBackdrop();
    this.buildStarfieldAndSpeedLines();
    this.buildDebrisField();

    const [ship, ringMod] = await Promise.all([
      loadShipAsset(anisotropy),
      loadRingModuleAsset(anisotropy),
    ]);
    this.shipAsset = ship;
    this.ringTemplate = ringMod;

    this.setupShip();
    this.buildDysonMegastructureBackdrop();
    this.resetCorridor();
    this.setCorridorVisible(false);
    this.hud.setPhase('title');
  }

  private setCorridorVisible(vis: boolean): void {
    this.inShadowMode = !vis;
    for (const g of this.gates) g.group.visible = vis;
    for (const o of this.obstacles) o.group.visible = vis;
  }

  public getAssetSources(): { ship: string; ring: string } {
    return {
      ship: this.shipAsset?.source ?? 'none',
      ring: this.ringTemplate?.source ?? 'none',
    };
  }

  public startGame(): void {
    this.sound.unlock();
    this.phase = 'playing';
    this.distance = 0;
    this.score = 0;
    this.multiplier = 1;
    this.gateCount = 0;
    this.energy = 1.0;
    this.shields = this.maxShields;
    this.speed = 68;
    this.invulnTimer = 0;
    this.slingshotTimer = 0;
    this.hitShake = 0;
    this.timeScale = 1.0;
    this.shipPos.set(0, 0, 0);
    this.shipVel.set(0, 0);
    this.shipBank = 0;
    this.shipPitch = 0;
    this.steerTarget.set(0, 0);
    this.pointerBoosting = false;

    this.resetCorridor();
    this.setCorridorVisible(true);
    this.hud.setPhase('playing');
    this.hud.showToast('CORRIDOR ENGAGED', 'cyan', 1.2);
  }

  public forceBoostForDebug(on: boolean): void {
    this.pointerBoosting = on;
  }

  public getDebugTelemetry() {
    return {
      phase: this.phase,
      speed: Number(this.speed.toFixed(2)),
      boost: Number(this.boostSmooth.toFixed(3)),
      distance: Number(this.distance.toFixed(1)),
      score: Math.floor(this.score),
      shields: this.shields,
      energy: Number(this.energy.toFixed(2)),
      gates: this.gateCount,
      shipAsset: this.shipAsset?.source,
      ringAsset: this.ringTemplate?.source,
    };
  }

  private buildLights(): void {
    // Warm golden Helios key backlight casting crisp rim & highlights
    const sunKey = new THREE.DirectionalLight(0xffcf8d, 3.6);
    sunKey.position.copy(this.sunDir).multiplyScalar(140);
    this.scene.add(sunKey);

    // Cool steel-blue hemisphere fill so shadowed ceramic & titanium stay sculpted (never crushed black!)
    const hemi = new THREE.HemisphereLight(0x6e95cc, 0x162030, 1.35);
    this.scene.add(hemi);

    // Crisp cool rim/front fill from camera-right-above so cockpit & nose bevels gleam
    const fill = new THREE.DirectionalLight(0x8bb6f0, 1.55);
    fill.position.set(-45, 38, 70);
    this.scene.add(fill);

    // Subtle warm under-bounce from Dyson ring reflection
    const bounce = new THREE.DirectionalLight(0xd99b5d, 0.55);
    bounce.position.set(-20, -40, 25);
    this.scene.add(bounce);
  }

  private buildCosmicBackdrop(): void {
    // Deep cold blue-black sky dome
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(1150, 32, 24),
      createSpaceBackdropMaterial(this.sunDir)
    );
    this.scene.add(sky);

    // Helios Star (distant glowing disc + layered corona streaks)
    const sunPos = this.sunDir.clone().multiplyScalar(580);
    const corona = new THREE.Mesh(
      new THREE.PlaneGeometry(340, 340),
      createCoronaHaloMaterial()
    );
    corona.position.copy(sunPos);
    corona.lookAt(0, 0, 0);
    this.scene.add(corona);

    const sunCoreMat = new THREE.MeshStandardMaterial({
      color: 0xfff3dc,
      emissive: 0xffd288,
      emissiveIntensity: 3.0,
      roughness: 0.2,
    });
    const sunCore = new THREE.Mesh(new THREE.SphereGeometry(14, 24, 16), sunCoreMat);
    sunCore.position.copy(sunPos);
    this.scene.add(sunCore);

    // Giant Gas Planet ("Aurelia IV") occupying upper-left horizon like a movie poster!
    const planetPos = new THREE.Vector3(-126, 46, -345);
    const planetRadius = 96;
    this.planetGroup.position.copy(planetPos);
    this.scene.add(this.planetGroup);

    const planetTex = createGasGiantTexture();
    const planetMat = new THREE.MeshStandardMaterial({
      map: planetTex,
      roughness: 0.92,
      metalness: 0.0,
    });
    const planetMesh = new THREE.Mesh(new THREE.SphereGeometry(planetRadius, 64, 48), planetMat);
    planetMesh.rotation.z = THREE.MathUtils.degToRad(14);
    planetMesh.rotation.y = 0.65;
    this.planetGroup.add(planetMesh);

    // Fresnel atmospheric scattering halo shell
    const atmoMesh = new THREE.Mesh(
      new THREE.SphereGeometry(planetRadius * 1.045, 64, 48),
      createAtmosphereRimMaterial(this.sunDir)
    );
    this.planetGroup.add(atmoMesh);

    // Tilted translucent ice-crystal planetary ring with analytic sphere shadow
    const innerR = planetRadius * 1.32;
    const outerR = planetRadius * 2.48;
    const ringGeo = makeRadialRingGeometry(innerR, outerR, 144);
    const ringTex = createPlanetRingTexture();
    const ringMat = createPlanetRingMaterial(
      ringTex,
      planetPos,
      planetRadius,
      this.sunDir,
      innerR,
      outerR
    );
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.rotation.x = THREE.MathUtils.degToRad(19);
    ringMesh.rotation.z = THREE.MathUtils.degToRad(-24);
    this.planetGroup.add(ringMesh);
  }

  private buildStarfieldAndSpeedLines(): void {
    // Crisp multi-temperature starfield (white, subtle pale blue, rare warm gold)
    const count = 1800;
    const pos = new Float32Array(count * 3);
    const cols = new Float32Array(count * 3);
    const palette = [
      new THREE.Color(0xdbe8ff),
      new THREE.Color(0xf4f6fb),
      new THREE.Color(0xaecbff),
      new THREE.Color(0xf3d4a0),
    ];
    for (let i = 0; i < count; i++) {
      const r = 420 + Math.random() * 520;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi);
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      const c = palette[Math.floor(Math.random() * palette.length)];
      const dim = 0.45 + Math.random() * 0.55;
      cols[i * 3] = c.r * dim;
      cols[i * 3 + 1] = c.g * dim;
      cols[i * 3 + 2] = c.b * dim;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const mat = new THREE.PointsMaterial({
      size: 1.55,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.bgStars = new THREE.Points(geo, mat);
    this.scene.add(this.bgStars);

    // Dynamic radial speed-line stardust (subtle in cruise, sharp streaks in boost!)
    const lineCount = 150;
    this.starSeeds = new Float32Array(lineCount * 3);
    const lPos = new Float32Array(lineCount * 6);
    for (let i = 0; i < lineCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 10 + Math.random() * 38;
      this.starSeeds[i * 3] = Math.cos(ang) * rad;
      this.starSeeds[i * 3 + 1] = Math.sin(ang) * rad;
      this.starSeeds[i * 3 + 2] = -Math.random() * 240;
    }
    const lGeo = new THREE.BufferGeometry();
    lGeo.setAttribute('position', new THREE.BufferAttribute(lPos, 3));
    const lMat = new THREE.LineBasicMaterial({
      color: 0xaad8ff,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.starLines = new THREE.LineSegments(lGeo, lMat);
    this.scene.add(this.starLines);
  }

  private buildDebrisField(): void {
    const count = 165;
    // Higher-detail smooth-shaded rocky asteroids so they never look low-poly/origami
    const rockGeo = new THREE.DodecahedronGeometry(1.0, 2);
    const p = rockGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i);
      const vy = p.getY(i);
      const vz = p.getZ(i);
      const n =
        0.82 +
        0.18 * Math.sin(vx * 3.1 + vy * 2.4 + vz * 1.9) +
        0.10 * Math.cos(vx * 5.7 - vz * 4.3);
      p.setXYZ(i, vx * n, vy * n * 0.80, vz * n);
    }
    rockGeo.computeVertexNormals();
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x525864,
      roughness: 0.78,
      metalness: 0.32,
      flatShading: false,
    });
    const inst = new THREE.InstancedMesh(rockGeo, rockMat, count);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      // Keep the central sightline & planet face cleaner (wider ring clearance!)
      const rad = 36 + Math.random() * 68;
      const pos = new THREE.Vector3(
        Math.cos(ang) * rad,
        Math.sin(ang) * rad * 0.72,
        -Math.random() * 440
      );
      const rot = new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      const scale = 0.45 + Math.random() * 1.9;
      const spin = (Math.random() - 0.5) * 0.5;
      this.debrisMeta.push({ pos, rot, scale, spin });
      dummy.position.copy(pos);
      dummy.rotation.copy(rot);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    this.debrisMesh = inst;
    this.scene.add(inst);
  }

  private buildDysonMegastructureBackdrop(): void {
    // Sweeping giant fractured Dyson ring arc framing the midground composition!
    if (!this.ringTemplate) return;
    this.backdropRingGroup.position.set(16, -24, -185);
    this.backdropRingGroup.rotation.set(
      THREE.MathUtils.degToRad(24),
      THREE.MathUtils.degToRad(-28),
      THREE.MathUtils.degToRad(32)
    );
    const arcRadius = 112;
    const count = 9;
    for (let i = 0; i < count; i++) {
      // Leave dramatic fractured gaps!
      if (i === 4) continue;
      const ang = -0.95 + i * 0.24;
      const seg = this.ringTemplate.root.clone(true);
      seg.position.set(
        Math.sin(ang) * arcRadius,
        0,
        Math.cos(ang) * arcRadius
      );
      seg.rotation.y = ang;
      seg.scale.setScalar(2.4);
      if (i === 3 || i === 5) {
        seg.rotation.z += 0.11 * (i === 3 ? -1 : 1);
      }
      this.backdropRingGroup.add(seg);
    }
    this.scene.add(this.backdropRingGroup);
  }

  private setupShip(): void {
    if (!this.shipAsset) return;
    this.shipGroup.add(this.shipAsset.root);

    // Attach twin animated TSL ion engine plumes strictly behind the two nozzle bells!
    // In ship coordinates (normalized to span ~6.2m), nozzles sit around x=±0.59, y=+0.08, z=+3.45
    const plumeRes = createIonPlumeMaterial(this.boostUniform);
    this.plumeIntensity = plumeRes.intensityUniform;

    // Tapered supersonic ion cone: lip WIDE (0.31) at nozzle (z=0), tail sharp POINT (0.015) aft (z=+4.4)
    const taperedGeo = new THREE.CylinderGeometry(0.31, 0.015, 4.4, 24, 1, true);
    taperedGeo.rotateX(-Math.PI / 2);
    taperedGeo.translate(0, 0, 2.2);

    const spanScale = this.shipAsset.size.x / 6.75;
    for (const sx of [-0.60, 0.60]) {
      const p = new THREE.Mesh(taperedGeo, plumeRes.material);
      p.position.set(sx * spanScale, 0.08 * spanScale, 3.65 * spanScale);
      this.shipGroup.add(p);
      this.plumeMeshes.push(p);
    }

    this.scene.add(this.shipGroup);
  }

  private clearCorridor(): void {
    for (const g of this.gates) this.scene.remove(g.group);
    this.gates = [];
    for (const o of this.obstacles) this.scene.remove(o.group);
    this.obstacles = [];
  }

  private resetCorridor(): void {
    this.clearCorridor();
    this.nextSpawnZ = -105;
    this.spawnCounter = 0;
    while (this.nextSpawnZ > -440) {
      this.spawnSegment(this.nextSpawnZ);
      this.nextSpawnZ -= 68;
    }
  }

  private spawnSegment(z: number): void {
    this.spawnCounter++;
    const cx = Math.sin(this.spawnCounter * 0.85) * 9.5;
    const cy = Math.cos(this.spawnCounter * 0.62) * 4.8;

    // 1. Spawn Energy Gate
    const gGroup = new THREE.Group();
    gGroup.position.set(cx, cy, z);

    const outerFrame = new THREE.Mesh(
      new THREE.TorusGeometry(6.8, 0.34, 8, 24),
      this.gateFrameMat
    );
    gGroup.add(outerFrame);

    // 4 industrial clamp brackets around gate frame
    for (let k = 0; k < 4; k++) {
      const a = k * (Math.PI / 2) + Math.PI / 4;
      const clamp = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.8, 0.9), this.gateFrameMat);
      clamp.position.set(Math.cos(a) * 6.95, Math.sin(a) * 6.95, 0);
      clamp.rotation.z = a + Math.PI / 2;
      gGroup.add(clamp);
    }

    const innerGlow = new THREE.Mesh(
      new THREE.TorusGeometry(6.2, 0.14, 10, 48),
      this.gateMat
    );
    gGroup.add(innerGlow);
    gGroup.visible = !this.inShadowMode;

    this.scene.add(gGroup);
    this.gates.push({
      group: gGroup,
      z,
      x: cx,
      y: cy,
      radius: 6.4,
      collected: false,
      ringMesh: innerGlow,
    });

    // 2. Spawn Dyson Ring Wreckage obstacles flanking/crossing nearby (avoid blocking gate center!)
    if (this.ringTemplate && this.spawnCounter >= 2) {
      const obsCount = this.spawnCounter % 3 === 0 ? 2 : 1;
      for (let i = 0; i < obsCount; i++) {
        const side = i === 0 ? (this.spawnCounter % 2 === 0 ? 1 : -1) : -1;
        const oz = z + 26 + i * 14;
        const ox = side * (11 + Math.random() * 8) - (i === 0 ? cx * 0.25 : 0);
        const oy = (Math.random() - 0.5) * 9;

        const wGroup = this.ringTemplate.root.clone(true);
        const sc = 0.72 + Math.random() * 0.42;
        wGroup.scale.setScalar(sc);
        wGroup.position.set(ox, oy, oz);
        wGroup.rotation.set(
          (Math.random() - 0.5) * 0.5,
          Math.random() * Math.PI * 2,
          (Math.random() - 0.5) * 0.65
        );
        wGroup.visible = !this.inShadowMode;
        this.scene.add(wGroup);

        const halfSize = new THREE.Vector3(
          this.ringTemplate.size.x * sc * 0.42,
          this.ringTemplate.size.y * sc * 0.46,
          this.ringTemplate.size.z * sc * 0.42
        );
        this.obstacles.push({
          group: wGroup,
          halfSize,
          spinSpeed: (Math.random() - 0.5) * 0.16,
          nearMissed: false,
          hit: false,
        });
      }
    }

    // 3. Occasional subtle Corona Pulse hazard sweep ring every 6 segments
    if (this.spawnCounter % 6 === 0 && this.spawnCounter >= 6) {
      const cGroup = new THREE.Group();
      const pulseRing = new THREE.Mesh(
        new THREE.TorusGeometry(13.5, 0.22, 8, 64),
        this.coronaMat
      );
      cGroup.add(pulseRing);
      cGroup.position.set(0, 0, z - 30);
      this.scene.add(cGroup);
      this.obstacles.push({
        group: cGroup,
        halfSize: new THREE.Vector3(13.5, 13.5, 1.2),
        spinSpeed: 0.45,
        nearMissed: false,
        hit: false,
        isCoronaPulse: true,
      });
    }
  }

  private bindInputs(): void {
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code === 'Space' && this.phase === 'playing') {
        e.preventDefault();
      }
      if (e.code === 'Enter' && this.phase !== 'playing') {
        this.startGame();
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('pointermove', (e) => {
      if (this.phase !== 'playing') return;
      this.pointerActive = true;
      const nx = (e.clientX / window.innerWidth) * 2 - 1;
      const ny = -(e.clientY / window.innerHeight) * 2 + 1;
      this.steerTarget.set(
        THREE.MathUtils.clamp(nx * 1.15, -1, 1),
        THREE.MathUtils.clamp(ny * 1.15, -1, 1)
      );
    });
    window.addEventListener('pointerdown', (e) => {
      if (this.phase !== 'playing') return;
      if ((e.target as HTMLElement).closest('button')) return;
      this.pointerBoosting = true;
    });
    window.addEventListener('pointerup', () => {
      this.pointerBoosting = false;
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.pointerBoosting = false;
    });
  }

  public update(rawDt: number): void {
    const dt = Math.min(rawDt, 0.05);
    this.elapsed += dt;

    // Slow majestic planetary & Dyson ring rotation
    this.planetGroup.rotation.y += dt * 0.008;
    this.backdropRingGroup.rotation.z += dt * 0.012;

    if (this.phase === 'title' || this.phase === 'gameover') {
      this.updateCinematicIdle(dt);
      return;
    }

    // Smooth recovery from near-miss slow-motion micro-dip
    this.timeScale = THREE.MathUtils.lerp(this.timeScale, 1.0, dt * 3.8);
    const gdt = dt * this.timeScale;

    // Input aggregation (WASD / Arrows override mouse gently when pressed)
    let kx = 0;
    let ky = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) ky += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) ky -= 1;

    if (kx !== 0 || ky !== 0) {
      this.pointerActive = false;
      this.steerTarget.x = THREE.MathUtils.lerp(this.steerTarget.x, kx, dt * 7.5);
      this.steerTarget.y = THREE.MathUtils.lerp(this.steerTarget.y, ky, dt * 7.5);
    } else if (!this.pointerActive) {
      this.steerTarget.multiplyScalar(Math.max(0, 1 - dt * 5.0));
    }

    // Boost logic
    const wantsBoost = this.pointerBoosting || this.keys.has('Space');
    const isBoosting = wantsBoost && this.energy > 0.04;
    if (isBoosting) {
      this.energy = Math.max(0, this.energy - dt * 0.34);
    } else {
      this.energy = Math.min(1, this.energy + dt * 0.14);
    }
    this.boostSmooth = THREE.MathUtils.lerp(this.boostSmooth, isBoosting ? 1.0 : 0.0, dt * 6.5);
    this.boostUniform.value = this.boostSmooth;

    if (this.slingshotTimer > 0) this.slingshotTimer -= dt;
    if (this.invulnTimer > 0) this.invulnTimer -= dt;
    if (this.hitShake > 0) this.hitShake = Math.max(0, this.hitShake - dt * 2.8);

    // Forward speed evolution
    const cruiseTarget = 68 + Math.min(48, this.distance * 0.012);
    const boostBonus = isBoosting ? 58 : 0;
    const slingBonus = this.slingshotTimer > 0 ? 34 : 0;
    this.speed = THREE.MathUtils.lerp(this.speed, cruiseTarget + boostBonus + slingBonus, dt * 4.5);

    // Ship lateral velocity & damped bank/pitch feel
    const maxX = 16.5;
    const maxY = 9.2;
    const targetX = this.steerTarget.x * maxX;
    const targetY = this.steerTarget.y * maxY;
    const dx = targetX - this.shipPos.x;
    const dy = targetY - this.shipPos.y;
    this.shipVel.x = THREE.MathUtils.lerp(this.shipVel.x, dx * 5.6, dt * 8.5);
    this.shipVel.y = THREE.MathUtils.lerp(this.shipVel.y, dy * 5.6, dt * 8.5);
    this.shipPos.x = THREE.MathUtils.clamp(this.shipPos.x + this.shipVel.x * gdt, -maxX, maxX);
    this.shipPos.y = THREE.MathUtils.clamp(this.shipPos.y + this.shipVel.y * gdt, -maxY, maxY);

    const targetBank = THREE.MathUtils.clamp(-this.shipVel.x * 0.022, -0.68, 0.68);
    const targetPitch = THREE.MathUtils.clamp(this.shipVel.y * 0.014, -0.32, 0.32);
    this.shipBank = THREE.MathUtils.lerp(this.shipBank, targetBank, dt * 7.5);
    this.shipPitch = THREE.MathUtils.lerp(this.shipPitch, targetPitch, dt * 7.5);

    this.shipGroup.position.set(this.shipPos.x, this.shipPos.y, 0);
    this.shipGroup.rotation.set(this.shipPitch, -this.shipVel.x * 0.004, this.shipBank);

    // Ion plume stretch & intensity
    const plumeLen = 0.85 + this.boostSmooth * 1.45 + (this.slingshotTimer > 0 ? 0.5 : 0);
    for (const p of this.plumeMeshes) {
      p.scale.set(1.0 + this.boostSmooth * 0.14, 1.0 + this.boostSmooth * 0.14, plumeLen);
    }
    if (this.plumeIntensity) {
      this.plumeIntensity.value = 0.95 + this.boostSmooth * 1.15;
    }
    if (this.shipAsset) {
      for (const m of this.shipAsset.emissiveIon) {
        m.emissiveIntensity = 1.7 + this.boostSmooth * 1.4;
      }
    }

    // Distance & score accumulation
    const stepZ = this.speed * gdt;
    this.distance += stepZ;
    this.score += stepZ * 0.8 * this.multiplier;

    // Move corridor elements toward camera (+Z)
    this.advanceWorld(stepZ, gdt);

    // Dynamic chase camera with FOV pull, inertia lag, and micro-shake
    const targetFov = 54 + this.boostSmooth * 12 + (this.slingshotTimer > 0 ? 5 : 0);
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, dt * 5.0);
    this.camera.updateProjectionMatrix();

    const shakeAmt = this.hitShake * 0.65;
    const camX = this.shipPos.x * 0.72 + (Math.random() - 0.5) * shakeAmt;
    const camY = this.shipPos.y * 0.66 + 2.85 + (Math.random() - 0.5) * shakeAmt;
    const camZ = 12.2 + this.boostSmooth * 2.1;
    this.camera.position.lerp(new THREE.Vector3(camX, camY, camZ), dt * 6.5);
    this.camera.lookAt(this.shipPos.x * 0.86, this.shipPos.y * 0.82 + 0.35, -34);

    // Audio modulation
    const speedNorm = THREE.MathUtils.clamp((this.speed - 60) / 100, 0, 1);
    this.sound.updateFlight(speedNorm, this.boostSmooth, true);

    // Update HUD telemetry & next gate marker
    this.updateHudSnapshot(dt, isBoosting);
  }

  private updateCinematicIdle(dt: number): void {
    // Graceful wallpaper patrol shot on title screen
    this.boostSmooth = THREE.MathUtils.lerp(this.boostSmooth, 0.0, dt * 3);
    this.boostUniform.value = 0.0;

    const bobX = Math.sin(this.elapsed * 0.42) * 1.15;
    const bobY = Math.cos(this.elapsed * 0.55) * 0.42 - 0.2;
    this.shipGroup.position.set(bobX, bobY, 0);
    this.shipGroup.rotation.set(
      Math.sin(this.elapsed * 0.55) * 0.03,
      Math.cos(this.elapsed * 0.42) * 0.05,
      -Math.cos(this.elapsed * 0.42) * 0.14
    );

    for (const p of this.plumeMeshes) {
      p.scale.set(0.92, 0.92, 0.90 + Math.sin(this.elapsed * 12) * 0.07);
    }
    if (this.plumeIntensity) this.plumeIntensity.value = 0.85;

    // Heroic 3/4 rear cinematic wallpaper camera framing gas giant + Dyson arc + ship cleanly!
    this.camera.fov = 50;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(
      2.8 + Math.sin(this.elapsed * 0.22) * 0.70,
      2.55 + Math.cos(this.elapsed * 0.18) * 0.24,
      11.2
    );
    this.camera.lookAt(-1.4, 0.95, -26);

    // Drift stardust & debris softly even on title screen so the world breathes!
    this.advanceBackdropMotion(dt * 24, dt);
    this.sound.updateFlight(0.05, 0, false);
  }

  private advanceBackdropMotion(stepZ: number, dt: number): void {
    // Speed lines
    if (this.starLines) {
      const attr = this.starLines.geometry.attributes.position as THREE.BufferAttribute;
      const count = this.starSeeds.length / 3;
      const streakLen = 1.6 + this.boostSmooth * 12.5 + (this.phase === 'playing' ? 1.8 : 0.4);
      for (let i = 0; i < count; i++) {
        let z = this.starSeeds[i * 3 + 2] + stepZ * (1.2 + this.boostSmooth * 0.9);
        if (z > 24) z -= 260;
        this.starSeeds[i * 3 + 2] = z;
        const x = this.starSeeds[i * 3];
        const y = this.starSeeds[i * 3 + 1];
        attr.setXYZ(i * 2, x, y, z);
        attr.setXYZ(i * 2 + 1, x, y, z - streakLen);
      }
      attr.needsUpdate = true;
      (this.starLines.material as THREE.LineBasicMaterial).opacity =
        this.phase === 'playing' ? 0.22 + this.boostSmooth * 0.50 : 0.14;
    }

    // Instanced debris
    if (this.debrisMesh) {
      const dummy = new THREE.Object3D();
      for (let i = 0; i < this.debrisMeta.length; i++) {
        const d = this.debrisMeta[i];
        d.pos.z += stepZ * 0.92;
        if (d.pos.z > 30) d.pos.z -= 430;
        d.rot.x += d.spin * dt;
        d.rot.y += d.spin * 0.7 * dt;
        dummy.position.copy(d.pos);
        dummy.rotation.copy(d.rot);
        dummy.scale.setScalar(d.scale);
        dummy.updateMatrix();
        this.debrisMesh.setMatrixAt(i, dummy.matrix);
      }
      this.debrisMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private advanceWorld(stepZ: number, dt: number): void {
    this.advanceBackdropMotion(stepZ, dt);

    // Move and test Energy Gates
    for (let i = this.gates.length - 1; i >= 0; i--) {
      const g = this.gates[i];
      g.group.position.z += stepZ;
      g.z = g.group.position.z;
      g.ringMesh.rotation.z += dt * 0.6;

      if (!g.collected && Math.abs(g.z) < 4.5) {
        const dx = this.shipPos.x - g.x;
        const dy = this.shipPos.y - g.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d <= g.radius + 1.2) {
          g.collected = true;
          g.ringMesh.visible = false;
          this.gateCount++;
          this.multiplier = Math.min(8, this.multiplier + 1);
          this.energy = Math.min(1, this.energy + 0.34);
          this.score += 500 * this.multiplier;
          this.sound.playGateCollect(this.multiplier);
          this.hud.showToast(`GATE LOCK ×${this.multiplier}`, 'cyan', 0.85);
        }
      }

      if (g.z > 32) {
        this.scene.remove(g.group);
        this.gates.splice(i, 1);
      }
    }

    // Move and test Obstacles (Wreckage & Corona Pulses)
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const o = this.obstacles[i];
      o.group.position.z += stepZ;
      o.group.rotation.z += o.spinSpeed * dt;
      const oz = o.group.position.z;

      if (Math.abs(oz) < o.halfSize.z + 2.8) {
        if (o.isCoronaPulse) {
          // Corona sweep ring: safe INSIDE inner opening or far outside — warns near rim
          const rad = Math.hypot(this.shipPos.x - o.group.position.x, this.shipPos.y - o.group.position.y);
          if (!o.hit && Math.abs(rad - 13.5) < 1.9) {
            o.hit = true;
            this.handleDamage('CORONA PULSE');
          }
        } else {
          const dx = Math.abs(this.shipPos.x - o.group.position.x);
          const dy = Math.abs(this.shipPos.y - o.group.position.y);
          const pad = 2.1; // ship approximate radius
          if (!o.hit && dx < o.halfSize.x + pad && dy < o.halfSize.y + pad) {
            o.hit = true;
            this.handleDamage('HULL IMPACT');
          } else if (
            !o.hit &&
            !o.nearMissed &&
            dx < o.halfSize.x + pad + 4.4 &&
            dy < o.halfSize.y + pad + 4.0
          ) {
            o.nearMissed = true;
            this.slingshotTimer = 1.45;
            this.timeScale = 0.72;
            this.hitShake = 0.36;
            this.energy = Math.min(1, this.energy + 0.25);
            this.score += 350 * this.multiplier;
            this.sound.playSlingshot();
            this.hud.showToast('SLINGSHOT BOOST', 'gold', 0.95);
          }
        }
      }

      if (oz > 40) {
        this.scene.remove(o.group);
        this.obstacles.splice(i, 1);
      }
    }

    // Keep corridor populated ahead
    let farthest = 0;
    for (const g of this.gates) {
      if (g.z < farthest) farthest = g.z;
    }
    while (farthest > -420) {
      farthest -= 68;
      this.spawnSegment(farthest);
    }
  }

  private handleDamage(reason: string): void {
    if (this.invulnTimer > 0) return;
    this.shields = Math.max(0, this.shields - 1);
    this.multiplier = 1;
    this.invulnTimer = 1.25;
    this.hitShake = 1.0;
    this.sound.playCollision();
    this.hud.showToast(reason, 'warn', 1.1);

    if (this.shields <= 0) {
      this.phase = 'gameover';
      if (this.score > this.bestScore) {
        this.bestScore = Math.floor(this.score);
        try {
          localStorage.setItem('helios_rift_best', String(this.bestScore));
        } catch {
          // ignore storage restrictions
        }
      }
      this.hud.setGameOverStats(this.distance / 1000, this.score, this.gateCount, this.bestScore);
      this.hud.setPhase('gameover');
    }
  }

  private updateHudSnapshot(dt: number, isBoosting: boolean): void {
    // Find nearest upcoming uncollected gate
    let nextGate: GateEntity | null = null;
    for (const g of this.gates) {
      if (!g.collected && g.z < -2) {
        if (!nextGate || g.z > nextGate.z) nextGate = g;
      }
    }

    let gx = 0;
    let gy = 0;
    let gVis = false;
    let gDist = 0;
    if (nextGate) {
      gDist = Math.abs(nextGate.z);
      this.projVec.set(nextGate.x, nextGate.y, nextGate.z).project(this.camera);
      if (this.projVec.z < 1.0) {
        gx = (this.projVec.x * 0.5 + 0.5) * window.innerWidth;
        gy = (-this.projVec.y * 0.5 + 0.5) * window.innerHeight;
        gx = THREE.MathUtils.clamp(gx, 40, window.innerWidth - 40);
        gy = THREE.MathUtils.clamp(gy, 40, window.innerHeight - 40);
        gVis = true;
      }
    }

    let statusText = 'NOMINAL';
    if (this.slingshotTimer > 0) statusText = 'SLINGSHOT';
    else if (isBoosting) statusText = 'OVERDRIVE';
    else if (this.shields <= 1) statusText = 'CRITICAL';

    this.hud.update(dt, {
      distanceKm: this.distance / 1000,
      score: this.score,
      multiplier: this.multiplier,
      gates: this.gateCount,
      speedKmS: this.speed * 0.022,
      energy: this.energy,
      shields: this.shields,
      maxShields: this.maxShields,
      statusText,
      reticleX: this.steerTarget.x * 0.55,
      reticleY: this.steerTarget.y * 0.45,
      gateScreenX: gx,
      gateScreenY: gy,
      gateVisible: gVis,
      gateDistM: gDist,
    });
  }
}
