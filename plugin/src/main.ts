import {
  ItemView,
  MarkdownRenderChild,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  WorkspaceLeaf,
  type App,
} from 'obsidian';
import { GalaxyEngine } from './galaxy/GalaxyEngine';
import { matchesGalaxyFilter, pickRandomForgottenStar } from './galaxy/filter';
import { computeLifecycle } from './galaxy/lifecycle';
import { ArkOverlay } from './ui/ArkOverlay';
import { GalaxyFilterBar } from './ui/GalaxyFilterBar';
import { NoteOverlay } from './ui/NoteOverlay';
import { ProjectTreeWidget, parseProjectTreeBlock } from './ui/ProjectTreeWidget';
import { ZenDock, type ZenDockState } from './ui/ZenDock';
import { readObsidianVault, resurrectObsidianNote } from './vault-adapter';
import type {
  DockTab,
  EffectiveQuality,
  FileToolbarActions,
  GalaxyData,
  GalaxyFilterState,
  GalaxySettings,
  NoteNode,
  QualityMode,
  RibbonAction,
} from './types';

export const GALAXY_VIEW_TYPE = 'obsidian-galaxy-view';

const DEFAULT_SETTINGS: GalaxySettings = {
  blackHoleDays: 30,
  quality: 'auto',
  dockX: -1,
  dockY: 24,
  dockCollapsed: false,
  autoSyncAntigravity: true,
  bridgeScriptPath: '',
};

const QUALITY_ORDER: QualityMode[] = ['auto', 'high', 'medium', 'low'];

function formatQualityLabel(mode: QualityMode, effective: EffectiveQuality): string {
  const cap = effective.charAt(0).toUpperCase() + effective.slice(1);
  return mode === 'auto' ? `Auto (${cap})` : cap;
}

