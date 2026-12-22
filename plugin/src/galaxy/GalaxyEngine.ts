import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import type { GalaxyCallbacks, GalaxyData, GalaxySettings, NoteNode } from '../types';
import {
  layoutMultiverse,
  type FolderGalaxyDescriptor,
  type NodeLayoutPosition,
} from './lifecycle';
import {
  createBlackHoleShadowMaskMaterial,
  createBowShockMaterial,
  createCosmicWebPointsMaterial,
  createDeepFieldGalaxyMaterial,
  createDustRiverMaterial,
  createFibrousCoronaMaterial,
  createGalaxyPointsMaterial,
  createHIINurseryMaterial,
  createHoloFloorMaterial,
  createPhotosphereMaterial,
  createPolarJetMaterial,
  createProminenceMaterial,
  createProtoplanetaryDiskMaterial,
  createQuasarCoreMaterial,
  createSchwarzschildBlackHoleMaterial,
  createSkyStarfieldMaterial,
  createStarBillboardMaterial,
  createStarkHoloSphereMaterial,
  createStraightPolarJetMaterial,
  createSuperclusterLensingArcMaterial,
} from './shaders';

type QualityLevel = GalaxySettings['quality'];
export type CameraPreset = 'cosmic-web' | 'three-quarter' | 'face-on' | 'edge-on' | 'nebula';

interface QualityConfig {
  bulgePerGalaxy: number;
  armsPerGalaxy: number;
  hiiPerGalaxy: number;
  dustPerGalaxy: number;
  webParticles: number;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
}

const QUALITY_PRESETS: Record<QualityLevel, QualityConfig> = {
  low: {
    bulgePerGalaxy: 2000,
    armsPerGalaxy: 5200,
    hiiPerGalaxy: 340,
    dustPerGalaxy: 850,
    webParticles: 16000,
    bloomStrength: 0.48,
    bloomRadius: 0.42,
    bloomThreshold: 1.05,
  },
  medium: {
    bulgePerGalaxy: 3400,
    armsPerGalaxy: 9000,
    hiiPerGalaxy: 600,
    dustPerGalaxy: 1400,
    webParticles: 26000,
    bloomStrength: 0.56,
    bloomRadius: 0.48,
    bloomThreshold: 1.04,
  },
  high: {
    bulgePerGalaxy: 5200,
    armsPerGalaxy: 14000,
    hiiPerGalaxy: 900,
    dustPerGalaxy: 2200,
    webParticles: 38000,
    bloomStrength: 0.62,
    bloomRadius: 0.52,
    bloomThreshold: 1.02,
  },
};

const MAX_LABELS = 18;
const LOD2_DISTANCE_THRESHOLD = 30;
const LOD_MULTIVERSE_THRESHOLD = 520;

function rotateEulerXZ(
  lx: number,
  ly: number,
  lz: number,
  tiltX: number,
  tiltZ: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const cx = Math.cos(tiltX);
  const sx = Math.sin(tiltX);
  const y1 = ly * cx - lz * sx;
  const z1 = ly * sx + lz * cx;

  const cz = Math.cos(tiltZ);
  const sz = Math.sin(tiltZ);
  const x2 = lx * cz - y1 * sz;
  const y2 = lx * sz + y1 * cz;

  return out.set(x2, y2, z1);
}

export class GalaxyEngine {
  private readonly container: HTMLElement;
  private readonly callbacks?: GalaxyCallbacks;
  private quality: QualityLevel;

  private readonly scene: THREE.Scene;
  private readonly bhShadowScene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composerTarget: THREE.WebGLRenderTarget;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly controls: OrbitControls;
  private lastFrameMs = performance.now();
  private elapsedSeconds = 0;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();

  // LOD -1 Organic 3D Curl-Warped Cosmic Web
  private readonly cosmicWebGroup = new THREE.Group();
  private webPoints: THREE.Points | null = null;
  private webLensingArcsMesh: THREE.InstancedMesh | null = null;
  private readonly webPointsMaterial: THREE.ShaderMaterial;
  private readonly webLensingArcsMaterial: THREE.ShaderMaterial;
  private readonly webLensingArcsGeometry: THREE.PlaneGeometry;

  // Multi-Galaxy Volumetric Layers
  private readonly galaxyLayerGroup = new THREE.Group();
  private skyStarsPoints: THREE.Points | null = null;
  private galaxyPoints: THREE.Points | null = null;
  private hiiPoints: THREE.Points | null = null;
  private dustPoints: THREE.Points | null = null;
  private deepFieldPoints: THREE.Points | null = null;
  private polarJetGroup = new THREE.Group();
  private polarJetMaterials: THREE.ShaderMaterial[] = [];
  private galaxyHitMesh: THREE.InstancedMesh | null = null;
  private readonly galaxyHitGeometry: THREE.SphereGeometry;

  private readonly skyStarMaterial: THREE.ShaderMaterial;
  private readonly galaxyMaterial: THREE.ShaderMaterial;
  private readonly hiiMaterial: THREE.ShaderMaterial;
  private readonly dustMaterial: THREE.ShaderMaterial;
  private readonly deepFieldMaterial: THREE.ShaderMaterial;

  // Central Ark (Ковчег) at (0,0,0)
  private readonly arkGroup = new THREE.Group();
  private readonly quasarCoreMesh: THREE.Mesh;
  private readonly quasarCoreMaterial: THREE.ShaderMaterial;
  private readonly arkHitMesh: THREE.Mesh;
  private readonly arkHitMaterial: THREE.MeshBasicMaterial;
  private arkLinksMesh: THREE.LineSegments | null = null;
  private readonly arkLinksMaterial: THREE.LineBasicMaterial;

  // Hybrid Astrophysical Note Stars
  private starHitMesh: THREE.InstancedMesh | null = null;
  private readonly starHitGeometry: THREE.SphereGeometry;
  private readonly starHitMaterial: THREE.MeshBasicMaterial;

  private starBillboardMesh: THREE.InstancedMesh | null = null;
  private readonly starBillboardGeometry: THREE.PlaneGeometry;
  private readonly starBillboardMaterial: THREE.ShaderMaterial;

  // Tony Stark / J.A.R.V.I.S. 3D Holographic Sphere Cloud & Spatial Floor
  private holoSphereMesh: THREE.InstancedMesh | null = null;
  private readonly holoSphereGeometry: THREE.SphereGeometry;
  private readonly holoSphereMaterial: THREE.ShaderMaterial;
  private holoFloorPoints: THREE.Points | null = null;
  private readonly holoFloorMaterial: THREE.ShaderMaterial;

  // Ray-Bent Relativistic Black Holes + Post-Bloom Shadow Mask
  private bhHitMesh: THREE.InstancedMesh | null = null;
  private bhBillboardMesh: THREE.InstancedMesh | null = null;
  private bhShadowMesh: THREE.InstancedMesh | null = null;
  private readonly bhBillboardMaterial: THREE.ShaderMaterial;
  private readonly bhShadowMaterial: THREE.ShaderMaterial;

  // Constellation links (active vs dimmed inactive)
  private activeLinksMesh: THREE.LineSegments | null = null;
  private inactiveLinksMesh: THREE.LineSegments | null = null;
  private readonly activeLinksMaterial: THREE.LineBasicMaterial;
  private readonly inactiveLinksMaterial: THREE.LineBasicMaterial;
  private highlightLinksMesh: THREE.LineSegments | null = null;
  private readonly highlightLinksMaterial: THREE.LineBasicMaterial;

  // LOD 2 Close-Up Star Assembly
  private readonly lod2StarGroup = new THREE.Group();
  private readonly photosphereMesh: THREE.Mesh;
  private readonly photosphereMaterial: THREE.ShaderMaterial;
  private readonly prominenceMaterial: THREE.ShaderMaterial;
  private readonly prominenceMeshes: THREE.Mesh[] = [];
  private readonly fibrousCoronaMesh: THREE.Mesh;
  private readonly fibrousCoronaMaterial: THREE.ShaderMaterial;
  private readonly protoDiskMesh: THREE.Mesh;
  private readonly protoDiskMaterial: THREE.ShaderMaterial;
  private readonly lod2PolarJetGroup = new THREE.Group();
  private readonly lod2PolarJetMaterial: THREE.ShaderMaterial;
  private readonly bowShockMesh: THREE.Mesh;
  private readonly bowShockMaterial: THREE.ShaderMaterial;
  private readonly lod2TelemetryRingMesh: THREE.Mesh;
  private readonly lod2TelemetryRingMaterial: THREE.MeshBasicMaterial;

  // LOD 2 Close-Up Schwarzschild Black Hole Assembly + Post-Bloom Shadow Disc
  private readonly lod2BlackHoleGroup = new THREE.Group();
  private readonly heroBhMesh: THREE.Mesh;
  private readonly heroBhMaterial: THREE.ShaderMaterial;
  private readonly heroShadowMesh: THREE.Mesh;
  private readonly heroShadowMaterial: THREE.ShaderMaterial;

  // Floating DOM labels (LOD -1 galaxy badges & LOD 1/2 note labels)
  private readonly labelLayer: HTMLDivElement;
  private readonly labelPool: HTMLDivElement[] = [];

  // Multiverse & Data state
  private data: GalaxyData = { nodes: [], links: [] };
  private galaxies: FolderGalaxyDescriptor[] = [];
  private activeFolder: string | null = null;
  private activeFolderIndex = 0;
  private readonly galaxyBrightness = new Float32Array(32).fill(0.22);

  private layoutMap = new Map<string, NodeLayoutPosition>();
  private nodeMap = new Map<string, NoteNode>();
  private adjacency = new Map<string, Set<string>>();
  private starIndexToNode: NoteNode[] = [];
  private bhIndexToNode: NoteNode[] = [];
  private nodeToStarInstance = new Map<string, number>();

  // Interaction & animation state
  private hoveredNode: NoteNode | null = null;
  private hoveredArk = false;
  private focusedNode: NoteNode | null = null;
  private currentLod: -1 | 0 | 1 | 2 = 0;
  private lodTargetNodeId: string | null = null;
  private activeLod2StarIndex = -1;
  private hasInitialFramed = false;
  private isPaused = false;
  private isDisposed = false;
  private dimmedTarget = 1.0;
  private currentDim = 1.0;
  private holoTarget = 0.0;
  private currentHolo = 0.0;

  private pointerDownPos = { x: 0, y: 0 };
  private pointerScreenPos = { x: 0, y: 0 };

  private flyAnim = {
    active: false,
    elapsed: 0,
    duration: 0.9,
    startPos: new THREE.Vector3(),
    endPos: new THREE.Vector3(),
    startTarget: new THREE.Vector3(),
    endTarget: new THREE.Vector3(),
  };

  private readonly tmpVec3 = new THREE.Vector3();
  private readonly tmpVec3B = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();
  private readonly tmpDummy = new THREE.Object3D();

