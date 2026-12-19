import { GalaxyEngine } from './galaxy/GalaxyEngine';
import { computeLifecycle } from './galaxy/lifecycle';
import { ArkOverlay } from './ui/ArkOverlay';
import { NoteOverlay } from './ui/NoteOverlay';
import { ZenDock, type ZenDockState } from './ui/ZenDock';
import { createMockGalaxyData } from './vault-adapter';
import type {
  DockTab,
  FileToolbarActions,
  GalaxySettings,
  NoteNode,
  RibbonAction,
} from './types';

const LOD_LABELS: Record<-1 | 0 | 1 | 2, string> = {
  [-1]: 'LOD -1 · Multiverse',
  0: 'LOD 0 · Galaxy',
  1: 'LOD 1 · Cluster',
  2: 'LOD 2 · Close-Up',
};

function mountPreview(): void {
  const appRoot = document.getElementById('app');
  if (!appRoot) return;

  const settings: GalaxySettings = {
    blackHoleDays: 30,
    quality: 'high',
    dockX: -1,
    dockY: 24,
    dockCollapsed: false,
  };

  const data = createMockGalaxyData(settings.blackHoleDays);

  const stageEl = document.createElement('div');
  stageEl.className = 'galaxy-stage';

  const tooltipEl = document.createElement('div');
  tooltipEl.className = 'galaxy-tooltip';
  tooltipEl.hidden = true;

  const hudEl = document.createElement('div');
  hudEl.className = 'galaxy-hud';

  const lodPill = document.createElement('span');
  lodPill.className = 'galaxy-lod-pill';
  lodPill.textContent = LOD_LABELS[0];

  const hudBar = document.createElement('div');
  hudBar.className = 'galaxy-hud-bar';

  const hudButtons: HTMLButtonElement[] = [];
  const makeHudBtn = (label: string, onClick: () => void, active = false): HTMLButtonElement => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = active ? 'galaxy-hud-btn is-active' : 'galaxy-hud-btn';
    btn.textContent = label;
    btn.addEventListener('click', () => {
      for (const b of hudButtons) b.classList.remove('is-active');
      btn.classList.add('is-active');
      onClick();
    });
    hudButtons.push(btn);
    return btn;
  };

  hudBar.append(
    makeHudBtn('Multiverse', () => {
      overlay.close();
      arkOverlay?.close();
      engine.setDimmed(false);
      engine.setCameraView('cosmic-web');
    }),
    makeHudBtn('3/4 View', () => {
      overlay.close();
      arkOverlay?.close();
      engine.setDimmed(false);
      engine.setCameraView('three-quarter');
    }, true),
    makeHudBtn('Spiral Nebula', () => {
      overlay.close();
      arkOverlay?.close();
      engine.setDimmed(false);
      engine.setCameraView('nebula');
    }),
    makeHudBtn('Edge-On', () => {
      overlay.close();
      arkOverlay?.close();
      engine.setDimmed(false);
      engine.setCameraView('edge-on');
    }),
    makeHudBtn('Inspect Star', () => {
      overlay.close();
      arkOverlay?.close();
      engine.setDimmed(false);
      engine.focusNode(data.nodes[0].id);
    }),
    makeHudBtn('Black Hole', () => {
      overlay.close();
      arkOverlay?.close();
      engine.setDimmed(false);
      engine.focusNode(data.nodes[47].id);
    }),
    makeHudBtn('Ковчег', () => {
      overlay.close();
      engine.setDimmed(true);
      arkOverlay?.open(data.nodes, data.links, engine.getActiveFolder());
    })
  );

  const holoBtn = document.createElement('button');
  holoBtn.type = 'button';
  holoBtn.className = 'galaxy-hud-btn';
  holoBtn.textContent = 'Stark Holo';
  holoBtn.addEventListener('click', () => {
    const next = !engine.isHoloMode();
    engine.setHoloMode(next);
    holoBtn.classList.toggle('is-holo-active', next);
    holoBtn.classList.toggle('is-active', next);
  });
  hudBar.append(holoBtn);

  hudEl.append(lodPill, hudBar);
  appRoot.append(stageEl, tooltipEl, hudEl);

  const buildFolderCounts = (): Record<string, number> => {
    const counts: Record<string, number> = {};
    for (const n of data.nodes) {
      counts[n.folder] = (counts[n.folder] ?? 0) + 1;
    }
    return counts;
  };
  const folderCounts = buildFolderCounts();

  const buildTabs = (activeId?: string): DockTab[] => [
    {
      id: data.nodes[0].id,
      title: data.nodes[0].title,
      group: 'pinned',
      stage: data.nodes[0].stage,
      active: activeId === data.nodes[0].id,
    },
    {
      id: data.nodes[30].id,
      title: data.nodes[30].title,
      group: 'today',
      stage: data.nodes[30].stage,
      active: activeId === data.nodes[30].id,
    },
    {
      id: data.nodes[47].id,
      title: data.nodes[47].title,
      group: 'active',
      stage: data.nodes[47].stage,
      active: activeId === data.nodes[47].id,
    },
    {
      id: data.nodes[10].id,
      title: data.nodes[10].title,
      group: 'active',
      stage: data.nodes[10].stage,
      active: activeId === data.nodes[10].id,
    },
  ];

  let activeNodeId: string | undefined;

  const getLinkedNodes = (nodeId: string): NoteNode[] => {
    const linkedIds = new Set<string>();
    for (const link of data.links) {
      if (link.source === nodeId) linkedIds.add(link.target);
      else if (link.target === nodeId) linkedIds.add(link.source);
    }
    return data.nodes.filter((n) => linkedIds.has(n.id));
  };

  let dock: ZenDock | null = null;
  let arkOverlay: ArkOverlay | null = null;

  const openNode = (node: NoteNode): void => {
    activeNodeId = node.id;
    dock?.setTabs(buildTabs(activeNodeId));
    engine.focusNode(node.id);
    engine.setDimmed(true);
    overlay.open(node, getLinkedNodes(node.id));
  };

  const engine = new GalaxyEngine(stageEl, settings, {
    onHoverNode: (node, screenPos) => {
      if (!node || !screenPos) {
        tooltipEl.hidden = true;
        return;
      }
      const ageLabel = node.ageDays < 1 ? 'Today' : `${Math.round(node.ageDays)}d`;
      tooltipEl.replaceChildren();
      const titleDiv = document.createElement('div');
      titleDiv.className = 'galaxy-tooltip-title';
      titleDiv.textContent = node.title;
      const metaDiv = document.createElement('div');
      metaDiv.className = 'galaxy-tooltip-meta';
      metaDiv.textContent = `${node.folder} · ${node.stage} · ${ageLabel} · ${node.degree} links`;
      tooltipEl.append(titleDiv, metaDiv);
      tooltipEl.style.left = `${Math.round(screenPos.x + 14)}px`;
      tooltipEl.style.top = `${Math.round(screenPos.y + 14)}px`;
      tooltipEl.hidden = false;
    },
    onSelectNode: (node) => openNode(node),
    onLodChange: (lod, focusedNode) => {
      lodPill.textContent = focusedNode
        ? `${LOD_LABELS[lod]} · ${focusedNode.title}`
        : LOD_LABELS[lod];
    },
    onSelectArk: () => {
      overlay.close();
      engine.setDimmed(true);
      arkOverlay?.open(data.nodes, data.links, engine.getActiveFolder());
    },
    onActiveFolderChange: (folder) => {
      dock?.setFolders(engine.getFolders(), folder, folderCounts);
    },
  });

  arkOverlay = new ArkOverlay({
    container: document.body,
    activeFolder: engine.getActiveFolder(),
    onClose: () => {
      engine.setDimmed(false);
    },
    onSelectStar: (nodeId) => {
      arkOverlay?.close();
      engine.setDimmed(false);
      engine.focusNode(nodeId);
    },
    onSelectFolder: (folder) => {
      arkOverlay?.close();
      overlay.close();
      engine.setDimmed(false);
      engine.setActiveFolder(folder, true);
    },
  });

  const overlay = new NoteOverlay({
    container: document.body,
    onClose: () => {
      engine.setDimmed(false);
    },
    onSaveContent: (nodeId, newContent) => {
      const target = data.nodes.find((n) => n.id === nodeId);
      if (!target) return;
      const now = Date.now();
      const lifecycle = computeLifecycle(now, now, settings.blackHoleDays);
      target.content = newContent;
      target.mtime = now;
      target.ageDays = lifecycle.ageDays;
      target.stage = lifecycle.stage;
      target.brightness = lifecycle.brightness;

      engine.setData(data);
      dock?.setTabs(buildTabs(target.id));
      overlay.open(target, getLinkedNodes(target.id));
    },
    onSelectLinkedNode: (nodeId) => {
      const target = data.nodes.find((n) => n.id === nodeId);
      if (target) openNode(target);
    },
  });

  const ribbonActions: RibbonAction[] = [
    {
      id: 'search',
      label: 'Jump to Singularity Seed',
      shortcut: 'S',
      onClick: () => openNode(data.nodes[47]),
    },
    {
      id: 'galaxy',
      label: 'Reset Galaxy View',
      shortcut: 'R',
      onClick: () => {
        overlay.close();
        engine.resetCamera();
      },
    },
    {
      id: 'canvas',
      label: 'Focus Architecture Hub',
      onClick: () => openNode(data.nodes[0]),
    },
    {
      id: 'daily',
      label: 'Today Note',
      onClick: () => openNode(data.nodes[30]),
    },
    {
      id: 'templates',
      label: 'Lifecycle Spec',
      onClick: () => openNode(data.nodes[5]),
    },
    {
      id: 'command',
      label: 'Shader Pipeline',
      onClick: () => openNode(data.nodes[1]),
    },
    {
      id: 'bases',
      label: 'Accretion Dynamics',
      onClick: () => openNode(data.nodes[10]),
    },
  ];

  const fileActions: FileToolbarActions = {
    onNewNote: () => openNode(data.nodes[0]),
    onNewFolder: () => engine.resetCamera(),
    onSort: () => engine.setQuality('high'),
    onAutoReveal: () => openNode(data.nodes[47]),
    onCollapseAll: () => engine.resetCamera(),
  };

  const initialDockState: ZenDockState = {
    x: settings.dockX,
    y: settings.dockY,
    collapsed: settings.dockCollapsed,
  };

  dock = new ZenDock({
    container: document.body,
    initialState: initialDockState,
    ribbonActions,
    fileActions,
    tabs: buildTabs(),
    folders: engine.getFolders(),
    activeFolder: engine.getActiveFolder(),
    folderCounts,
    onSelectFolder: (folder) => {
      overlay.close();
      arkOverlay?.close();
      engine.setDimmed(false);
      engine.setActiveFolder(folder, true);
    },
    onSelectTab: (tabId) => {
      const target = data.nodes.find((n) => n.id === tabId);
      if (target) openNode(target);
    },
    onStateChange: (state) => {
      settings.dockX = state.x;
      settings.dockY = state.y;
      settings.dockCollapsed = state.collapsed;
    },
  });
  dock.setActiveRibbon('galaxy');

  engine.setData(data);
  dock.setFolders(engine.getFolders(), engine.getActiveFolder(), folderCounts);

  window.addEventListener('resize', () => engine.resize());
  window.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() === 'r' && !overlay.isOpen()) {
      engine.resetCamera();
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountPreview);
} else {
  mountPreview();
}
