import type { LifecycleStage, NoteNode } from '../types';

export interface NoteOverlayOptions {
  container: HTMLElement;
  onClose: () => void;
  onSaveContent?: (nodeId: string, newContent: string) => void;
  onOpenInObsidian?: (nodeId: string) => void;
  onSelectLinkedNode?: (nodeId: string) => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

const STAGE_LABELS: Record<LifecycleStage, string> = {
  radiant: 'Radiant',
  warm: 'Warm',
  fading: 'Fading',
  blackhole: 'Black Hole',
};

interface DialogueTurn {
  role: 'user' | 'assistant';
  body: string;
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

function formatAge(ageDays: number): string {
  const d = Math.max(0, Math.round(ageDays));
  return d === 0 ? 'Today' : `${d}d`;
}

function stripFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trimStart();
}

function parseDialogue(md: string): {
  summary: string;
  turns: DialogueTurn[];
} {
  const turnRegex = /^###\s+(User|Antigravity)\s*$/gm;
  const matches = [...md.matchAll(turnRegex)];
  if (matches.length === 0) {
    return { summary: md, turns: [] };
  }

  const firstIdx = matches[0].index ?? 0;
  const summary = md.slice(0, firstIdx).trim();
  const turns: DialogueTurn[] = [];

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const start = (m.index ?? 0) + m[0].length;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? md.length) : md.length;
    const body = md.slice(start, end).trim();
    if (!body) continue;
    turns.push({
      role: m[1] === 'User' ? 'user' : 'assistant',
      body,
    });
  }

  return { summary, turns };
}

const ORB_TOOLTIP_DELAY_MS = 300;

export class NoteOverlay {
  private readonly opts: NoteOverlayOptions;
  private currentNode: NoteNode | null = null;
  private linkedNodes: NoteNode[] = [];
  private openState = false;
  private fullscreen = false;
  private rawEditMode = false;
  private originalContent = '';
  private closeTimer: number | null = null;
  private orbTooltipTimer: number | null = null;

