import type { LifecycleStage, NoteLink, NoteNode } from '../types';

export interface ArkOverlayOptions {
  container: HTMLElement;
  activeFolder?: string | null;
  onSelectFolder?: (folder: string) => void;
  onClose: () => void;
  onSelectStar: (nodeId: string) => void;
}

type StageFilter = 'all' | LifecycleStage;

const FILTERS: { id: StageFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'radiant', label: 'Radiant' },
  { id: 'warm', label: 'Warm' },
  { id: 'fading', label: 'Fading' },
  { id: 'blackhole', label: 'Black Holes' },
];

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

function formatAge(ageDays: number): string {
  const d = Math.max(0, Math.round(ageDays));
  return d === 0 ? 'Today' : `${d}d`;
}

export class ArkOverlay {
  private readonly opts: ArkOverlayOptions;
  private nodes: NoteNode[] = [];
  private degreeMap = new Map<string, number>();
  private activeFolder: string | null;
  private openState = false;
  private activeFilter: StageFilter = 'all';
  private searchQuery = '';
  private closeTimer: number | null = null;

  private readonly backdrop: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly countersEl: HTMLDivElement;
  private readonly searchInput: HTMLInputElement;
  private readonly filterButtons = new Map<StageFilter, HTMLButtonElement>();
  private readonly listEl: HTMLDivElement;

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.openState) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
    }
  };

  constructor(options: ArkOverlayOptions) {
    this.opts = options;
    this.activeFolder = options.activeFolder ?? null;

    this.backdrop = el('div', 'ark-overlay-backdrop');
    this.backdrop.hidden = true;
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });

    this.card = el('div', 'ark-overlay-card');
    this.card.setAttribute('role', 'dialog');
    this.card.setAttribute('aria-modal', 'true');
    this.card.setAttribute('aria-label', 'Ковчег · Центр Вселенной');

    // Header
    const header = el('div', 'ark-overlay-header');
    const topRow = el('div', 'ark-overlay-topbar');

    const titleWrap = el('div', 'ark-overlay-title-wrap');
    const emblem = el('span', 'ark-overlay-emblem');
    const title = el('h2', 'ark-overlay-title', 'Ковчег · Центр Вселенной');
    titleWrap.append(emblem, title);

    const closeBtn = el('button', 'note-overlay-btn ark-overlay-close-btn');
    closeBtn.type = 'button';
    closeBtn.title = 'Close (Esc)';
    closeBtn.setAttribute('aria-label', 'Close Ark Index');
    closeBtn.append(
      el('span', undefined, 'Close'),
      el('kbd', 'rc-keycap', 'Esc')
    );
    closeBtn.addEventListener('click', () => this.close());

    topRow.append(titleWrap, closeBtn);

    this.countersEl = el('div', 'ark-overlay-counters');
    header.append(topRow, this.countersEl);

    // Search + Filter Bar
    const controls = el('div', 'ark-overlay-controls');
    this.searchInput = el('input', 'ark-overlay-search');
    this.searchInput.type = 'search';
    this.searchInput.placeholder = 'Search all stars & constellations...';
    this.searchInput.setAttribute('aria-label', 'Search all stars and constellations');
    this.searchInput.addEventListener('input', () => {
      this.searchQuery = this.searchInput.value.trim().toLowerCase();
      this.renderList();
    });

    const filterRow = el('div', 'ark-overlay-filters');
    filterRow.setAttribute('role', 'tablist');
    for (const f of FILTERS) {
      const btn = el('button', 'ark-filter-pill', f.label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', f.id === 'all' ? 'true' : 'false');
      if (f.id === 'all') btn.classList.add('is-active');
      btn.addEventListener('click', () => this.setFilter(f.id));
      this.filterButtons.set(f.id, btn);
      filterRow.appendChild(btn);
    }

    controls.append(this.searchInput, filterRow);

    // Scrollable constellation list
    this.listEl = el('div', 'ark-overlay-list');

    this.card.append(header, controls, this.listEl);
    this.backdrop.appendChild(this.card);
    this.opts.container.appendChild(this.backdrop);

    document.addEventListener('keydown', this.onKeyDown);
  }

  open(nodes: NoteNode[], links: NoteLink[], activeFolder?: string | null): void {
    if (this.closeTimer !== null) {
      window.clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }

    if (activeFolder !== undefined) {
      this.activeFolder = activeFolder;
    }
    this.nodes = [...nodes];
    this.degreeMap.clear();
    for (const link of links) {
      this.degreeMap.set(link.source, (this.degreeMap.get(link.source) ?? 0) + 1);
      this.degreeMap.set(link.target, (this.degreeMap.get(link.target) ?? 0) + 1);
    }

    this.openState = true;
    this.searchQuery = '';
    this.searchInput.value = '';
    this.setFilter('all', false);
    this.renderCounters();
    this.renderList();

    this.backdrop.hidden = false;
    requestAnimationFrame(() => {
      this.backdrop.classList.add('is-open');
      this.searchInput.focus();
    });
  }

  close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.backdrop.classList.remove('is-open');

    this.closeTimer = window.setTimeout(() => {
      this.backdrop.hidden = true;
      this.closeTimer = null;
    }, 180);

    this.opts.onClose();
  }

  isOpen(): boolean {
    return this.openState;
  }

  destroy(): void {
    if (this.closeTimer !== null) {
      window.clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
    document.removeEventListener('keydown', this.onKeyDown);
    this.backdrop.remove();
  }

  private setFilter(filter: StageFilter, rerender = true): void {
    this.activeFilter = filter;
    for (const [id, btn] of this.filterButtons) {
      const active = id === filter;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    if (rerender) this.renderList();
  }

  private renderCounters(): void {
    const counts: Record<LifecycleStage, number> = {
      radiant: 0,
      warm: 0,
      fading: 0,
      blackhole: 0,
    };
    for (const n of this.nodes) counts[n.stage]++;

    this.countersEl.replaceChildren(
      this.makeCounter('Total', this.nodes.length),
      this.makeCounter('Radiant', counts.radiant, 'radiant'),
      this.makeCounter('Warm', counts.warm, 'warm'),
      this.makeCounter('Fading', counts.fading, 'fading'),
      this.makeCounter('Black Holes', counts.blackhole, 'blackhole')
    );
  }

  private makeCounter(
    label: string,
    value: number,
    stage?: LifecycleStage
  ): HTMLSpanElement {
    const chip = el('span', 'ark-counter-chip');
    if (stage) {
      const dot = el('span', 'zen-stage-dot');
      dot.dataset.stage = stage;
      chip.appendChild(dot);
    }
    chip.appendChild(el('span', undefined, `${label}: ${value}`));
    return chip;
  }

  private renderList(): void {
    this.listEl.replaceChildren();

    const filtered = this.nodes.filter((n) => {
      if (this.activeFilter !== 'all' && n.stage !== this.activeFilter) {
        return false;
      }
      if (!this.searchQuery) return true;
      const haystack = `${n.title} ${n.folder} ${n.tags.join(' ')}`.toLowerCase();
      return haystack.includes(this.searchQuery);
    });

    if (filtered.length === 0) {
      this.listEl.appendChild(
        el('div', 'ark-overlay-empty', 'No matching stars in this constellation')
      );
      return;
    }

    const grouped = new Map<string, NoteNode[]>();
    for (const node of filtered) {
      const key = node.folder || 'Vault Root';
      const arr = grouped.get(key);
      if (arr) arr.push(node);
      else grouped.set(key, [node]);
    }

    for (const [folder, groupNodes] of grouped) {
      const groupEl = el('div', 'ark-constellation-group');
      const groupHeader = el('div', 'ark-constellation-header');
      const titleGroup = el('div', 'ark-constellation-title-wrap');
      titleGroup.appendChild(el('span', undefined, folder));
      if (this.activeFolder && folder === this.activeFolder) {
        titleGroup.appendChild(
          el('span', 'ark-active-badge', '✦ ACTIVE UNIVERSE')
        );
      }

      const rightGroup = el('div', 'ark-constellation-actions');
      rightGroup.appendChild(
        el('span', 'ark-constellation-count', String(groupNodes.length))
      );
      if (this.opts.onSelectFolder) {
        const warpBtn = el('button', 'ark-folder-warp-btn', 'Warp →');
        warpBtn.type = 'button';
        warpBtn.title = `Warp to ${folder}`;
        warpBtn.addEventListener('click', () => {
          this.close();
          this.opts.onSelectFolder?.(folder);
        });
        rightGroup.appendChild(warpBtn);
      }

      groupHeader.append(titleGroup, rightGroup);
      groupEl.appendChild(groupHeader);

      for (const node of groupNodes) {
        const row = el('button', 'ark-star-row');
        row.type = 'button';

        const dot = el('span', 'zen-stage-dot');
        dot.dataset.stage = node.stage;

        const title = el('span', 'ark-star-title', node.title);
        const degree = this.degreeMap.get(node.id) ?? node.degree;
        const meta = el(
          'span',
          'ark-star-meta',
          `${formatAge(node.ageDays)} · ${degree} links`
        );

        row.append(dot, title, meta);
        row.addEventListener('click', () => {
          this.close();
          this.opts.onSelectStar(node.id);
        });
        groupEl.appendChild(row);
      }

      this.listEl.appendChild(groupEl);
    }
  }
}
