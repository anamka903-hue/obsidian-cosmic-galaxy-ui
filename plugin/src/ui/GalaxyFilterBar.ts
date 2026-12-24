import {
  DEFAULT_GALAXY_FILTER,
  collectGalaxyTags,
  isFilterActive,
  matchesGalaxyFilter,
  normalizeTag,
} from '../galaxy/filter';
import type { GalaxyFilterState, LifecycleStage, NoteNode } from '../types';

export interface GalaxyFilterBarOptions {
  container: HTMLElement;
  nodes?: NoteNode[];
  initialFilter?: GalaxyFilterState;
  onChange: (filter: GalaxyFilterState) => void;
}

type FilterStage = LifecycleStage | 'all';

const STAGE_PILLS: { id: FilterStage; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'radiant', label: 'Radiant' },
  { id: 'warm', label: 'Warm' },
  { id: 'fading', label: 'Fading' },
  { id: 'blackhole', label: 'Black Holes' },
];

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function cloneFilter(filter: GalaxyFilterState): GalaxyFilterState {
  const normalizedTag = filter.tag ? normalizeTag(filter.tag) : '';
  return {
    query: filter.query ?? '',
    tag: normalizedTag || null,
    stage: filter.stage ?? 'all',
  };
}

export class GalaxyFilterBar {
  private readonly opts: GalaxyFilterBarOptions;
  private filter: GalaxyFilterState;
  private nodes: NoteNode[] = [];
  private matchedCount?: number;

  private readonly root: HTMLDivElement;
  private readonly searchInput: HTMLInputElement;
  private readonly tagSelect: HTMLSelectElement;
  private readonly stageButtons = new Map<FilterStage, HTMLButtonElement>();
  private readonly countEl: HTMLSpanElement;
  private readonly clearBtn: HTMLButtonElement;

  constructor(options: GalaxyFilterBarOptions) {
    this.opts = options;
    this.filter = cloneFilter(options.initialFilter ?? DEFAULT_GALAXY_FILTER);
    this.nodes = [...(options.nodes ?? [])];

    this.root = el('div', 'galaxy-filter-bar');
    this.root.setAttribute('role', 'search');
    this.root.setAttribute('aria-label', 'Filter galaxy stars');

    const topRow = el('div', 'galaxy-filter-row');

    this.searchInput = el('input', 'galaxy-filter-input');
    this.searchInput.type = 'search';
    this.searchInput.placeholder = 'Search stars, #tags...';
    this.searchInput.setAttribute('aria-label', 'Search stars and tags');
    this.searchInput.addEventListener('input', () => {
      this.filter.query = this.searchInput.value;
      this.matchedCount = undefined;
      this.syncControls();
      this.emitChange();
    });
    this.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.searchInput.value) {
        e.preventDefault();
        e.stopPropagation();
        this.filter.query = '';
        this.matchedCount = undefined;
        this.syncControls();
        this.emitChange();
      }
    });

    this.tagSelect = el('select', 'galaxy-filter-select');
    this.tagSelect.setAttribute('aria-label', 'Filter by tag');
    this.tagSelect.addEventListener('change', () => {
      const val = normalizeTag(this.tagSelect.value);
      this.filter.tag = val || null;
      this.matchedCount = undefined;
      this.syncControls();
      this.emitChange();
    });

    this.countEl = el('span', 'galaxy-filter-count');
    this.countEl.hidden = true;

    this.clearBtn = el('button', 'galaxy-filter-clear', 'Clear');
    this.clearBtn.type = 'button';
    this.clearBtn.hidden = true;
    this.clearBtn.addEventListener('click', () => {
      this.filter = { ...DEFAULT_GALAXY_FILTER };
      this.matchedCount = undefined;
      this.syncControls();
      this.emitChange();
    });

    topRow.append(this.searchInput, this.tagSelect, this.countEl, this.clearBtn);

    const pillsRow = el('div', 'galaxy-filter-pills');
    pillsRow.setAttribute('role', 'tablist');
    pillsRow.setAttribute('aria-label', 'Filter by star lifecycle stage');

    for (const pill of STAGE_PILLS) {
      const btn = el('button', 'galaxy-filter-pill', pill.label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.addEventListener('click', () => {
        if (this.filter.stage === pill.id) return;
        this.filter.stage = pill.id;
        this.matchedCount = undefined;
        this.syncControls();
        this.emitChange();
      });
      this.stageButtons.set(pill.id, btn);
      pillsRow.appendChild(btn);
    }

    this.root.append(topRow, pillsRow);
    this.opts.container.appendChild(this.root);

    this.rebuildTagOptions();
    this.syncControls();
  }

  getFilter(): GalaxyFilterState {
    return { ...this.filter };
  }

  setFilter(filter: GalaxyFilterState): void {
    this.filter = cloneFilter(filter);
    this.matchedCount = undefined;
    this.rebuildTagOptions();
    this.syncControls();
  }

  setNodes(nodes: NoteNode[], matchedCount?: number): void {
    this.nodes = [...nodes];
    this.matchedCount = matchedCount;
    this.rebuildTagOptions();
    this.syncControls();
  }

  destroy(): void {
    this.root.remove();
  }

  private emitChange(): void {
    this.opts.onChange({ ...this.filter });
  }

  private rebuildTagOptions(): void {
    const tags = collectGalaxyTags(this.nodes);
    const activeTag = this.filter.tag ? normalizeTag(this.filter.tag) : '';
    if (activeTag && !tags.includes(activeTag)) {
      tags.push(activeTag);
      tags.sort((a, b) => a.localeCompare(b));
    }

    const fragment = document.createDocumentFragment();
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = 'All tags';
    fragment.appendChild(allOpt);

    for (const tag of tags) {
      const opt = document.createElement('option');
      opt.value = tag;
      opt.textContent = tag;
      fragment.appendChild(opt);
    }

    this.tagSelect.replaceChildren(fragment);
    this.tagSelect.value = activeTag;
  }

  private syncControls(): void {
    if (this.searchInput.value !== this.filter.query) {
      this.searchInput.value = this.filter.query;
    }

    const activeTag = this.filter.tag ? normalizeTag(this.filter.tag) : '';
    if (this.tagSelect.value !== activeTag) {
      this.tagSelect.value = activeTag;
    }

    for (const [stage, btn] of this.stageButtons) {
      const active = this.filter.stage === stage;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }

    const active = isFilterActive(this.filter);
    this.clearBtn.hidden = !active;

    if (active) {
      const nonArk = this.nodes.filter((n) => !n.isArk);
      const total = nonArk.length;
      const matched =
        this.matchedCount ??
        nonArk.filter((n) => matchesGalaxyFilter(n, this.filter)).length;
      this.countEl.textContent = `${matched} / ${total}`;
      this.countEl.hidden = false;
    } else {
      this.countEl.hidden = true;
    }
  }
}
