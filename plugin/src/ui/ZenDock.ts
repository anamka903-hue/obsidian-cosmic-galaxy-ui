import type {
  DockTab,
  FileToolbarActions,
  LifecycleStage,
  RibbonAction,
} from '../types';

export interface ZenDockState {
  x: number;
  y: number;
  collapsed: boolean;
}

export interface ZenDockOptions {
  container: HTMLElement;
  initialState: ZenDockState;
  ribbonActions: RibbonAction[];
  fileActions: FileToolbarActions;
  tabs: DockTab[];
  folders?: string[];
  activeFolder?: string | null;
  folderCounts?: Record<string, number>;
  onSelectFolder?: (folder: string) => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab?: (tabId: string) => void;
  onStateChange: (state: ZenDockState) => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const EDGE_MARGIN = 8;

const GROUP_LABELS: Record<DockTab['group'], string> = {
  pinned: 'Pinned',
  today: 'Today',
  active: 'Active',
};

const GROUP_ORDER: DockTab['group'][] = ['pinned', 'today', 'active'];

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function createSvg(size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.4');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}

function svgPaths(paths: string[], size = 16): SVGSVGElement {
  const svg = createSvg(size);
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

function svgCircle(cx: number, cy: number, r: number): SVGCircleElement {
  const c = document.createElementNS(SVG_NS, 'circle');
  c.setAttribute('cx', String(cx));
  c.setAttribute('cy', String(cy));
  c.setAttribute('r', String(r));
  return c;
}

function svgRect(
  x: number,
  y: number,
  w: number,
  h: number,
  rx = 1
): SVGRectElement {
  const r = document.createElementNS(SVG_NS, 'rect');
  r.setAttribute('x', String(x));
  r.setAttribute('y', String(y));
  r.setAttribute('width', String(w));
  r.setAttribute('height', String(h));
  r.setAttribute('rx', String(rx));
  return r;
}

function getRibbonSvg(id: RibbonAction['id']): SVGSVGElement {
  switch (id) {
    case 'search': {
      const svg = createSvg(16);
      svg.appendChild(svgCircle(7, 7, 4.5));
      const handle = document.createElementNS(SVG_NS, 'path');
      handle.setAttribute('d', 'm10.5 10.5 3.3 3.3');
      svg.appendChild(handle);
      return svg;
    }
    case 'galaxy': {
      // 3-node connected constellation graph (Y / triangle)
      const svg = svgPaths(['M8 5.2V8.2', 'M6.7 9.9 4.5 11.4', 'M9.3 9.9l2.2 1.5'], 16);
      svg.append(
        svgCircle(8, 3.6, 1.6),
        svgCircle(3.3, 12.2, 1.5),
        svgCircle(12.7, 12.2, 1.5)
      );
      return svg;
    }
    case 'canvas': {
      // 4-tile asymmetric bento grid
      const svg = createSvg(16);
      svg.append(
        svgRect(2.2, 2.2, 5.2, 6.2, 1.2),
        svgRect(9.2, 2.2, 4.6, 4.2, 1.2),
        svgRect(2.2, 10.2, 4.6, 3.6, 1.2),
        svgRect(8.6, 8.2, 5.2, 5.6, 1.2)
      );
      return svg;
    }
    case 'daily': {
      const svg = svgPaths(['M5 2v2.2', 'M11 2v2.2', 'M2.2 6.4h11.6'], 16);
      svg.appendChild(svgRect(2.2, 3.4, 11.6, 10.4, 1.6));
      return svg;
    }
    case 'templates': {
      // Overlapping double-page templates sheets
      const svg = svgPaths(
        ['M5.5 2.2h6.8l1.5 1.5v7.8', 'M3.2 4.6h6.4l2 2v7.2H3.2z', 'M9.4 4.6v2.2h2.2'],
        16
      );
      return svg;
    }
    case 'command':
      return svgPaths(['m3.2 5 3.4 3-3.4 3', 'M8.2 11.5h4.6'], 16);
    case 'bases': {
      // 2x2 structured checklist / blocks + lines
      const svg = svgPaths(['M6.8 4.4h6.8', 'M6.8 11.4h6.8'], 16);
      svg.append(svgRect(2.4, 2.8, 2.8, 2.8, 0.8), svgRect(2.4, 9.8, 2.8, 2.8, 0.8));
      return svg;
    }
  }
}

export class ZenDock {
  private readonly opts: ZenDockOptions;
  private state: ZenDockState;
  private tabs: DockTab[];
  private folders: string[];
  private activeFolder: string | null;
  private folderCounts: Record<string, number>;
  private activeRibbonId: RibbonAction['id'] | null = null;
  private menuOpen = false;
  private filterOpen = false;
  private filterQuery = '';
  private universesExpanded = true;

  private readonly root: HTMLDivElement;
  private readonly dragHandle: HTMLDivElement;
  private readonly headerEl: HTMLDivElement;
  private readonly expandedEl: HTMLDivElement;
  private readonly collapsedEl: HTMLDivElement;
  private readonly ribbonButtons = new Map<RibbonAction['id'], HTMLButtonElement>();
  private readonly filterBtnEl: HTMLButtonElement;
  private readonly filterBarEl: HTMLDivElement;
  private readonly filterInputEl: HTMLInputElement;
  private readonly universesSection: HTMLDivElement;
  private readonly universesToggleBtn: HTMLButtonElement;
  private readonly universesTotalEl: HTMLSpanElement;
  private readonly universesListEl: HTMLDivElement;
  private readonly tabListEl: HTMLDivElement;
  private readonly collapsedTabsEl: HTMLDivElement;
  private readonly moreMenuEl: HTMLDivElement;
  private readonly moreBtnEl: HTMLButtonElement;
  private readonly tooltipEl: HTMLDivElement;

  private dragging = false;
  private dragOffsetX = 0;
  private dragOffsetY = 0;
  private hasCustomPosition: boolean;
  private resizeObserver: ResizeObserver | null = null;

  private readonly onDocPointerDown = (e: PointerEvent): void => {
    if (!this.menuOpen) return;
    const target = e.target as Node | null;
    if (
      target &&
      !this.moreMenuEl.contains(target) &&
      !this.moreBtnEl.contains(target)
    ) {
      this.setMenuOpen(false);
    }
  };

  private readonly onDocKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    if (this.menuOpen) {
      this.setMenuOpen(false);
    } else if (this.filterOpen && document.activeElement === this.filterInputEl) {
      this.setFilterOpen(false);
    }
  };

  private readonly onWindowResize = (): void => {
    this.clampAndApplyPosition(false);
  };

  constructor(options: ZenDockOptions) {
    this.opts = options;
    this.state = { ...options.initialState };
    this.hasCustomPosition = options.initialState.x >= 0;
    this.tabs = [...options.tabs];
    this.folders = options.folders ? [...options.folders] : [];
    this.activeFolder = options.activeFolder ?? null;
    this.folderCounts = options.folderCounts ? { ...options.folderCounts } : {};

    this.root = el('div', 'zen-dock');
    this.root.setAttribute('role', 'region');
    this.root.setAttribute('aria-label', 'Zen Dock');

    // Minimal floating drag grip (shared across expanded & collapsed)
    this.dragHandle = el('div', 'zen-dock-drag-handle');
    this.dragHandle.setAttribute('aria-label', 'Drag Zen Dock');
    this.dragHandle.appendChild(el('span', 'zen-dock-drag-grip'));
    this.root.appendChild(this.dragHandle);

    // Floating instant Raycast tooltip
    this.tooltipEl = el('div', 'zen-dock-tooltip');
    this.tooltipEl.hidden = true;
    this.root.appendChild(this.tooltipEl);

    // Expanded view
    this.expandedEl = el('div', 'zen-dock-expanded');

    // Slim vertical ribbon rail
    const rail = el('div', 'zen-dock-rail');
    rail.setAttribute('role', 'toolbar');
    rail.setAttribute('aria-label', 'Workspace Actions');
    for (const action of options.ribbonActions) {
      const btn = el('button', 'zen-dock-rail-btn');
      btn.type = 'button';
      const labelText = action.shortcut
        ? `${action.label} (${action.shortcut})`
        : action.label;
      btn.setAttribute('aria-label', labelText);
      btn.appendChild(getRibbonSvg(action.id));
      this.attachTooltip(btn, action.label, action.shortcut, 'side');
      btn.addEventListener('click', () => {
        this.setActiveRibbon(action.id);
        action.onClick();
      });
      this.ribbonButtons.set(action.id, btn);
      rail.appendChild(btn);
    }
    this.expandedEl.appendChild(rail);

    // Main drawer column
    const drawer = el('div', 'zen-dock-drawer');

    // Unified sleek top header
    this.headerEl = el('div', 'zen-dock-header');
    const primaryActions = el('div', 'zen-dock-header-actions');

    const newNoteBtn = this.makeIconButton(
      'New Note',
      svgPaths(['M4 2.5h5.5L13 6v7.5H4z', 'M9.5 2.5V6H13', 'M8.5 8v3.5', 'M6.75 9.75h3.5'], 15),
      () => this.opts.fileActions.onNewNote()
    );
    const newFolderBtn = this.makeIconButton(
      'New Folder',
      svgPaths(['M2 4.5h4.2l1.3 1.5H14v7.5H2z', 'M8 8.25v3', 'M6.5 9.75h3'], 15),
      () => this.opts.fileActions.onNewFolder()
    );
    this.filterBtnEl = this.makeIconButton(
      'Filter universes & notes',
      svgPaths(['M2.5 4h11l-4.2 4.8v4l-2.6 1.2V8.8z'], 15),
      () => this.setFilterOpen(!this.filterOpen)
    );
    primaryActions.append(newNoteBtn, newFolderBtn, this.filterBtnEl);

    const rightActions = el('div', 'zen-dock-header-actions zen-dock-menu-anchor');
    this.moreBtnEl = this.makeIconButton(
      'More actions',
      svgPaths(['M3.5 8h.01', 'M8 8h.01', 'M12.5 8h.01'], 15),
      () => this.setMenuOpen(!this.menuOpen)
    );
    this.moreBtnEl.setAttribute('aria-haspopup', 'menu');
    this.moreBtnEl.setAttribute('aria-expanded', 'false');

    this.moreMenuEl = el('div', 'zen-dock-popover');
    this.moreMenuEl.setAttribute('role', 'menu');
    this.moreMenuEl.hidden = true;
    this.moreMenuEl.append(
      this.makeMenuItem('Sort files', () => this.opts.fileActions.onSort()),
      this.makeMenuItem('Auto-reveal active', () =>
        this.opts.fileActions.onAutoReveal()
      ),
      this.makeMenuItem('Collapse all', () =>
        this.opts.fileActions.onCollapseAll()
      ),
      el('div', 'zen-dock-popover-divider'),
      this.makeMenuItem('Snap to right edge', () => {
        this.hasCustomPosition = false;
        this.clampAndApplyPosition(true);
      })
    );

    const collapseBtn = this.makeIconButton(
      'Minimize dock',
      svgPaths(['M3.5 8h9'], 15),
      () => this.setCollapsed(true)
    );
    collapseBtn.classList.add('zen-dock-collapse-btn');

    rightActions.append(this.moreBtnEl, this.moreMenuEl, collapseBtn);
    this.headerEl.append(primaryActions, rightActions);
    drawer.appendChild(this.headerEl);

    // Compact Raycast instant filter bar
    this.filterBarEl = el('div', 'zen-dock-filter-bar');
    this.filterBarEl.hidden = true;
    this.filterInputEl = el('input', 'zen-dock-filter-input');
    this.filterInputEl.type = 'search';
    this.filterInputEl.placeholder = 'Filter universes & notes...';
    this.filterInputEl.setAttribute('aria-label', 'Filter universes and notes');
    this.filterInputEl.addEventListener('input', () => {
      this.filterQuery = this.filterInputEl.value.trim().toLowerCase();
      this.renderUniverses();
      this.renderTabs();
    });
    this.filterBarEl.appendChild(this.filterInputEl);
    drawer.appendChild(this.filterBarEl);

    // Collapsible Project Universe Switcher (ВСЕЛЕННЫЕ)
    this.universesSection = el('div', 'zen-dock-universes');
    this.universesToggleBtn = el('button', 'zen-dock-universes-toggle');
    this.universesToggleBtn.type = 'button';
    this.universesToggleBtn.setAttribute('aria-expanded', 'true');

    const toggleLeft = el('span', 'zen-dock-universes-title', 'ВСЕЛЕННЫЕ');
    this.universesTotalEl = el('span', 'zen-dock-universes-total');
    const chevron = svgPaths(['m5 6.5 3 3 3-3'], 12);
    chevron.classList.add('zen-dock-universes-chevron');
    const toggleRight = el('span', 'zen-dock-universes-meta');
    toggleRight.append(this.universesTotalEl, chevron);

    this.universesToggleBtn.append(toggleLeft, toggleRight);
    this.universesToggleBtn.addEventListener('click', () => {
      this.universesExpanded = !this.universesExpanded;
      this.universesToggleBtn.setAttribute(
        'aria-expanded',
        this.universesExpanded ? 'true' : 'false'
      );
      this.universesListEl.hidden = !this.universesExpanded;
    });

    this.universesListEl = el('div', 'zen-dock-universes-list');
    this.universesSection.append(this.universesToggleBtn, this.universesListEl);
    drawer.appendChild(this.universesSection);

    // Tab list
    this.tabListEl = el('div', 'zen-dock-tabs');
    drawer.appendChild(this.tabListEl);

    this.expandedEl.appendChild(drawer);
    this.root.appendChild(this.expandedEl);

    // Collapsed (minimized) floating pill strip
    this.collapsedEl = el('div', 'zen-dock-collapsed');
    this.collapsedTabsEl = el('div', 'zen-dock-collapsed-tabs');
    const expandBtn = this.makeIconButton(
      'Expand dock',
      svgPaths(['M4 8h8', 'M8 4v8'], 14),
      () => this.setCollapsed(false)
    );
    expandBtn.classList.add('zen-dock-expand-btn');
    this.collapsedEl.append(this.collapsedTabsEl, expandBtn);
    this.root.appendChild(this.collapsedEl);

    this.opts.container.appendChild(this.root);

    this.bindDragEvents();
    document.addEventListener('pointerdown', this.onDocPointerDown);
    document.addEventListener('keydown', this.onDocKeyDown);
    window.addEventListener('resize', this.onWindowResize);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.clampAndApplyPosition(false);
      });
      this.resizeObserver.observe(this.opts.container);
    }

