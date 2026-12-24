import * as THREE from 'three';

import type { FolderGalaxyDescriptor } from './lifecycle';
import type { QualityConfig } from './quality';
import { createStraightPolarJetMaterial } from './shaders';

export function rotateEulerXZ(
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

export interface CosmicWebBuildParams {
  galaxies: FolderGalaxyDescriptor[];
  webParticles: number;
  webPointsMaterial: THREE.ShaderMaterial;
  webLensingArcsGeometry: THREE.PlaneGeometry;
  webLensingArcsMaterial: THREE.ShaderMaterial;
  cosmicWebGroup: THREE.Group;
}

export interface CosmicWebBuildResult {
  webPoints: THREE.Points;
  webLensingArcsMesh: THREE.InstancedMesh;
}

export function buildCosmicWebLayer(params: CosmicWebBuildParams): CosmicWebBuildResult {
  const {
    galaxies,
    webParticles,
    webPointsMaterial,
    webLensingArcsGeometry,
    webLensingArcsMaterial,
    cosmicWebGroup,
  } = params;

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

  const originVec = new THREE.Vector3(0, 0, 0);
  for (const gal of galaxies) {
    const cVec = new THREE.Vector3(gal.center.x, gal.center.y, gal.center.z);
    const mid = cVec
      .clone()
      .multiplyScalar(0.5)
      .add(new THREE.Vector3((rand() - 0.5) * 110, (rand() - 0.5) * 85, (rand() - 0.5) * 110));
    edges.push({ p0: originVec, p1: mid, p2: cVec, galaxyIdx: gal.index });
  }

  for (let i = 0; i < galaxies.length; i++) {
    const gA = galaxies[i];
    const gB = galaxies[(i + 1) % galaxies.length];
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

  const hubParticleCount = hubCount * 80;
  const filamentParticleCount = Math.max(1000, webParticles - hubParticleCount);
  const totalWeb = hubParticleCount + filamentParticleCount;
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
  const webPoints = new THREE.Points(wGeo, webPointsMaterial);
  webPoints.frustumCulled = false;
  cosmicWebGroup.add(webPoints);

  const arcGeo = webLensingArcsGeometry.clone();
  const arcSeeds = new Float32Array(hubCount);
  const webLensingArcsMesh = new THREE.InstancedMesh(arcGeo, webLensingArcsMaterial, hubCount);
  webLensingArcsMesh.frustumCulled = false;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < hubCount; i++) {
    dummy.position.copy(hubs[i]);
    dummy.scale.setScalar(0.85 + rand() * 0.65);
    dummy.updateMatrix();
    webLensingArcsMesh.setMatrixAt(i, dummy.matrix);
    arcSeeds[i] = rand();
  }
  arcGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(arcSeeds, 1));
  webLensingArcsMesh.instanceMatrix.needsUpdate = true;
  cosmicWebGroup.add(webLensingArcsMesh);

  return { webPoints, webLensingArcsMesh };
}

export function buildSkyStarfieldPoints(skyStarMaterial: THREE.ShaderMaterial): THREE.Points {
  const count = 6500;
  const pos = new Float32Array(count * 3);
  const temp = new Float32Array(count);
  const lum = new Float32Array(count);
  const size = new Float32Array(count);
  const phase = new Float32Array(count);
  const tmpVec = new THREE.Vector3();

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
    if (rand() < 0.35) {
      cosPhi = Math.pow(rand(), 2.2) * (rand() < 0.5 ? 1 : -1) * 0.32;
    }
    const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
    const lx = r * sinPhi * Math.cos(theta);
    const ly = r * cosPhi;
    const lz = r * sinPhi * Math.sin(theta);
    rotateEulerXZ(lx, ly, lz, 0.52, -0.34, tmpVec);
    pos[i3] = tmpVec.x;
    pos[i3 + 1] = tmpVec.y;
    pos[i3 + 2] = tmpVec.z;

    const starLum = Math.pow(rand(), 4.2);
    lum[i] = starLum;
    size[i] = 0.9 + starLum * 3.8;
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
  const points = new THREE.Points(geo, skyStarMaterial);
  points.frustumCulled = false;
  points.renderOrder = -1;
  return points;
}

