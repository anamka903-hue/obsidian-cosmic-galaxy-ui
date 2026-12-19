import type { LifecycleStage, NoteLink, NoteNode } from '../types';

const MS_PER_DAY = 86_400_000;
const ARM_COUNT = 4; // 2 major (0, 2) + 2 minor (1, 3) barred-spiral arms
const LOCAL_CORE_EXCLUSION = 32;
const LOCAL_GALAXY_RADIUS = 168;
const GALAXY_SHELL_RADIUS = 175;
const MIN_LOCAL_PAIRWISE_DIST = 24.5;
const MIN_GALAXY_CENTER_DIST = 540;

export interface LifecycleResult {
  ageDays: number;
  stage: LifecycleStage;
  brightness: number;
}

export interface FolderGalaxyDescriptor {
  folder: string;
  index: number;
  center: { x: number; y: number; z: number };
  normal: { x: number; y: number; z: number };
  tiltX: number;
  tiltZ: number;
  radius: number;
  nodeCount: number;
}

export interface NodeLayoutPosition {
  x: number;
  y: number;
  z: number;
  armIndex: number;
  radius: number;
  folderIndex: number;
  localRadius: number;
}

/**
 * Computes a note's cosmic lifecycle stage and normalized brightness from its last modified time.
 */
export function computeLifecycle(
  mtime: number,
  nowMs: number,
  blackHoleDays = 30,
): LifecycleResult {
  const safeThreshold = Math.max(1, Number.isFinite(blackHoleDays) ? blackHoleDays : 30);
  const ageDays = Math.max(0, (nowMs - mtime) / MS_PER_DAY);

  if (ageDays >= safeThreshold) {
    return { ageDays, stage: 'blackhole', brightness: 0.0 };
  }

  if (ageDays < 3) {
    const t = ageDays / 3;
    return { ageDays, stage: 'radiant', brightness: 1.0 - t * 0.15 };
  }

  if (ageDays < 12) {
    const warmEnd = Math.min(12, safeThreshold);
    const span = Math.max(0.001, warmEnd - 3);
    const t = Math.min(1, (ageDays - 3) / span);
    return { ageDays, stage: 'warm', brightness: 0.85 - t * 0.4 };
  }

  const fadingSpan = Math.max(0.001, safeThreshold - 12);
  const t = Math.min(1, (ageDays - 12) / fadingSpan);
  return { ageDays, stage: 'fading', brightness: 0.45 - t * 0.3 };
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rotateEulerXZ(
  lx: number,
  ly: number,
  lz: number,
  tiltX: number,
  tiltZ: number,
): { x: number; y: number; z: number } {
  // Rotate around X by tiltX, then around Z by tiltZ
  const cx = Math.cos(tiltX);
  const sx = Math.sin(tiltX);
  const y1 = ly * cx - lz * sx;
  const z1 = ly * sx + lz * cx;

  const cz = Math.cos(tiltZ);
  const sz = Math.sin(tiltZ);
  const x2 = lx * cz - y1 * sz;
  const y2 = lx * sz + y1 * cz;

  return { x: x2, y: y2, z: z1 };
}

/**
 * Multiverse spatial topology: 1 project folder = 1 tilted 3D barred-spiral galaxy
 * orbiting the isolated Central Ark at (0,0,0), with inter-galaxy separation >= 520
 * and intra-galaxy pairwise note separation >= 22.
 */
export function layoutMultiverse(
  nodes: NoteNode[],
  links: NoteLink[],
): {
  galaxies: FolderGalaxyDescriptor[];
  nodePositions: Map<string, NodeLayoutPosition>;
} {
  const nodePositions = new Map<string, NodeLayoutPosition>();
  if (nodes.length === 0) {
    return { galaxies: [], nodePositions };
  }

  // Group nodes by sorted unique folder
  const folderMap = new Map<string, NoteNode[]>();
  for (const node of nodes) {
    const folder = node.folder && node.folder.trim() ? node.folder.trim() : 'Root';
    let list = folderMap.get(folder);
    if (!list) {
      list = [];
      folderMap.set(folder, list);
    }
    list.push(node);
  }

  const sortedFolders = Array.from(folderMap.keys()).sort();
  const folderCount = sortedFolders.length;
  const galaxies: FolderGalaxyDescriptor[] = [];

  // 1. Place each folder galaxy center on a spacious 3D golden-angle shell around (0,0,0)
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let k = 0; k < folderCount; k++) {
    const folder = sortedFolders[k];
    const rng = mulberry32(hashString(`galaxy:${folder}`));
    const folderNodes = folderMap.get(folder)!;

    let cx = 480;
    let cy = 0;
    let cz = 0;
    if (folderCount > 1) {
      const theta = k * goldenAngle + (rng() - 0.5) * 0.25;
      const dist = 640 + ((k % 3) * 120) + (rng() - 0.5) * 60;
      cy = ((k % 2 === 0 ? 1 : -1) * (45 + rng() * 115));
      cx = Math.cos(theta) * dist;
      cz = Math.sin(theta) * dist;
    }

    // Deterministic inclination 10..38 deg
    const tiltX = (k % 2 === 0 ? 1 : -1) * ((12 + rng() * 24) * Math.PI) / 180;
    const tiltZ = ((k % 3 === 0 ? -1 : 1) * (10 + rng() * 26) * Math.PI) / 180;
    const norm = rotateEulerXZ(0, 1, 0, tiltX, tiltZ);
    const normLen = Math.hypot(norm.x, norm.y, norm.z) || 1;

    galaxies.push({
      folder,
      index: k,
      center: { x: cx, y: cy, z: cz },
      normal: { x: norm.x / normLen, y: norm.y / normLen, z: norm.z / normLen },
      tiltX,
      tiltZ,
      radius: GALAXY_SHELL_RADIUS,
      nodeCount: folderNodes.length,
    });
  }

  // Enforce inter-galaxy center-to-center distance >= 540 and distance from (0,0,0) >= 560
  if (galaxies.length > 1) {
    for (let iter = 0; iter < 24; iter++) {
      for (let i = 0; i < galaxies.length; i++) {
        for (let j = i + 1; j < galaxies.length; j++) {
          const a = galaxies[i].center;
          const b = galaxies[j].center;
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let dz = b.z - a.z;
          let d = Math.hypot(dx, dy, dz);
          if (d < MIN_GALAXY_CENTER_DIST) {
            if (d < 0.001) {
              dx = 1;
              dy = 0.2;
              dz = 0.4;
              d = Math.hypot(dx, dy, dz);
            }
            const push = (MIN_GALAXY_CENTER_DIST - d) * 0.52;
            a.x -= (dx / d) * push;
            a.y -= (dy / d) * push * 0.35;
            a.z -= (dz / d) * push;
            b.x += (dx / d) * push;
            b.y += (dy / d) * push * 0.35;
            b.z += (dz / d) * push;
          }
        }
      }
      for (const g of galaxies) {
        const c = g.center;
        const r = Math.hypot(c.x, c.z);
        if (r < 580) {
          const s = r > 0.001 ? 580 / r : 1;
          c.x *= s;
          c.z *= s;
        } else if (r > 980) {
          const s = 980 / r;
          c.x *= s;
          c.z *= s;
        }
        c.y = Math.max(-165, Math.min(165, c.y));
      }
    }
  }

  // 2. Place notes inside each folder galaxy along tilted barred-spiral arms
  const spiralTwist = 2.55;
  for (const gal of galaxies) {
    const folderNodes = folderMap.get(gal.folder)!;
    const armBuckets: NoteNode[][] = Array.from({ length: ARM_COUNT }, () => []);
    for (const node of folderNodes) {
      const arm = hashString(node.id) % ARM_COUNT;
      armBuckets[arm].push(node);
    }
    for (const b of armBuckets) {
      b.sort((a, b2) => b2.degree - a.degree || a.id.localeCompare(b2.id));
    }

    const maxDegree = Math.max(1, ...folderNodes.map((n) => n.degree));
    const localList: Array<{
      id: string;
      lx: number;
      ly: number;
      lz: number;
      armIndex: number;
    }> = [];

    for (let armIndex = 0; armIndex < ARM_COUNT; armIndex++) {
      const bucket = armBuckets[armIndex];
      const isMajorArm = armIndex % 2 === 0;
      const armBaseAngle = isMajorArm
        ? (armIndex === 0 ? 0 : Math.PI)
        : (armIndex === 1 ? Math.PI * 0.44 : Math.PI * 1.44);

      for (let i = 0; i < bucket.length; i++) {
        const node = bucket[i];
        const rng = mulberry32(hashString(node.id));
        const degreeNorm = Math.min(1, Math.max(0, node.degree / maxDegree));
        const rankNorm = bucket.length > 1 ? i / (bucket.length - 1) : 0.25;
        const radialBlend = 0.55 * (1 - degreeNorm) + 0.45 * rankNorm;

        const minR = isMajorArm ? 34 : 44;
        const armMaxR = isMajorArm ? LOCAL_GALAXY_RADIUS : 148;
        const rawR = minR + radialBlend * (armMaxR - minR) + (rng() - 0.5) * 10;
        const clampedR = Math.max(LOCAL_CORE_EXCLUSION, Math.min(LOCAL_GALAXY_RADIUS, rawR));

        const armProgress = Math.max(0, (clampedR - minR) / (armMaxR - minR));
        const angle =
          armBaseAngle +
          spiralTwist * Math.pow(armProgress, 0.84) +
          (rng() - 0.5) * (0.26 + 0.24 * armProgress);

        const ly = (rng() - 0.5) * (3.5 + (1 - armProgress) * 4.5);
        const lx = Math.cos(angle) * clampedR;
        const lz = Math.sin(angle) * clampedR;

        localList.push({ id: node.id, lx, ly, lz, armIndex });
      }
    }

    // 18 iterations of local 3D pairwise repulsion enforcing >= 24.5 units
    localList.sort((a, b) => a.id.localeCompare(b.id));
    for (let iter = 0; iter < 18; iter++) {
      for (let i = 0; i < localList.length; i++) {
        for (let j = i + 1; j < localList.length; j++) {
          const a = localList[i];
          const b = localList[j];
          let dx = b.lx - a.lx;
          let dy = b.ly - a.ly;
          let dz = b.lz - a.lz;
          let dist = Math.hypot(dx, dy, dz);
          if (dist < MIN_LOCAL_PAIRWISE_DIST) {
            if (dist < 0.0001) {
              dx = 1;
              dy = 0.2;
              dz = 0.4;
              dist = Math.hypot(dx, dy, dz);
            }
            const push = (MIN_LOCAL_PAIRWISE_DIST - dist) * 0.52;
            a.lx -= (dx / dist) * push;
            a.ly -= (dy / dist) * push * 0.45;
            a.lz -= (dz / dist) * push;
            b.lx += (dx / dist) * push;
            b.ly += (dy / dist) * push * 0.45;
            b.lz += (dz / dist) * push;
          }
        }
      }

      for (const p of localList) {
        const r = Math.hypot(p.lx, p.lz);
        if (r < LOCAL_CORE_EXCLUSION) {
          const s = r > 0.0001 ? LOCAL_CORE_EXCLUSION / r : 1;
          if (r <= 0.0001) {
            p.lx = LOCAL_CORE_EXCLUSION;
            p.lz = 0;
          } else {
            p.lx *= s;
            p.lz *= s;
          }
        } else if (r > LOCAL_GALAXY_RADIUS) {
          const s = LOCAL_GALAXY_RADIUS / r;
          p.lx *= s;
          p.lz *= s;
        }
        p.ly = Math.max(-9, Math.min(9, p.ly));
      }
    }

    // Transform local coordinates by galaxy tilt & center
    for (const p of localList) {
      const localRadius = Math.hypot(p.lx, p.lz);
      const rot = rotateEulerXZ(p.lx, p.ly, p.lz, gal.tiltX, gal.tiltZ);
      const wx = gal.center.x + rot.x;
      const wy = gal.center.y + rot.y;
      const wz = gal.center.z + rot.z;

      nodePositions.set(p.id, {
        x: wx,
        y: wy,
        z: wz,
        armIndex: p.armIndex,
        radius: Math.hypot(wx, wz),
        folderIndex: gal.index,
        localRadius,
      });
    }
  }

  // Keep links parameter referenced cleanly (intra/inter-galaxy links render in GalaxyEngine)
  void links;

  return { galaxies, nodePositions };
}

/**
 * Backwards-compatible wrapper returning the world-space node positions map.
 */
export function layoutGalaxyNodes(
  nodes: NoteNode[],
  links: NoteLink[],
): Map<string, NodeLayoutPosition> {
  return layoutMultiverse(nodes, links).nodePositions;
}