  constructor(
    container: HTMLElement,
    settings: Pick<GalaxySettings, 'blackHoleDays' | 'quality'>,
    callbacks?: GalaxyCallbacks,
  ) {
    this.container = container;
    this.quality = settings.quality || 'high';
    this.callbacks = callbacks;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x010204);
    this.bhShadowScene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(50, width / height, 0.2, 8500);
    this.camera.position.set(0, 260, 540);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    const preset = QUALITY_PRESETS[this.quality];
    this.composerTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(width * dpr)),
      Math.max(1, Math.floor(height * dpr)),
      {
        type: THREE.HalfFloatType,
      },
    );
    this.composer = new EffectComposer(this.renderer, this.composerTarget);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      preset.bloomStrength,
      preset.bloomRadius,
      preset.bloomThreshold,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 0.98;
    this.controls.minDistance = 3.5;
    this.controls.maxDistance = 3200;
    this.controls.addEventListener('start', this.onControlsStart);

    // LOD -1 Cosmic Web
    this.webPointsMaterial = createCosmicWebPointsMaterial();
    this.webPointsMaterial.uniforms.uPixelRatio.value = dpr;
    this.webLensingArcsGeometry = new THREE.PlaneGeometry(110, 110);
    this.webLensingArcsMaterial = createSuperclusterLensingArcMaterial();
    this.scene.add(this.cosmicWebGroup);

    // Volumetric multi-galaxy materials
    this.skyStarMaterial = createSkyStarfieldMaterial();
    this.skyStarMaterial.uniforms.uPixelRatio.value = dpr;
    this.buildSkyStarfield();

    this.galaxyMaterial = createGalaxyPointsMaterial();
    this.galaxyMaterial.uniforms.uPixelRatio.value = dpr;

    this.hiiMaterial = createHIINurseryMaterial();
    this.hiiMaterial.uniforms.uPixelRatio.value = dpr;

    this.dustMaterial = createDustRiverMaterial();
    this.dustMaterial.uniforms.uPixelRatio.value = dpr;

    this.deepFieldMaterial = createDeepFieldGalaxyMaterial();
    this.deepFieldMaterial.uniforms.uPixelRatio.value = dpr;

    this.galaxyHitGeometry = new THREE.SphereGeometry(75, 12, 10);
    this.galaxyLayerGroup.add(this.polarJetGroup);
    this.scene.add(this.galaxyLayerGroup);

    // Central Ark (Ковчег) at (0,0,0)
    this.quasarCoreMaterial = createQuasarCoreMaterial();
    this.quasarCoreMesh = new THREE.Mesh(new THREE.PlaneGeometry(52, 52), this.quasarCoreMaterial);
    this.quasarCoreMesh.renderOrder = 3;
    this.arkGroup.add(this.quasarCoreMesh);

    this.arkHitMaterial = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
    });
    this.arkHitMesh = new THREE.Mesh(new THREE.SphereGeometry(14, 16, 12), this.arkHitMaterial);
    this.arkGroup.add(this.arkHitMesh);

    this.arkLinksMaterial = new THREE.LineBasicMaterial({
      color: 0xffe29a,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.scene.add(this.arkGroup);

    // Hybrid star materials & geometries
    this.starHitGeometry = new THREE.SphereGeometry(1, 10, 8);
    this.starHitMaterial = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
    });
    this.starBillboardGeometry = new THREE.PlaneGeometry(1, 1);
    this.starBillboardMaterial = createStarBillboardMaterial();

    // Stark Holographic Sphere Cloud & Spatial Reflection Dot Floor
    this.holoSphereGeometry = new THREE.SphereGeometry(1, 24, 18);
    this.holoSphereMaterial = createStarkHoloSphereMaterial();
    this.holoFloorMaterial = createHoloFloorMaterial();
    this.holoFloorMaterial.uniforms.uPixelRatio.value = dpr;
    this.buildHoloFloor();

    // Ray-Bent Relativistic Black Hole materials
    this.bhBillboardMaterial = createSchwarzschildBlackHoleMaterial(true);
    this.bhBillboardMaterial.uniforms.uShadowRatio.value = 0.25;
    this.bhShadowMaterial = createBlackHoleShadowMaskMaterial(true);

    // Constellation links
    this.activeLinksMaterial = new THREE.LineBasicMaterial({
      color: 0x6ecbff,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.inactiveLinksMaterial = new THREE.LineBasicMaterial({
      color: 0x4c7aa8,
      transparent: true,
      opacity: 0.025,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.highlightLinksMaterial = new THREE.LineBasicMaterial({
      color: 0x8ce0ff,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // LOD 2 Close-Up Star Assembly
    this.photosphereMaterial = createPhotosphereMaterial();
    this.photosphereMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.45, 48, 36),
      this.photosphereMaterial,
    );
    this.lod2StarGroup.add(this.photosphereMesh);

    this.prominenceMaterial = createProminenceMaterial();
    this.buildProminenceArches();

    this.fibrousCoronaMaterial = createFibrousCoronaMaterial();
    this.fibrousCoronaMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(8.6, 8.6),
      this.fibrousCoronaMaterial,
    );
    this.fibrousCoronaMesh.renderOrder = 4;
    this.lod2StarGroup.add(this.fibrousCoronaMesh);

    this.protoDiskMaterial = createProtoplanetaryDiskMaterial();
    this.protoDiskMesh = new THREE.Mesh(
      new THREE.RingGeometry(1.85, 4.6, 72, 4),
      this.protoDiskMaterial,
    );
    this.protoDiskMesh.rotation.x = Math.PI * 0.4;
    this.protoDiskMesh.rotation.y = 0.22;
    this.protoDiskMesh.renderOrder = 4;
    this.lod2StarGroup.add(this.protoDiskMesh);

    this.lod2PolarJetMaterial = createPolarJetMaterial();
    this.buildLod2PolarJets();
    this.lod2StarGroup.add(this.lod2PolarJetGroup);

    this.bowShockMaterial = createBowShockMaterial();
    this.bowShockMesh = new THREE.Mesh(
      new THREE.SphereGeometry(2.85, 32, 20, -Math.PI * 0.4, Math.PI * 0.8, Math.PI * 0.2, Math.PI * 0.6),
      this.bowShockMaterial,
    );
    this.bowShockMesh.rotation.y = Math.PI * 0.3;
    this.bowShockMesh.renderOrder = 4;
    this.lod2StarGroup.add(this.bowShockMesh);

    this.lod2TelemetryRingMaterial = new THREE.MeshBasicMaterial({
      color: 0x38d9ff,
      transparent: true,
      opacity: 0.26,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.lod2TelemetryRingMesh = new THREE.Mesh(
      new THREE.RingGeometry(2.55, 2.66, 64),
      this.lod2TelemetryRingMaterial,
    );
    this.lod2TelemetryRingMesh.rotation.x = Math.PI * 0.42;
    this.lod2TelemetryRingMesh.renderOrder = 4;
    this.lod2StarGroup.add(this.lod2TelemetryRingMesh);

    this.lod2StarGroup.visible = false;
    this.scene.add(this.lod2StarGroup);

    // LOD 2 Close-Up Schwarzschild Black Hole Assembly + Post-Bloom Velvet Shadow Mask
    this.heroBhMaterial = createSchwarzschildBlackHoleMaterial(false);
    this.heroBhMaterial.uniforms.uIntensity.value = 1.18;
    this.heroBhMaterial.uniforms.uShadowRatio.value = 0.25;
    this.heroBhMesh = new THREE.Mesh(new THREE.PlaneGeometry(14.4, 14.4), this.heroBhMaterial);
    this.heroBhMesh.renderOrder = 4;
    this.lod2BlackHoleGroup.add(this.heroBhMesh);
    this.lod2BlackHoleGroup.visible = false;
    this.scene.add(this.lod2BlackHoleGroup);

    this.heroShadowMaterial = createBlackHoleShadowMaskMaterial(false);
    this.heroShadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(3.4, 3.4),
      this.heroShadowMaterial,
    );
    this.heroShadowMesh.visible = false;
    this.bhShadowScene.add(this.heroShadowMesh);

    // Floating DOM label overlay
    this.labelLayer = document.createElement('div');
    this.labelLayer.className = 'galaxy-label-layer';
    Object.assign(this.labelLayer.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      overflow: 'hidden',
      zIndex: '2',
    });
    container.appendChild(this.labelLayer);
    this.initLabelPool();

    this.bindEvents();
    this.renderer.setAnimationLoop(this.animate);
  }

  private buildHoloFloor(): void {
    const gridN = 26;
    const spacing = 16;
    const count = gridN * gridN;
    const pos = new Float32Array(count * 3);
    const alpha = new Float32Array(count);
    const half = ((gridN - 1) * spacing) / 2;

    let idx = 0;
    for (let ix = 0; ix < gridN; ix++) {
      for (let iz = 0; iz < gridN; iz++) {
        const x = ix * spacing - half;
        const z = iz * spacing - half;
        const r = Math.hypot(x, z);
        const i3 = idx * 3;
        pos[i3] = x;
        pos[i3 + 1] = 0;
        pos[i3 + 2] = z;
        alpha[idx] = Math.max(0, 1 - r / (half * 1.15)) * 0.85;
        idx++;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
    this.holoFloorPoints = new THREE.Points(geo, this.holoFloorMaterial);
    this.holoFloorPoints.visible = false;
    this.holoFloorPoints.frustumCulled = false;
    this.scene.add(this.holoFloorPoints);
  }

  private positionHoloFloor(): void {
    if (!this.holoFloorPoints) return;
    const gal = this.galaxies[this.activeFolderIndex] ?? this.galaxies[0];
    if (!gal) return;
    this.holoFloorPoints.position.set(
      gal.center.x - gal.normal.x * 42,
      gal.center.y - gal.normal.y * 42,
      gal.center.z - gal.normal.z * 42,
    );
    this.holoFloorPoints.rotation.set(gal.tiltX, 0, gal.tiltZ);
  }

  private buildProminenceArches(): void {
    const configs = [
      { rotY: 0.2, rotZ: 0.35, height: 2.45, span: 0.55 },
      { rotY: 1.5, rotZ: -0.45, height: 2.7, span: 0.62 },
      { rotY: 2.8, rotZ: 0.25, height: 2.35, span: 0.5 },
      { rotY: 4.1, rotZ: -0.25, height: 2.55, span: 0.58 },
      { rotY: 5.3, rotZ: 0.55, height: 2.3, span: 0.48 },
    ];
    for (const cfg of configs) {
      const start = new THREE.Vector3(-cfg.span, 1.18, 0);
      const mid = new THREE.Vector3(0, cfg.height, 0);
      const end = new THREE.Vector3(cfg.span, 1.18, 0);
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const tubeGeo = new THREE.TubeGeometry(curve, 24, 0.045, 8, false);
      const mesh = new THREE.Mesh(tubeGeo, this.prominenceMaterial);
      mesh.rotation.y = cfg.rotY;
      mesh.rotation.z = cfg.rotZ;
      mesh.renderOrder = 4;
      this.prominenceMeshes.push(mesh);
      this.lod2StarGroup.add(mesh);
    }
  }

  private buildLod2PolarJets(): void {
    const jetGeo = new THREE.ConeGeometry(0.32, 5.2, 24, 1, true);
    const topJet = new THREE.Mesh(jetGeo, this.lod2PolarJetMaterial);
    topJet.position.y = 3.8;
    topJet.rotation.x = Math.PI;
    topJet.renderOrder = 4;

    const botJet = new THREE.Mesh(jetGeo, this.lod2PolarJetMaterial);
    botJet.position.y = -3.8;
    botJet.renderOrder = 4;

    this.lod2PolarJetGroup.add(topJet, botJet);
    this.lod2PolarJetGroup.rotation.x = Math.PI * 0.4 - Math.PI * 0.5;
    this.lod2PolarJetGroup.rotation.y = 0.22;
  }

  private initLabelPool(): void {
    for (let i = 0; i < MAX_LABELS; i++) {
      const el = document.createElement('div');
      el.className = 'galaxy-node-label';
      Object.assign(el.style, {
        position: 'absolute',
        top: '0',
        left: '0',
        transform: 'translate3d(-9999px, -9999px, 0)',
        whiteSpace: 'nowrap',
        opacity: '0',
        display: 'none',
        transition: 'opacity 150ms ease',
        willChange: 'transform, opacity',
      });
      this.labelLayer.appendChild(el);
      this.labelPool.push(el);
    }
  }

  /**
   * Computes a note's current 3D world position under Keplerian rotation around its own folder galaxy's tilted normal.
   */
  private getNodeWorldPos(nodeId: string, out: THREE.Vector3): boolean {
    const base = this.layoutMap.get(nodeId);
    if (!base) return false;
    const gal = this.galaxies[base.folderIndex];
    if (!gal) {
      out.set(base.x, base.y, base.z);
      return true;
    }

    const rx = base.x - gal.center.x;
    const ry = base.y - gal.center.y;
    const rz = base.z - gal.center.z;

    const kx = gal.normal.x;
    const ky = gal.normal.y;
    const kz = gal.normal.z;
    const dot = rx * kx + ry * ky + rz * kz;

    const rPerp = Math.hypot(rx - kx * dot, ry - ky * dot, rz - kz * dot);
    const omega = 0.012 / (1 + Math.pow(rPerp / 42, 1.3));
    const ang = omega * this.elapsedSeconds;
    const c = Math.cos(ang);
    const s = Math.sin(ang);

    const cx = ky * rz - kz * ry;
    const cy = kz * rx - kx * rz;
    const cz = kx * ry - ky * rx;
    const oneMinusC = 1 - c;

    out.set(
      gal.center.x + rx * c + cx * s + kx * dot * oneMinusC,
      gal.center.y + ry * c + cy * s + ky * dot * oneMinusC,
      gal.center.z + rz * c + cz * s + kz * dot * oneMinusC,
    );
    return true;
  }

  private buildCosmicWeb(): void {
    if (this.webPoints) {
      this.cosmicWebGroup.remove(this.webPoints);
      this.webPoints.geometry.dispose();
    }
    if (this.webLensingArcsMesh) {
      this.cosmicWebGroup.remove(this.webLensingArcsMesh);
      this.webLensingArcsMesh.dispose();
    }

    let seed = 918273;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const hubCount = 24;
    const hubs: THREE.Vector3[] = [];
    for (let i = 0; i < hubCount; i++) {
      const r = 1150 + rand() * 1450;
      const theta = (i / hubCount) * Math.PI * 2 + (rand() - 0.5) * 0.48;
      const phi = (rand() - 0.5) * Math.PI * 0.78;
      hubs.push(
        new THREE.Vector3(
          Math.cos(theta) * Math.cos(phi) * r,
          Math.sin(phi) * r * 0.65,
          Math.sin(theta) * Math.cos(phi) * r,
        ),
      );
    }

    const edges: Array<{ p0: THREE.Vector3; p1: THREE.Vector3; p2: THREE.Vector3; galaxyIdx: number }> = [];
    // Outer supercluster-to-supercluster filaments
    for (let i = 0; i < hubCount; i++) {
      const a = hubs[i];
      const sorted = hubs
        .map((b, j) => ({ j, d: a.distanceToSquared(b) }))
        .filter((x) => x.j > i)
        .sort((x, y) => x.d - y.d)
        .slice(0, 2);

      for (const nb of sorted) {
        const b = hubs[nb.j];
        const mid = a
          .clone()
          .add(b)
          .multiplyScalar(0.5)
          .add(new THREE.Vector3((rand() - 0.5) * 260, (rand() - 0.5) * 200, (rand() - 0.5) * 260));
        edges.push({ p0: a, p1: mid, p2: b, galaxyIdx: -1 });
      }
    }

    // Central Ark (0,0,0) -> Every Project Folder Galaxy Center C_k
    const originVec = new THREE.Vector3(0, 0, 0);
    for (const gal of this.galaxies) {
      const cVec = new THREE.Vector3(gal.center.x, gal.center.y, gal.center.z);
      const mid = cVec
        .clone()
        .multiplyScalar(0.5)
        .add(new THREE.Vector3((rand() - 0.5) * 110, (rand() - 0.5) * 85, (rand() - 0.5) * 110));
      edges.push({ p0: originVec, p1: mid, p2: cVec, galaxyIdx: gal.index });
    }

    // Inter-galaxy cosmic web bridges
    for (let i = 0; i < this.galaxies.length; i++) {
      const gA = this.galaxies[i];
      const gB = this.galaxies[(i + 1) % this.galaxies.length];
      if (gA === gB) continue;
      const a = new THREE.Vector3(gA.center.x, gA.center.y, gA.center.z);
      const b = new THREE.Vector3(gB.center.x, gB.center.y, gB.center.z);
      const mid = a
        .clone()
        .add(b)
        .multiplyScalar(0.5)
        .add(new THREE.Vector3((rand() - 0.5) * 130, (rand() - 0.5) * 90, (rand() - 0.5) * 130));
      edges.push({ p0: a, p1: mid, p2: b, galaxyIdx: -1 });
    }

    const totalWeb = QUALITY_PRESETS[this.quality].webParticles;
    const hubParticleCount = hubCount * 80;
    const filamentParticleCount = Math.max(1000, totalWeb - hubParticleCount);
    const wPos = new Float32Array(totalWeb * 3);
    const wCol = new Float32Array(totalWeb * 3);
    const wSize = new Float32Array(totalWeb);
    const wAlpha = new Float32Array(totalWeb);
    const wPhase = new Float32Array(totalWeb);
    const wGalIdx = new Float32Array(totalWeb);

    const violetCol = new THREE.Color(0x7b52ff);
    const indigoCol = new THREE.Color(0x9d7bff);
    const goldCol = new THREE.Color(0xf0c878);
    const cyanCol = new THREE.Color(0x57c1ff);
    const tmpCol = new THREE.Color();

    for (let h = 0; h < hubCount; h++) {
      const center = hubs[h];
      for (let j = 0; j < 80; j++) {
        const idx = h * 80 + j;
        const i3 = idx * 3;
        const isHaze = j < 24;
        const spread = isHaze ? 65 + rand() * 54 : Math.pow(rand(), 1.6) * 48;
        const a = rand() * Math.PI * 2;
        const p = (rand() - 0.5) * Math.PI;
        wPos[i3] = center.x + Math.cos(a) * Math.cos(p) * spread;
        wPos[i3 + 1] = center.y + Math.sin(p) * spread;
        wPos[i3 + 2] = center.z + Math.sin(a) * Math.cos(p) * spread;

        if (isHaze) {
          tmpCol.copy(rand() < 0.6 ? violetCol : indigoCol).lerp(goldCol, rand() * 0.28);
          wSize[idx] = 40 + rand() * 56;
          wAlpha[idx] = 0.14 + rand() * 0.12;
        } else {
          tmpCol.copy(goldCol).lerp(cyanCol, rand() * 0.45);
          wSize[idx] = 5.0 + rand() * 9.0;
          wAlpha[idx] = 0.55 + rand() * 0.35;
        }
        wCol[i3] = tmpCol.r;
        wCol[i3 + 1] = tmpCol.g;
        wCol[i3 + 2] = tmpCol.b;
        wPhase[idx] = rand() * 6.28;
        wGalIdx[idx] = -1;
      }
    }

    for (let i = 0; i < filamentParticleCount; i++) {
      const idx = hubParticleCount + i;
      const i3 = idx * 3;
      const e = edges[i % edges.length];
      const t = rand();
      const invT = 1 - t;

      const bx = invT * invT * e.p0.x + 2 * invT * t * e.p1.x + t * t * e.p2.x;
      const by = invT * invT * e.p0.y + 2 * invT * t * e.p1.y + t * t * e.p2.y;
      const bz = invT * invT * e.p0.z + 2 * invT * t * e.p1.z + t * t * e.p2.z;

      const warpScale = e.galaxyIdx >= 0 ? 14 : 30;
      const warpX = Math.sin(by * 0.008 + bz * 0.006) * warpScale + (rand() - 0.5) * warpScale;
      const warpY = Math.cos(bz * 0.008 + bx * 0.006) * warpScale + (rand() - 0.5) * warpScale;
      const warpZ = Math.sin(bx * 0.008 + by * 0.006) * warpScale + (rand() - 0.5) * warpScale;

      wPos[i3] = bx + warpX;
      wPos[i3 + 1] = by + warpY;
      wPos[i3 + 2] = bz + warpZ;

      tmpCol.copy(rand() < 0.55 ? violetCol : indigoCol).lerp(cyanCol, rand() * 0.35);
      wCol[i3] = tmpCol.r;
      wCol[i3 + 1] = tmpCol.g;
      wCol[i3 + 2] = tmpCol.b;
      wSize[idx] = 4.5 + rand() * 9.5;
      wAlpha[idx] = (e.galaxyIdx >= 0 ? 0.24 : 0.16) + rand() * 0.22;
      wPhase[idx] = rand() * 6.28;
      wGalIdx[idx] = e.galaxyIdx;
    }

    const wGeo = new THREE.BufferGeometry();
    wGeo.setAttribute('position', new THREE.BufferAttribute(wPos, 3));
    wGeo.setAttribute('aColor', new THREE.BufferAttribute(wCol, 3));
    wGeo.setAttribute('aSize', new THREE.BufferAttribute(wSize, 1));
    wGeo.setAttribute('aAlpha', new THREE.BufferAttribute(wAlpha, 1));
    wGeo.setAttribute('aPhase', new THREE.BufferAttribute(wPhase, 1));
    wGeo.setAttribute('aGalaxyIndex', new THREE.BufferAttribute(wGalIdx, 1));
    this.webPoints = new THREE.Points(wGeo, this.webPointsMaterial);
    this.webPoints.frustumCulled = false;
    this.cosmicWebGroup.add(this.webPoints);

    const arcGeo = this.webLensingArcsGeometry.clone();
    const arcSeeds = new Float32Array(hubCount);
    const arcMesh = new THREE.InstancedMesh(arcGeo, this.webLensingArcsMaterial, hubCount);
    arcMesh.frustumCulled = false;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < hubCount; i++) {
      dummy.position.copy(hubs[i]);
      dummy.scale.setScalar(0.85 + rand() * 0.65);
      dummy.updateMatrix();
      arcMesh.setMatrixAt(i, dummy.matrix);
      arcSeeds[i] = rand();
    }
    arcGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(arcSeeds, 1));
    arcMesh.instanceMatrix.needsUpdate = true;
    this.webLensingArcsMesh = arcMesh;
    this.cosmicWebGroup.add(arcMesh);
  }

  private buildSkyStarfield(): void {
    const count = 6500;
    const pos = new Float32Array(count * 3);
    const temp = new Float32Array(count);
    const lum = new Float32Array(count);
    const size = new Float32Array(count);
    const phase = new Float32Array(count);

    let seed = 771931;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const r = 2100 + rand() * 1500;
      const theta = rand() * Math.PI * 2;
      let cosPhi = rand() * 2 - 1;
      // 35% of stars concentrate near a subtle background galactic plane
      if (rand() < 0.35) {
        cosPhi = Math.pow(rand(), 2.2) * (rand() < 0.5 ? 1 : -1) * 0.32;
      }
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      // Slight celestial band tilt
      const lx = r * sinPhi * Math.cos(theta);
      const ly = r * cosPhi;
      const lz = r * sinPhi * Math.sin(theta);
      rotateEulerXZ(lx, ly, lz, 0.52, -0.34, this.tmpVec3);
      pos[i3] = this.tmpVec3.x;
      pos[i3 + 1] = this.tmpVec3.y;
      pos[i3 + 2] = this.tmpVec3.z;

      const starLum = Math.pow(rand(), 4.2);
      lum[i] = starLum;
      size[i] = 0.9 + starLum * 3.8;
      // Salpeter-weighted blackbody temperatures (mostly K/G/F, rare hot O/B blue)
      const tPick = rand();
      temp[i] =
        tPick < 0.25
          ? 2800 + rand() * 1400
          : tPick < 0.65
            ? 4400 + rand() * 2400
            : tPick < 0.9
              ? 6800 + rand() * 4200
              : 11000 + rand() * 11000;
      phase[i] = rand() * 6.2831;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aTemp', new THREE.BufferAttribute(temp, 1));
    geo.setAttribute('aLum', new THREE.BufferAttribute(lum, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    this.skyStarsPoints = new THREE.Points(geo, this.skyStarMaterial);
    this.skyStarsPoints.frustumCulled = false;
    this.skyStarsPoints.renderOrder = -1;
    this.scene.add(this.skyStarsPoints);
  }

  private disposeGalaxyLayer(mesh: THREE.Points | null): void {
    if (!mesh) return;
    this.galaxyLayerGroup.remove(mesh);
    mesh.geometry.dispose();
  }

  private buildVolumetricMultiverse(): void {
    this.disposeGalaxyLayer(this.galaxyPoints);
    this.disposeGalaxyLayer(this.hiiPoints);
    this.disposeGalaxyLayer(this.dustPoints);
    this.disposeGalaxyLayer(this.deepFieldPoints);
    this.disposeInstancedMesh(this.galaxyHitMesh, this.galaxyLayerGroup);
    this.galaxyHitMesh = null;

    for (const child of [...this.polarJetGroup.children]) {
      this.polarJetGroup.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
      }
    }
    for (const m of this.polarJetMaterials) {
      m.dispose();
    }
    this.polarJetMaterials = [];

    if (this.galaxies.length === 0) return;

    const { bulgePerGalaxy, armsPerGalaxy, hiiPerGalaxy, dustPerGalaxy } =
      QUALITY_PRESETS[this.quality];
    const galCount = this.galaxies.length;
    const globularPerGalaxy = 10 * 32;
    const totalMain = galCount * (bulgePerGalaxy + armsPerGalaxy + globularPerGalaxy);

    let seed = 421337;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const gPos = new Float32Array(totalMain * 3);
    const gCol = new Float32Array(totalMain * 3);
    const gSize = new Float32Array(totalMain);
    const gPhase = new Float32Array(totalMain);
    const gAlpha = new Float32Array(totalMain);
    const gLum = new Float32Array(totalMain);
    const gKepler = new Float32Array(totalMain);
    const gGalIdx = new Float32Array(totalMain);
    const gCenter = new Float32Array(totalMain * 3);
    const gNormal = new Float32Array(totalMain * 3);

    const totalHii = galCount * hiiPerGalaxy;
    const hPos = new Float32Array(totalHii * 3);
    const hCol = new Float32Array(totalHii * 3);
    const hSize = new Float32Array(totalHii);
    const hPhase = new Float32Array(totalHii);
    const hAlpha = new Float32Array(totalHii);
    const hGalIdx = new Float32Array(totalHii);
    const hCenter = new Float32Array(totalHii * 3);
    const hNormal = new Float32Array(totalHii * 3);

    const totalDust = galCount * dustPerGalaxy;
    const dPos = new Float32Array(totalDust * 3);
    const dCol = new Float32Array(totalDust * 3);
    const dSize = new Float32Array(totalDust);
    const dPhase = new Float32Array(totalDust);
    const dAlpha = new Float32Array(totalDust);
    const dGalIdx = new Float32Array(totalDust);
    const dCenter = new Float32Array(totalDust * 3);
    const dNormal = new Float32Array(totalDust * 3);
    const dTan = new Float32Array(totalDust * 3);

    const bulgeHot = new THREE.Color(0xfff4d8);
    const bulgeMid = new THREE.Color(0xe89b32);
    const bulgeEdge = new THREE.Color(0x8c3f0c);
    const armWhite = new THREE.Color(0xf2f7ff);
    const armSilver = new THREE.Color(0x7db4ff);
    const armBlue = new THREE.Color(0x3468e8);

    const hiiCrimson = new THREE.Color(0xd91042);
    const hiiRose = new THREE.Color(0xff2e6b);
    const hiiTeal = new THREE.Color(0x12b8a8);
    const hiiBrightTeal = new THREE.Color(0x4be8d8);

    const dustBlack = new THREE.Color(0x050201);
    const dustBrown = new THREE.Color(0x140804);
    const tmpCol = new THREE.Color();

    const barHalfLen = 28;
    const maxLocalR = 175;
    const spiralTwist = 2.55;

    let gCursor = 0;
    let hCursor = 0;
    let dCursor = 0;

    // Galaxy hit-spheres for clicking inactive galaxies
    const hitMesh = new THREE.InstancedMesh(this.galaxyHitGeometry, this.starHitMaterial, galCount);
    hitMesh.frustumCulled = false;

    for (const gal of this.galaxies) {
      this.tmpDummy.position.set(gal.center.x, gal.center.y, gal.center.z);
      this.tmpDummy.rotation.set(0, 0, 0);
      this.tmpDummy.scale.setScalar(1.0);
      this.tmpDummy.updateMatrix();
      hitMesh.setMatrixAt(gal.index, this.tmpDummy.matrix);

      // Needle-straight polar plasma jets aligned along this galaxy's tilted normal
      const jetMat = createStraightPolarJetMaterial();
      this.polarJetMaterials.push(jetMat);
      const jetGeo = new THREE.PlaneGeometry(4.5, 240, 1, 1);
      const jetPair = new THREE.Group();
      const jA = new THREE.Mesh(jetGeo, jetMat);
      const jB = new THREE.Mesh(jetGeo, jetMat);
      jB.rotation.y = Math.PI * 0.5;
      jA.renderOrder = 3;
      jB.renderOrder = 3;
      jetPair.add(jA, jB);
      jetPair.position.set(gal.center.x, gal.center.y, gal.center.z);
      jetPair.rotation.set(gal.tiltX, 0, gal.tiltZ);
      this.polarJetGroup.add(jetPair);

      const writeMain = (
        lx: number,
        ly: number,
        lz: number,
        size: number,
        alpha: number,
        lum: number,
        kepler: number,
      ) => {
        const idx = gCursor++;
        const i3 = idx * 3;
        rotateEulerXZ(lx, ly, lz, gal.tiltX, gal.tiltZ, this.tmpVec3);
        gPos[i3] = gal.center.x + this.tmpVec3.x;
        gPos[i3 + 1] = gal.center.y + this.tmpVec3.y;
        gPos[i3 + 2] = gal.center.z + this.tmpVec3.z;
        gCol[i3] = tmpCol.r;
        gCol[i3 + 1] = tmpCol.g;
        gCol[i3 + 2] = tmpCol.b;
        gSize[idx] = size;
        gAlpha[idx] = alpha;
        gLum[idx] = lum;
        gPhase[idx] = rand() * 6.28;
        gKepler[idx] = kepler;
        gGalIdx[idx] = gal.index;
        gCenter[i3] = gal.center.x;
        gCenter[i3 + 1] = gal.center.y;
        gCenter[i3 + 2] = gal.center.z;
        gNormal[i3] = gal.normal.x;
        gNormal[i3 + 1] = gal.normal.y;
        gNormal[i3 + 2] = gal.normal.z;
      };

      // Honey-gold bulge & bar (Salpeter IMF)
      for (let i = 0; i < bulgePerGalaxy; i++) {
        const isBar = i > bulgePerGalaxy * 0.65;
        const lum = Math.pow(rand(), 3.6);
        const imfSize = lum > 0.85 ? 3.2 + (lum - 0.85) * 18.0 : 0.85 + rand() * 1.15;
        if (!isBar) {
          const r = Math.pow(rand(), 1.85) * 26;
          const theta = rand() * Math.PI * 2;
          const cosPhi = rand() * 2 - 1;
          const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
          const t = r / 26;
          tmpCol.copy(bulgeHot).lerp(bulgeMid, Math.min(1, t * 1.2)).lerp(bulgeEdge, Math.max(0, t - 0.35));
          writeMain(
            r * sinPhi * Math.cos(theta) * 1.15,
            r * cosPhi * 0.54,
            r * sinPhi * Math.sin(theta) * 0.92,
            imfSize,
            0.34 + (1 - t) * 0.34,
            lum,
            1.0,
          );
        } else {
          const along = (rand() * 2 - 1) * barHalfLen;
          const perp = (rand() - 0.5) * 9.0 * (1 - Math.abs(along) / (barHalfLen * 1.3));
          const t = Math.abs(along) / barHalfLen;
          tmpCol.copy(bulgeMid).lerp(bulgeEdge, t * 0.72);
          writeMain(along, (rand() - 0.5) * 4.2, perp, imfSize, 0.30 + (1 - t) * 0.24, lum, 1.0);
        }
      }

      // Lacy silver-blue arms (Salpeter IMF + sparkling OB supergiants)
      for (let i = 0; i < armsPerGalaxy; i++) {
        const armIdx = i % 4;
        const isMajor = armIdx % 2 === 0;
        const baseAngle = isMajor
          ? (armIdx === 0 ? 0 : Math.PI)
          : (armIdx === 1 ? Math.PI * 0.44 : Math.PI * 1.44);
        const minR = isMajor ? 26 : 36;
        const armMaxR = isMajor ? maxLocalR : 148;

        const t = Math.pow(rand(), 0.78);
        const radius = minR + t * (armMaxR - minR);
        const strand = ((i >> 2) % 3) - 1;
        const angle =
          baseAngle +
          spiralTwist * Math.pow(t, 0.84) +
          strand * 0.08 +
          Math.sin(t * 28.0 + armIdx * 2.2) * 0.09 +
          (rand() - 0.5) * (0.18 + t * 0.32);

        const lum = Math.pow(rand(), 3.6);
        const imfSize = lum > 0.85 ? 3.2 + (lum - 0.85) * 20.0 : 0.85 + rand() * 1.15;
        tmpCol.copy(armWhite).lerp(armSilver, Math.min(1, t * 1.15)).lerp(armBlue, Math.max(0, t - 0.35));
        writeMain(
          Math.cos(angle) * radius + (rand() - 0.5) * 4.0,
          (rand() - 0.5) * (3.8 - t * 2.2),
          Math.sin(angle) * radius + (rand() - 0.5) * 4.0,
          imfSize,
          (isMajor ? 0.34 : 0.24) * (1.0 - t * 0.48),
          lum,
          1.0,
        );
      }

      // 10 Halo Globular Clusters per galaxy
      for (let c = 0; c < 10; c++) {
        const cTheta = (c * 2.39996 + gal.index) % (Math.PI * 2);
        const cPhi = (c % 2 === 0 ? 1 : -1) * (0.3 + ((c * 0.37) % 0.75));
        const cR = 65 + ((c * 29.3) % 110);
        const cx = Math.cos(cTheta) * Math.cos(cPhi) * cR;
        const cy = Math.sin(cPhi) * cR * 0.68;
        const cz = Math.sin(cTheta) * Math.cos(cPhi) * cR;

        for (let j = 0; j < 32; j++) {
          const localR = Math.pow(rand(), 1.6) * 4.2;
          const la = rand() * Math.PI * 2;
          const lp = (rand() - 0.5) * Math.PI;
          const lum = Math.pow(rand(), 3.6);
          tmpCol.copy(bulgeHot).lerp(bulgeMid, localR / 4.2);
          writeMain(
            cx + Math.cos(la) * Math.cos(lp) * localR,
            cy + Math.sin(lp) * localR,
            cz + Math.sin(la) * Math.cos(lp) * localR,
            lum > 0.85 ? 2.8 + (lum - 0.85) * 14.0 : 0.85 + rand() * 1.1,
            0.40 + rand() * 0.34,
            lum,
            0.0,
          );
        }
      }

      // H II Crimson & Teal Nurseries
      for (let i = 0; i < hiiPerGalaxy; i++) {
        const idx = hCursor++;
        const i3 = idx * 3;
        const armIdx = i % 4;
        const isMajor = armIdx % 2 === 0;
        const baseAngle = isMajor
          ? (armIdx === 0 ? 0 : Math.PI)
          : (armIdx === 1 ? Math.PI * 0.44 : Math.PI * 1.44);
        const minR = isMajor ? 30 : 40;
        const armMaxR = isMajor ? maxLocalR * 0.92 : 142;

        const t = 0.06 + Math.pow(rand(), 0.85) * 0.88;
        const radius = minR + t * (armMaxR - minR);
        const angle = baseAngle + spiralTwist * Math.pow(t, 0.84) + (rand() - 0.5) * 0.18;

        rotateEulerXZ(
          Math.cos(angle) * radius + (rand() - 0.5) * 3.0,
          (rand() - 0.5) * 2.2,
          Math.sin(angle) * radius + (rand() - 0.5) * 3.0,
          gal.tiltX,
          gal.tiltZ,
          this.tmpVec3,
        );
        hPos[i3] = gal.center.x + this.tmpVec3.x;
        hPos[i3 + 1] = gal.center.y + this.tmpVec3.y;
        hPos[i3 + 2] = gal.center.z + this.tmpVec3.z;

        const pick = rand();
        tmpCol.copy(
          pick < 0.36 ? hiiCrimson : pick < 0.65 ? hiiRose : pick < 0.84 ? hiiTeal : hiiBrightTeal,
        );
        hCol[i3] = tmpCol.r;
        hCol[i3 + 1] = tmpCol.g;
        hCol[i3 + 2] = tmpCol.b;
        hSize[idx] = 4.5 + rand() * 7.5;
        hPhase[idx] = rand() * 10;
        hAlpha[idx] = 0.15 + rand() * 0.16;
        hGalIdx[idx] = gal.index;
        hCenter[i3] = gal.center.x;
        hCenter[i3 + 1] = gal.center.y;
        hCenter[i3 + 2] = gal.center.z;
        hNormal[i3] = gal.normal.x;
        hNormal[i3 + 1] = gal.normal.y;
        hNormal[i3 + 2] = gal.normal.z;
      }

      // Backlit Dark Brown Dust Rivers
      const eqCount = Math.floor(dustPerGalaxy * 0.35);
      for (let i = 0; i < dustPerGalaxy; i++) {
        const idx = dCursor++;
        const i3 = idx * 3;
        let lx: number;
        let ly: number;
        let lz: number;
        let tx: number;
        let tz: number;
        let size: number;
        let alpha: number;

        if (i < eqCount) {
          const r = 16 + Math.pow(rand(), 0.74) * 155;
          const a = rand() * Math.PI * 2;
          lx = Math.cos(a) * r;
          ly = (rand() - 0.5) * 2.2;
          lz = Math.sin(a) * r;
          tx = -Math.sin(a);
          tz = Math.cos(a);
          size = 9.0 + rand() * 11.0;
          alpha = 0.54 + rand() * 0.25;
        } else {
          const armIdx = i % 4;
          const isMajor = armIdx % 2 === 0;
          const baseAngle = isMajor
            ? (armIdx === 0 ? 0 : Math.PI)
            : (armIdx === 1 ? Math.PI * 0.44 : Math.PI * 1.44);
          const minR = isMajor ? 24 : 34;
          const armMaxR = isMajor ? maxLocalR * 0.94 : 144;
          const t = Math.pow(rand(), 0.8);
          const radius = minR + t * (armMaxR - minR);
          const angle = baseAngle + spiralTwist * Math.pow(t, 0.84) - 0.14 + (rand() - 0.5) * 0.15;
          lx = Math.cos(angle) * radius;
          ly = (rand() - 0.5) * 2.0;
          lz = Math.sin(angle) * radius;
          const rawTx = -Math.sin(angle) + 0.32 * Math.cos(angle);
          const rawTz = Math.cos(angle) + 0.32 * Math.sin(angle);
          const tLen = Math.hypot(rawTx, rawTz) || 1;
          tx = rawTx / tLen;
          tz = rawTz / tLen;
          size = 8.0 + rand() * 10.5;
          alpha = 0.46 + (1 - t) * 0.28;
        }

        rotateEulerXZ(lx, ly, lz, gal.tiltX, gal.tiltZ, this.tmpVec3);
        dPos[i3] = gal.center.x + this.tmpVec3.x;
        dPos[i3 + 1] = gal.center.y + this.tmpVec3.y;
        dPos[i3 + 2] = gal.center.z + this.tmpVec3.z;

        rotateEulerXZ(tx, 0, tz, gal.tiltX, gal.tiltZ, this.tmpVec3B);
        dTan[i3] = this.tmpVec3B.x;
        dTan[i3 + 1] = this.tmpVec3B.y;
        dTan[i3 + 2] = this.tmpVec3B.z;

        tmpCol.copy(rand() < 0.55 ? dustBlack : dustBrown);
        dCol[i3] = tmpCol.r;
        dCol[i3 + 1] = tmpCol.g;
        dCol[i3 + 2] = tmpCol.b;
        dSize[idx] = size;
        dPhase[idx] = rand() * 20;
        dAlpha[idx] = alpha;
        dGalIdx[idx] = gal.index;
        dCenter[i3] = gal.center.x;
        dCenter[i3 + 1] = gal.center.y;
        dCenter[i3 + 2] = gal.center.z;
        dNormal[i3] = gal.normal.x;
        dNormal[i3 + 1] = gal.normal.y;
        dNormal[i3 + 2] = gal.normal.z;
      }
    }

    hitMesh.instanceMatrix.needsUpdate = true;
    this.galaxyHitMesh = hitMesh;
    this.galaxyLayerGroup.add(hitMesh);

    const gGeo = new THREE.BufferGeometry();
    gGeo.setAttribute('position', new THREE.BufferAttribute(gPos, 3));
    gGeo.setAttribute('aColor', new THREE.BufferAttribute(gCol, 3));
    gGeo.setAttribute('aSize', new THREE.BufferAttribute(gSize, 1));
    gGeo.setAttribute('aPhase', new THREE.BufferAttribute(gPhase, 1));
    gGeo.setAttribute('aAlpha', new THREE.BufferAttribute(gAlpha, 1));
    gGeo.setAttribute('aLum', new THREE.BufferAttribute(gLum, 1));
    gGeo.setAttribute('aKepler', new THREE.BufferAttribute(gKepler, 1));
    gGeo.setAttribute('aGalaxyIndex', new THREE.BufferAttribute(gGalIdx, 1));
    gGeo.setAttribute('aGalaxyCenter', new THREE.BufferAttribute(gCenter, 3));
    gGeo.setAttribute('aGalaxyNormal', new THREE.BufferAttribute(gNormal, 3));
    this.galaxyPoints = new THREE.Points(gGeo, this.galaxyMaterial);
    this.galaxyPoints.frustumCulled = false;
    this.galaxyPoints.renderOrder = 1;
    this.galaxyLayerGroup.add(this.galaxyPoints);

    const hGeo = new THREE.BufferGeometry();
    hGeo.setAttribute('position', new THREE.BufferAttribute(hPos, 3));
    hGeo.setAttribute('aColor', new THREE.BufferAttribute(hCol, 3));
    hGeo.setAttribute('aSize', new THREE.BufferAttribute(hSize, 1));
    hGeo.setAttribute('aPhase', new THREE.BufferAttribute(hPhase, 1));
    hGeo.setAttribute('aAlpha', new THREE.BufferAttribute(hAlpha, 1));
    hGeo.setAttribute('aGalaxyIndex', new THREE.BufferAttribute(hGalIdx, 1));
    hGeo.setAttribute('aGalaxyCenter', new THREE.BufferAttribute(hCenter, 3));
    hGeo.setAttribute('aGalaxyNormal', new THREE.BufferAttribute(hNormal, 3));
    this.hiiPoints = new THREE.Points(hGeo, this.hiiMaterial);
    this.hiiPoints.frustumCulled = false;
    this.hiiPoints.renderOrder = 1;
    this.galaxyLayerGroup.add(this.hiiPoints);

    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
    dGeo.setAttribute('aColor', new THREE.BufferAttribute(dCol, 3));
    dGeo.setAttribute('aSize', new THREE.BufferAttribute(dSize, 1));
    dGeo.setAttribute('aPhase', new THREE.BufferAttribute(dPhase, 1));
    dGeo.setAttribute('aAlpha', new THREE.BufferAttribute(dAlpha, 1));
    dGeo.setAttribute('aGalaxyIndex', new THREE.BufferAttribute(dGalIdx, 1));
    dGeo.setAttribute('aGalaxyCenter', new THREE.BufferAttribute(dCenter, 3));
    dGeo.setAttribute('aGalaxyNormal', new THREE.BufferAttribute(dNormal, 3));
    dGeo.setAttribute('aTangent', new THREE.BufferAttribute(dTan, 3));
    this.dustPoints = new THREE.Points(dGeo, this.dustMaterial);
    this.dustPoints.frustumCulled = false;
    this.dustPoints.renderOrder = 2;
    this.galaxyLayerGroup.add(this.dustPoints);

    // Deep-field background galaxies
    const dfCount = 350;
    const dfPos = new Float32Array(dfCount * 3);
    const dfCol = new Float32Array(dfCount * 3);
    const dfSize = new Float32Array(dfCount);
    const dfAngle = new Float32Array(dfCount);
    const dfTilt = new Float32Array(dfCount);
    const dfType = new Float32Array(dfCount);
    const dfColors = [
      new THREE.Color(0xffb46b),
      new THREE.Color(0xff8e53),
      new THREE.Color(0x9bd2ff),
      new THREE.Color(0xffe8c2),
    ];
    for (let i = 0; i < dfCount; i++) {
      const i3 = i * 3;
      const r = 1600 + rand() * 1400;
      const theta = rand() * Math.PI * 2;
      const cosPhi = rand() * 2 - 1;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      dfPos[i3] = r * sinPhi * Math.cos(theta);
      dfPos[i3 + 1] = r * cosPhi;
      dfPos[i3 + 2] = r * sinPhi * Math.sin(theta);

      const c = dfColors[i % dfColors.length];
      dfCol[i3] = c.r;
      dfCol[i3 + 1] = c.g;
      dfCol[i3 + 2] = c.b;
      dfSize[i] = 8.0 + rand() * 12.0;
      dfAngle[i] = rand() * Math.PI;
      dfTilt[i] = 1.15 + rand() * 1.4;
      dfType[i] = rand();
    }
    const dfGeo = new THREE.BufferGeometry();
    dfGeo.setAttribute('position', new THREE.BufferAttribute(dfPos, 3));
    dfGeo.setAttribute('aColor', new THREE.BufferAttribute(dfCol, 3));
    dfGeo.setAttribute('aSize', new THREE.BufferAttribute(dfSize, 1));
    dfGeo.setAttribute('aAngle', new THREE.BufferAttribute(dfAngle, 1));
    dfGeo.setAttribute('aTilt', new THREE.BufferAttribute(dfTilt, 1));
    dfGeo.setAttribute('aType', new THREE.BufferAttribute(dfType, 1));
    this.deepFieldPoints = new THREE.Points(dfGeo, this.deepFieldMaterial);
    this.deepFieldPoints.frustumCulled = false;
    this.deepFieldPoints.renderOrder = 0;
    this.galaxyLayerGroup.add(this.deepFieldPoints);
  }

  public setData(data: GalaxyData): void {
    this.data = data;
    this.nodeMap.clear();
    this.adjacency.clear();
    for (const node of data.nodes) {
      this.nodeMap.set(node.id, node);
      this.adjacency.set(node.id, new Set());
    }
    for (const link of data.links) {
      this.adjacency.get(link.source)?.add(link.target);
      this.adjacency.get(link.target)?.add(link.source);
    }

    const layout = layoutMultiverse(data.nodes, data.links);
    this.galaxies = layout.galaxies;
    this.layoutMap = layout.nodePositions;

    // Initialize activeFolder to the folder containing the most recently modified note
    if (!this.activeFolder || !this.galaxies.some((g) => g.folder === this.activeFolder)) {
      let newestNode: NoteNode | null = null;
      for (const n of data.nodes) {
        if (!newestNode || n.mtime > newestNode.mtime) {
          newestNode = n;
        }
      }
      const defaultFolder =
        newestNode?.folder && newestNode.folder.trim()
          ? newestNode.folder.trim()
          : this.galaxies[0]?.folder ?? null;
      if (defaultFolder) {
        this.applyActiveFolderState(defaultFolder);
      }
    } else {
      this.applyActiveFolderState(this.activeFolder);
    }

    this.buildCosmicWeb();
    this.buildVolumetricMultiverse();
    this.rebuildNoteMeshes();
    this.rebuildConstellationLinks();
    this.rebuildArkLinks();

    if (this.focusedNode) {
      this.focusedNode = this.nodeMap.get(this.focusedNode.id) ?? null;
    }
    if (this.hoveredNode && !this.hoveredNode.isArk && !this.hoveredNode.id.startsWith('__gal__')) {
      this.hoveredNode = this.nodeMap.get(this.hoveredNode.id) ?? null;
    }
    this.updateHighlightLinks();

    // Frame active project galaxy immediately on initial data load
    if (!this.hasInitialFramed && this.galaxies.length > 0) {
      this.hasInitialFramed = true;
      const activeGal = this.galaxies[this.activeFolderIndex] ?? this.galaxies[0];
      const { pos, target } = this.computeGalaxyCameraPose(activeGal, 'three-quarter');
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.update();
      for (let i = 0; i < 32; i++) {
        this.galaxyBrightness[i] = i === this.activeFolderIndex ? 1.08 : 0.22;
      }
      this.syncGalaxyBrightnessUniforms();
    }
  }

  private applyActiveFolderState(folder: string): void {
    const idx = this.galaxies.findIndex((g) => g.folder === folder);
    if (idx < 0) return;
    this.activeFolder = folder;
    this.activeFolderIndex = idx;
    this.callbacks?.onActiveFolderChange?.(folder);
  }

  public setActiveFolder(folder: string, flyToGalaxy = true): void {
    const idx = this.galaxies.findIndex((g) => g.folder === folder);
    if (idx < 0) return;
    const changed = this.activeFolder !== folder;
    this.activeFolder = folder;
    this.activeFolderIndex = idx;
    if (changed) {
      this.rebuildConstellationLinks();
      this.callbacks?.onActiveFolderChange?.(folder);
    }
    if (flyToGalaxy) {
      this.focusedNode = null;
      this.updateHighlightLinks();
      const { pos, target } = this.computeGalaxyCameraPose(this.galaxies[idx], 'three-quarter');
      this.startFlyTo(pos, target);
    }
  }

  public getActiveFolder(): string | null {
    return this.activeFolder;
  }

  public getFolders(): string[] {
    return this.galaxies.map((g) => g.folder);
  }

  private computeGalaxyCameraPose(
    gal: FolderGalaxyDescriptor,
    preset: Exclude<CameraPreset, 'cosmic-web'>,
  ): { pos: THREE.Vector3; target: THREE.Vector3 } {
    const center = new THREE.Vector3(gal.center.x, gal.center.y, gal.center.z);
    const n = new THREE.Vector3(gal.normal.x, gal.normal.y, gal.normal.z).normalize();
    const ref = Math.abs(n.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    const t1 = ref.cross(n).normalize();
    const t2 = n.clone().cross(t1).normalize();

    if (preset === 'face-on') {
      return { pos: center.clone().addScaledVector(n, 295), target: center };
    }
    if (preset === 'edge-on') {
      return {
        pos: center.clone().addScaledVector(t2, 265).addScaledVector(n, 4),
        target: center,
      };
    }
    if (preset === 'nebula') {
      const target = center.clone().addScaledVector(t1, 48).addScaledVector(t2, 36);
      const pos = center
        .clone()
        .addScaledVector(t1, 68)
        .addScaledVector(t2, 52)
        .addScaledVector(n, 6);
      return { pos, target };
    }
    // three-quarter
    return {
      pos: center.clone().addScaledVector(t2, 225).addScaledVector(n, 135),
      target: center.clone().addScaledVector(n, -4),
    };
  }

  private rebuildArkLinks(): void {
    if (this.arkLinksMesh) {
      this.scene.remove(this.arkLinksMesh);
      this.arkLinksMesh.geometry.dispose();
      this.arkLinksMesh = null;
    }
    const hubs = [...this.data.nodes].sort((a, b) => b.degree - a.degree).slice(0, 15);
    const verts: number[] = [];
    for (const hub of hubs) {
      if (!this.getNodeWorldPos(hub.id, this.tmpVec3)) continue;
      verts.push(0, 0, 0, this.tmpVec3.x, this.tmpVec3.y, this.tmpVec3.z);
    }
    if (verts.length === 0) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    this.arkLinksMesh = new THREE.LineSegments(geo, this.arkLinksMaterial);
    this.arkLinksMesh.visible = false;
    this.arkLinksMesh.frustumCulled = false;
    this.scene.add(this.arkLinksMesh);
  }

  private disposeInstancedMesh(
    mesh: THREE.InstancedMesh | null,
    parent: THREE.Object3D = this.scene,
  ): void {
    if (!mesh) return;
    parent.remove(mesh);
    mesh.dispose();
  }

  private rebuildNoteMeshes(): void {
    this.disposeInstancedMesh(this.starHitMesh);
    this.disposeInstancedMesh(this.starBillboardMesh);
    this.disposeInstancedMesh(this.holoSphereMesh);
    this.disposeInstancedMesh(this.bhHitMesh);
    this.disposeInstancedMesh(this.bhBillboardMesh);
    this.disposeInstancedMesh(this.bhShadowMesh, this.bhShadowScene);

    this.starHitMesh = null;
    this.starBillboardMesh = null;
    this.holoSphereMesh = null;
    this.bhHitMesh = null;
    this.bhBillboardMesh = null;
    this.bhShadowMesh = null;
    this.starIndexToNode = [];
    this.bhIndexToNode = [];
    this.nodeToStarInstance.clear();
    this.activeLod2StarIndex = -1;

    const starNodes: NoteNode[] = [];
    const bhNodes: NoteNode[] = [];
    for (const node of this.data.nodes) {
      if (node.stage === 'blackhole') {
        bhNodes.push(node);
      } else {
        starNodes.push(node);
      }
    }

    if (starNodes.length > 0) {
      const count = starNodes.length;
      const hitMesh = new THREE.InstancedMesh(this.starHitGeometry, this.starHitMaterial, count);
      hitMesh.frustumCulled = false;

      const bbGeo = this.starBillboardGeometry.clone();
      const bbMesh = new THREE.InstancedMesh(bbGeo, this.starBillboardMaterial, count);
      bbMesh.frustumCulled = false;
      bbMesh.renderOrder = 3;

      const holoGeo = this.holoSphereGeometry.clone();
      const holoMesh = new THREE.InstancedMesh(holoGeo, this.holoSphereMaterial, count);
      holoMesh.frustumCulled = false;
      holoMesh.visible = false;
      holoMesh.renderOrder = 4;

      const brightnessArr = new Float32Array(count);
      const stageArr = new Float32Array(count);
      const seedArr = new Float32Array(count);
      const hoverArr = new Float32Array(count);
      const fadeArr = new Float32Array(count);
      const galIdxArr = new Float32Array(count);

      for (let i = 0; i < count; i++) {
        const node = starNodes[i];
        const layout = this.layoutMap.get(node.id);
        this.getNodeWorldPos(node.id, this.tmpVec3);
        const degreeBoost = Math.min(0.8, node.degree * 0.1);
        const hitRadius = 1.6 + node.brightness * 0.6 + degreeBoost * 0.5;
        const bbScale = 13.5 + node.brightness * 9.5 + degreeBoost * 4.5;
        const holoScale = 2.1 + node.brightness * 1.4 + degreeBoost * 0.9;

        this.tmpDummy.position.copy(this.tmpVec3);
        this.tmpDummy.rotation.set(0, 0, 0);
        this.tmpDummy.scale.setScalar(hitRadius);
        this.tmpDummy.updateMatrix();
        hitMesh.setMatrixAt(i, this.tmpDummy.matrix);

        this.tmpDummy.scale.setScalar(bbScale);
        this.tmpDummy.updateMatrix();
        bbMesh.setMatrixAt(i, this.tmpDummy.matrix);

        this.tmpDummy.scale.setScalar(holoScale);
        this.tmpDummy.updateMatrix();
        holoMesh.setMatrixAt(i, this.tmpDummy.matrix);

        brightnessArr[i] = node.brightness;
        stageArr[i] = node.stage === 'radiant' ? 0 : node.stage === 'warm' ? 1 : 2;
        seedArr[i] = (i * 0.6180339887) % 1;
        hoverArr[i] = 0;
        fadeArr[i] = 1;
        galIdxArr[i] = layout?.folderIndex ?? 0;

        this.starIndexToNode.push(node);
        this.nodeToStarInstance.set(node.id, i);
      }

      bbGeo.setAttribute('aBrightness', new THREE.InstancedBufferAttribute(brightnessArr, 1));
      bbGeo.setAttribute('aStage', new THREE.InstancedBufferAttribute(stageArr, 1));
      bbGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seedArr, 1));
      bbGeo.setAttribute('aHover', new THREE.InstancedBufferAttribute(hoverArr, 1));
      bbGeo.setAttribute('aFade', new THREE.InstancedBufferAttribute(fadeArr, 1));
      bbGeo.setAttribute('aGalaxyIndex', new THREE.InstancedBufferAttribute(galIdxArr, 1));

      holoGeo.setAttribute('aGalaxyIndex', new THREE.InstancedBufferAttribute(galIdxArr.slice(), 1));
      holoGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seedArr.slice(), 1));
      holoGeo.setAttribute('aHover', new THREE.InstancedBufferAttribute(hoverArr.slice(), 1));

      hitMesh.instanceMatrix.needsUpdate = true;
      bbMesh.instanceMatrix.needsUpdate = true;
      holoMesh.instanceMatrix.needsUpdate = true;

      this.starHitMesh = hitMesh;
      this.starBillboardMesh = bbMesh;
      this.holoSphereMesh = holoMesh;
      this.scene.add(hitMesh);
      this.scene.add(bbMesh);
      this.scene.add(holoMesh);
    }

    if (bhNodes.length > 0) {
      const count = bhNodes.length;
      const hitMesh = new THREE.InstancedMesh(this.starHitGeometry, this.starHitMaterial, count);
      hitMesh.frustumCulled = false;

      const bbGeo = this.starBillboardGeometry.clone();
      const bbMesh = new THREE.InstancedMesh(bbGeo, this.bhBillboardMaterial, count);
      bbMesh.frustumCulled = false;
      bbMesh.renderOrder = 4;

      const shadowMesh = new THREE.InstancedMesh(
        this.starBillboardGeometry,
        this.bhShadowMaterial,
        count,
      );
      shadowMesh.frustumCulled = false;

      const galIdxArr = new Float32Array(count);

      for (let i = 0; i < count; i++) {
        const node = bhNodes[i];
        const layout = this.layoutMap.get(node.id);
        this.getNodeWorldPos(node.id, this.tmpVec3);
        const bhScale = 9.8 + Math.min(3.0, node.degree * 0.4);

        this.tmpDummy.position.copy(this.tmpVec3);
        this.tmpDummy.rotation.set(0, 0, 0);
        this.tmpDummy.scale.setScalar(2.0);
        this.tmpDummy.updateMatrix();
        hitMesh.setMatrixAt(i, this.tmpDummy.matrix);

        this.tmpDummy.scale.setScalar(bhScale);
        this.tmpDummy.updateMatrix();
        bbMesh.setMatrixAt(i, this.tmpDummy.matrix);

        this.tmpDummy.scale.setScalar(bhScale * 0.235);
        this.tmpDummy.updateMatrix();
        shadowMesh.setMatrixAt(i, this.tmpDummy.matrix);

        galIdxArr[i] = layout?.folderIndex ?? 0;
        this.bhIndexToNode.push(node);
      }

      bbGeo.setAttribute('aGalaxyIndex', new THREE.InstancedBufferAttribute(galIdxArr, 1));
      hitMesh.instanceMatrix.needsUpdate = true;
      bbMesh.instanceMatrix.needsUpdate = true;
      shadowMesh.instanceMatrix.needsUpdate = true;

      this.bhHitMesh = hitMesh;
      this.bhBillboardMesh = bbMesh;
      this.bhShadowMesh = shadowMesh;
      this.scene.add(hitMesh);
      this.scene.add(bbMesh);
      this.bhShadowScene.add(shadowMesh);
    }
  }

  private updateKeplerianNotePositions(): void {
    if (this.starHitMesh && this.starBillboardMesh) {
      for (let i = 0; i < this.starIndexToNode.length; i++) {
        const node = this.starIndexToNode[i];
        this.getNodeWorldPos(node.id, this.tmpVec3);
        const degreeBoost = Math.min(0.8, node.degree * 0.1);
        const hitRadius = 1.6 + node.brightness * 0.6 + degreeBoost * 0.5;
        const bbScale = 13.5 + node.brightness * 9.5 + degreeBoost * 4.5;
        const holoScale = 2.1 + node.brightness * 1.4 + degreeBoost * 0.9;

        this.tmpDummy.position.copy(this.tmpVec3);
        this.tmpDummy.rotation.set(0, 0, 0);
        this.tmpDummy.scale.setScalar(hitRadius);
        this.tmpDummy.updateMatrix();
        this.starHitMesh.setMatrixAt(i, this.tmpDummy.matrix);

        this.tmpDummy.scale.setScalar(bbScale);
        this.tmpDummy.updateMatrix();
        this.starBillboardMesh.setMatrixAt(i, this.tmpDummy.matrix);

        if (this.holoSphereMesh) {
          this.tmpDummy.scale.setScalar(holoScale);
          this.tmpDummy.updateMatrix();
          this.holoSphereMesh.setMatrixAt(i, this.tmpDummy.matrix);
        }
      }
      this.starHitMesh.instanceMatrix.needsUpdate = true;
      this.starBillboardMesh.instanceMatrix.needsUpdate = true;
      if (this.holoSphereMesh) {
        this.holoSphereMesh.instanceMatrix.needsUpdate = true;
      }
    }

    if (this.bhHitMesh && this.bhBillboardMesh && this.bhShadowMesh) {
      for (let i = 0; i < this.bhIndexToNode.length; i++) {
        const node = this.bhIndexToNode[i];
        this.getNodeWorldPos(node.id, this.tmpVec3);
        const isHero = this.lod2BlackHoleGroup.visible && this.lodTargetNodeId === node.id;
        const bhScale = isHero ? 0.0001 : 9.8 + Math.min(3.0, node.degree * 0.4);

        this.tmpDummy.position.copy(this.tmpVec3);
        this.tmpDummy.rotation.set(0, 0, 0);
        this.tmpDummy.scale.setScalar(2.0);
        this.tmpDummy.updateMatrix();
        this.bhHitMesh.setMatrixAt(i, this.tmpDummy.matrix);

        this.tmpDummy.scale.setScalar(bhScale);
        this.tmpDummy.updateMatrix();
        this.bhBillboardMesh.setMatrixAt(i, this.tmpDummy.matrix);

        this.tmpDummy.scale.setScalar(bhScale * 0.235);
        this.tmpDummy.updateMatrix();
        this.bhShadowMesh.setMatrixAt(i, this.tmpDummy.matrix);
      }
      this.bhHitMesh.instanceMatrix.needsUpdate = true;
      this.bhBillboardMesh.instanceMatrix.needsUpdate = true;
      this.bhShadowMesh.instanceMatrix.needsUpdate = true;
    }

    this.updateLinkMeshPositions(this.activeLinksMesh, (l) => this.isLinkInActiveGalaxy(l));
    this.updateLinkMeshPositions(this.inactiveLinksMesh, (l) => !this.isLinkInActiveGalaxy(l));

    if (this.highlightLinksMesh) {
      const active =
        this.hoveredNode && !this.hoveredNode.isArk && !this.hoveredNode.id.startsWith('__gal__')
          ? this.hoveredNode
          : this.focusedNode;
      if (active && this.getNodeWorldPos(active.id, this.tmpVec3)) {
        const neighbors = this.adjacency.get(active.id);
        if (neighbors) {
          const posAttr = this.highlightLinksMesh.geometry.getAttribute(
            'position',
          ) as THREE.BufferAttribute;
          const arr = posAttr.array as Float32Array;
          let idx = 0;
          for (const nbId of neighbors) {
            if (!this.getNodeWorldPos(nbId, this.tmpVec3B)) continue;
            arr[idx++] = this.tmpVec3.x;
            arr[idx++] = this.tmpVec3.y;
            arr[idx++] = this.tmpVec3.z;
            arr[idx++] = this.tmpVec3B.x;
            arr[idx++] = this.tmpVec3B.y;
            arr[idx++] = this.tmpVec3B.z;
          }
          posAttr.needsUpdate = true;
        }
      }
    }

    if (this.arkLinksMesh && this.arkLinksMesh.visible) {
      const hubs = [...this.data.nodes].sort((a, b) => b.degree - a.degree).slice(0, 15);
      const posAttr = this.arkLinksMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      let idx = 0;
      for (const hub of hubs) {
        if (!this.getNodeWorldPos(hub.id, this.tmpVec3)) continue;
        arr[idx++] = 0;
        arr[idx++] = 0;
        arr[idx++] = 0;
        arr[idx++] = this.tmpVec3.x;
        arr[idx++] = this.tmpVec3.y;
        arr[idx++] = this.tmpVec3.z;
      }
      posAttr.needsUpdate = true;
    }
  }

  private isLinkInActiveGalaxy(link: { source: string; target: string }): boolean {
    const a = this.layoutMap.get(link.source);
    const b = this.layoutMap.get(link.target);
    return (
      a?.folderIndex === this.activeFolderIndex && b?.folderIndex === this.activeFolderIndex
    );
  }

  private updateLinkMeshPositions(
    mesh: THREE.LineSegments | null,
    pred: (link: { source: string; target: string }) => boolean,
  ): void {
    if (!mesh) return;
    const posAttr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    let idx = 0;
    for (const link of this.data.links) {
      if (!pred(link)) continue;
      if (
        !this.getNodeWorldPos(link.source, this.tmpVec3) ||
        !this.getNodeWorldPos(link.target, this.tmpVec3B)
      ) {
        continue;
      }
      arr[idx++] = this.tmpVec3.x;
      arr[idx++] = this.tmpVec3.y;
      arr[idx++] = this.tmpVec3.z;
      arr[idx++] = this.tmpVec3B.x;
      arr[idx++] = this.tmpVec3B.y;
      arr[idx++] = this.tmpVec3B.z;
    }
    posAttr.needsUpdate = true;
  }

  private rebuildConstellationLinks(): void {
    if (this.activeLinksMesh) {
      this.scene.remove(this.activeLinksMesh);
      this.activeLinksMesh.geometry.dispose();
      this.activeLinksMesh = null;
    }
    if (this.inactiveLinksMesh) {
      this.scene.remove(this.inactiveLinksMesh);
      this.inactiveLinksMesh.geometry.dispose();
      this.inactiveLinksMesh = null;
    }

    const activeVerts: number[] = [];
    const inactiveVerts: number[] = [];
    for (const link of this.data.links) {
      if (
        !this.getNodeWorldPos(link.source, this.tmpVec3) ||
        !this.getNodeWorldPos(link.target, this.tmpVec3B)
      ) {
        continue;
      }
      const target = this.isLinkInActiveGalaxy(link) ? activeVerts : inactiveVerts;
      target.push(
        this.tmpVec3.x,
        this.tmpVec3.y,
        this.tmpVec3.z,
        this.tmpVec3B.x,
        this.tmpVec3B.y,
        this.tmpVec3B.z,
      );
    }

    if (activeVerts.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(activeVerts, 3));
      this.activeLinksMesh = new THREE.LineSegments(geo, this.activeLinksMaterial);
      this.activeLinksMesh.frustumCulled = false;
      this.scene.add(this.activeLinksMesh);
    }
    if (inactiveVerts.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(inactiveVerts, 3));
      this.inactiveLinksMesh = new THREE.LineSegments(geo, this.inactiveLinksMaterial);
      this.inactiveLinksMesh.frustumCulled = false;
      this.scene.add(this.inactiveLinksMesh);
    }
  }

  private updateHighlightLinks(): void {
    if (this.highlightLinksMesh) {
      this.scene.remove(this.highlightLinksMesh);
      this.highlightLinksMesh.geometry.dispose();
      this.highlightLinksMesh = null;
    }

    const active =
      this.hoveredNode && !this.hoveredNode.isArk && !this.hoveredNode.id.startsWith('__gal__')
        ? this.hoveredNode
        : this.focusedNode;
    if (!active) return;

    const neighbors = this.adjacency.get(active.id);
    if (!neighbors || neighbors.size === 0 || !this.getNodeWorldPos(active.id, this.tmpVec3)) {
      return;
    }

    const verts: number[] = [];
    for (const nbId of neighbors) {
      if (!this.getNodeWorldPos(nbId, this.tmpVec3B)) continue;
      verts.push(
        this.tmpVec3.x,
        this.tmpVec3.y,
        this.tmpVec3.z,
        this.tmpVec3B.x,
        this.tmpVec3B.y,
        this.tmpVec3B.z,
      );
    }

    if (verts.length === 0) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    this.highlightLinksMesh = new THREE.LineSegments(geometry, this.highlightLinksMaterial);
    this.highlightLinksMesh.frustumCulled = false;
    this.scene.add(this.highlightLinksMesh);
  }

  public focusNode(nodeId: string): void {
    const node = this.nodeMap.get(nodeId);
    const targetVec = new THREE.Vector3();
    if (!node || !this.getNodeWorldPos(nodeId, targetVec)) return;

    // Automatically ignite the star's parent folder galaxy!
    const nodeFolder = node.folder && node.folder.trim() ? node.folder.trim() : 'Root';
    if (this.activeFolder !== nodeFolder) {
      this.setActiveFolder(nodeFolder, false);
    }

    this.focusedNode = node;
    this.updateHighlightLinks();

    const dir = this.tmpVec3B.copy(this.camera.position).sub(this.controls.target);
    if (dir.lengthSq() < 0.001) {
      dir.set(0, 0.3, 1);
    }
    dir.normalize();

    const dist = node.stage === 'blackhole' ? 14.5 : 10.8;
    const endPos = targetVec
      .clone()
      .addScaledVector(dir, Math.max(this.controls.minDistance + 0.5, dist));
    endPos.y += node.stage === 'blackhole' ? 1.6 : 0.9;

    this.startFlyTo(endPos, targetVec);
  }

  public setCameraView(preset: CameraPreset): void {
    this.focusedNode = null;
    this.updateHighlightLinks();
    if (preset === 'cosmic-web') {
      this.startFlyTo(new THREE.Vector3(0, 580, 1220), new THREE.Vector3(0, 0, 0));
      return;
    }
    const gal = this.galaxies[this.activeFolderIndex] ?? this.galaxies[0];
    if (!gal) return;
    const { pos, target } = this.computeGalaxyCameraPose(gal, preset);
    this.startFlyTo(pos, target);
  }

  public resetCamera(): void {
    this.setCameraView('three-quarter');
  }

  private startFlyTo(endPos: THREE.Vector3, endTarget: THREE.Vector3): void {
    this.flyAnim.active = true;
    this.flyAnim.elapsed = 0;
    this.flyAnim.startPos.copy(this.camera.position);
    this.flyAnim.endPos.copy(endPos);
    this.flyAnim.startTarget.copy(this.controls.target);
    this.flyAnim.endTarget.copy(endTarget);
  }

  public setDimmed(dimmed: boolean): void {
    this.dimmedTarget = dimmed ? 0.28 : 1.0;
  }

  public setHoloMode(enabled: boolean): void {
    this.holoTarget = enabled ? 1.0 : 0.0;
  }

  public isHoloMode(): boolean {
    return this.holoTarget > 0.5;
  }

  public setQuality(quality: QualityLevel): void {
    if (this.quality === quality) return;
    this.quality = quality;
    const preset = QUALITY_PRESETS[quality];
    this.bloomPass.strength = preset.bloomStrength;
    this.bloomPass.radius = preset.bloomRadius;
    this.bloomPass.threshold = preset.bloomThreshold;
    this.buildCosmicWeb();
    this.buildVolumetricMultiverse();
  }

  public resize(): void {
    if (this.isDisposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);
    this.skyStarMaterial.uniforms.uPixelRatio.value = dpr;
    this.galaxyMaterial.uniforms.uPixelRatio.value = dpr;
    this.hiiMaterial.uniforms.uPixelRatio.value = dpr;
    this.dustMaterial.uniforms.uPixelRatio.value = dpr;
    this.deepFieldMaterial.uniforms.uPixelRatio.value = dpr;
    this.webPointsMaterial.uniforms.uPixelRatio.value = dpr;
    this.holoFloorMaterial.uniforms.uPixelRatio.value = dpr;
  }

  public pause(): void {
    if (this.isPaused || this.isDisposed) return;
    this.isPaused = true;
    this.renderer.setAnimationLoop(null);
  }

  public resume(): void {
    if (!this.isPaused || this.isDisposed) return;
    this.isPaused = false;
    this.lastFrameMs = performance.now();
    this.renderer.setAnimationLoop(this.animate);
  }

  private readonly onControlsStart = (): void => {
    this.flyAnim.active = false;
  };

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('pointerleave', this.onPointerLeave);
    window.addEventListener('resize', this.onWindowResize);
  }

  private unbindEvents(): void {
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointermove', this.onPointerMove);
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('pointerleave', this.onPointerLeave);
    window.removeEventListener('resize', this.onWindowResize);
    this.controls.removeEventListener('start', this.onControlsStart);
  }

  private readonly onWindowResize = (): void => {
    this.resize();
  };

  private updatePointerNDC(event: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerScreenPos.x = event.clientX - rect.left;
    this.pointerScreenPos.y = event.clientY - rect.top;
    this.pointer.set(
      (this.pointerScreenPos.x / Math.max(1, rect.width)) * 2 - 1,
      -(this.pointerScreenPos.y / Math.max(1, rect.height)) * 2 + 1,
    );
  }

  private makeArkNode(): NoteNode {
    return {
      id: '__ark__',
      title: 'Ковчег · Центр Мультиверсума',
      folder: 'Ковчег',
      tags: ['ark', 'hub'],
      mtime: Date.now(),
      ageDays: 0,
      stage: 'radiant',
      brightness: 1,
      degree: this.data.nodes.length,
      isArk: true,
    };
  }

  private makeGalaxyProxyNode(gal: FolderGalaxyDescriptor): NoteNode {
    return {
      id: `__gal__${gal.folder}`,
      title: `${gal.folder} · ${gal.nodeCount} stars`,
      folder: gal.folder,
      tags: ['universe'],
      mtime: Date.now(),
      ageDays: 0,
      stage: gal.index === this.activeFolderIndex ? 'radiant' : 'warm',
      brightness: gal.index === this.activeFolderIndex ? 1 : 0.3,
      degree: gal.nodeCount,
    };
  }

  private pickNodeAtPointer(): NoteNode | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const noteTargets: THREE.Object3D[] = [this.arkHitMesh];
    if (this.starHitMesh) noteTargets.push(this.starHitMesh);
    if (this.bhHitMesh) noteTargets.push(this.bhHitMesh);

    const hits = this.raycaster.intersectObjects(noteTargets, false);
    if (hits.length > 0) {
      const hit = hits[0];
      if (hit.object === this.arkHitMesh) {
        return this.makeArkNode();
      }
      if (hit.instanceId !== undefined) {
        if (hit.object === this.starHitMesh) {
          return this.starIndexToNode[hit.instanceId] ?? null;
        }
        if (hit.object === this.bhHitMesh) {
          return this.bhIndexToNode[hit.instanceId] ?? null;
        }
      }
    }

    // Fallback: pick inactive galaxy hit-spheres
    if (this.galaxyHitMesh) {
      const gHits = this.raycaster.intersectObject(this.galaxyHitMesh, false);
      if (gHits.length > 0 && gHits[0].instanceId !== undefined) {
        const gal = this.galaxies[gHits[0].instanceId];
        if (gal && gal.index !== this.activeFolderIndex) {
          return this.makeGalaxyProxyNode(gal);
        }
      }
    }

    return null;
  }

  private setHoverAttribute(node: NoteNode | null): void {
    const updateMeshHover = (mesh: THREE.InstancedMesh | null) => {
      if (!mesh) return;
      const attr = mesh.geometry.getAttribute('aHover') as THREE.InstancedBufferAttribute;
      if (!attr) return;
      attr.array.fill(0);
      if (node && !node.isArk && !node.id.startsWith('__gal__')) {
        const idx = this.nodeToStarInstance.get(node.id);
        if (idx !== undefined) {
          (attr.array as Float32Array)[idx] = 1;
        }
      }
      attr.needsUpdate = true;
    };
    updateMeshHover(this.starBillboardMesh);
    updateMeshHover(this.holoSphereMesh);
  }

  private setBillboardFadeForStar(starIndex: number): void {
    if (!this.starBillboardMesh || starIndex === this.activeLod2StarIndex) return;
    const attr = this.starBillboardMesh.geometry.getAttribute(
      'aFade',
    ) as THREE.InstancedBufferAttribute;
    if (!attr) return;
    if (this.activeLod2StarIndex >= 0 && this.activeLod2StarIndex < attr.count) {
      (attr.array as Float32Array)[this.activeLod2StarIndex] = 1;
    }
    if (starIndex >= 0 && starIndex < attr.count) {
      (attr.array as Float32Array)[starIndex] = 0;
    }
    this.activeLod2StarIndex = starIndex;
    attr.needsUpdate = true;
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    this.updatePointerNDC(event);

    const hitNode = this.pickNodeAtPointer();
    const isArk = Boolean(hitNode?.isArk);
    if (isArk !== this.hoveredArk) {
      this.hoveredArk = isArk;
      if (this.arkLinksMesh) {
        this.arkLinksMesh.visible = isArk;
      }
    }

    if (hitNode?.id !== this.hoveredNode?.id) {
      this.hoveredNode = hitNode;
      this.setHoverAttribute(hitNode);
      this.updateHighlightLinks();
    }

    this.renderer.domElement.style.cursor = hitNode ? 'pointer' : 'grab';
    this.callbacks?.onHoverNode?.(
      hitNode,
      hitNode ? { x: this.pointerScreenPos.x, y: this.pointerScreenPos.y } : null,
    );
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.pointerDownPos.x = event.clientX;
    this.pointerDownPos.y = event.clientY;
    if (event.button === 0 && !this.hoveredNode) {
      this.renderer.domElement.style.cursor = 'grabbing';
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    if (Math.hypot(dx, dy) >= 5) {
      this.renderer.domElement.style.cursor = this.hoveredNode ? 'pointer' : 'grab';
      return;
    }

    this.updatePointerNDC(event);
    const clickedNode = this.pickNodeAtPointer();
    if (!clickedNode) return;

    if (clickedNode.isArk) {
      this.callbacks?.onSelectArk?.();
    } else if (clickedNode.id.startsWith('__gal__')) {
      this.setActiveFolder(clickedNode.folder, true);
    } else {
      this.focusNode(clickedNode.id);
      this.callbacks?.onSelectNode?.(clickedNode);
    }
  };

  private readonly onPointerLeave = (): void => {
    if (this.hoveredArk) {
      this.hoveredArk = false;
      if (this.arkLinksMesh) this.arkLinksMesh.visible = false;
    }
    if (this.hoveredNode) {
      this.hoveredNode = null;
      this.setHoverAttribute(null);
      this.updateHighlightLinks();
      this.callbacks?.onHoverNode?.(null, null);
    }
    this.renderer.domElement.style.cursor = 'default';
  };

  private syncGalaxyBrightnessUniforms(): void {
    const arr = Array.from(this.galaxyBrightness);
    this.galaxyMaterial.uniforms.uGalaxyBrightness.value = arr;
    this.hiiMaterial.uniforms.uGalaxyBrightness.value = arr;
    this.dustMaterial.uniforms.uGalaxyBrightness.value = arr;
    this.starBillboardMaterial.uniforms.uGalaxyBrightness.value = arr;
    this.bhBillboardMaterial.uniforms.uGalaxyBrightness.value = arr;
    this.webPointsMaterial.uniforms.uGalaxyBrightness.value = arr;
    this.holoSphereMaterial.uniforms.uGalaxyBrightness.value = arr;
    for (let i = 0; i < this.polarJetMaterials.length; i++) {
      this.polarJetMaterials[i].uniforms.uBrightness.value = this.galaxyBrightness[i] ?? 0.22;
    }
  }

  private updateLodAndLabels(): number {
    const camDist = this.camera.position.distanceTo(this.controls.target);
    const nextLod: -1 | 0 | 1 | 2 =
      camDist > LOD_MULTIVERSE_THRESHOLD
        ? -1
        : camDist > 160
          ? 0
          : camDist > LOD2_DISTANCE_THRESHOLD
            ? 1
            : 2;

    this.webPointsMaterial.uniforms.uCamDist.value = camDist;
    this.webLensingArcsMaterial.uniforms.uCamDist.value = camDist;
    this.galaxyMaterial.uniforms.uCamDist.value = camDist;
    this.hiiMaterial.uniforms.uCamDist.value = camDist;

    let targetNode: NoteNode | null = this.focusedNode;
    if (!targetNode && nextLod >= 1 && this.data.nodes.length > 0) {
      let bestDistSq = Infinity;
      for (const node of this.data.nodes) {
        if (!this.getNodeWorldPos(node.id, this.tmpVec3)) continue;
        const dx = this.tmpVec3.x - this.controls.target.x;
        const dy = this.tmpVec3.y - this.controls.target.y;
        const dz = this.tmpVec3.z - this.controls.target.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          targetNode = node;
        }
      }
    }

    const targetId = targetNode?.id ?? null;
    if (nextLod !== this.currentLod || targetId !== this.lodTargetNodeId) {
      this.currentLod = nextLod;
      this.lodTargetNodeId = targetId;
      this.callbacks?.onLodChange?.(nextLod, targetNode);
    }

    this.bhBillboardMaterial.uniforms.uIntensity.value = nextLod <= 0 ? 0.85 : 1.05;

    // LOD 2 Close-Up Hero Assembly
    if (nextLod === 2 && targetNode && this.getNodeWorldPos(targetNode.id, this.tmpVec3)) {
      if (targetNode.stage === 'blackhole') {
        this.setBillboardFadeForStar(-1);
        this.lod2StarGroup.visible = false;
        this.lod2BlackHoleGroup.visible = true;
        this.lod2BlackHoleGroup.position.copy(this.tmpVec3);
        this.heroShadowMesh.visible = true;
        this.heroShadowMesh.position.copy(this.tmpVec3);
      } else {
        const starIdx = this.nodeToStarInstance.get(targetNode.id) ?? -1;
        this.setBillboardFadeForStar(starIdx);

        this.lod2BlackHoleGroup.visible = false;
        this.heroShadowMesh.visible = false;
        this.lod2StarGroup.visible = true;
        this.lod2StarGroup.position.copy(this.tmpVec3);

        const isRadiant = targetNode.stage === 'radiant';
        const isWarm = targetNode.stage === 'warm';

        if (isRadiant) {
          this.photosphereMaterial.uniforms.uColorHot.value.setHex(0xffffff);
          this.photosphereMaterial.uniforms.uColorMid.value.setHex(0x8ce0ff);
          this.photosphereMaterial.uniforms.uColorDark.value.setHex(0x0b2242);
          this.prominenceMaterial.uniforms.uColor.value.setHex(0x8ce0ff);
          this.fibrousCoronaMaterial.uniforms.uColor.value.setHex(0x9ee6ff);
          this.bowShockMaterial.uniforms.uColor.value.setHex(0x6bd4ff);
        } else if (isWarm) {
          this.photosphereMaterial.uniforms.uColorHot.value.setHex(0xfffdf2);
          this.photosphereMaterial.uniforms.uColorMid.value.setHex(0xffc95c);
          this.photosphereMaterial.uniforms.uColorDark.value.setHex(0x7a2b08);
          this.prominenceMaterial.uniforms.uColor.value.setHex(0xffb84d);
          this.fibrousCoronaMaterial.uniforms.uColor.value.setHex(0xffd380);
          this.bowShockMaterial.uniforms.uColor.value.setHex(0xffa64d);
        } else {
          this.photosphereMaterial.uniforms.uColorHot.value.setHex(0xffd0b0);
          this.photosphereMaterial.uniforms.uColorMid.value.setHex(0xff5226);
          this.photosphereMaterial.uniforms.uColorDark.value.setHex(0x40060a);
          this.prominenceMaterial.uniforms.uColor.value.setHex(0xff5533);
          this.fibrousCoronaMaterial.uniforms.uColor.value.setHex(0xff6b4a);
          this.bowShockMaterial.uniforms.uColor.value.setHex(0xff4e26);
        }

        this.protoDiskMesh.visible = isRadiant;
        this.lod2PolarJetGroup.visible = isRadiant;
        this.bowShockMesh.visible = isRadiant || isWarm;
      }
    } else {
      this.setBillboardFadeForStar(-1);
      this.lod2StarGroup.visible = false;
      this.lod2BlackHoleGroup.visible = false;
      this.heroShadowMesh.visible = false;
    }

    const width = this.container.clientWidth;
    const height = this.container.clientHeight;

    // LOD -1: Render Galaxy Realm Badges
    if (nextLod === -1) {
      const candidates: Array<{
        text: string;
        isActive: boolean;
        sx: number;
        sy: number;
        dist: number;
      }> = [];

      for (const gal of this.galaxies) {
        this.tmpVec3.set(gal.center.x, gal.center.y, gal.center.z);
        const dist = this.camera.position.distanceTo(this.tmpVec3);
        this.tmpProj.copy(this.tmpVec3).project(this.camera);
        if (this.tmpProj.z < -1 || this.tmpProj.z > 1) continue;
        const sx = (this.tmpProj.x * 0.5 + 0.5) * width;
        const sy = (-this.tmpProj.y * 0.5 + 0.5) * height;
        if (sx < 60 || sx > width - 60 || sy < 30 || sy > height - 30) continue;

        const isActive = gal.index === this.activeFolderIndex;
        const text = isActive
          ? `✦ ${gal.folder} · ACTIVE`
          : `${gal.folder} · ${gal.nodeCount} stars`;
        candidates.push({ text, isActive, sx, sy, dist });
      }

      candidates.sort((a, b) => (a.isActive === b.isActive ? a.dist - b.dist : a.isActive ? -1 : 1));
      const placedBoxes: Array<{ left: number; top: number; right: number; bottom: number }> = [];
      let labelIdx = 0;

      for (const item of candidates) {
        if (labelIdx >= this.labelPool.length) break;
        const el = this.labelPool[labelIdx];
        el.className = item.isActive
          ? 'galaxy-node-label is-galaxy-badge is-active-galaxy'
          : 'galaxy-node-label is-galaxy-badge';
        if (el.textContent !== item.text) {
          el.textContent = item.text;
        }
        el.style.display = 'block';

        const boxW = Math.max(150, el.offsetWidth + 14);
        const boxH = Math.max(30, el.offsetHeight + 8);
        const left = item.sx - boxW * 0.5;
        const right = item.sx + boxW * 0.5;
        const bottom = item.sy - 14;
        const top = bottom - boxH;

        let overlaps = false;
        for (const b of placedBoxes) {
          if (left < b.right && right > b.left && top < b.bottom && bottom > b.top) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) {
          el.style.opacity = '0';
          el.style.display = 'none';
          continue;
        }

        placedBoxes.push({ left, top, right, bottom });
        el.style.transform = `translate3d(${Math.round(item.sx)}px, ${Math.round(item.sy - 22)}px, 0) translateX(-50%)`;
        el.style.opacity = item.isActive ? '0.96' : '0.78';
        labelIdx++;
      }

      for (let i = labelIdx; i < this.labelPool.length; i++) {
        this.labelPool[i].style.opacity = '0';
        this.labelPool[i].style.display = 'none';
      }
      return camDist;
    }

    // LOD 0: Hide all labels
    if (nextLod === 0 || this.data.nodes.length === 0) {
      for (const el of this.labelPool) {
        el.style.opacity = '0';
        el.style.display = 'none';
      }
      return camDist;
    }

    // LOD 1 & LOD 2: Floating Note Labels with 2D AABB overlap culling
    const candidates: Array<{ node: NoteNode; sx: number; sy: number; dist: number }> = [];
    const seenIds = new Set<string>();

    for (const node of this.data.nodes) {
      if (seenIds.has(node.id)) continue;
      seenIds.add(node.id);
      if (this.hoveredNode && node.id === this.hoveredNode.id) continue;
      if (!this.getNodeWorldPos(node.id, this.tmpVec3)) continue;

      const dist = this.camera.position.distanceTo(this.tmpVec3);
      if (dist > 190) continue;

      this.tmpProj.copy(this.tmpVec3).project(this.camera);
      if (this.tmpProj.z < -1 || this.tmpProj.z > 1) continue;

      const sx = (this.tmpProj.x * 0.5 + 0.5) * width;
      const sy = (-this.tmpProj.y * 0.5 + 0.5) * height;
      if (sx < 75 || sx > width - 75 || sy < 35 || sy > height - 35) continue;

      candidates.push({ node, sx, sy, dist });
    }

    candidates.sort((a, b) => a.dist - b.dist);

    const placedBoxes: Array<{ left: number; top: number; right: number; bottom: number }> = [];
    let labelIdx = 0;

    for (const item of candidates) {
      if (labelIdx >= this.labelPool.length) break;
      const el = this.labelPool[labelIdx];
      el.className = 'galaxy-node-label';
      if (el.textContent !== item.node.title) {
        el.textContent = item.node.title;
      }
      el.style.display = 'block';

      const boxW = Math.max(140, el.offsetWidth + 12);
      const boxH = Math.max(30, el.offsetHeight + 8);
      const left = item.sx - boxW * 0.5;
      const right = item.sx + boxW * 0.5;
      const bottom = item.sy - 14;
      const top = bottom - boxH;

      let overlaps = false;
      for (const b of placedBoxes) {
        if (left < b.right && right > b.left && top < b.bottom && bottom > b.top) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) {
        el.style.opacity = '0';
        el.style.display = 'none';
        continue;
      }

      placedBoxes.push({ left, top, right, bottom });
      el.style.transform = `translate3d(${Math.round(item.sx)}px, ${Math.round(item.sy - 18)}px, 0) translateX(-50%)`;
      el.style.opacity = item.node.stage === 'blackhole' ? '0.72' : '0.92';
      labelIdx++;
    }

    for (let i = labelIdx; i < this.labelPool.length; i++) {
      this.labelPool[i].style.opacity = '0';
      this.labelPool[i].style.display = 'none';
    }

    return camDist;
  }

  private readonly animate = (): void => {
    if (this.isDisposed) return;

    const nowMs = performance.now();
    const delta = Math.min(0.05, Math.max(0.0001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    this.elapsedSeconds += delta;
    const elapsed = this.elapsedSeconds;

    if (this.flyAnim.active) {
      if (this.focusedNode && this.getNodeWorldPos(this.focusedNode.id, this.tmpVec3)) {
        this.tmpVec3B.copy(this.tmpVec3).sub(this.flyAnim.endTarget);
        this.flyAnim.endTarget.copy(this.tmpVec3);
        this.flyAnim.endPos.add(this.tmpVec3B);
      }
      this.flyAnim.elapsed += delta;
      const t = Math.min(1, this.flyAnim.elapsed / this.flyAnim.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(this.flyAnim.startPos, this.flyAnim.endPos, ease);
      this.controls.target.lerpVectors(this.flyAnim.startTarget, this.flyAnim.endTarget, ease);
      if (t >= 1) {
        this.flyAnim.active = false;
      }
    }

    this.controls.update(delta);

    this.currentDim += (this.dimmedTarget - this.currentDim) * Math.min(1, delta * 8);
    this.currentHolo += (this.holoTarget - this.currentHolo) * Math.min(1, delta * 4.0);
    const preset = QUALITY_PRESETS[this.quality];
    this.bloomPass.strength = preset.bloomStrength * THREE.MathUtils.lerp(0.32, 1.0, this.currentDim);

    const holoActive = this.currentHolo > 0.01;
    if (this.holoSphereMesh) {
      this.holoSphereMesh.visible = holoActive;
    }
    if (this.holoFloorPoints) {
      this.holoFloorPoints.visible = holoActive;
      if (holoActive) {
        this.positionHoloFloor();
      }
    }

    // Brighten constellation links into glowing electric-cyan molecular lattice beams in Holo Mode
    this.activeLinksMaterial.color.setHex(0x6ecbff).lerp(new THREE.Color(0x38d9ff), this.currentHolo);
    this.activeLinksMaterial.opacity = THREE.MathUtils.lerp(0.14, 0.36, this.currentHolo);
    this.inactiveLinksMaterial.opacity = THREE.MathUtils.lerp(0.025, 0.08, this.currentHolo);
    this.highlightLinksMaterial.color.setHex(0x8ce0ff).lerp(new THREE.Color(0x38d9ff), this.currentHolo);
    this.highlightLinksMaterial.opacity = THREE.MathUtils.lerp(0.68, 0.85, this.currentHolo);
    this.lod2TelemetryRingMesh.rotation.z = elapsed * 0.45;

    // Smoothly lerp per-galaxy brightness (1.08 active vs 0.22 inactive)
    const lerpAlpha = Math.min(1, delta * 4.5);
    for (let i = 0; i < 32; i++) {
      const target = i === this.activeFolderIndex ? 1.08 : 0.22;
      this.galaxyBrightness[i] += (target - this.galaxyBrightness[i]) * lerpAlpha;
    }
    this.syncGalaxyBrightnessUniforms();

    // Update all shader uniforms
    this.webPointsMaterial.uniforms.uTime.value = elapsed;
    this.webPointsMaterial.uniforms.uDim.value = this.currentDim;
    this.webLensingArcsMaterial.uniforms.uTime.value = elapsed;
    this.webLensingArcsMaterial.uniforms.uDim.value = this.currentDim;

    this.skyStarMaterial.uniforms.uTime.value = elapsed;
    this.skyStarMaterial.uniforms.uDim.value = this.currentDim;
    this.skyStarMaterial.uniforms.uHoloMode.value = this.currentHolo;
    this.galaxyMaterial.uniforms.uTime.value = elapsed;
    this.galaxyMaterial.uniforms.uDim.value = this.currentDim;
    this.galaxyMaterial.uniforms.uHoloMode.value = this.currentHolo;
    this.hiiMaterial.uniforms.uTime.value = elapsed;
    this.hiiMaterial.uniforms.uDim.value = this.currentDim;
    this.hiiMaterial.uniforms.uHoloMode.value = this.currentHolo;
    this.dustMaterial.uniforms.uTime.value = elapsed;
    this.dustMaterial.uniforms.uDim.value = this.currentDim;
    this.dustMaterial.uniforms.uHoloMode.value = this.currentHolo;
    this.deepFieldMaterial.uniforms.uDim.value = this.currentDim;

    this.holoSphereMaterial.uniforms.uTime.value = elapsed;
    this.holoSphereMaterial.uniforms.uHoloMode.value = this.currentHolo;
    this.holoSphereMaterial.uniforms.uDim.value = this.currentDim;
    this.holoFloorMaterial.uniforms.uTime.value = elapsed;
    this.holoFloorMaterial.uniforms.uHoloMode.value = this.currentHolo;
    this.holoFloorMaterial.uniforms.uDim.value = this.currentDim;

    for (const m of this.polarJetMaterials) {
      m.uniforms.uTime.value = elapsed;
      m.uniforms.uDim.value = this.currentDim * THREE.MathUtils.lerp(1.0, 0.28, this.currentHolo);
    }

    this.quasarCoreMaterial.uniforms.uTime.value = elapsed;
    this.quasarCoreMaterial.uniforms.uDim.value = this.currentDim;
    this.starBillboardMaterial.uniforms.uTime.value = elapsed;
    this.starBillboardMaterial.uniforms.uDim.value = this.currentDim;

    this.bhBillboardMaterial.uniforms.uTime.value = elapsed;
    this.bhBillboardMaterial.uniforms.uDim.value = this.currentDim;
    this.bhBillboardMaterial.uniforms.uHoloMode.value = this.currentHolo;
    this.heroBhMaterial.uniforms.uTime.value = elapsed;
    this.heroBhMaterial.uniforms.uDim.value = this.currentDim;
    this.heroBhMaterial.uniforms.uHoloMode.value = this.currentHolo;

    this.photosphereMaterial.uniforms.uTime.value = elapsed;
    this.photosphereMaterial.uniforms.uDim.value = this.currentDim;
    this.prominenceMaterial.uniforms.uTime.value = elapsed;
    this.prominenceMaterial.uniforms.uDim.value = this.currentDim;
    this.fibrousCoronaMaterial.uniforms.uTime.value = elapsed;
    this.fibrousCoronaMaterial.uniforms.uDim.value = this.currentDim;
    this.protoDiskMaterial.uniforms.uTime.value = elapsed;
    this.protoDiskMaterial.uniforms.uDim.value = this.currentDim;
    this.lod2PolarJetMaterial.uniforms.uTime.value = elapsed;
    this.lod2PolarJetMaterial.uniforms.uDim.value = this.currentDim;
    this.bowShockMaterial.uniforms.uTime.value = elapsed;
    this.bowShockMaterial.uniforms.uDim.value = this.currentDim;

    this.updateKeplerianNotePositions();
    const camDist = this.updateLodAndLabels();

    this.composer.render();

    if (camDist < 420 || this.lod2BlackHoleGroup.visible) {
      const prevAutoClear = this.renderer.autoClear;
      this.renderer.autoClear = false;
      this.renderer.render(this.bhShadowScene, this.camera);
      this.renderer.autoClear = prevAutoClear;
    }
  };

  public dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;

    this.renderer.setAnimationLoop(null);
    this.unbindEvents();
    this.controls.dispose();

    if (this.webPoints) {
      this.cosmicWebGroup.remove(this.webPoints);
      this.webPoints.geometry.dispose();
    }
    if (this.webLensingArcsMesh) {
      this.cosmicWebGroup.remove(this.webLensingArcsMesh);
      this.webLensingArcsMesh.dispose();
    }
    this.webLensingArcsGeometry.dispose();
    this.webPointsMaterial.dispose();
    this.webLensingArcsMaterial.dispose();

    this.disposeGalaxyLayer(this.galaxyPoints);
    this.disposeGalaxyLayer(this.hiiPoints);
    this.disposeGalaxyLayer(this.dustPoints);
    this.disposeGalaxyLayer(this.deepFieldPoints);
    this.disposeInstancedMesh(this.galaxyHitMesh, this.galaxyLayerGroup);
    this.galaxyHitGeometry.dispose();

    for (const child of [...this.polarJetGroup.children]) {
      this.polarJetGroup.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
      }
    }
    for (const m of this.polarJetMaterials) {
      m.dispose();
    }

    this.quasarCoreMesh.geometry.dispose();
    this.quasarCoreMaterial.dispose();
    this.arkHitMesh.geometry.dispose();
    this.arkHitMaterial.dispose();
    if (this.arkLinksMesh) {
      this.scene.remove(this.arkLinksMesh);
      this.arkLinksMesh.geometry.dispose();
    }
    this.arkLinksMaterial.dispose();

    this.disposeInstancedMesh(this.starHitMesh);
    this.disposeInstancedMesh(this.starBillboardMesh);
    this.disposeInstancedMesh(this.holoSphereMesh);
    if (this.holoFloorPoints) {
      this.scene.remove(this.holoFloorPoints);
      this.holoFloorPoints.geometry.dispose();
    }
    this.disposeInstancedMesh(this.bhHitMesh);
    this.disposeInstancedMesh(this.bhBillboardMesh);
    this.disposeInstancedMesh(this.bhShadowMesh, this.bhShadowScene);

    if (this.activeLinksMesh) {
      this.scene.remove(this.activeLinksMesh);
      this.activeLinksMesh.geometry.dispose();
    }
    if (this.inactiveLinksMesh) {
      this.scene.remove(this.inactiveLinksMesh);
      this.inactiveLinksMesh.geometry.dispose();
    }
    if (this.highlightLinksMesh) {
      this.scene.remove(this.highlightLinksMesh);
      this.highlightLinksMesh.geometry.dispose();
    }

    this.starHitGeometry.dispose();
    this.starHitMaterial.dispose();
    this.starBillboardGeometry.dispose();
    this.starBillboardMaterial.dispose();
    this.holoSphereGeometry.dispose();
    this.holoSphereMaterial.dispose();
    this.holoFloorMaterial.dispose();
    this.bhBillboardMaterial.dispose();
    this.bhShadowMaterial.dispose();

    this.photosphereMesh.geometry.dispose();
    this.photosphereMaterial.dispose();
    for (const m of this.prominenceMeshes) {
      m.geometry.dispose();
    }
    this.prominenceMaterial.dispose();
    this.fibrousCoronaMesh.geometry.dispose();
    this.fibrousCoronaMaterial.dispose();
    this.protoDiskMesh.geometry.dispose();
    this.protoDiskMaterial.dispose();
    for (const child of this.lod2PolarJetGroup.children) {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
      }
    }
    this.lod2PolarJetMaterial.dispose();
    this.bowShockMesh.geometry.dispose();
    this.bowShockMaterial.dispose();
    this.lod2TelemetryRingMesh.geometry.dispose();
    this.lod2TelemetryRingMaterial.dispose();

    this.heroBhMesh.geometry.dispose();
    this.heroBhMaterial.dispose();
    this.heroShadowMesh.geometry.dispose();
    this.heroShadowMaterial.dispose();

    if (this.skyStarsPoints) {
      this.scene.remove(this.skyStarsPoints);
      this.skyStarsPoints.geometry.dispose();
      this.skyStarsPoints = null;
    }
    this.skyStarMaterial.dispose();
    this.galaxyMaterial.dispose();
    this.hiiMaterial.dispose();
    this.dustMaterial.dispose();
    this.deepFieldMaterial.dispose();
    this.activeLinksMaterial.dispose();
    this.inactiveLinksMaterial.dispose();
    this.highlightLinksMaterial.dispose();

    this.composerTarget.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelLayer.remove();
  }
}