export interface MultiverseBuildParams {
  galaxies: FolderGalaxyDescriptor[];
  preset: Pick<QualityConfig, 'bulgePerGalaxy' | 'armsPerGalaxy' | 'hiiPerGalaxy' | 'dustPerGalaxy'>;
  galaxyLayerGroup: THREE.Group;
  polarJetGroup: THREE.Group;
  galaxyHitGeometry: THREE.SphereGeometry;
  starHitMaterial: THREE.MeshBasicMaterial;
  galaxyMaterial: THREE.ShaderMaterial;
  hiiMaterial: THREE.ShaderMaterial;
  dustMaterial: THREE.ShaderMaterial;
  deepFieldMaterial: THREE.ShaderMaterial;
}

export interface MultiverseBuildResult {
  galaxyPoints: THREE.Points;
  hiiPoints: THREE.Points;
  dustPoints: THREE.Points;
  deepFieldPoints: THREE.Points;
  galaxyHitMesh: THREE.InstancedMesh;
  polarJetMaterials: THREE.ShaderMaterial[];
}

export function buildVolumetricMultiverseLayers(
  params: MultiverseBuildParams,
): MultiverseBuildResult {
  const {
    galaxies,
    preset,
    galaxyLayerGroup,
    polarJetGroup,
    galaxyHitGeometry,
    starHitMaterial,
    galaxyMaterial,
    hiiMaterial,
    dustMaterial,
    deepFieldMaterial,
  } = params;

  const { bulgePerGalaxy, armsPerGalaxy, hiiPerGalaxy, dustPerGalaxy } = preset;
  const galCount = galaxies.length;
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
  const tmpVecA = new THREE.Vector3();
  const tmpVecB = new THREE.Vector3();
  const tmpDummy = new THREE.Object3D();

  const barHalfLen = 28;
  const maxLocalR = 175;
  const spiralTwist = 2.55;

  let gCursor = 0;
  let hCursor = 0;
  let dCursor = 0;

  const galaxyHitMesh = new THREE.InstancedMesh(galaxyHitGeometry, starHitMaterial, galCount);
  galaxyHitMesh.frustumCulled = false;

  const polarJetMaterials: THREE.ShaderMaterial[] = [];

  for (const gal of galaxies) {
    tmpDummy.position.set(gal.center.x, gal.center.y, gal.center.z);
    tmpDummy.rotation.set(0, 0, 0);
    tmpDummy.scale.setScalar(1.0);
    tmpDummy.updateMatrix();
    galaxyHitMesh.setMatrixAt(gal.index, tmpDummy.matrix);

    const jetMat = createStraightPolarJetMaterial();
    polarJetMaterials.push(jetMat);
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
    polarJetGroup.add(jetPair);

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
      rotateEulerXZ(lx, ly, lz, gal.tiltX, gal.tiltZ, tmpVecA);
      gPos[i3] = gal.center.x + tmpVecA.x;
      gPos[i3 + 1] = gal.center.y + tmpVecA.y;
      gPos[i3 + 2] = gal.center.z + tmpVecA.z;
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
        tmpVecA,
      );
      hPos[i3] = gal.center.x + tmpVecA.x;
      hPos[i3 + 1] = gal.center.y + tmpVecA.y;
      hPos[i3 + 2] = gal.center.z + tmpVecA.z;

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

      rotateEulerXZ(lx, ly, lz, gal.tiltX, gal.tiltZ, tmpVecA);
      dPos[i3] = gal.center.x + tmpVecA.x;
      dPos[i3 + 1] = gal.center.y + tmpVecA.y;
      dPos[i3 + 2] = gal.center.z + tmpVecA.z;

      rotateEulerXZ(tx, 0, tz, gal.tiltX, gal.tiltZ, tmpVecB);
      dTan[i3] = tmpVecB.x;
      dTan[i3 + 1] = tmpVecB.y;
      dTan[i3 + 2] = tmpVecB.z;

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

  galaxyHitMesh.instanceMatrix.needsUpdate = true;
  galaxyLayerGroup.add(galaxyHitMesh);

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
  const galaxyPoints = new THREE.Points(gGeo, galaxyMaterial);
  galaxyPoints.frustumCulled = false;
  galaxyPoints.renderOrder = 1;
  galaxyLayerGroup.add(galaxyPoints);

  const hGeo = new THREE.BufferGeometry();
  hGeo.setAttribute('position', new THREE.BufferAttribute(hPos, 3));
  hGeo.setAttribute('aColor', new THREE.BufferAttribute(hCol, 3));
  hGeo.setAttribute('aSize', new THREE.BufferAttribute(hSize, 1));
  hGeo.setAttribute('aPhase', new THREE.BufferAttribute(hPhase, 1));
  hGeo.setAttribute('aAlpha', new THREE.BufferAttribute(hAlpha, 1));
  hGeo.setAttribute('aGalaxyIndex', new THREE.BufferAttribute(hGalIdx, 1));
  hGeo.setAttribute('aGalaxyCenter', new THREE.BufferAttribute(hCenter, 3));
  hGeo.setAttribute('aGalaxyNormal', new THREE.BufferAttribute(hNormal, 3));
  const hiiPoints = new THREE.Points(hGeo, hiiMaterial);
  hiiPoints.frustumCulled = false;
  hiiPoints.renderOrder = 1;
  galaxyLayerGroup.add(hiiPoints);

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
  const dustPoints = new THREE.Points(dGeo, dustMaterial);
  dustPoints.frustumCulled = false;
  dustPoints.renderOrder = 2;
  galaxyLayerGroup.add(dustPoints);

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
  const deepFieldPoints = new THREE.Points(dfGeo, deepFieldMaterial);
  deepFieldPoints.frustumCulled = false;
  deepFieldPoints.renderOrder = 0;
  galaxyLayerGroup.add(deepFieldPoints);

  return {
    galaxyPoints,
    hiiPoints,
    dustPoints,
    deepFieldPoints,
    galaxyHitMesh,
    polarJetMaterials,
  };
}

