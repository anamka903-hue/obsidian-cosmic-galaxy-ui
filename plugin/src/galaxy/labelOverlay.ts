import * as THREE from 'three';

import type { NoteNode } from '../types';
import type { FolderGalaxyDescriptor } from './lifecycle';

const MAX_LABELS = 18;

export interface LabelOverlayUpdateParams {
  lod: -1 | 0 | 1 | 2;
  width: number;
  height: number;
  camera: THREE.Camera;
  galaxies: FolderGalaxyDescriptor[];
  activeFolderIndex: number;
  nodes: NoteNode[];
  hoveredNodeId: string | null;
  filterActive: boolean;
  matchesFilter: (node: NoteNode) => boolean;
  getNodeWorldPos: (nodeId: string, out: THREE.Vector3) => boolean;
}

export class LabelOverlayManager {
  private readonly labelLayer: HTMLDivElement;
  private readonly labelPool: HTMLDivElement[] = [];
  private readonly tmpVec3 = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();

  constructor(container: HTMLElement) {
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

  public update(params: LabelOverlayUpdateParams): void {
    const {
      lod,
      width,
      height,
      camera,
      galaxies,
      activeFolderIndex,
      nodes,
      hoveredNodeId,
      filterActive,
      matchesFilter,
      getNodeWorldPos,
    } = params;

    if (lod === -1) {
      this.updateGalaxyBadges(width, height, camera, galaxies, activeFolderIndex);
      return;
    }

    if (lod === 0 || nodes.length === 0) {
      this.hideFrom(0);
      return;
    }

    const candidates: Array<{
      node: NoteNode;
      sx: number;
      sy: number;
      dist: number;
      matched: boolean;
    }> = [];
    const seenIds = new Set<string>();

    for (const node of nodes) {
      if (seenIds.has(node.id)) continue;
      seenIds.add(node.id);
      if (hoveredNodeId && node.id === hoveredNodeId) continue;

      const matched = filterActive ? matchesFilter(node) : true;
      if (filterActive && !matched) continue;

      if (!getNodeWorldPos(node.id, this.tmpVec3)) continue;

      const dist = camera.position.distanceTo(this.tmpVec3);
      if (!filterActive && dist > 190) continue;
      if (filterActive && dist > 420) continue;

      this.tmpProj.copy(this.tmpVec3).project(camera);
      if (this.tmpProj.z < -1 || this.tmpProj.z > 1) continue;

      const sx = (this.tmpProj.x * 0.5 + 0.5) * width;
      const sy = (-this.tmpProj.y * 0.5 + 0.5) * height;
      if (sx < 75 || sx > width - 75 || sy < 35 || sy > height - 35) continue;

      candidates.push({ node, sx, sy, dist, matched });
    }

    candidates.sort((a, b) => {
      if (a.matched !== b.matched) return a.matched ? -1 : 1;
      return a.dist - b.dist;
    });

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

    this.hideFrom(labelIdx);
  }

  private updateGalaxyBadges(
    width: number,
    height: number,
    camera: THREE.Camera,
    galaxies: FolderGalaxyDescriptor[],
    activeFolderIndex: number,
  ): void {
    const candidates: Array<{
      text: string;
      isActive: boolean;
      sx: number;
      sy: number;
      dist: number;
    }> = [];

    for (const gal of galaxies) {
      this.tmpVec3.set(gal.center.x, gal.center.y, gal.center.z);
      const dist = camera.position.distanceTo(this.tmpVec3);
      this.tmpProj.copy(this.tmpVec3).project(camera);
      if (this.tmpProj.z < -1 || this.tmpProj.z > 1) continue;
      const sx = (this.tmpProj.x * 0.5 + 0.5) * width;
      const sy = (-this.tmpProj.y * 0.5 + 0.5) * height;
      if (sx < 60 || sx > width - 60 || sy < 30 || sy > height - 30) continue;

      const isActive = gal.index === activeFolderIndex;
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

    this.hideFrom(labelIdx);
  }

  private hideFrom(startIdx: number): void {
    for (let i = startIdx; i < this.labelPool.length; i++) {
      this.labelPool[i].style.opacity = '0';
      this.labelPool[i].style.display = 'none';
    }
  }

  public dispose(): void {
    this.labelPool.length = 0;
    this.labelLayer.remove();
  }
}