function downloadPngDataUrl(dataUrl: string): boolean {
  if (!dataUrl) return false;
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `obsidian-galaxy-${stamp}.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  return true;
}

const LOD_LABELS: Record<-1 | 0 | 1 | 2, string> = {
  [-1]: 'LOD -1 · Multiverse',
  0: 'LOD 0 · Galaxy',
  1: 'LOD 1 · Cluster',
  2: 'LOD 2 · Close-Up',
};

function runObsidianCommand(app: App, commandId: string): void {
  const internal = app as unknown as {
    commands?: { executeCommandById?: (id: string) => boolean };
  };
  internal.commands?.executeCommandById?.(commandId);
}

class GalaxyView extends ItemView {
  private readonly plugin: ObsidianGalaxyPlugin;
  private engine: GalaxyEngine | null = null;
  private filterBar: GalaxyFilterBar | null = null;
  private overlay: NoteOverlay | null = null;
  private arkOverlay: ArkOverlay | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private data: GalaxyData = { nodes: [], links: [] };
  private tooltipEl: HTMLDivElement | null = null;
  private lodPillEl: HTMLSpanElement | null = null;
  private qualityBtnEl: HTMLButtonElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: ObsidianGalaxyPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return GALAXY_VIEW_TYPE;
  }

  getDisplayText(): string {
    return 'Cosmic Galaxy';
  }

  getIcon(): string {
    return 'orbit';
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass('galaxy-view-root');

    const stageEl = root.createDiv({ cls: 'galaxy-stage' });
    this.tooltipEl = root.createDiv({ cls: 'galaxy-tooltip' });
    this.tooltipEl.hidden = true;

    const hudEl = root.createDiv({ cls: 'galaxy-hud' });
    this.lodPillEl = hudEl.createSpan({ cls: 'galaxy-lod-pill', text: LOD_LABELS[0] });

    const hudBar = hudEl.createDiv({ cls: 'galaxy-hud-bar' });
    const hudButtons: HTMLButtonElement[] = [];
    const makeHudBtn = (
      label: string,
      onClick: () => void,
      active = false
    ): HTMLButtonElement => {
      const btn = hudBar.createEl('button', {
        cls: active ? 'galaxy-hud-btn is-active' : 'galaxy-hud-btn',
        text: label,
        attr: { type: 'button' },
      });
      btn.addEventListener('click', () => {
        for (const b of hudButtons) b.classList.remove('is-active');
        btn.classList.add('is-active');
        onClick();
      });
      hudButtons.push(btn);
      return btn;
    };

    makeHudBtn('Cosmic Web', () => {
      this.overlay?.close();
      this.arkOverlay?.close();
      this.engine?.setDimmed(false);
      this.engine?.setCameraView('cosmic-web');
    });
    makeHudBtn(
      '3/4 View',
      () => {
        this.overlay?.close();
        this.arkOverlay?.close();
        this.engine?.setDimmed(false);
        this.engine?.setCameraView('three-quarter');
      },
      true
    );
    makeHudBtn('Spiral Nebula', () => {
      this.overlay?.close();
      this.arkOverlay?.close();
      this.engine?.setDimmed(false);
      this.engine?.setCameraView('nebula');
    });
    makeHudBtn('Edge-On', () => {
      this.overlay?.close();
      this.arkOverlay?.close();
      this.engine?.setDimmed(false);
      this.engine?.setCameraView('edge-on');
    });
    makeHudBtn('Face-On', () => {
      this.overlay?.close();
      this.arkOverlay?.close();
      this.engine?.setDimmed(false);
      this.engine?.setCameraView('face-on');
    });
    makeHudBtn('Ковчег', () => this.openArk());
    const holoBtn = hudBar.createEl('button', {
      cls: 'galaxy-hud-btn',
      text: 'Stark Holo',
      attr: { type: 'button', title: 'Toggle Tony Stark 3D Holographic Sphere Mode' },
    });
    holoBtn.addEventListener('click', () => {
      if (!this.engine) return;
      const next = !this.engine.isHoloMode();
      this.engine.setHoloMode(next);
      holoBtn.classList.toggle('is-holo-active', next);
      holoBtn.classList.toggle('is-active', next);
    });
    makeHudBtn('Reset', () => {
      this.overlay?.close();
      this.arkOverlay?.close();
      this.engine?.setDimmed(false);
      this.engine?.resetCamera();
    });

    const pngBtn = hudBar.createEl('button', {
      cls: 'galaxy-hud-btn galaxy-hud-action-btn',
      text: 'PNG',
      attr: { type: 'button', title: 'Save clean PNG snapshot' },
    });
    pngBtn.addEventListener('click', () => {
      if (!this.engine) return;
      if (downloadPngDataUrl(this.engine.captureCleanPngDataUrl())) {
        new Notice('PNG snapshot saved');
      }
    });

    this.qualityBtnEl = hudBar.createEl('button', {
      cls: 'galaxy-hud-btn galaxy-hud-action-btn',
      text: formatQualityLabel(this.plugin.settings.quality, 'high'),
      attr: { type: 'button', title: 'Cycle render quality mode (Auto / High / Medium / Low)' },
    });
    this.qualityBtnEl.addEventListener('click', () => {
      const idx = QUALITY_ORDER.indexOf(this.plugin.settings.quality);
      const next = QUALITY_ORDER[(idx + 1) % QUALITY_ORDER.length];
      this.plugin.settings.quality = next;
      void this.plugin.saveSettings();
      this.applyQuality();
    });

    this.filterBar = new GalaxyFilterBar({
      container: root,
      nodes: this.data.nodes,
      onChange: (filter) => {
        this.engine?.setFilter(filter);
        this.syncFilterBar(filter);
      },
    });

    this.arkOverlay = new ArkOverlay({
      container: root,
      activeFolder: this.engine?.getActiveFolder() ?? null,
      onClose: () => this.engine?.setDimmed(false),
      onSelectStar: (nodeId) => {
        this.arkOverlay?.close();
        this.engine?.setDimmed(false);
        this.engine?.focusNode(nodeId);
      },
      onSelectFolder: (folder) => {
        this.arkOverlay?.close();
        this.overlay?.close();
        this.engine?.setDimmed(false);
        this.engine?.setActiveFolder(folder, true);
      },
      onResurrectStar: (nodeId) => {
        void this.resurrectNode(nodeId);
      },
      onRandomForgotten: () => {
        this.openRandomForgottenStar();
      },
    });

    this.overlay = new NoteOverlay({
      container: root,
      onClose: () => this.engine?.setDimmed(false),
      onSaveContent: (nodeId, newContent) => {
        void this.saveNodeContent(nodeId, newContent);
      },
      onOpenInObsidian: (nodeId) => {
        this.overlay?.close();
        void this.app.workspace.openLinkText(nodeId, '', false);
      },
      onSelectLinkedNode: (nodeId) => {
        this.engine?.focusNode(nodeId);
        const target = this.data.nodes.find((n) => n.id === nodeId);
        if (target) void this.openNodeInOverlay(target);
      },
    });

    this.engine = new GalaxyEngine(stageEl, this.plugin.settings, {
      onHoverNode: (node, screenPos) => this.updateTooltip(node, screenPos),
      onSelectNode: (node) => {
        this.engine?.focusNode(node.id);
        void this.openNodeInOverlay(node);
      },
      onLodChange: (lod, focusedNode) => {
        if (!this.lodPillEl) return;
        this.lodPillEl.textContent = focusedNode
          ? `${LOD_LABELS[lod]} · ${focusedNode.title}`
          : LOD_LABELS[lod];
      },
      onSelectArk: () => this.openArk(),
      onActiveFolderChange: (folder) => {
        this.plugin.handleActiveFolderChange(folder);
      },
      onQualityChange: (effective, mode) => {
        this.updateQualityButton(mode, effective);
      },
    });
    this.updateQualityButton(
      this.plugin.settings.quality,
      this.engine.getEffectiveQuality(),
    );

    this.resizeObserver = new ResizeObserver(() => {
      this.engine?.resize();
    });
    this.resizeObserver.observe(stageEl);
    requestAnimationFrame(() => this.engine?.resize());

    this.refresh();
  }

  async onClose(): Promise<void> {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.filterBar?.destroy();
    this.filterBar = null;
    this.arkOverlay?.destroy();
    this.arkOverlay = null;
    this.overlay?.destroy();
    this.overlay = null;
    this.engine?.dispose();
    this.engine = null;
    this.qualityBtnEl = null;
  }

  onResize(): void {
    this.engine?.resize();
  }

  refresh(): void {
    if (!this.engine) return;
    this.data = readObsidianVault(this.app, this.plugin.settings.blackHoleDays);
    this.engine.setData(this.data);
    this.syncFilterBar();
    this.arkOverlay?.updateData(
      this.data.nodes,
      this.data.links,
      this.engine.getActiveFolder(),
    );
    this.plugin.syncDockFolders();
  }

  async resurrectNode(nodeId: string): Promise<void> {
    const ok = await resurrectObsidianNote(this.app, nodeId);
    if (!ok) return;

    const target = this.data.nodes.find((n) => n.id === nodeId);
    if (target) {
      const now = Date.now();
      const lifecycle = computeLifecycle(now, now, this.plugin.settings.blackHoleDays);
      target.mtime = now;
      target.ageDays = lifecycle.ageDays;
      target.stage = lifecycle.stage;
      target.brightness = lifecycle.brightness;
    }

    this.engine?.setData(this.data);
    this.syncFilterBar();
    this.arkOverlay?.updateData(
      this.data.nodes,
      this.data.links,
      this.engine?.getActiveFolder() ?? null,
    );
    this.engine?.focusNode(nodeId);
    this.plugin.syncDockFolders();
  }

  openRandomForgottenStar(): boolean {
    const star = pickRandomForgottenStar(this.data.nodes);
    if (!star) {
      new Notice('Нет доступных заметок в галактике');
      return false;
    }
    this.arkOverlay?.close();
    this.engine?.setDimmed(false);
    this.engine?.focusNode(star.id);
    void this.openNodeInOverlay(star);
    return true;
  }

  private syncFilterBar(filterOverride?: GalaxyFilterState): void {
    if (!this.filterBar) return;
    const filter = filterOverride ?? this.engine?.getFilter() ?? this.filterBar.getFilter();
    let matchedCount = 0;
    for (const node of this.data.nodes) {
      if (!node.isArk && matchesGalaxyFilter(node, filter)) {
        matchedCount++;
      }
    }
    this.filterBar.setNodes(this.data.nodes, matchedCount);
  }

  private updateQualityButton(mode: QualityMode, effective: EffectiveQuality): void {
    if (!this.qualityBtnEl) return;
    this.qualityBtnEl.textContent = formatQualityLabel(mode, effective);
  }

  setActiveFolder(folder: string, flyToGalaxy = true): void {
    this.engine?.setActiveFolder(folder, flyToGalaxy);
  }

  getActiveFolder(): string | null {
    return this.engine?.getActiveFolder() ?? null;
  }

  getFolders(): string[] {
    return this.engine?.getFolders() ?? [];
  }

  getFolderCounts(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const n of this.data.nodes) {
      counts[n.folder] = (counts[n.folder] ?? 0) + 1;
    }
    return counts;
  }

  applyQuality(): void {
    this.engine?.setQuality(this.plugin.settings.quality);
    if (this.engine) {
      this.updateQualityButton(
        this.plugin.settings.quality,
        this.engine.getEffectiveQuality(),
      );
    }
  }

  private updateTooltip(
    node: NoteNode | null,
    screenPos: { x: number; y: number } | null
  ): void {
    if (!this.tooltipEl) return;
    if (!node || !screenPos) {
      this.tooltipEl.hidden = true;
      return;
    }

    const ageLabel = node.ageDays < 1 ? 'Today' : `${Math.round(node.ageDays)}d`;
    this.tooltipEl.empty();
    this.tooltipEl.createDiv({ cls: 'galaxy-tooltip-title', text: node.title });
    this.tooltipEl.createDiv({
      cls: 'galaxy-tooltip-meta',
      text: `${node.folder} · ${node.stage} · ${ageLabel} · ${node.degree} links`,
    });
    this.tooltipEl.style.left = `${Math.round(screenPos.x + 14)}px`;
    this.tooltipEl.style.top = `${Math.round(screenPos.y + 14)}px`;
    this.tooltipEl.hidden = false;
  }

  private openArk(): void {
    if (!this.arkOverlay) return;
    this.overlay?.close();
    this.engine?.setDimmed(true);
    this.arkOverlay.open(
      this.data.nodes,
      this.data.links,
      this.engine?.getActiveFolder() ?? null
    );
  }

  private async openNodeInOverlay(node: NoteNode): Promise<void> {
    if (!this.overlay) return;
    const file = this.app.vault.getAbstractFileByPath(node.id);
    let content = node.content ?? '';
    if (file instanceof TFile) {
      content = await this.app.vault.cachedRead(file);
    }

    const linkedIds = new Set<string>();
    for (const link of this.data.links) {
      if (link.source === node.id) linkedIds.add(link.target);
      else if (link.target === node.id) linkedIds.add(link.source);
    }
    const linkedNodes = this.data.nodes.filter((n) => linkedIds.has(n.id));

    this.engine?.setDimmed(true);
    this.overlay.open({ ...node, content }, linkedNodes);
  }

  private async saveNodeContent(nodeId: string, newContent: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(nodeId);
    if (!(file instanceof TFile)) return;
    await this.app.vault.modify(file, newContent);
    new Notice(`Saved ${file.basename}`);
    this.refresh();
  }
}

export default class ObsidianGalaxyPlugin extends Plugin {
  settings: GalaxySettings = { ...DEFAULT_SETTINGS };
  private dock: ZenDock | null = null;
  private refreshTimer: number | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(GALAXY_VIEW_TYPE, (leaf) => new GalaxyView(leaf, this));

    this.addRibbonIcon('orbit', 'Open Cosmic Galaxy', () => {
      void this.activateGalaxyView();
    });

    this.registerMarkdownCodeBlockProcessor('project-tree', (source, el, ctx) => {
      const rootPath = parseProjectTreeBlock(source);
      const widget = new ProjectTreeWidget({
        container: el,
        rootPath,
        onNotice: (msg) => new Notice(msg),
      });
      const child = new MarkdownRenderChild(el);
      child.onunload = () => widget.destroy();
      ctx.addChild(child);
    });

    this.addCommand({
      id: 'open-cosmic-galaxy',
      name: 'Open Cosmic Galaxy',
      callback: () => {
        void this.activateGalaxyView();
      },
    });

    this.addCommand({
      id: 'random-forgotten-star',
      name: 'Случайная забытая звезда',
      callback: () => {
        void this.openRandomForgottenStar();
      },
    });

    this.addCommand({
      id: 'sync-antigravity',
      name: 'Sync Antigravity Projects & Chats',
      callback: () => this.syncAntigravity(false),
    });

    this.addSettingTab(new GalaxySettingTab(this.app, this));

    this.app.workspace.onLayoutReady(() => {
      (this.app.workspace.leftSplit as { collapse?: () => void } | undefined)?.collapse?.();
      (this.app.workspace.rightSplit as { collapse?: () => void } | undefined)?.collapse?.();
      this.mountZenDock();
      this.syncDockTabs();
      void this.activateGalaxyView();
      if (this.settings.autoSyncAntigravity) {
        this.syncAntigravity(true);
      }
    });

    const scheduleRefresh = (): void => {
      if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
      this.refreshTimer = window.setTimeout(() => {
        this.refreshTimer = null;
        this.refreshAllGalaxyViews();
        this.syncDockTabs();
      }, 250);
    };

    this.registerEvent(this.app.vault.on('modify', scheduleRefresh));
    this.registerEvent(this.app.vault.on('create', scheduleRefresh));
    this.registerEvent(this.app.vault.on('delete', scheduleRefresh));
    this.registerEvent(this.app.vault.on('rename', scheduleRefresh));
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', () => this.syncDockTabs())
    );
    this.registerEvent(
      this.app.workspace.on('layout-change', () => this.syncDockTabs())
    );
  }

  onunload(): void {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.dock?.destroy();
    this.dock = null;
  }

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as Partial<GalaxySettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(loaded ?? {}) };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  async activateGalaxyView(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(GALAXY_VIEW_TYPE);
    if (existing.length > 0) {
      this.app.workspace.revealLeaf(existing[0]);
      return;
    }
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.setViewState({ type: GALAXY_VIEW_TYPE, active: true });
    this.app.workspace.revealLeaf(leaf);
  }

  async openRandomForgottenStar(): Promise<void> {
    await this.activateGalaxyView();
    for (const leaf of this.app.workspace.getLeavesOfType(GALAXY_VIEW_TYPE)) {
      if (leaf.view instanceof GalaxyView) {
        leaf.view.openRandomForgottenStar();
        return;
      }
    }
  }

  refreshAllGalaxyViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(GALAXY_VIEW_TYPE)) {
      if (leaf.view instanceof GalaxyView) {
        leaf.view.refresh();
      }
    }
  }

  applyQualityToViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(GALAXY_VIEW_TYPE)) {
      if (leaf.view instanceof GalaxyView) {
        leaf.view.applyQuality();
      }
    }
  }

  syncAntigravity(silent = false): void {
    try {
      const req = (
        globalThis as unknown as {
          require?: (id: string) => unknown;
        }
      ).require;
      if (!req) return;
      const fsMod = req('fs') as { existsSync: (p: string) => boolean };
      const cpMod = req('child_process') as {
        execFile: (
          file: string,
          args: string[],
          opts: { timeout: number },
          cb: (err: Error | null) => void
        ) => void;
      };
      const proc = (
        globalThis as unknown as {
          process?: { env?: Record<string, string | undefined>; platform?: string };
        }
      ).process;
      const envBridge = proc?.env?.OBSIDIAN_GALAXY_BRIDGE || '';
      const scriptPath = (this.settings.bridgeScriptPath || '').trim() || envBridge;
      if (!scriptPath || !fsMod.existsSync(scriptPath)) {
        if (!silent) new Notice('Set Antigravity bridge script path in plugin settings');
        return;
      }
      const nodeExe =
        proc?.platform === 'win32' && fsMod.existsSync('C:\\Program Files\\nodejs\\node.exe')
          ? 'C:\\Program Files\\nodejs\\node.exe'
          : 'node';
      cpMod.execFile(nodeExe, [scriptPath], { timeout: 25000 }, (err) => {
        if (err) {
          if (!silent) new Notice('Antigravity sync failed');
          return;
        }
        this.refreshAllGalaxyViews();
        this.syncDockTabs();
        if (!silent) new Notice('Antigravity synced to Obsidian');
      });
    } catch {
      if (!silent) new Notice('Antigravity sync failed');
    }
  }

  resetDockPosition(): void {
    this.settings.dockX = DEFAULT_SETTINGS.dockX;
    this.settings.dockY = DEFAULT_SETTINGS.dockY;
    this.settings.dockCollapsed = DEFAULT_SETTINGS.dockCollapsed;
    void this.saveSettings();
    this.dock?.destroy();
    this.dock = null;
    this.mountZenDock();
    this.syncDockTabs();
  }

  private mountZenDock(): void {
    if (this.dock) return;

    const ribbonActions: RibbonAction[] = [
      {
        id: 'search',
        label: 'Quick Switcher',
        shortcut: 'Ctrl+O',
        onClick: () => runObsidianCommand(this.app, 'switcher:open'),
      },
      {
        id: 'galaxy',
        label: 'Cosmic Galaxy',
        onClick: () => {
          void this.activateGalaxyView();
        },
      },
      {
        id: 'canvas',
        label: 'New Canvas',
        onClick: () => runObsidianCommand(this.app, 'canvas:new-file'),
      },
      {
        id: 'daily',
        label: 'Daily Note',
        onClick: () => runObsidianCommand(this.app, 'daily-notes'),
      },
      {
        id: 'templates',
        label: 'Insert Template',
        onClick: () => runObsidianCommand(this.app, 'insert-template'),
      },
      {
        id: 'command',
        label: 'Command Palette',
        shortcut: 'Ctrl+P',
        onClick: () => runObsidianCommand(this.app, 'command-palette:open'),
      },
      {
        id: 'bases',
        label: 'File Explorer',
        onClick: () => {
          const left = this.app.workspace.leftSplit as
            | { collapsed?: boolean; expand?: () => void; collapse?: () => void }
            | undefined;
          if (left?.collapsed) {
            left.expand?.();
            runObsidianCommand(this.app, 'file-explorer:open');
          } else {
            left?.collapse?.();
          }
        },
      },
    ];

    const fileActions: FileToolbarActions = {
      onNewNote: () => runObsidianCommand(this.app, 'file-explorer:new-file'),
      onNewFolder: () => runObsidianCommand(this.app, 'file-explorer:new-folder'),
      onSort: () => runObsidianCommand(this.app, 'file-explorer:open'),
      onAutoReveal: () =>
        runObsidianCommand(this.app, 'file-explorer:reveal-active-file'),
      onCollapseAll: () =>
        runObsidianCommand(this.app, 'file-explorer:collapse-folders'),
    };

    const initialState: ZenDockState = {
      x: this.settings.dockX,
      y: this.settings.dockY,
      collapsed: this.settings.dockCollapsed,
    };

    this.dock = new ZenDock({
      container: document.body,
      initialState,
      ribbonActions,
      fileActions,
      tabs: [],
      folders: this.getGalaxyFolders(),
      activeFolder: this.getActiveGalaxyFolder(),
      folderCounts: this.getGalaxyFolderCounts(),
      onSelectFolder: (folder) => {
        void this.activateFolderInGalaxy(folder);
      },
      onSelectTab: (tabId) => {
        const leaves = this.getRootLeaves();
        const match = leaves.find((l) => l.getViewState().type === tabId || this.getLeafKey(l) === tabId);
        if (match) this.app.workspace.setActiveLeaf(match, { focus: true });
      },
      onCloseTab: (tabId) => {
        const leaves = this.getRootLeaves();
        const match = leaves.find((l) => this.getLeafKey(l) === tabId);
        match?.detach();
      },
      onStateChange: (state) => {
        this.settings.dockX = state.x;
        this.settings.dockY = state.y;
        this.settings.dockCollapsed = state.collapsed;
        void this.saveSettings();
      },
    });
  }

  private getRootLeaves(): WorkspaceLeaf[] {
    const leaves: WorkspaceLeaf[] = [];
    this.app.workspace.iterateRootLeaves((leaf) => leaves.push(leaf));
    return leaves;
  }

  private getLeafKey(leaf: WorkspaceLeaf): string {
    const state = leaf.getViewState();
    const file = (state.state as { file?: string } | undefined)?.file;
    return file ?? `${state.type}:${leaf.getDisplayText()}`;
  }

  private syncDockTabs(): void {
    if (!this.dock) return;
    const activeLeaf = this.app.workspace.getMostRecentLeaf();
    const tabs: DockTab[] = this.getRootLeaves().map((leaf) => {
      const state = leaf.getViewState();
      return {
        id: this.getLeafKey(leaf),
        title: leaf.getDisplayText() || state.type,
        group: state.pinned ? 'pinned' : 'active',
        active: leaf === activeLeaf,
      };
    });
    this.dock.setTabs(tabs);
    if (activeLeaf?.view instanceof GalaxyView) {
      this.dock.setActiveRibbon('galaxy');
    }

    const activeFile = this.app.workspace.getActiveFile();
    if (activeFile && activeFile.extension === 'md') {
      const raw = activeFile.parent?.path;
      const folder = raw && raw !== '/' ? raw.split('/')[0] : 'Root';
      for (const leaf of this.app.workspace.getLeavesOfType(GALAXY_VIEW_TYPE)) {
        if (leaf.view instanceof GalaxyView) {
          leaf.view.setActiveFolder(folder, false);
        }
      }
      this.dock.setFolders(this.getGalaxyFolders(), folder, this.getGalaxyFolderCounts());
    } else {
      this.syncDockFolders();
    }
  }

  handleActiveFolderChange(folder: string): void {
    this.dock?.setFolders(this.getGalaxyFolders(), folder, this.getGalaxyFolderCounts());
  }

  syncDockFolders(): void {
    this.dock?.setFolders(
      this.getGalaxyFolders(),
      this.getActiveGalaxyFolder(),
      this.getGalaxyFolderCounts()
    );
  }

  private getGalaxyFolderCounts(): Record<string, number> {
    for (const leaf of this.app.workspace.getLeavesOfType(GALAXY_VIEW_TYPE)) {
      if (leaf.view instanceof GalaxyView) {
        return leaf.view.getFolderCounts();
      }
    }
    return {};
  }

  private getGalaxyFolders(): string[] {
    for (const leaf of this.app.workspace.getLeavesOfType(GALAXY_VIEW_TYPE)) {
      if (leaf.view instanceof GalaxyView) {
        const folders = leaf.view.getFolders();
        if (folders.length > 0) return folders;
      }
    }
    return [];
  }

  private getActiveGalaxyFolder(): string | null {
    for (const leaf of this.app.workspace.getLeavesOfType(GALAXY_VIEW_TYPE)) {
      if (leaf.view instanceof GalaxyView) {
        return leaf.view.getActiveFolder();
      }
    }
    return null;
  }

  private async activateFolderInGalaxy(folder: string): Promise<void> {
    await this.activateGalaxyView();
    for (const leaf of this.app.workspace.getLeavesOfType(GALAXY_VIEW_TYPE)) {
      if (leaf.view instanceof GalaxyView) {
        leaf.view.setActiveFolder(folder, true);
      }
    }
    this.dock?.setFolders(this.getGalaxyFolders(), folder, this.getGalaxyFolderCounts());
  }
}

class GalaxySettingTab extends PluginSettingTab {
  private readonly plugin: ObsidianGalaxyPlugin;

  constructor(app: App, plugin: ObsidianGalaxyPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName('Black Hole threshold (days)')
      .setDesc('Notes untouched for this many days collapse into a Black Hole.')
      .addSlider((slider) =>
        slider
          .setLimits(7, 180, 1)
          .setValue(this.plugin.settings.blackHoleDays)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.blackHoleDays = value;
            await this.plugin.saveSettings();
            this.plugin.refreshAllGalaxyViews();
          })
      );

    new Setting(containerEl)
      .setName('Render quality')
      .setDesc('Controls nebula particle density, bloom, and adaptive auto-FPS.')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('auto', 'Auto (Adaptive FPS)')
          .addOption('high', 'High')
          .addOption('medium', 'Medium')
          .addOption('low', 'Low')
          .setValue(this.plugin.settings.quality)
          .onChange(async (value) => {
            this.plugin.settings.quality = value as GalaxySettings['quality'];
            await this.plugin.saveSettings();
            this.plugin.applyQualityToViews();
          })
      );

    new Setting(containerEl)
      .setName('Zen Dock position')
      .setDesc('Reset the floating dock back to the default top-right position.')
      .addButton((btn) =>
        btn.setButtonText('Reset Dock').onClick(() => {
          this.plugin.resetDockPosition();
          new Notice('Zen Dock position reset');
        })
      );

    new Setting(containerEl)
      .setName('Auto-sync Antigravity on startup')
      .setDesc('Automatically sync Antigravity projects and chats into the vault.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoSyncAntigravity ?? true)
          .onChange(async (value) => {
            this.plugin.settings.autoSyncAntigravity = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Antigravity bridge script path')
      .setDesc('Path to bridge/sync-antigravity.mjs (or set OBSIDIAN_GALAXY_BRIDGE env var).')
      .addText((text) =>
        text
          .setPlaceholder('path/to/bridge/sync-antigravity.mjs')
          .setValue(this.plugin.settings.bridgeScriptPath ?? '')
          .onChange(async (value) => {
            this.plugin.settings.bridgeScriptPath = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Sync Antigravity now')
      .setDesc('Run the Antigravity ↔ Obsidian bridge immediately.')
      .addButton((btn) =>
        btn.setButtonText('Sync Now').onClick(() => {
          this.plugin.syncAntigravity(false);
        })
      );
  }
}
