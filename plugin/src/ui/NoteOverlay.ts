import type { LifecycleStage, NoteNode } from '../types';
import { ProjectTreeWidget, parseProjectTreeBlock } from './ProjectTreeWidget';

export interface NoteOverlayOptions {
  container: HTMLElement;
  onClose: () => void;
  onSaveContent?: (nodeId: string, newContent: string) => void;
  onOpenInObsidian?: (nodeId: string) => void;
  onSelectLinkedNode?: (nodeId: string) => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const TOOLTIP_DELAY_MS = 300;
const MAX_LINKED_STARS = 14;

const STAGE_LABELS: Record<LifecycleStage, string> = {
  radiant: 'Radiant',
  warm: 'Warm',
  fading: 'Fading',
  blackhole: 'Black Hole',
};

type IconName = 'search' | 'hub' | 'ark' | 'spark' | 'copy' | 'check' | 'section';

interface DialogueTurn {
  role: 'user' | 'assistant';
  body: string;
}

interface Exchange {
  index: number;
  promptLabel: string;
  userBody: string;
  assistantBodies: string[];
  searchText: string;
}

interface NavLinkItem {
  kind: 'hub' | 'ark';
  target: string;
  label: string;
}

interface SectionItem {
  id: string;
  label: string;
  level: number;
}

interface ParsedNoteMeta {
  stepCount: number;
  date: string;
  isAgSync: boolean;
}

interface ParsedObservatoryNote {
  meta: ParsedNoteMeta;
  navLinks: NavLinkItem[];
  preamble: string;
  exchanges: Exchange[];
  sections: SectionItem[];
  articleBody: string;
  wordCount: number;
}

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

function createIcon(name: IconName, size = 14): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const addPath = (d: string): void => {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };
  const addCircle = (cx: number, cy: number, r: number): void => {
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', String(cx));
    c.setAttribute('cy', String(cy));
    c.setAttribute('r', String(r));
    svg.appendChild(c);
  };
  const addRect = (x: number, y: number, w: number, h: number, rx = 2): void => {
    const r = document.createElementNS(SVG_NS, 'rect');
    r.setAttribute('x', String(x));
    r.setAttribute('y', String(y));
    r.setAttribute('width', String(w));
    r.setAttribute('height', String(h));
    r.setAttribute('rx', String(rx));
    svg.appendChild(r);
  };

  switch (name) {
    case 'search':
      addCircle(11, 11, 7);
      addPath('m20 20-3.5-3.5');
      break;
    case 'hub':
      addPath('M3 10.5 12 3l9 7.5');
      addPath('M5 10v10h14V10');
      break;
    case 'ark':
      addCircle(12, 12, 9);
      addPath('M12 3v18M3 12h18');
      break;
    case 'spark':
      addPath('m12 4 8 16-8-4-8 4z');
      break;
    case 'copy':
      addRect(9, 9, 11, 11, 2);
      addPath('M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1');
      break;
    case 'check':
      addPath('m5 12 4.5 4.5L19 7');
      break;
    case 'section':
      addPath('M4 7h16M4 12h12M4 17h8');
      break;
  }

  return svg;
}