  private readonly backdrop: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly orbTooltipEl: HTMLDivElement;
  private readonly stageBadge: HTMLSpanElement;
  private readonly folderLabel: HTMLSpanElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly modeToggleBtn: HTMLButtonElement;
  private readonly fullscreenBtn: HTMLButtonElement;
  private readonly openTabBtn: HTMLButtonElement | null;
  private readonly holoViewEl: HTMLDivElement;
  private readonly rawViewEl: HTMLDivElement;
  private readonly editorEl: HTMLTextAreaElement;
  private readonly reigniteHint: HTMLSpanElement;
  private readonly saveBtn: HTMLButtonElement;
  private readonly tagsRow: HTMLDivElement;
  private readonly linksSection: HTMLDivElement;
  private readonly linksStage: HTMLDivElement;

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.openState) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
    } else if (
      this.rawEditMode &&
      (e.metaKey || e.ctrlKey) &&
      e.key === 'Enter'
    ) {
      if (this.opts.onSaveContent && !this.saveBtn.disabled) {
        e.preventDefault();
        this.handleSave();
      }
    }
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

    // 4 Stark electric-cyan corner reticles
    for (const pos of ['tl', 'tr', 'bl', 'br']) {
      this.card.appendChild(el('span', `holo-reticle holo-reticle-${pos}`));
    }

    // Header
    const header = el('div', 'note-overlay-header');
    const metaRow = el('div', 'note-overlay-meta');
    const telemetryDot = el('span', 'holo-telemetry-dot');
    this.stageBadge = el('span', 'note-overlay-stage-badge');
    this.folderLabel = el('span', 'note-overlay-folder');
    metaRow.append(telemetryDot, this.stageBadge, this.folderLabel);

    const actions = el('div', 'note-overlay-actions');

    this.modeToggleBtn = el('button', 'note-overlay-btn holo-mode-btn', 'Raw Edit');
    this.modeToggleBtn.type = 'button';
    this.modeToggleBtn.title = 'Switch between Holo View and Raw Markdown Editor';
    this.modeToggleBtn.addEventListener('click', () => {
      this.setRawEditMode(!this.rawEditMode);
    });
    actions.appendChild(this.modeToggleBtn);

    this.fullscreenBtn = el('button', 'note-overlay-btn', 'Fullscreen');
    this.fullscreenBtn.type = 'button';
    this.fullscreenBtn.title = 'Toggle fullscreen';
    this.fullscreenBtn.addEventListener('click', () => {
      this.setFullscreen(!this.fullscreen);
    });
    actions.appendChild(this.fullscreenBtn);

    if (options.onOpenInObsidian) {
      this.openTabBtn = el('button', 'note-overlay-btn', 'Open in Tab');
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

    const closeBtn = el('button', 'note-overlay-btn note-overlay-close-btn');
    closeBtn.type = 'button';
    closeBtn.title = 'Close (Esc)';
    closeBtn.setAttribute('aria-label', 'Close overlay');
    closeBtn.append(
      el('span', undefined, 'Close'),
      el('kbd', 'rc-keycap', 'Esc')
    );
    closeBtn.addEventListener('click', () => this.close());
    actions.appendChild(closeBtn);

    const topBar = el('div', 'note-overlay-topbar');
    topBar.append(metaRow, actions);

    this.titleEl = el('h2', 'note-overlay-title');
    header.append(topBar, this.titleEl);
    this.card.appendChild(header);

    // Body
    const body = el('div', 'note-overlay-body');

    this.tagsRow = el('div', 'note-overlay-tags');
    body.appendChild(this.tagsRow);

    // Holographic rendered view (default)
    this.holoViewEl = el('div', 'holo-note-view');
    body.appendChild(this.holoViewEl);

    // Raw Markdown Editor view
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
      'Black Hole · Edit & save to reignite this star'
    );
    this.reigniteHint.hidden = true;

    this.saveBtn = el('button', 'rc-btn-primary note-overlay-save-btn', 'Save');
    this.saveBtn.type = 'button';
    this.saveBtn.hidden = !options.onSaveContent;
    this.saveBtn.disabled = true;
    this.saveBtn.addEventListener('click', () => this.handleSave());

    editorBar.append(this.reigniteHint, this.saveBtn);
    this.rawViewEl.appendChild(editorBar);
    body.appendChild(this.rawViewEl);

    // Floating Cyan Holographic Constellation Orb Array
    this.linksSection = el('div', 'note-overlay-links');
    this.linksSection.appendChild(
      el('div', 'note-overlay-section-label', 'Constellation Lattice')
    );
    this.linksStage = el('div', 'holo-constellation-stage');
    this.linksSection.appendChild(this.linksStage);
    body.appendChild(this.linksSection);

    this.card.appendChild(body);
    this.backdrop.appendChild(this.card);

    this.orbTooltipEl = el('div', 'holo-orb-tooltip');
    this.orbTooltipEl.setAttribute('role', 'tooltip');
    this.orbTooltipEl.hidden = true;
    this.backdrop.appendChild(this.orbTooltipEl);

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
    this.card.dataset.stage = node.stage;

    const dot = el('span', 'zen-stage-dot');
    dot.dataset.stage = node.stage;
    this.stageBadge.replaceChildren(
      dot,
      el('span', undefined, `${STAGE_LABELS[node.stage]} · ${formatAge(node.ageDays)}`)
    );

    this.folderLabel.textContent = node.folder || 'Vault Root';
    this.titleEl.textContent = node.title;
    this.card.setAttribute('aria-label', node.title);

    // Content
    this.originalContent = node.content ?? node.excerpt ?? '';
    this.editorEl.value = this.originalContent;
    this.reigniteHint.hidden = node.stage !== 'blackhole' || !this.opts.onSaveContent;
    this.syncDirtyState();

    // Default to Holo View on open
    this.setRawEditMode(false);
    this.renderHoloContent(this.originalContent);

    // Tags
    this.tagsRow.replaceChildren();
    this.tagsRow.hidden = node.tags.length === 0;
    for (const tag of node.tags) {
      const normalized = tag.startsWith('#') ? tag : `#${tag}`;
      this.tagsRow.appendChild(el('span', 'note-overlay-tag', normalized));
    }

    // Floating Cyan Holographic Constellation Orbs
    this.renderConstellationOrbs(linkedNodes);

    this.backdrop.hidden = false;
    requestAnimationFrame(() => {
      this.backdrop.classList.add('is-open');
    });
  }

  close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.hideOrbTooltip();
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
    this.fullscreenBtn.textContent = fullscreen ? 'Exit Fullscreen' : 'Fullscreen';
    this.fullscreenBtn.setAttribute('aria-pressed', fullscreen ? 'true' : 'false');
  }

  destroy(): void {
    this.hideOrbTooltip();
    if (this.closeTimer !== null) {
      window.clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
    document.removeEventListener('keydown', this.onKeyDown);
    this.backdrop.remove();
  }

  private setRawEditMode(raw: boolean): void {
    this.rawEditMode = raw;
    this.holoViewEl.hidden = raw;
    this.rawViewEl.hidden = !raw;
    this.modeToggleBtn.textContent = raw ? 'Holo View' : 'Raw Edit';
    this.modeToggleBtn.classList.toggle('is-active', raw);
    this.modeToggleBtn.setAttribute('aria-pressed', raw ? 'true' : 'false');
    if (!raw) {
      this.renderHoloContent(this.editorEl.value);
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
      this.renderHoloContent(nextContent);
    }
  }

  private renderHoloContent(rawMarkdown: string): void {
    this.holoViewEl.replaceChildren();
    const clean = stripFrontmatter(rawMarkdown);
    if (!clean.trim()) {
      this.holoViewEl.appendChild(
        el('div', 'holo-empty-state', 'No content recorded in this star.')
      );
      return;
    }

    const { summary, turns } = parseDialogue(clean);
    if (turns.length === 0) {
      const regular = el('div', 'holo-regular-note');
      this.renderMarkdownInto(regular, clean);
      this.holoViewEl.appendChild(regular);
      return;
    }

    if (summary) {
      const summaryBox = el('div', 'holo-summary-block');
      this.renderMarkdownInto(summaryBox, summary);
      this.holoViewEl.appendChild(summaryBox);
    }

    const thread = el('div', 'holo-dialogue-thread');
    for (const turn of turns) {
      const turnCard = el(
        'div',
        `holo-turn-card ${turn.role === 'user' ? 'is-user' : 'is-assistant'}`
      );
      const header = el('div', 'holo-turn-header');
      header.append(
        el('span', 'holo-turn-orb'),
        el(
          'span',
          'holo-turn-speaker',
          turn.role === 'user' ? 'ВЫ' : 'ANTIGRAVITY'
        )
      );
      const content = el('div', 'holo-turn-body');
      this.renderMarkdownInto(content, turn.body);
      turnCard.append(header, content);
      thread.appendChild(turnCard);
    }
    this.holoViewEl.appendChild(thread);
  }

  private renderMarkdownInto(container: HTMLElement, md: string): void {
    const lines = md.replace(/\r\n/g, '\n').split('\n');
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Fenced code block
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
        const pre = el('pre', 'holo-code-block');
        if (lang) pre.dataset.lang = lang;
        pre.appendChild(el('code', undefined, codeLines.join('\n')));
        container.appendChild(pre);
        continue;
      }

      if (!line.trim()) {
        i++;
        continue;
      }

      // Headings
      const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const tag = level <= 2 ? 'h3' : level === 3 ? 'h4' : 'h5';
        const h = el(tag, `holo-md-heading is-level-${level}`);
        this.renderInlineInto(h, headingMatch[2]);
        container.appendChild(h);
        i++;
        continue;
      }

      // Unordered list
      if (/^\s*[-*]\s+/.test(line)) {
        const ul = el('ul', 'holo-md-list');
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          const li = el('li');
          this.renderInlineInto(li, lines[i].replace(/^\s*[-*]\s+/, ''));
          ul.appendChild(li);
          i++;
        }
        container.appendChild(ul);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const ol = el('ol', 'holo-md-list');
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const li = el('li');
          this.renderInlineInto(li, lines[i].replace(/^\s*\d+\.\s+/, ''));
          ol.appendChild(li);
          i++;
        }
        container.appendChild(ol);
        continue;
      }

      // Paragraph (accumulate consecutive plain lines)
      const paraLines: string[] = [line];
      i++;
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !lines[i].trimStart().startsWith('```') &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !/^\s*[-*]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i])
      ) {
        paraLines.push(lines[i]);
        i++;
      }
      const p = el('p', 'holo-md-para');
      this.renderInlineInto(p, paraLines.join(' '));
      container.appendChild(p);
    }
  }

  private renderInlineInto(parent: HTMLElement, text: string): void {
    const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[\[[^\]]+\]\])/g;
    let lastIndex = 0;

    for (const match of text.matchAll(tokenRegex)) {
      const idx = match.index ?? 0;
      if (idx > lastIndex) {
        parent.appendChild(document.createTextNode(text.slice(lastIndex, idx)));
      }

      const token = match[0];
      if (token.startsWith('**') && token.endsWith('**')) {
        parent.appendChild(el('strong', 'holo-md-bold', token.slice(2, -2)));
      } else if (token.startsWith('`') && token.endsWith('`')) {
        parent.appendChild(el('code', 'holo-inline-code', token.slice(1, -1)));
      } else if (token.startsWith('[[') && token.endsWith(']]')) {
        const inner = token.slice(2, -2);
        const pipeIdx = inner.indexOf('|');
        const target = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
        const label = (pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : inner).trim();
        const pill = el('button', 'holo-wikilink-pill', label);
        pill.type = 'button';
        pill.addEventListener('click', () => {
          const matched = this.linkedNodes.find(
            (n) => n.id === target || n.title === target || n.title === label
          );
          if (matched) {
            this.opts.onSelectLinkedNode?.(matched.id);
          }
        });
        parent.appendChild(pill);
      }

      lastIndex = idx + token.length;
    }

    if (lastIndex < text.length) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
  }

  private renderConstellationOrbs(linkedNodes: NoteNode[]): void {
    this.linksStage.replaceChildren();
    this.linksSection.hidden = linkedNodes.length === 0;
    if (linkedNodes.length === 0) return;

    // Delicate glowing cyan SVG lattice lines behind orbs
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'holo-constellation-svg');
    svg.setAttribute('viewBox', '0 0 100 32');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');

    const count = linkedNodes.length;
    for (let i = 0; i < count - 1; i++) {
      const x1 = ((i + 0.5) / count) * 100;
      const x2 = ((i + 1.5) / count) * 100;
      const y1 = i % 2 === 0 ? 14 : 18;
      const y2 = (i + 1) % 2 === 0 ? 14 : 18;
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', x1.toFixed(1));
      line.setAttribute('y1', String(y1));
      line.setAttribute('x2', x2.toFixed(1));
      line.setAttribute('y2', String(y2));
      svg.appendChild(line);
    }
    this.linksStage.appendChild(svg);

    const orbRow = el('div', 'holo-constellation-orbs');
    linkedNodes.forEach((linked, idx) => {
      const orbBtn = el('button', 'holo-orb-node');
      orbBtn.type = 'button';
      orbBtn.dataset.stage = linked.stage;
      orbBtn.style.setProperty('--orb-delay', `${(idx * 0.35).toFixed(2)}s`);
      orbBtn.setAttribute(
        'aria-label',
        `${linked.title} (${STAGE_LABELS[linked.stage]})`
      );

      const sphere = el('span', 'holo-orb-sphere');
      sphere.append(el('span', 'holo-orb-ring'), el('span', 'holo-orb-core'));

      orbBtn.append(sphere, el('span', 'holo-orb-label', linked.title));
      orbBtn.addEventListener('pointerenter', () => {
        this.scheduleOrbTooltip(orbBtn, linked);
      });
      orbBtn.addEventListener('pointerleave', () => {
        this.hideOrbTooltip();
      });
      orbBtn.addEventListener('focus', () => {
        this.scheduleOrbTooltip(orbBtn, linked);
      });
      orbBtn.addEventListener('blur', () => {
        this.hideOrbTooltip();
      });
      orbBtn.addEventListener('click', () => {
        this.hideOrbTooltip();
        this.opts.onSelectLinkedNode?.(linked.id);
      });
      orbRow.appendChild(orbBtn);
    });

    this.linksStage.appendChild(orbRow);
  }

  private scheduleOrbTooltip(anchor: HTMLElement, linked: NoteNode): void {
    this.hideOrbTooltip();
    this.orbTooltipTimer = window.setTimeout(() => {
      this.orbTooltipTimer = null;
      if (!this.openState || !anchor.isConnected) return;

      this.orbTooltipEl.dataset.stage = linked.stage;
      const head = el('div', 'holo-orb-tooltip-head');
      const dot = el('span', 'zen-stage-dot');
      dot.dataset.stage = linked.stage;
      const title = el('span', 'holo-orb-tooltip-title', linked.title);
      head.append(dot, title);

      const meta = el(
        'div',
        'holo-orb-tooltip-meta',
        `${STAGE_LABELS[linked.stage]} · ${formatAge(linked.ageDays)} · ${linked.folder || 'Vault Root'}`
      );
      this.orbTooltipEl.replaceChildren(head, meta);
      this.orbTooltipEl.hidden = false;

      const anchorRect = anchor.getBoundingClientRect();
      const tipRect = this.orbTooltipEl.getBoundingClientRect();
      const margin = 12;
      const maxLeft = Math.max(margin, window.innerWidth - tipRect.width - margin);
      const left = Math.min(
        Math.max(margin, anchorRect.left + anchorRect.width / 2 - tipRect.width / 2),
        maxLeft
      );
      let top = anchorRect.top - tipRect.height - 10;
      if (top < margin) {
        top = Math.min(window.innerHeight - tipRect.height - margin, anchorRect.bottom + 10);
      }

      this.orbTooltipEl.style.left = `${Math.round(left)}px`;
      this.orbTooltipEl.style.top = `${Math.round(top)}px`;
      requestAnimationFrame(() => {
        if (!this.orbTooltipEl.hidden) {
          this.orbTooltipEl.classList.add('is-visible');
        }
      });
    }, ORB_TOOLTIP_DELAY_MS);
  }

  private hideOrbTooltip(): void {
    if (this.orbTooltipTimer !== null) {
      window.clearTimeout(this.orbTooltipTimer);
      this.orbTooltipTimer = null;
    }
    this.orbTooltipEl.classList.remove('is-visible');
    this.orbTooltipEl.hidden = true;
  }
}
