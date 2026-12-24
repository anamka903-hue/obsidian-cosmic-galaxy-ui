import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import type {
  EffectiveQuality,
  GalaxyCallbacks,
  GalaxyData,
  GalaxyFilterState,
  GalaxySettings,
  NoteNode,
  QualityMode,
} from '../types';
import { DEFAULT_GALAXY_FILTER, isFilterActive, matchesGalaxyFilter } from './filter';
import { LabelOverlayManager } from './labelOverlay';
import {
  layoutMultiverse,
  type FolderGalaxyDescriptor,
  type NodeLayoutPosition,
} from './lifecycle';
import { AutoFpsMonitor, QUALITY_PRESETS, resolveEffectiveQuality } from './quality';
import {
  buildCosmicWebLayer,
  buildHoloFloorPoints,
  buildLod2PolarJets,
  buildProminenceArches,
  buildSkyStarfieldPoints,
  buildVolumetricMultiverseLayers,
} from './sceneBuilders';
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
  createSuperclusterLensingArcMaterial,
} from './shaders';

export type CameraPreset = 'cosmic-web' | 'three-quarter' | 'face-on' | 'edge-on' | 'nebula';

const LOD2_DISTANCE_THRESHOLD = 30;
const LOD_MULTIVERSE_THRESHOLD = 520;

export class GalaxyEngine {
  private readonly container: HTMLElement;
  private readonly callbacks?: GalaxyCallbacks;
  private qualityMode: QualityMode;
  private effectiveQuality: EffectiveQuality;
  private readonly autoFpsMonitor: AutoFpsMonitor;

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
  private readonly polarJetGroup = new THREE.Group();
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
  private readonly labelOverlay: LabelOverlayManager;

  // Multiverse, Data & Filter state
  private data: GalaxyData = { nodes: [], links: [] };
  private filterState: GalaxyFilterState = { ...DEFAULT_GALAXY_FILTER };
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
  private readonly tmpDummy = new THREE.Object3D();