function formatAge(ageDays: number): string {
  const d = Math.max(0, Math.round(ageDays));
  return d === 0 ? 'Today' : `${d}d`;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function makeShortLabel(text: string, maxLen = 34): string {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[`*_~>#\[\]]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Untitled prompt';
  const firstClause = cleaned.split(/[.!?\n]/)[0].trim();
  const base = firstClause.length >= 6 ? firstClause : cleaned;
  if (base.length <= maxLen) return base;
  const cut = base.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 14 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

function parseFrontmatter(raw: string): { meta: ParsedNoteMeta; body: string } {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) {
    return {
      meta: { stepCount: 0, date: '', isAgSync: false },
      body: raw,
    };
  }
  const fm = m[1];
  const stepMatch = fm.match(/^step_count:\s*(\d+)/m);
  const dateMatch = fm.match(/^date:\s*"?([^"\r\n]+)"?/m);
  const isAgSync = /^ag_sync:\s*true\b/m.test(fm);
  return {
    meta: {
      stepCount: stepMatch ? Number(stepMatch[1]) : 0,
      date: dateMatch ? dateMatch[1].trim() : '',
      isAgSync,
    },
    body: raw.slice(m[0].length).trimStart(),
  };
}

function parseObservatoryNote(rawMarkdown: string, noteTitle: string): ParsedObservatoryNote {
  const { meta, body: afterFm } = parseFrontmatter(rawMarkdown);
  const navLinks: NavLinkItem[] = [];

  // Extract boilerplate Project Hub / Master Ark lines and drop duplicate H1
  const lines = afterFm.replace(/\r\n/g, '\n').split('\n');
  const filteredLines: string[] = [];
  let strippedLeadingH1 = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!strippedLeadingH1 && filteredLines.every((l) => !l.trim())) {
      const h1 = trimmed.match(/^#\s+(.+)$/);
      if (h1) {
        strippedLeadingH1 = true;
        if (
          meta.isAgSync ||
          h1[1].trim().toLowerCase() === noteTitle.trim().toLowerCase()
        ) {
          continue;
        }
      }
    }

    const navMatch = trimmed.match(
      /^-\s+\*\*(Project Hub|Master Ark):\*\*\s+\[\[([^|\]]+)(?:\|([^\]]+))?\]\]\s*$/i
    );
    if (navMatch) {
      const kind: 'hub' | 'ark' = /hub/i.test(navMatch[1]) ? 'hub' : 'ark';
      const target = navMatch[2].trim();
      const label = kind === 'hub' ? 'Project Hub' : 'Master Ark';
      if (!navLinks.some((n) => n.kind === kind)) {
        navLinks.push({ kind, target, label });
      }
      continue;
    }

    if (/^##\s+Transcript Digest\s*$/i.test(trimmed)) {
      continue;
    }

    filteredLines.push(line);
  }

  const cleaned = filteredLines.join('\n').trim();
  const wordCount = cleaned ? cleaned.split(/\s+/).filter(Boolean).length : 0;

  // Detect dialogue turns
  const turnRegex = /^###\s+(User|Antigravity)\s*$/gm;
  const matches = [...cleaned.matchAll(turnRegex)];

  if (matches.length === 0) {
    const sections: SectionItem[] = [];
    let secIdx = 0;
    for (const line of cleaned.split('\n')) {
      const hm = line.match(/^(#{2,3})\s+(.+)$/);
      if (hm) {
        secIdx += 1;
        sections.push({
          id: `obs-sec-${secIdx}`,
          label: hm[2].replace(/[`*_]/g, '').trim(),
          level: hm[1].length,
        });
      }
    }
    return {
      meta,
      navLinks,
      preamble: '',
      exchanges: [],
      sections,
      articleBody: cleaned,
      wordCount,
    };
  }

  // Filter out empty or ultra-short boilerplate ## Summary block in preamble
  let preamble = cleaned.slice(0, matches[0].index ?? 0).trim();
  preamble = preamble.replace(
    /##\s+Summary\s*\r?\n+([\s\S]*?)(?=\r?\n##\s+|$)/i,
    (full, sumBody: string) => {
      const words = sumBody.trim().split(/\s+/).filter(Boolean);
      if (
        words.length <= 3 ||
        sumBody.trim().toLowerCase() === noteTitle.trim().toLowerCase()
      ) {
        return '';
      }
      return full;
    }
  ).trim();

  const turns: DialogueTurn[] = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const start = (m.index ?? 0) + m[0].length;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? cleaned.length) : cleaned.length;
    const body = cleaned.slice(start, end).trim();
    if (!body) continue;
    turns.push({ role: m[1] === 'User' ? 'user' : 'assistant', body });
  }

  // Group into numbered exchanges (User + following Antigravity replies)
  const exchanges: Exchange[] = [];
  for (const t of turns) {
    if (t.role === 'user') {
      const idx = exchanges.length + 1;
      exchanges.push({
        index: idx,
        promptLabel: makeShortLabel(t.body),
        userBody: t.body,
        assistantBodies: [],
        searchText: t.body.toLowerCase(),
      });
    } else if (exchanges.length > 0) {
      const last = exchanges[exchanges.length - 1];
      last.assistantBodies.push(t.body);
      last.searchText += `\n${t.body.toLowerCase()}`;
    } else {
      exchanges.push({
        index: 1,
        promptLabel: makeShortLabel(t.body),
        userBody: '',
        assistantBodies: [t.body],
        searchText: t.body.toLowerCase(),
      });
    }
  }

  return {
    meta,
    navLinks,
    preamble,
    exchanges,
    sections: [],
    articleBody: '',
    wordCount,
  };
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i++;
    } else if (trimmed[i] === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += trimmed[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

export class NoteOverlay {
  private readonly opts: NoteOverlayOptions;
  private currentNode: NoteNode | null = null;
  private linkedNodes: NoteNode[] = [];
  private openState = false;
  private fullscreen = false;
  private rawEditMode = false;
  private originalContent = '';
  private closeTimer: number | null = null;
  private tooltipTimer: number | null = null;
  private treeWidgets: ProjectTreeWidget[] = [];
  private activeTocIdx = 0;
  private tocButtons: HTMLButtonElement[] = [];
  private scrollTargets: HTMLElement[] = [];

  private readonly backdrop: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly tooltipEl: HTMLDivElement;
  private readonly stageDotEl: HTMLSpanElement;
  private readonly metaTextEl: HTMLSpanElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly statsEl: HTMLSpanElement;
  private readonly modeToggleBtn: HTMLButtonElement;
  private readonly fullscreenBtn: HTMLButtonElement;
  private readonly openTabBtn: HTMLButtonElement | null;

  private readonly workspaceEl: HTMLDivElement;
  private readonly sidebarEl: HTMLElement;
  private readonly searchInputEl: HTMLInputElement;
  private readonly tocSectionEl: HTMLDivElement;
  private readonly tocLabelEl: HTMLSpanElement;
  private readonly tocCountEl: HTMLSpanElement;
  private readonly tocListEl: HTMLDivElement;
  private readonly navSectionEl: HTMLDivElement;
  private readonly navListEl: HTMLDivElement;
  private readonly linksSectionEl: HTMLDivElement;
  private readonly linksCountEl: HTMLSpanElement;
  private readonly linksListEl: HTMLDivElement;

  private readonly mainPaneEl: HTMLElement;
  private readonly readerViewEl: HTMLDivElement;
  private readonly rawViewEl: HTMLDivElement;
  private readonly editorEl: HTMLTextAreaElement;
  private readonly reigniteHint: HTMLSpanElement;
  private readonly saveBtn: HTMLButtonElement;

  private parsedNote: ParsedObservatoryNote | null = null;
  private filterQuery = '';
  private headingCounter = 0;

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.openState) return;
    if (e.key === 'Escape') {
      if (document.activeElement === this.searchInputEl && this.searchInputEl.value) {
        e.preventDefault();
        this.searchInputEl.value = '';
        this.filterQuery = '';
        this.applyFilter();
        return;
      }
      e.preventDefault();
      this.close();
    } else if (
      this.rawEditMode &&
      (e.metaKey || e.ctrlKey) &&
      (e.key === 'Enter' || e.key.toLowerCase() === 's')
    ) {
      if (this.opts.onSaveContent && !this.saveBtn.disabled) {
        e.preventDefault();
        this.handleSave();
      }
    }
  };

  private readonly onMainScroll = (): void => {
    if (this.scrollTargets.length === 0 || this.tocButtons.length === 0) return;
    const containerTop = this.mainPaneEl.getBoundingClientRect().top + 48;
    let bestIdx = 0;
    for (let i = 0; i < this.scrollTargets.length; i++) {
      const target = this.scrollTargets[i];
      if (!target.isConnected || target.hidden) continue;
      if (target.getBoundingClientRect().top <= containerTop) {
        bestIdx = i;
      }
    }
    this.setActiveToc(bestIdx);
  };

  constructor(options: NoteOverlayOptions) {
    this.opts = options;

    this.backdrop = el('div', 'note-overlay-backdrop');
    this.backdrop.hidden = true;
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });

    this.card = el('div', 'note-overlay-card');
    this.card.setAttribute('role', 'dialog');
    this.card.setAttribute('aria-modal', 'true');

    // Header
    const header = el('header', 'note-overlay-header');
    const headerLeft = el('div', 'note-overlay-header-left');
    const metaRow = el('div', 'note-overlay-meta');
    this.stageDotEl = el('span', 'zen-stage-dot');
    this.metaTextEl = el('span', 'note-overlay-meta-text');
    metaRow.append(this.stageDotEl, this.metaTextEl);

    this.titleEl = el('h2', 'note-overlay-title');
    headerLeft.append(metaRow, this.titleEl);

    const actions = el('div', 'note-overlay-actions');
    this.statsEl = el('span', 'note-overlay-stats');
    actions.appendChild(this.statsEl);

    this.modeToggleBtn = el('button', 'note-overlay-btn', 'Raw edit');
    this.modeToggleBtn.type = 'button';
    this.modeToggleBtn.addEventListener('click', () => {
      this.setRawEditMode(!this.rawEditMode);
    });
    actions.appendChild(this.modeToggleBtn);

    this.fullscreenBtn = el('button', 'note-overlay-btn', 'Fullscreen');
    this.fullscreenBtn.type = 'button';
    this.fullscreenBtn.addEventListener('click', () => {
      this.setFullscreen(!this.fullscreen);
    });
    actions.appendChild(this.fullscreenBtn);

    if (options.onOpenInObsidian) {
      this.openTabBtn = el('button', 'note-overlay-btn', 'Open tab');
      this.openTabBtn.type = 'button';
      this.openTabBtn.addEventListener('click', () => {
        if (this.currentNode) {
          this.opts.onOpenInObsidian?.(this.currentNode.id);
        }
      });
      actions.appendChild(this.openTabBtn);
    } else {
      this.openTabBtn = null;
    }

    const closeBtn = el('button', 'note-overlay-close-key');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close overlay');
    closeBtn.title = 'Close (Esc)';
    closeBtn.append(el('kbd', 'rc-keycap', 'Esc'));
    closeBtn.addEventListener('click', () => this.close());
    actions.appendChild(closeBtn);

    header.append(headerLeft, actions);
    this.card.appendChild(header);

    // Two-column Observatory Workspace
    this.workspaceEl = el('div', 'note-overlay-workspace');

    // Left Sidebar (248px)
    this.sidebarEl = el('aside', 'note-overlay-sidebar');

    const searchBox = el('div', 'obs-search-box');
    searchBox.appendChild(createIcon('search', 14));
    this.searchInputEl = el('input', 'obs-search-input');
    this.searchInputEl.type = 'search';
    this.searchInputEl.placeholder = 'Search dialogue';
    this.searchInputEl.setAttribute('aria-label', 'Search dialogue');
    this.searchInputEl.addEventListener('input', () => {
      this.filterQuery = this.searchInputEl.value.trim().toLowerCase();
      this.applyFilter();
    });
    searchBox.appendChild(this.searchInputEl);
    this.sidebarEl.appendChild(searchBox);

    // Prompts / Sections TOC
    this.tocSectionEl = el('div', 'obs-side-section');
    const tocHeader = el('div', 'obs-side-label');
    this.tocLabelEl = el('span', undefined, 'Prompts');
    this.tocCountEl = el('span', 'obs-side-count');
    tocHeader.append(this.tocLabelEl, this.tocCountEl);
    this.tocListEl = el('div', 'obs-toc-list');
    this.tocSectionEl.append(tocHeader, this.tocListEl);
    this.sidebarEl.appendChild(this.tocSectionEl);

    // Navigation (Project Hub / Master Ark)
    this.navSectionEl = el('div', 'obs-side-section');
    const navHeader = el('div', 'obs-side-label');
    navHeader.appendChild(el('span', undefined, 'Navigation'));
    this.navListEl = el('div', 'obs-nav-list');
    this.navSectionEl.append(navHeader, this.navListEl);
    this.sidebarEl.appendChild(this.navSectionEl);

    // Linked stars
    this.linksSectionEl = el('div', 'obs-side-section');
    const linksHeader = el('div', 'obs-side-label');
    linksHeader.appendChild(el('span', undefined, 'Linked stars'));
    this.linksCountEl = el('span', 'obs-side-count');
    linksHeader.appendChild(this.linksCountEl);
    this.linksListEl = el('div', 'obs-links-list');
    this.linksSectionEl.append(linksHeader, this.linksListEl);
    this.sidebarEl.appendChild(this.linksSectionEl);

    // Right Main Pane
    this.mainPaneEl = el('main', 'note-overlay-main');
    this.mainPaneEl.addEventListener('scroll', this.onMainScroll, { passive: true });

    this.readerViewEl = el('div', 'obs-reader-view');
    this.mainPaneEl.appendChild(this.readerViewEl);

    this.rawViewEl = el('div', 'note-overlay-raw-view');
    this.rawViewEl.hidden = true;

    this.editorEl = el('textarea', 'note-overlay-editor');
    this.editorEl.placeholder = 'Write or edit this note…';
    this.editorEl.readOnly = !options.onSaveContent;
    this.editorEl.addEventListener('input', () => this.syncDirtyState());
    this.rawViewEl.appendChild(this.editorEl);

    const editorBar = el('div', 'note-overlay-editor-bar');
    this.reigniteHint = el(
      'span',
      'note-overlay-reignite-hint',
      'Black Hole — edit and save to reignite this star'
    );
    this.reigniteHint.hidden = true;

    this.saveBtn = el('button', 'rc-btn-primary note-overlay-save-btn', 'Save');
    this.saveBtn.type = 'button';
    this.saveBtn.hidden = !options.onSaveContent;
    this.saveBtn.disabled = true;
    this.saveBtn.addEventListener('click', () => this.handleSave());

    editorBar.append(this.reigniteHint, this.saveBtn);
    this.rawViewEl.appendChild(editorBar);
    this.mainPaneEl.appendChild(this.rawViewEl);

    this.workspaceEl.append(this.sidebarEl, this.mainPaneEl);
    this.card.appendChild(this.workspaceEl);
    this.backdrop.appendChild(this.card);

    this.tooltipEl = el('div', 'obs-tooltip');
    this.tooltipEl.setAttribute('role', 'tooltip');
    this.tooltipEl.hidden = true;
    this.backdrop.appendChild(this.tooltipEl);

    this.opts.container.appendChild(this.backdrop);
    document.addEventListener('keydown', this.onKeyDown);
  }

  open(node: NoteNode, linkedNodes: NoteNode[]): void {
    if (this.closeTimer !== null) {
      window.clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }

    this.currentNode = node;
    this.linkedNodes = [...linkedNodes];
    this.openState = true;
    this.filterQuery = '';
    this.searchInputEl.value = '';
    this.card.dataset.stage = node.stage;

    this.stageDotEl.dataset.stage = node.stage;
    this.titleEl.textContent = node.title;
    this.card.setAttribute('aria-label', node.title);

    this.originalContent = node.content ?? node.excerpt ?? '';
    this.editorEl.value = this.originalContent;
    this.reigniteHint.hidden = node.stage !== 'blackhole' || !this.opts.onSaveContent;
    this.syncDirtyState();

    this.setRawEditMode(false);
    this.renderReader(this.originalContent);
    this.mainPaneEl.scrollTop = 0;

    this.backdrop.hidden = false;
    requestAnimationFrame(() => {
      this.backdrop.classList.add('is-open');
    });
  }

  close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.hideTooltip();
    this.destroyTreeWidgets();
    this.backdrop.classList.remove('is-open');

    this.closeTimer = window.setTimeout(() => {
      this.backdrop.hidden = true;
      this.closeTimer = null;
      this.setFullscreen(false);
    }, 180);

    this.opts.onClose();
  }

  isOpen(): boolean {
    return this.openState;
  }

  setFullscreen(fullscreen: boolean): void {
    this.fullscreen = fullscreen;
    this.card.classList.toggle('is-fullscreen', fullscreen);
    this.fullscreenBtn.textContent = fullscreen ? 'Exit fullscreen' : 'Fullscreen';
    this.fullscreenBtn.setAttribute('aria-pressed', fullscreen ? 'true' : 'false');
  }

  destroy(): void {
    this.hideTooltip();
    this.destroyTreeWidgets();
    if (this.closeTimer !== null) {
      window.clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
    document.removeEventListener('keydown', this.onKeyDown);
    this.backdrop.remove();
  }

  private setRawEditMode(raw: boolean): void {
    this.rawEditMode = raw;
    this.readerViewEl.hidden = raw;
    this.rawViewEl.hidden = !raw;
    this.modeToggleBtn.textContent = raw ? 'Reader' : 'Raw edit';
    this.modeToggleBtn.classList.toggle('is-active', raw);
    this.modeToggleBtn.setAttribute('aria-pressed', raw ? 'true' : 'false');
    if (!raw) {
      this.renderReader(this.editorEl.value);
    }
  }

  private syncDirtyState(): void {
    const dirty = this.editorEl.value !== this.originalContent;
    this.saveBtn.disabled = !dirty;
  }

  private handleSave(): void {
    if (!this.currentNode || !this.opts.onSaveContent) return;
    const nextContent = this.editorEl.value;
    this.originalContent = nextContent;
    this.syncDirtyState();
    this.opts.onSaveContent(this.currentNode.id, nextContent);
    if (!this.rawEditMode) {
      this.renderReader(nextContent);
    }
  }

  private destroyTreeWidgets(): void {
    for (const w of this.treeWidgets) w.destroy();
    this.treeWidgets = [];
  }

  private renderReader(rawMarkdown: string): void {
    this.destroyTreeWidgets();
    this.readerViewEl.replaceChildren();
    this.tocListEl.replaceChildren();
    this.navListEl.replaceChildren();
    this.linksListEl.replaceChildren();
    this.tocButtons = [];
    this.scrollTargets = [];
    this.headingCounter = 0;

    const node = this.currentNode;
    const title = node?.title ?? '';
    const parsed = parseObservatoryNote(rawMarkdown, title);
    this.parsedNote = parsed;

    // Header meta & stats
    const folder = node?.folder || 'Vault Root';
    const metaParts = [STAGE_LABELS[node?.stage ?? 'radiant'], formatAge(node?.ageDays ?? 0), folder];
    this.metaTextEl.textContent = metaParts.join(' · ');

    if (parsed.exchanges.length > 0) {
      const statsParts = [`${parsed.exchanges.length} turns`];
      if (parsed.meta.stepCount > 0) {
        statsParts.push(`${parsed.meta.stepCount} steps`);
      }
      this.statsEl.textContent = statsParts.join(' · ');
      this.searchInputEl.placeholder = 'Search dialogue';
    } else {
      const statsParts: string[] = [];
      if (parsed.sections.length > 0) statsParts.push(`${parsed.sections.length} sections`);
      if (parsed.wordCount > 0) statsParts.push(`${parsed.wordCount} words`);
      this.statsEl.textContent = statsParts.join(' · ');
      this.searchInputEl.placeholder = 'Filter note';
    }

    // Navigation block
    this.navSectionEl.hidden = parsed.navLinks.length === 0;
    const navTargetKeys = new Set<string>();
    for (const item of parsed.navLinks) {
      navTargetKeys.add(item.target.toLowerCase());
      const btn = el('button', 'obs-nav-item');
      btn.type = 'button';
      btn.append(createIcon(item.kind, 14), el('span', 'obs-nav-label', item.label));
      btn.addEventListener('click', () => this.openTarget(item.target, item.label));
      this.navListEl.appendChild(btn);
    }

    // Linked stars block (excluding items already surfaced in Navigation)
    const remainingLinks = this.linkedNodes
      .filter((n) => {
        const idLow = n.id.toLowerCase();
        const titleLow = n.title.toLowerCase();
        for (const k of navTargetKeys) {
          if (idLow === k || idLow === `${k}.md` || titleLow === k) return false;
        }
        return true;
      })
      .slice(0, MAX_LINKED_STARS);

    this.linksSectionEl.hidden = remainingLinks.length === 0;
    this.linksCountEl.textContent = String(remainingLinks.length);
    for (const linked of remainingLinks) {
      const btn = el('button', 'obs-link-item');
      btn.type = 'button';
      const dot = el('span', 'zen-stage-dot');
      dot.dataset.stage = linked.stage;
      btn.append(dot, el('span', 'obs-link-label', linked.title));
      btn.addEventListener('pointerenter', () => this.scheduleTooltip(btn, linked));
      btn.addEventListener('pointerleave', () => this.hideTooltip());
      btn.addEventListener('focus', () => this.scheduleTooltip(btn, linked));
      btn.addEventListener('blur', () => this.hideTooltip());
      btn.addEventListener('click', () => {
        this.hideTooltip();
        this.opts.onSelectLinkedNode?.(linked.id);
      });
      this.linksListEl.appendChild(btn);
    }

    // Empty state
    if (parsed.exchanges.length === 0 && !parsed.articleBody.trim()) {
      this.tocSectionEl.hidden = true;
      this.readerViewEl.appendChild(
        el('div', 'obs-empty-state', 'No content recorded in this note yet.')
      );
      return;
    }

    // Chat / Dialogue view
    if (parsed.exchanges.length > 0) {
      this.tocSectionEl.hidden = false;
      this.tocLabelEl.textContent = 'Prompts';
      this.tocCountEl.textContent = pad2(parsed.exchanges.length);

      if (parsed.preamble) {
        const preBox = el('div', 'obs-preamble-card');
        this.renderMarkdownInto(preBox, parsed.preamble);
        this.readerViewEl.appendChild(preBox);
      }

      const thread = el('div', 'obs-thread');
      parsed.exchanges.forEach((ex, i) => {
        const exEl = el('div', 'obs-exchange');
        exEl.dataset.exchangeIdx = String(i);
        exEl.dataset.search = ex.searchText;

        if (ex.userBody) {
          const userCard = el('div', 'obs-user-card');
          const head = el('div', 'obs-speaker-row');
          head.append(
            el('span', 'obs-turn-num', pad2(ex.index)),
            el('span', 'obs-speaker-sep', '·'),
            el('span', 'obs-speaker-name', 'You')
          );
          const body = el('div', 'obs-turn-body');
          this.renderMarkdownInto(body, ex.userBody);
          userCard.append(head, body);
          exEl.appendChild(userCard);
        }

        for (const reply of ex.assistantBodies) {
          const asst = el('section', 'obs-assistant-block');
          const head = el('div', 'obs-assistant-head');
          head.append(createIcon('spark', 13), el('span', 'obs-assistant-name', 'Antigravity'));
          const body = el('div', 'obs-turn-body');
          this.renderMarkdownInto(body, reply);
          asst.append(head, body);
          exEl.appendChild(asst);
        }

        thread.appendChild(exEl);
        this.scrollTargets.push(exEl);

        const tocBtn = el('button', 'obs-toc-item');
        tocBtn.type = 'button';
        tocBtn.dataset.search = ex.searchText;
        tocBtn.append(
          el('span', 'obs-toc-num', pad2(ex.index)),
          el('span', 'obs-toc-text', ex.promptLabel)
        );
        tocBtn.addEventListener('click', () => {
          this.setActiveToc(i);
          exEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        this.tocListEl.appendChild(tocBtn);
        this.tocButtons.push(tocBtn);
      });

      this.readerViewEl.appendChild(thread);
      this.setActiveToc(0);
      return;
    }

    // Regular note / Project Hub view
    const article = el('article', 'obs-article');
    this.renderMarkdownInto(article, parsed.articleBody, true);
    this.readerViewEl.appendChild(article);

    this.tocSectionEl.hidden = parsed.sections.length === 0;
    if (parsed.sections.length > 0) {
      this.tocLabelEl.textContent = 'Sections';
      this.tocCountEl.textContent = pad2(parsed.sections.length);
      parsed.sections.forEach((sec, i) => {
        const headingEl = article.querySelector<HTMLElement>(`#${sec.id}`);
        if (headingEl) this.scrollTargets.push(headingEl);
        const tocBtn = el('button', 'obs-toc-item');
        tocBtn.type = 'button';
        tocBtn.dataset.search = sec.label.toLowerCase();
        tocBtn.append(
          createIcon('section', 12),
          el('span', 'obs-toc-text', sec.label)
        );
        tocBtn.addEventListener('click', () => {
          this.setActiveToc(i);
          headingEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        this.tocListEl.appendChild(tocBtn);
        this.tocButtons.push(tocBtn);
      });
      this.setActiveToc(0);
    }
  }

  private setActiveToc(idx: number): void {
    if (idx < 0 || idx >= this.tocButtons.length) return;
    this.activeTocIdx = idx;
    this.tocButtons.forEach((btn, i) => {
      btn.classList.toggle('is-active', i === this.activeTocIdx);
    });
  }

  private applyFilter(): void {
    const q = this.filterQuery;
    if (!this.parsedNote) return;

    if (this.parsedNote.exchanges.length > 0) {
      let visibleCount = 0;
      this.scrollTargets.forEach((exEl, i) => {
        const hay = exEl.dataset.search || '';
        const match = !q || hay.includes(q);
        exEl.hidden = !match;
        const btn = this.tocButtons[i];
        if (btn) btn.hidden = !match;
        if (match) visibleCount += 1;
      });
      this.tocCountEl.textContent = pad2(visibleCount);
    } else {
      let visibleCount = 0;
      this.tocButtons.forEach((btn) => {
        const hay = btn.dataset.search || '';
        const match = !q || hay.includes(q);
        btn.hidden = !match;
        if (match) visibleCount += 1;
      });
      this.tocCountEl.textContent = pad2(visibleCount);
    }
  }

  private openTarget(target: string, label: string): void {
    const tLow = target.toLowerCase();
    const lLow = label.toLowerCase();
    const matched = this.linkedNodes.find(
      (n) =>
        n.id.toLowerCase() === tLow ||
        n.id.toLowerCase() === `${tLow}.md` ||
        n.title.toLowerCase() === tLow ||
        n.title.toLowerCase() === lLow
    );
    if (matched) {
      this.opts.onSelectLinkedNode?.(matched.id);
      return;
    }
    this.opts.onOpenInObsidian?.(target);
  }

  private renderMarkdownInto(
    container: HTMLElement,
    md: string,
    assignSectionIds = false
  ): void {
    const lines = md.replace(/\r\n/g, '\n').split('\n');
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Fenced code block (or live ProjectTreeWidget)
      if (line.trimStart().startsWith('```')) {
        const fenceIndent = line.indexOf('```');
        const lang = line.slice(fenceIndent + 3).trim();
        const codeLines: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trimStart().startsWith('```')) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        if (lang.toLowerCase() === 'project-tree') {
          const rootPath = parseProjectTreeBlock(codeLines.join('\n'));
          const host = el('div', 'obs-project-tree-host');
          container.appendChild(host);
          this.treeWidgets.push(new ProjectTreeWidget({ container: host, rootPath }));
          continue;
        }
        container.appendChild(this.createCodeCard(lang, codeLines.join('\n')));
        continue;
      }

      if (!line.trim()) {
        i++;
        continue;
      }

      // Horizontal rule
      if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
        container.appendChild(el('hr', 'obs-hr'));
        i++;
        continue;
      }

      // GFM Table
      if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
        const headerCells = splitTableRow(line);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        const wrap = el('div', 'obs-table-wrap');
        const table = el('table', 'obs-table');
        const thead = el('thead');
        const hr = el('tr');
        for (const cell of headerCells) {
          const th = el('th');
          this.renderInlineInto(th, cell);
          hr.appendChild(th);
        }
        thead.appendChild(hr);
        const tbody = el('tbody');
        for (const row of rows) {
          const tr = el('tr');
          for (let c = 0; c < headerCells.length; c++) {
            const td = el('td');
            this.renderInlineInto(td, row[c] ?? '');
            tr.appendChild(td);
          }
          tbody.appendChild(tr);
        }
        table.append(thead, tbody);
        wrap.appendChild(table);
        container.appendChild(wrap);
        continue;
      }

      // Blockquote
      if (/^\s*>\s?/.test(line)) {
        const qLines: string[] = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          qLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        const bq = el('blockquote', 'obs-quote');
        const calloutMatch = qLines[0]?.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);
        if (calloutMatch) {
          const title = calloutMatch[2].trim() || calloutMatch[1].charAt(0).toUpperCase() + calloutMatch[1].slice(1).toLowerCase();
          bq.appendChild(el('div', 'obs-quote-title', title));
          qLines.shift();
        }
        if (qLines.some((l) => l.trim())) {
          this.renderMarkdownInto(bq, qLines.join('\n'));
        }
        container.appendChild(bq);
        continue;
      }

      // Headings
      const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const tag = level <= 2 ? 'h3' : level === 3 ? 'h4' : 'h5';
        const h = el(tag, `obs-md-heading is-level-${level}`);
        if (assignSectionIds && (level === 2 || level === 3)) {
          this.headingCounter += 1;
          h.id = `obs-sec-${this.headingCounter}`;
        }
        this.renderInlineInto(h, headingMatch[2]);
        container.appendChild(h);
        i++;
        continue;
      }

      // Unordered list (supports nested indentation)
      if (/^\s*[-*]\s+/.test(line)) {
        const ul = el('ul', 'obs-md-list');
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          const indentMatch = lines[i].match(/^(\s*)[-*]\s+/);
          const depth = Math.min(8, Math.floor((indentMatch?.[1].length ?? 0) / 2));
          const li = el('li');
          if (depth > 0) {
            li.classList.add('is-nested');
            li.style.marginLeft = `${depth * 16}px`;
          }
          this.renderInlineInto(li, lines[i].replace(/^\s*[-*]\s+/, ''));
          ul.appendChild(li);
          i++;
        }
        container.appendChild(ul);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const ol = el('ol', 'obs-md-list');
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const li = el('li');
          this.renderInlineInto(li, lines[i].replace(/^\s*\d+\.\s+/, ''));
          ol.appendChild(li);
          i++;
        }
        container.appendChild(ol);
        continue;
      }

      // Paragraph
      const paraLines: string[] = [line];
      i++;
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !lines[i].trimStart().startsWith('```') &&
        !/^\s*>\s?/.test(lines[i]) &&
        !/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(lines[i]) &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !/^\s*[-*]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        paraLines.push(lines[i]);
        i++;
      }
      const p = el('p', 'obs-md-para');
      this.renderInlineInto(p, paraLines.join(' '));
      container.appendChild(p);
    }
  }

  private createCodeCard(lang: string, code: string): HTMLDivElement {
    const card = el('div', 'obs-code-card');
    const head = el('div', 'obs-code-head');
    head.appendChild(el('span', 'obs-code-lang', lang || 'text'));

    const copyBtn = el('button', 'obs-copy-btn');
    copyBtn.type = 'button';
    const copyIcon = createIcon('copy', 12);
    const copyLabel = el('span', undefined, 'Copy');
    copyBtn.append(copyIcon, copyLabel);
    copyBtn.addEventListener('click', () => {
      void navigator.clipboard?.writeText(code).catch(() => {});
      copyBtn.classList.add('is-copied');
      copyBtn.replaceChildren(createIcon('check', 12), el('span', undefined, 'Copied'));
      window.setTimeout(() => {
        copyBtn.classList.remove('is-copied');
        copyBtn.replaceChildren(createIcon('copy', 12), el('span', undefined, 'Copy'));
      }, 1400);
    });
    head.appendChild(copyBtn);

    const pre = el('pre');
    pre.appendChild(el('code', undefined, code));
    card.append(head, pre);
    return card;
  }

  private renderInlineInto(parent: HTMLElement, text: string): void {
    const tokenRegex =
      /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`|\[\[[^\]]+\]\]|\[(?:\\.|[^\]])+\]\((?:https?|file):\/\/[^)\s]+\))/g;
    let lastIndex = 0;

    for (const match of text.matchAll(tokenRegex)) {
      const idx = match.index ?? 0;
      if (idx > lastIndex) {
        parent.appendChild(document.createTextNode(text.slice(lastIndex, idx)));
      }

      const token = match[0];
      if (token.startsWith('**') && token.endsWith('**')) {
        parent.appendChild(el('strong', 'obs-md-bold', token.slice(2, -2)));
      } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
        parent.appendChild(el('span', 'obs-md-em', token.slice(1, -1)));
      } else if (token.startsWith('`') && token.endsWith('`')) {
        parent.appendChild(el('code', 'obs-inline-code', token.slice(1, -1)));
      } else if (token.startsWith('[[') && token.endsWith(']]')) {
        const inner = token.slice(2, -2);
        const pipeIdx = inner.indexOf('|');
        const target = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
        const label = (pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : inner).trim();
        const pill = el('button', 'obs-wikilink', label);
        pill.type = 'button';
        pill.addEventListener('click', () => this.openTarget(target, label));
        parent.appendChild(pill);
      } else if (token.startsWith('[')) {
        const linkMatch = token.match(/^\[((?:\\.|[^\]])+)\]\(((?:https?|file):\/\/[^)\s]+)\)$/);
        if (linkMatch) {
          const label = linkMatch[1].replace(/\\([\[\]])/g, '$1');
          const url = linkMatch[2];
          const a = el('a', 'obs-md-link', label);
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          if (url.startsWith('file://')) {
            a.addEventListener('click', (e) => {
              try {
                const req = (
                  globalThis as unknown as {
                    require?: (id: string) => unknown;
                  }
                ).require;
                const electron = req?.('electron') as
                  | { shell?: { openExternal?: (target: string) => unknown } }
                  | undefined;
                if (electron?.shell?.openExternal) {
                  e.preventDefault();
                  void electron.shell.openExternal(url);
                }
              } catch {
                // Fallback to default anchor navigation
              }
            });
          }
          parent.appendChild(a);
        } else {
          parent.appendChild(document.createTextNode(token));
        }
      }

      lastIndex = idx + token.length;
    }

    if (lastIndex < text.length) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
  }

  private scheduleTooltip(anchor: HTMLElement, linked: NoteNode): void {
    this.hideTooltip();
    this.tooltipTimer = window.setTimeout(() => {
      this.tooltipTimer = null;
      if (!this.openState || !anchor.isConnected) return;

      const head = el('div', 'obs-tooltip-head');
      const dot = el('span', 'zen-stage-dot');
      dot.dataset.stage = linked.stage;
      head.append(dot, el('span', 'obs-tooltip-title', linked.title));

      const meta = el(
        'div',
        'obs-tooltip-meta',
        `${STAGE_LABELS[linked.stage]} · ${formatAge(linked.ageDays)} · ${linked.folder || 'Vault Root'}`
      );
      this.tooltipEl.replaceChildren(head, meta);
      this.tooltipEl.hidden = false;

      const rect = anchor.getBoundingClientRect();
      const tipRect = this.tooltipEl.getBoundingClientRect();
      const margin = 12;
      const left = Math.min(
        window.innerWidth - tipRect.width - margin,
        Math.max(margin, rect.right + 10)
      );
      const top = Math.min(
        window.innerHeight - tipRect.height - margin,
        Math.max(margin, rect.top)
      );
      this.tooltipEl.style.left = `${Math.round(left)}px`;
      this.tooltipEl.style.top = `${Math.round(top)}px`;
      requestAnimationFrame(() => {
        if (!this.tooltipEl.hidden) this.tooltipEl.classList.add('is-visible');
      });
    }, TOOLTIP_DELAY_MS);
  }

  private hideTooltip(): void {
    if (this.tooltipTimer !== null) {
      window.clearTimeout(this.tooltipTimer);
      this.tooltipTimer = null;
    }
    this.tooltipEl.classList.remove('is-visible');
    this.tooltipEl.hidden = true;
  }
}