export function buildHoloFloorPoints(holoFloorMaterial: THREE.ShaderMaterial): THREE.Points {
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
  const points = new THREE.Points(geo, holoFloorMaterial);
  points.visible = false;
  points.frustumCulled = false;
  return points;
}

export function buildProminenceArches(
  lod2StarGroup: THREE.Group,
  prominenceMaterial: THREE.ShaderMaterial,
): THREE.Mesh[] {
  const configs = [
    { rotY: 0.2, rotZ: 0.35, height: 2.45, span: 0.55 },
    { rotY: 1.5, rotZ: -0.45, height: 2.7, span: 0.62 },
    { rotY: 2.8, rotZ: 0.25, height: 2.35, span: 0.5 },
    { rotY: 4.1, rotZ: -0.25, height: 2.55, span: 0.58 },
    { rotY: 5.3, rotZ: 0.55, height: 2.3, span: 0.48 },
  ];
  const meshes: THREE.Mesh[] = [];
  for (const cfg of configs) {
    const start = new THREE.Vector3(-cfg.span, 1.18, 0);
    const mid = new THREE.Vector3(0, cfg.height, 0);
    const end = new THREE.Vector3(cfg.span, 1.18, 0);
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const tubeGeo = new THREE.TubeGeometry(curve, 24, 0.045, 8, false);
    const mesh = new THREE.Mesh(tubeGeo, prominenceMaterial);
    mesh.rotation.y = cfg.rotY;
    mesh.rotation.z = cfg.rotZ;
    mesh.renderOrder = 4;
    meshes.push(mesh);
    lod2StarGroup.add(mesh);
  }
  return meshes;
}

export function buildLod2PolarJets(
  lod2PolarJetGroup: THREE.Group,
  lod2PolarJetMaterial: THREE.ShaderMaterial,
): void {
  const jetGeo = new THREE.ConeGeometry(0.32, 5.2, 24, 1, true);
  const topJet = new THREE.Mesh(jetGeo, lod2PolarJetMaterial);
  topJet.position.y = 3.8;
  topJet.rotation.x = Math.PI;
  topJet.renderOrder = 4;

  const botJet = new THREE.Mesh(jetGeo, lod2PolarJetMaterial);
  botJet.position.y = -3.8;
  botJet.renderOrder = 4;

  lod2PolarJetGroup.add(topJet, botJet);
  lod2PolarJetGroup.rotation.x = Math.PI * 0.4 - Math.PI * 0.5;
  lod2PolarJetGroup.rotation.y = 0.22;
}