  constructor(
    container: HTMLElement,
    settings: Pick<GalaxySettings, 'blackHoleDays' | 'quality'>,
    callbacks?: GalaxyCallbacks,
  ) {
    this.container = container;
    this.callbacks = callbacks;
    this.qualityMode = settings.quality || 'auto';
    this.effectiveQuality = resolveEffectiveQuality(this.qualityMode, 'high');
    this.autoFpsMonitor = new AutoFpsMonitor({ initialQuality: 'high' });

    const preset = QUALITY_PRESETS[this.effectiveQuality];
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, preset.maxPixelRatio);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x010204);
    this.bhShadowScene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(50, width / height, 0.2, 8500);
    this.camera.position.set(0, 260, 540);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.composerTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(width * dpr)),
      Math.max(1, Math.floor(height * dpr)),
      { type: THREE.HalfFloatType },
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
    this.skyStarsPoints = buildSkyStarfieldPoints(this.skyStarMaterial);
    this.scene.add(this.skyStarsPoints);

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
    this.holoFloorPoints = buildHoloFloorPoints(this.holoFloorMaterial);
    this.scene.add(this.holoFloorPoints);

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
    this.prominenceMeshes = buildProminenceArches(this.lod2StarGroup, this.prominenceMaterial);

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
    buildLod2PolarJets(this.lod2PolarJetGroup, this.lod2PolarJetMaterial);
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

    this.labelOverlay = new LabelOverlayManager(container);

    this.bindEvents();
    this.renderer.setAnimationLoop(this.animate);
  }

  private readonly getNodeWorldPos = (nodeId: string, out: THREE.Vector3): boolean => {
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
  };

  private buildCosmicWeb(): void {
    if (this.webPoints) {
      this.cosmicWebGroup.remove(this.webPoints);
      this.webPoints.geometry.dispose();
    }
    this.disposeInstancedMesh(this.webLensingArcsMesh, this.cosmicWebGroup, true);

    const built = buildCosmicWebLayer({
      galaxies: this.galaxies,
      webParticles: QUALITY_PRESETS[this.effectiveQuality].webParticles,
      webPointsMaterial: this.webPointsMaterial,
      webLensingArcsGeometry: this.webLensingArcsGeometry,
      webLensingArcsMaterial: this.webLensingArcsMaterial,
      cosmicWebGroup: this.cosmicWebGroup,
    });
    this.webPoints = built.webPoints;
    this.webLensingArcsMesh = built.webLensingArcsMesh;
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
    this.galaxyPoints = null;
    this.hiiPoints = null;
    this.dustPoints = null;
    this.deepFieldPoints = null;
    this.disposeInstancedMesh(this.galaxyHitMesh, this.galaxyLayerGroup, false);
    this.galaxyHitMesh = null;

    for (const child of [...this.polarJetGroup.children]) {
      this.polarJetGroup.remove(child);
      if (child instanceof THREE.Group) {
        for (const sub of child.children) {
          if (sub instanceof THREE.Mesh) sub.geometry.dispose();
        }
      } else if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
      }
    }
    for (const m of this.polarJetMaterials) {
      m.dispose();
    }
    this.polarJetMaterials = [];

    if (this.galaxies.length === 0) return;

    const built = buildVolumetricMultiverseLayers({
      galaxies: this.galaxies,
      preset: QUALITY_PRESETS[this.effectiveQuality],
      galaxyLayerGroup: this.galaxyLayerGroup,
      polarJetGroup: this.polarJetGroup,
      galaxyHitGeometry: this.galaxyHitGeometry,
      starHitMaterial: this.starHitMaterial,
      galaxyMaterial: this.galaxyMaterial,
      hiiMaterial: this.hiiMaterial,
      dustMaterial: this.dustMaterial,
      deepFieldMaterial: this.deepFieldMaterial,
    });
    this.galaxyPoints = built.galaxyPoints;
    this.hiiPoints = built.hiiPoints;
    this.dustPoints = built.dustPoints;
    this.deepFieldPoints = built.deepFieldPoints;
    this.galaxyHitMesh = built.galaxyHitMesh;
    this.polarJetMaterials = built.polarJetMaterials;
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
    this.applyFilterToScene();
    this.rebuildConstellationLinks();
    this.rebuildArkLinks();

    if (this.focusedNode) {
      this.focusedNode = this.nodeMap.get(this.focusedNode.id) ?? null;
    }
    if (this.hoveredNode && !this.hoveredNode.isArk && !this.hoveredNode.id.startsWith('__gal__')) {
      this.hoveredNode = this.nodeMap.get(this.hoveredNode.id) ?? null;
    }
    this.updateHighlightLinks();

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

  public setFilter(filter: GalaxyFilterState): void {
    this.filterState = {
      query: filter.query,
      tag: filter.tag,
      stage: filter.stage,
    };
    this.applyFilterToScene();
  }

  public getFilter(): GalaxyFilterState {
    return { ...this.filterState };
  }

  private applyFilterToScene(): void {
    const active = isFilterActive(this.filterState);
    const activeFloat = active ? 1.0 : 0.0;

    this.starBillboardMaterial.uniforms.uFilterActive.value = activeFloat;
    this.bhBillboardMaterial.uniforms.uFilterActive.value = activeFloat;
    this.bhShadowMaterial.uniforms.uFilterActive.value = activeFloat;
    this.holoSphereMaterial.uniforms.uFilterActive.value = activeFloat;

    const updateMatchAttr = (mesh: THREE.InstancedMesh | null, nodes: NoteNode[]) => {
      if (!mesh) return;
      const attr = mesh.geometry.getAttribute('aMatch') as THREE.InstancedBufferAttribute | undefined;
      if (!attr) return;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < nodes.length && i < arr.length; i++) {
        arr[i] = !active || matchesGalaxyFilter(nodes[i], this.filterState) ? 1.0 : 0.0;
      }
      attr.needsUpdate = true;
    };

    updateMatchAttr(this.starBillboardMesh, this.starIndexToNode);
    updateMatchAttr(this.holoSphereMesh, this.starIndexToNode);
    updateMatchAttr(this.bhBillboardMesh, this.bhIndexToNode);
    updateMatchAttr(this.bhShadowMesh, this.bhIndexToNode);

    this.syncLinkMaterials();
  }

  private syncLinkMaterials(): void {
    const filterDim = isFilterActive(this.filterState) ? 0.35 : 1.0;
    this.activeLinksMaterial.color.setHex(0x6ecbff).lerp(new THREE.Color(0x38d9ff), this.currentHolo);
    this.activeLinksMaterial.opacity = THREE.MathUtils.lerp(0.14, 0.36, this.currentHolo) * filterDim;
    this.inactiveLinksMaterial.opacity = THREE.MathUtils.lerp(0.025, 0.08, this.currentHolo) * filterDim;
    this.highlightLinksMaterial.color.setHex(0x8ce0ff).lerp(new THREE.Color(0x38d9ff), this.currentHolo);
    this.highlightLinksMaterial.opacity = THREE.MathUtils.lerp(0.68, 0.85, this.currentHolo);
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
    disposeGeometry = false,
  ): void {
    if (!mesh) return;
    parent.remove(mesh);
    if (disposeGeometry) {
      mesh.geometry.dispose();
    }
    mesh.dispose();
  }

  private rebuildNoteMeshes(): void {
    this.disposeInstancedMesh(this.starHitMesh, this.scene, false);
    this.disposeInstancedMesh(this.starBillboardMesh, this.scene, true);
    this.disposeInstancedMesh(this.holoSphereMesh, this.scene, true);
    this.disposeInstancedMesh(this.bhHitMesh, this.scene, false);
    this.disposeInstancedMesh(this.bhBillboardMesh, this.scene, true);
    this.disposeInstancedMesh(this.bhShadowMesh, this.bhShadowScene, true);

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
      const matchArr = new Float32Array(count).fill(1.0);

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
      bbGeo.setAttribute('aMatch', new THREE.InstancedBufferAttribute(matchArr, 1));

      holoGeo.setAttribute('aGalaxyIndex', new THREE.InstancedBufferAttribute(galIdxArr.slice(), 1));
      holoGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seedArr.slice(), 1));
      holoGeo.setAttribute('aHover', new THREE.InstancedBufferAttribute(hoverArr.slice(), 1));
      holoGeo.setAttribute('aMatch', new THREE.InstancedBufferAttribute(matchArr.slice(), 1));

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

      const shadowGeo = this.starBillboardGeometry.clone();
      const shadowMesh = new THREE.InstancedMesh(shadowGeo, this.bhShadowMaterial, count);
      shadowMesh.frustumCulled = false;

      const galIdxArr = new Float32Array(count);
      const matchArr = new Float32Array(count).fill(1.0);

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
      bbGeo.setAttribute('aMatch', new THREE.InstancedBufferAttribute(matchArr, 1));
      shadowGeo.setAttribute('aMatch', new THREE.InstancedBufferAttribute(matchArr.slice(), 1));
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

  public getEffectiveQuality(): EffectiveQuality {
    return this.effectiveQuality;
  }

  public setQuality(quality: QualityMode): void {
    if (quality !== 'auto' && this.qualityMode === quality) return;
    const prevMode = this.qualityMode;
    this.qualityMode = quality;
    if (quality === 'auto') {
      this.autoFpsMonitor.reset('high');
      this.applyEffectiveQuality('high', prevMode !== 'auto' || this.effectiveQuality !== 'high');
      return;
    }
    this.applyEffectiveQuality(quality, true);
  }

  private applyEffectiveQuality(next: EffectiveQuality, notify: boolean): void {
    const changed = this.effectiveQuality !== next;
    this.effectiveQuality = next;
    const preset = QUALITY_PRESETS[next];
    this.bloomPass.strength = preset.bloomStrength;
    this.bloomPass.radius = preset.bloomRadius;
    this.bloomPass.threshold = preset.bloomThreshold;

    if (changed) {
      this.resize();
      this.buildCosmicWeb();
      this.buildVolumetricMultiverse();
      this.syncGalaxyBrightnessUniforms();
      this.syncDimUniforms();
    }
    if (notify) {
      this.callbacks?.onQualityChange?.(this.effectiveQuality, this.qualityMode);
    }
  }

  public resize(): void {
    if (this.isDisposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const maxDpr = QUALITY_PRESETS[this.effectiveQuality].maxPixelRatio;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);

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

  public captureCleanPngDataUrl(): string {
    if (this.isDisposed) return '';
    const prevDim = this.currentDim;
    this.currentDim = 1.0;
    this.syncDimUniforms();
    const camDist = this.camera.position.distanceTo(this.controls.target);
    this.renderFrame(camDist);
    const dataUrl = this.renderer.domElement.toDataURL('image/png');
    this.currentDim = prevDim;
    this.syncDimUniforms();
    if (this.isPaused) {
      this.renderFrame(camDist);
    }
    return dataUrl;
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

  private syncDimUniforms(): void {
    const preset = QUALITY_PRESETS[this.effectiveQuality];
    this.bloomPass.strength = preset.bloomEnabled
      ? preset.bloomStrength * THREE.MathUtils.lerp(0.32, 1.0, this.currentDim)
      : 0;

    this.webPointsMaterial.uniforms.uDim.value = this.currentDim;
    this.webLensingArcsMaterial.uniforms.uDim.value = this.currentDim;
    this.skyStarMaterial.uniforms.uDim.value = this.currentDim;
    this.galaxyMaterial.uniforms.uDim.value = this.currentDim;
    this.hiiMaterial.uniforms.uDim.value = this.currentDim;
    this.dustMaterial.uniforms.uDim.value = this.currentDim;
    this.deepFieldMaterial.uniforms.uDim.value = this.currentDim;
    this.holoSphereMaterial.uniforms.uDim.value = this.currentDim;
    this.holoFloorMaterial.uniforms.uDim.value = this.currentDim;

    for (const m of this.polarJetMaterials) {
      m.uniforms.uDim.value = this.currentDim * THREE.MathUtils.lerp(1.0, 0.28, this.currentHolo);
    }

    this.quasarCoreMaterial.uniforms.uDim.value = this.currentDim;
    this.starBillboardMaterial.uniforms.uDim.value = this.currentDim;
    this.bhBillboardMaterial.uniforms.uDim.value = this.currentDim;
    this.heroBhMaterial.uniforms.uDim.value = this.currentDim;
    this.photosphereMaterial.uniforms.uDim.value = this.currentDim;
    this.prominenceMaterial.uniforms.uDim.value = this.currentDim;
    this.fibrousCoronaMaterial.uniforms.uDim.value = this.currentDim;
    this.protoDiskMaterial.uniforms.uDim.value = this.currentDim;
    this.lod2PolarJetMaterial.uniforms.uDim.value = this.currentDim;
    this.bowShockMaterial.uniforms.uDim.value = this.currentDim;
  }

  private renderFrame(camDist: number): void {
    if (QUALITY_PRESETS[this.effectiveQuality].bloomEnabled) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    if (camDist < 420 || this.lod2BlackHoleGroup.visible) {
      const prevAutoClear = this.renderer.autoClear;
      this.renderer.autoClear = false;
      this.renderer.render(this.bhShadowScene, this.camera);
      this.renderer.autoClear = prevAutoClear;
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

    const filterActive = isFilterActive(this.filterState);
    this.labelOverlay.update({
      lod: nextLod,
      width: this.container.clientWidth,
      height: this.container.clientHeight,
      camera: this.camera,
      galaxies: this.galaxies,
      activeFolderIndex: this.activeFolderIndex,
      nodes: this.data.nodes,
      hoveredNodeId: this.hoveredNode?.id ?? null,
      filterActive,
      matchesFilter: (node) => matchesGalaxyFilter(node, this.filterState),
      getNodeWorldPos: this.getNodeWorldPos,
    });

    return camDist;
  }

  private readonly animate = (): void => {
    if (this.isDisposed) return;

    const nowMs = performance.now();
    const rawDelta = Math.max(0.0001, (nowMs - this.lastFrameMs) / 1000);
    const delta = Math.min(0.05, rawDelta);
    this.lastFrameMs = nowMs;
    this.elapsedSeconds += delta;
    const elapsed = this.elapsedSeconds;

    if (this.qualityMode === 'auto') {
      const nextQuality = this.autoFpsMonitor.recordFrame(rawDelta);
      if (nextQuality) {
        this.applyEffectiveQuality(nextQuality, true);
      }
    }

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

    this.syncLinkMaterials();
    this.lod2TelemetryRingMesh.rotation.z = elapsed * 0.45;

    const lerpAlpha = Math.min(1, delta * 4.5);
    for (let i = 0; i < 32; i++) {
      const target = i === this.activeFolderIndex ? 1.08 : 0.22;
      this.galaxyBrightness[i] += (target - this.galaxyBrightness[i]) * lerpAlpha;
    }
    this.syncGalaxyBrightnessUniforms();
    this.syncDimUniforms();

    this.webPointsMaterial.uniforms.uTime.value = elapsed;
    this.webLensingArcsMaterial.uniforms.uTime.value = elapsed;
    this.skyStarMaterial.uniforms.uTime.value = elapsed;
    this.skyStarMaterial.uniforms.uHoloMode.value = this.currentHolo;
    this.galaxyMaterial.uniforms.uTime.value = elapsed;
    this.galaxyMaterial.uniforms.uHoloMode.value = this.currentHolo;
    this.hiiMaterial.uniforms.uTime.value = elapsed;
    this.hiiMaterial.uniforms.uHoloMode.value = this.currentHolo;
    this.dustMaterial.uniforms.uTime.value = elapsed;
    this.dustMaterial.uniforms.uHoloMode.value = this.currentHolo;

    this.holoSphereMaterial.uniforms.uTime.value = elapsed;
    this.holoSphereMaterial.uniforms.uHoloMode.value = this.currentHolo;
    this.holoFloorMaterial.uniforms.uTime.value = elapsed;
    this.holoFloorMaterial.uniforms.uHoloMode.value = this.currentHolo;

    for (const m of this.polarJetMaterials) {
      m.uniforms.uTime.value = elapsed;
    }

    this.quasarCoreMaterial.uniforms.uTime.value = elapsed;
    this.starBillboardMaterial.uniforms.uTime.value = elapsed;
    this.bhBillboardMaterial.uniforms.uTime.value = elapsed;
    this.bhBillboardMaterial.uniforms.uHoloMode.value = this.currentHolo;
    this.heroBhMaterial.uniforms.uTime.value = elapsed;
    this.heroBhMaterial.uniforms.uHoloMode.value = this.currentHolo;

    this.photosphereMaterial.uniforms.uTime.value = elapsed;
    this.prominenceMaterial.uniforms.uTime.value = elapsed;
    this.fibrousCoronaMaterial.uniforms.uTime.value = elapsed;
    this.protoDiskMaterial.uniforms.uTime.value = elapsed;
    this.lod2PolarJetMaterial.uniforms.uTime.value = elapsed;
    this.bowShockMaterial.uniforms.uTime.value = elapsed;

    this.updateKeplerianNotePositions();
    const camDist = this.updateLodAndLabels();

    this.renderFrame(camDist);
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
    this.disposeInstancedMesh(this.webLensingArcsMesh, this.cosmicWebGroup, true);
    this.webLensingArcsGeometry.dispose();
    this.webPointsMaterial.dispose();
    this.webLensingArcsMaterial.dispose();

    this.disposeGalaxyLayer(this.galaxyPoints);
    this.disposeGalaxyLayer(this.hiiPoints);
    this.disposeGalaxyLayer(this.dustPoints);
    this.disposeGalaxyLayer(this.deepFieldPoints);
    this.disposeInstancedMesh(this.galaxyHitMesh, this.galaxyLayerGroup, false);
    this.galaxyHitGeometry.dispose();

    for (const child of [...this.polarJetGroup.children]) {
      this.polarJetGroup.remove(child);
      if (child instanceof THREE.Group) {
        for (const sub of child.children) {
          if (sub instanceof THREE.Mesh) sub.geometry.dispose();
        }
      } else if (child instanceof THREE.Mesh) {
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

    this.disposeInstancedMesh(this.starHitMesh, this.scene, false);
    this.disposeInstancedMesh(this.starBillboardMesh, this.scene, true);
    this.disposeInstancedMesh(this.holoSphereMesh, this.scene, true);
    if (this.holoFloorPoints) {
      this.scene.remove(this.holoFloorPoints);
      this.holoFloorPoints.geometry.dispose();
    }
    this.disposeInstancedMesh(this.bhHitMesh, this.scene, false);
    this.disposeInstancedMesh(this.bhBillboardMesh, this.scene, true);
    this.disposeInstancedMesh(this.bhShadowMesh, this.bhShadowScene, true);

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
    this.labelOverlay.dispose();
  }
}
