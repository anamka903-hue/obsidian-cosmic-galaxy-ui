export type LifecycleStage = 'radiant' | 'warm' | 'fading' | 'blackhole';

export type EffectiveQuality = 'low' | 'medium' | 'high';
export type QualityMode = 'auto' | EffectiveQuality;

export interface GalaxyFilterState {
  query: string;
  tag: string | null;
  stage: LifecycleStage | 'all';
}

export interface NoteNode {
  id: string;
  title: string;
  folder: string;
  tags: string[];
  mtime: number;
  ageDays: number;
  stage: LifecycleStage;
  brightness: number;
  degree: number;
  excerpt?: string;
  content?: string;
  isArk?: boolean;
}

export interface NoteLink {
  source: string;
  target: string;
}

export interface GalaxyData {
  nodes: NoteNode[];
  links: NoteLink[];
}

export interface GalaxySettings {
  blackHoleDays: number; // default: 30
  quality: QualityMode;
  dockX: number;         // default: -1 (auto right edge)
  dockY: number;         // default: 24
  dockCollapsed: boolean;
  autoSyncAntigravity?: boolean;
  bridgeScriptPath?: string;
}

export interface GalaxyCallbacks {
  onHoverNode?: (node: NoteNode | null, screenPos: { x: number; y: number } | null) => void;
  onSelectNode?: (node: NoteNode) => void;
  onLodChange?: (lod: -1 | 0 | 1 | 2, focusedNode: NoteNode | null) => void;
  onSelectArk?: () => void;
  onActiveFolderChange?: (folder: string) => void;
  onQualityChange?: (effective: EffectiveQuality, mode: QualityMode) => void;
}

export interface RibbonAction {
  id: 'search' | 'galaxy' | 'canvas' | 'daily' | 'templates' | 'command' | 'bases';
  label: string;
  shortcut?: string;
  onClick: () => void;
}

export interface FileToolbarActions {
  onNewNote: () => void;
  onNewFolder: () => void;
  onSort: () => void;
  onAutoReveal: () => void;
  onCollapseAll: () => void;
}

export interface DockTab {
  id: string;
  title: string;
  group: 'pinned' | 'today' | 'active';
  active?: boolean;
  stage?: LifecycleStage;
}