    this.renderUniverses();
    this.renderTabs();
    this.applyCollapsedState();
    this.clampAndApplyPosition(false);
  }

  setFolders(
    folders: string[],
    activeFolder: string | null,
    folderCounts?: Record<string, number>
  ): void {
    this.folders = [...folders];
    this.activeFolder = activeFolder;
    if (folderCounts) this.folderCounts = { ...folderCounts };
    this.renderUniverses();
  }

  setTabs(tabs: DockTab[]): void {
    this.tabs = [...tabs];
    this.renderTabs();
  }

  setCollapsed(collapsed: boolean): void {
    if (this.state.collapsed === collapsed) return;
    const cw = this.opts.container.clientWidth || window.innerWidth;
    const oldWidth = this.root.offsetWidth || (this.state.collapsed ? 220 : 296);
    const wasOnRight = this.state.x + oldWidth / 2 > cw / 2;
    const oldRight = this.state.x + oldWidth;

    this.state = { ...this.state, collapsed };
    this.setMenuOpen(false);
    this.hideTooltip();
    this.applyCollapsedState();

    const newWidth = this.root.offsetWidth || (collapsed ? 220 : 296);
    if (wasOnRight) {
      this.state.x = this.hasCustomPosition
        ? oldRight - newWidth
        : Math.max(EDGE_MARGIN, cw - newWidth - 16);
    }

    this.clampAndApplyPosition(false);
    this.opts.onStateChange({ ...this.state });
  }

  setActiveRibbon(id: RibbonAction['id']): void {
    this.activeRibbonId = id;
    for (const [btnId, btn] of this.ribbonButtons) {
      btn.classList.toggle('is-active', btnId === id);
      btn.setAttribute('aria-pressed', btnId === id ? 'true' : 'false');
    }
  }

  destroy(): void {
    document.removeEventListener('pointerdown', this.onDocPointerDown);
    document.removeEventListener('keydown', this.onDocKeyDown);
    window.removeEventListener('resize', this.onWindowResize);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.root.remove();
  }

  private makeIconButton(
    label: string,
    icon: SVGSVGElement,
    onClick: () => void
  ): HTMLButtonElement {
    const btn = el('button', 'zen-dock-icon-btn');
    btn.type = 'button';
    btn.setAttribute('aria-label', label);
    btn.appendChild(icon);
    this.attachTooltip(btn, label, undefined, 'top');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hideTooltip();
      onClick();
    });
    return btn;
  }

  private attachTooltip(
    target: HTMLElement,
    label: string,
    shortcut?: string,
    placement: 'side' | 'top' = 'side'
  ): void {
    target.addEventListener('pointerenter', () => {
      if (this.dragging) return;
      this.showTooltip(target, label, shortcut, placement);
    });
    target.addEventListener('pointerleave', () => this.hideTooltip());
    target.addEventListener('focus', () => {
      if (!this.dragging) this.showTooltip(target, label, shortcut, placement);
    });
    target.addEventListener('blur', () => this.hideTooltip());
  }

  private showTooltip(
    target: HTMLElement,
    label: string,
    shortcut: string | undefined,
    placement: 'side' | 'top'
  ): void {
    this.tooltipEl.replaceChildren(el('span', undefined, label));
    if (shortcut) {
      this.tooltipEl.appendChild(el('kbd', 'rc-keycap', shortcut));
    }
    this.tooltipEl.hidden = false;

    const rootRect = this.root.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const cw = this.opts.container.clientWidth || window.innerWidth;
    const dockOnRight = rootRect.left + rootRect.width / 2 > cw / 2;

    if (placement === 'side') {
      const top = Math.round(targetRect.top - rootRect.top + targetRect.height / 2);
      this.tooltipEl.style.top = `${top}px`;
      if (dockOnRight) {
        this.tooltipEl.style.left = `${Math.round(targetRect.left - rootRect.left - 8)}px`;
        this.tooltipEl.style.transform = 'translate(-100%, -50%)';
      } else {
        this.tooltipEl.style.left = `${Math.round(targetRect.right - rootRect.left + 8)}px`;
        this.tooltipEl.style.transform = 'translate(0, -50%)';
      }
    } else {
      const left = Math.round(targetRect.left - rootRect.left + targetRect.width / 2);
      const top = Math.round(targetRect.top - rootRect.top - 6);
      this.tooltipEl.style.left = `${left}px`;
      this.tooltipEl.style.top = `${top}px`;
      this.tooltipEl.style.transform = 'translate(-50%, -100%)';
    }
  }

  private hideTooltip(): void {
    this.tooltipEl.hidden = true;
  }

  private makeMenuItem(label: string, onClick: () => void): HTMLButtonElement {
    const item = el('button', 'zen-dock-popover-item', label);
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.addEventListener('click', () => {
      this.setMenuOpen(false);
      onClick();
    });
    return item;
  }

  private setMenuOpen(open: boolean): void {
    this.menuOpen = open;
    this.moreMenuEl.hidden = !open;
    this.moreBtnEl.setAttribute('aria-expanded', open ? 'true' : 'false');
    this.moreBtnEl.classList.toggle('is-active', open);
  }

  private setFilterOpen(open: boolean): void {
    this.filterOpen = open;
    this.filterBarEl.hidden = !open;
    this.filterBtnEl.classList.toggle('is-active', open);
    this.filterBtnEl.setAttribute('aria-pressed', open ? 'true' : 'false');
    if (open) {
      this.filterInputEl.focus();
    } else if (this.filterQuery) {
      this.filterQuery = '';
      this.filterInputEl.value = '';
      this.renderUniverses();
      this.renderTabs();
    }
  }

  private applyCollapsedState(): void {
    const { collapsed } = this.state;
    this.root.classList.toggle('is-collapsed', collapsed);
    this.expandedEl.hidden = collapsed;
    this.collapsedEl.hidden = !collapsed;
  }

  private renderUniverses(): void {
    this.universesListEl.replaceChildren();
    if (this.folders.length === 0) {
      this.universesSection.hidden = true;
      return;
    }
    this.universesSection.hidden = false;

    const totalStars = Object.values(this.folderCounts).reduce((a, b) => a + b, 0);
    this.universesTotalEl.textContent =
      totalStars > 0 ? String(totalStars) : String(this.folders.length);

    const visibleFolders = this.filterQuery
      ? this.folders.filter((f) => f.toLowerCase().includes(this.filterQuery))
      : this.folders;

    for (const folder of visibleFolders) {
      const isActive = folder === this.activeFolder;
      const row = el('button', 'zen-dock-universe-row');
      row.type = 'button';
      if (isActive) row.classList.add('is-active');
      row.setAttribute('aria-pressed', isActive ? 'true' : 'false');

      const dot = el('span', 'zen-dock-universe-dot');

      const nameWrap = el('span', 'zen-dock-universe-path');
      const slashIdx = folder.lastIndexOf('/');
      if (slashIdx > 0) {
        nameWrap.append(
          el('span', 'zen-universe-prefix', `${folder.slice(0, slashIdx)} / `),
          el('span', 'zen-universe-name', folder.slice(slashIdx + 1))
        );
      } else {
        nameWrap.appendChild(el('span', 'zen-universe-name', folder));
      }

      row.append(dot, nameWrap);

      const count = this.folderCounts[folder];
      if (typeof count === 'number') {
        row.appendChild(el('span', 'zen-universe-count', String(count)));
      }

      row.addEventListener('click', () => {
        this.opts.onSelectFolder?.(folder);
      });
      this.universesListEl.appendChild(row);
    }
  }

  private renderTabs(): void {
    this.tabListEl.replaceChildren();
    this.collapsedTabsEl.replaceChildren();

    const filteredTabs = this.filterQuery
      ? this.tabs.filter((t) => t.title.toLowerCase().includes(this.filterQuery))
      : this.tabs;

    if (filteredTabs.length === 0) {
      this.tabListEl.appendChild(
        el(
          'div',
          'zen-dock-empty',
          this.filterQuery ? 'No matching notes' : 'No open notes'
        )
      );
    } else {
      for (const group of GROUP_ORDER) {
        const groupTabs = filteredTabs.filter((t) => t.group === group);
        if (groupTabs.length === 0) continue;

        const section = el('div', 'zen-dock-group');
        section.appendChild(
          el('div', 'zen-dock-group-label', GROUP_LABELS[group])
        );

        for (const tab of groupTabs) {
          const row = el('div', 'zen-dock-tab');
          row.setAttribute('role', 'button');
          row.tabIndex = 0;
          if (tab.active) row.classList.add('is-active');

          const dot = this.makeStageDot(tab.stage);
          const title = el('span', 'zen-dock-tab-title', tab.title);
          row.append(dot, title);

          if (tab.stage === 'blackhole') {
            row.appendChild(el('span', 'zen-dock-bh-badge', 'BH'));
          }

          if (this.opts.onCloseTab) {
            const closeBtn = el('button', 'zen-dock-tab-close', '×');
            closeBtn.type = 'button';
            closeBtn.setAttribute('aria-label', `Close ${tab.title}`);
            closeBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              this.opts.onCloseTab?.(tab.id);
            });
            row.appendChild(closeBtn);
          }

          const activate = (): void => this.opts.onSelectTab(tab.id);
          row.addEventListener('click', activate);
          row.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              activate();
            }
          });

          section.appendChild(row);
        }

        this.tabListEl.appendChild(section);
      }
    }

    // Collapsed compact strip: only tabs/icons
    for (const tab of this.tabs) {
      const pill = el('button', 'zen-dock-mini-tab');
      pill.type = 'button';
      pill.setAttribute('aria-label', tab.title);
      if (tab.active) pill.classList.add('is-active');
      pill.appendChild(this.makeStageDot(tab.stage));
      pill.appendChild(el('span', 'zen-dock-mini-tab-label', tab.title));
      pill.addEventListener('click', () => this.opts.onSelectTab(tab.id));
      this.collapsedTabsEl.appendChild(pill);
    }
  }

  private makeStageDot(stage?: LifecycleStage): HTMLSpanElement {
    const dot = el('span', 'zen-stage-dot');
    if (stage) dot.dataset.stage = stage;
    return dot;
  }

  private bindDragEvents(): void {
    const startDrag = (e: PointerEvent, captureEl: HTMLElement): void => {
      if (e.button !== 0) return;
      e.preventDefault();
      this.dragging = true;
      this.hideTooltip();
      this.root.classList.add('is-dragging');
      const rect = this.root.getBoundingClientRect();
      this.dragOffsetX = e.clientX - rect.left;
      this.dragOffsetY = e.clientY - rect.top;
      captureEl.setPointerCapture(e.pointerId);
    };

    const moveDrag = (e: PointerEvent): void => {
      if (!this.dragging) return;
      this.hasCustomPosition = true;
      const containerRect = this.opts.container.getBoundingClientRect();
      const nextX = e.clientX - containerRect.left - this.dragOffsetX;
      const nextY = e.clientY - containerRect.top - this.dragOffsetY;
      this.state = { ...this.state, x: nextX, y: nextY };
      this.clampAndApplyPosition(false);
    };

    const endDrag = (e: PointerEvent, captureEl: HTMLElement): void => {
      if (!this.dragging) return;
      this.dragging = false;
      this.root.classList.remove('is-dragging');
      if (captureEl.hasPointerCapture(e.pointerId)) {
        captureEl.releasePointerCapture(e.pointerId);
      }
      this.clampAndApplyPosition(true);
    };

    this.dragHandle.addEventListener('pointerdown', (e) =>
      startDrag(e, this.dragHandle)
    );
    this.dragHandle.addEventListener('pointermove', moveDrag);
    this.dragHandle.addEventListener('pointerup', (e) =>
      endDrag(e, this.dragHandle)
    );
    this.dragHandle.addEventListener('pointercancel', (e) =>
      endDrag(e, this.dragHandle)
    );

    // Allow dragging from empty header space too
    this.headerEl.addEventListener('pointerdown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, .zen-dock-popover')) return;
      startDrag(e, this.headerEl);
    });
    this.headerEl.addEventListener('pointermove', moveDrag);
    this.headerEl.addEventListener('pointerup', (e) =>
      endDrag(e, this.headerEl)
    );
    this.headerEl.addEventListener('pointercancel', (e) =>
      endDrag(e, this.headerEl)
    );
  }

  private clampAndApplyPosition(notify: boolean): void {
    const cw = this.opts.container.clientWidth || window.innerWidth;
    const ch = this.opts.container.clientHeight || window.innerHeight;
    const dw = this.root.offsetWidth || (this.state.collapsed ? 220 : 296);
    const dh = this.root.offsetHeight || (this.state.collapsed ? 44 : 420);

    const maxX = Math.max(EDGE_MARGIN, cw - dw - EDGE_MARGIN);
    const maxY = Math.max(EDGE_MARGIN, ch - dh - EDGE_MARGIN);

    const rawX = this.hasCustomPosition
      ? this.state.x
      : Math.max(EDGE_MARGIN, cw - dw - 16);

    const clampedX = Math.round(Math.min(Math.max(EDGE_MARGIN, rawX), maxX));
    const clampedY = Math.round(Math.min(Math.max(EDGE_MARGIN, this.state.y), maxY));

    this.state = { ...this.state, x: clampedX, y: clampedY };
    this.root.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0)`;

    if (notify) {
      this.opts.onStateChange({ ...this.state });
    }
  }
}
