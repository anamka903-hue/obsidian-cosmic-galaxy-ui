export interface ProjectTreeOptions {
  container: HTMLElement;
  rootPath: string;
  onNotice?: (msg: string) => void;
}

interface FsDirent {
  name: string;
  isDirectory(): boolean;
  isFile(): boolean;
  isSymbolicLink(): boolean;
}

interface FsModule {
  existsSync(p: string): boolean;
  statSync(p: string): { isDirectory(): boolean; isFile(): boolean; size: number };
  readdirSync(p: string, opts: { withFileTypes: true }): FsDirent[];
  readFileSync(p: string, enc: 'utf8'): string;
  writeFileSync(p: string, data: string, enc: 'utf8'): void;
}

interface PathModule {
  join(...parts: string[]): string;
  basename(p: string): string;
  extname(p: string): string;
}

interface ChildProcessModule {
  spawn(
    cmd: string,
    args: string[],
    opts: {
      detached?: boolean;
      stdio?: 'ignore';
      windowsHide?: boolean;
      windowsVerbatimArguments?: boolean;
    }
  ): { unref?: () => void };
}

interface ElectronModule {
  shell?: {
    openPath?: (target: string) => Promise<string> | unknown;
    showItemInFolder?: (target: string) => void;
  };
}

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  'env',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.next',
  '.nuxt',
  'dist',
  'build',
  'out',
  'target',
  'bin',
  'obj',
  '.idea',
  '.vscode',
  '.vs',
  '.gradle',
  '.cache',
  'coverage',
  '.turbo',
  '.svelte-kit',
  '.obsidian',
  'backup',
  '$recycle.bin',
  'system volume information',
]);

const IGNORED_FILES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);

const TEXT_EXTS = new Set([
  '.md',
  '.txt',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.css',
  '.scss',
  '.html',
  '.htm',
  '.xml',
  '.svg',
  '.py',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.java',
  '.kt',
  '.go',
  '.rs',
  '.php',
  '.rb',
  '.sql',
  '.sh',
  '.ps1',
  '.bat',
  '.cmd',
  '.yml',
  '.yaml',
  '.toml',
  '.ini',
  '.cfg',
  '.conf',
  '.env',
  '.csv',
  '.tex',
  '.bib',
  '.log',
  '.gitignore',
  '.editorconfig',
]);

const MAX_EDIT_BYTES = 512 * 1024;

export function parseProjectTreeBlock(source: string): string {
  const lines = source.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const m = trimmed.match(/^path\s*:\s*(.+)$/i);
    if (m) {
      let val = m[1].trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1).trim();
      }
      return val;
    }
  }
  return '';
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

function getNodeModule<T>(name: string): T | null {
  try {
    const req = (globalThis as unknown as { require?: (id: string) => unknown }).require;
    if (!req) return null;
    return req(name) as T;
  } catch {
    return null;
  }
}

export class ProjectTreeWidget {
  private readonly opts: ProjectTreeOptions;
  private readonly fsMod: FsModule | null;
  private readonly pathMod: PathModule | null;
  private readonly cpMod: ChildProcessModule | null;
  private readonly electronMod: ElectronModule | null;
  private readonly isWin: boolean;

  private readonly root: HTMLDivElement;
  private readonly treeBody: HTMLDivElement;
  private readonly editorWrap: HTMLDivElement;
  private readonly editorTitleEl: HTMLSpanElement;
  private readonly editorDirtyEl: HTMLSpanElement;
  private readonly editorTextarea: HTMLTextAreaElement;
  private readonly editorSaveBtn: HTMLButtonElement;
  private readonly editorOpenWithBtn: HTMLButtonElement;

  private activeMenu: HTMLDivElement | null = null;
  private activeMenuAnchor: HTMLElement | null = null;
  private editingPath = '';
  private editingOriginal = '';
  private folderNodes: Array<{ toggle: (open: boolean) => void }> = [];

  private readonly onDocPointerDown = (e: PointerEvent): void => {
    if (!this.activeMenu) return;
    const target = e.target as Node | null;
    if (
      target &&
      !this.activeMenu.contains(target) &&
      !(this.activeMenuAnchor && this.activeMenuAnchor.contains(target))
    ) {
      this.closeMenu();
    }
  };

  private readonly onDocKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.activeMenu) {
      this.closeMenu();
    }
  };

  constructor(options: ProjectTreeOptions) {
    this.opts = options;
    this.fsMod = getNodeModule<FsModule>('fs');
    this.pathMod = getNodeModule<PathModule>('path');
    this.cpMod = getNodeModule<ChildProcessModule>('child_process');
    this.electronMod = getNodeModule<ElectronModule>('electron');
    const proc = (globalThis as unknown as { process?: { platform?: string } }).process;
    this.isWin = proc ? proc.platform === 'win32' : true;

    this.root = el('div', 'project-tree');
    this.treeBody = el('div', 'pt-body');
    this.editorWrap = el('div', 'pt-editor-wrap');
    this.editorWrap.hidden = true;

    // Header
    const header = el('div', 'pt-header');
    const rootName = this.getBaseName(options.rootPath) || 'Project';
    const titleWrap = el('div', 'pt-title');
    titleWrap.append(el('span', 'pt-title-icon', '📂'), el('span', 'pt-title-text', rootName));

    const actions = el('div', 'pt-header-actions');
    const collapseBtn = el('button', 'pt-hdr-btn', 'Свернуть всё');
    collapseBtn.type = 'button';
    collapseBtn.addEventListener('click', () => {
      for (const f of this.folderNodes) f.toggle(false);
    });

    const openRootBtn = el('button', 'pt-hdr-btn', 'Открыть папку');
    openRootBtn.type = 'button';
    openRootBtn.addEventListener('click', () => this.openDefault(options.rootPath));

    const refreshBtn = el('button', 'pt-hdr-btn', 'Обновить');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => this.reloadTree());

    actions.append(collapseBtn, openRootBtn, refreshBtn);
    header.append(titleWrap, actions);

    // Inline Editor
    const editorHeader = el('div', 'pt-editor-header');
    const backBtn = el('button', 'pt-hdr-btn', '← Назад');
    backBtn.type = 'button';
    backBtn.addEventListener('click', () => this.closeEditor());

    const fileMeta = el('div', 'pt-editor-file');
    this.editorTitleEl = el('span', 'pt-editor-name');
    this.editorDirtyEl = el('span', 'pt-editor-dirty', '• изменено');
    this.editorDirtyEl.hidden = true;
    fileMeta.append(this.editorTitleEl, this.editorDirtyEl);

    const editorActions = el('div', 'pt-header-actions');
    this.editorOpenWithBtn = el('button', 'pt-hdr-btn', 'Открыть в…');
    this.editorOpenWithBtn.type = 'button';
    this.editorOpenWithBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.editingPath) this.openActionMenu(this.editorOpenWithBtn, this.editingPath, false);
    });

    this.editorSaveBtn = el('button', 'pt-hdr-btn is-primary', 'Сохранить');
    this.editorSaveBtn.type = 'button';
    this.editorSaveBtn.disabled = true;
    this.editorSaveBtn.addEventListener('click', () => this.saveEditorFile());

    editorActions.append(this.editorOpenWithBtn, this.editorSaveBtn);
    editorHeader.append(backBtn, fileMeta, editorActions);

    this.editorTextarea = el('textarea', 'pt-editor-textarea');
    this.editorTextarea.spellcheck = false;
    this.editorTextarea.addEventListener('input', () => this.syncEditorDirty());
    this.editorTextarea.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!this.editorSaveBtn.disabled) this.saveEditorFile();
      }
    });

    this.editorWrap.append(editorHeader, this.editorTextarea);
    this.root.append(header, this.treeBody, this.editorWrap);
    options.container.appendChild(this.root);

    document.addEventListener('pointerdown', this.onDocPointerDown);
    document.addEventListener('keydown', this.onDocKeyDown);

    this.reloadTree();
  }

  destroy(): void {
    this.closeMenu();
    document.removeEventListener('pointerdown', this.onDocPointerDown);
    document.removeEventListener('keydown', this.onDocKeyDown);
    this.root.remove();
  }

  private notify(msg: string): void {
    this.opts.onNotice?.(msg);
  }

  private getBaseName(p: string): string {
    if (this.pathMod) return this.pathMod.basename(p);
    const cleaned = p.replace(/[\\/]+$/, '');
    const parts = cleaned.split(/[\\/]/);
    return parts[parts.length - 1] || cleaned;
  }

  private isEditableFile(name: string): boolean {
    const ext = this.pathMod
      ? this.pathMod.extname(name).toLowerCase()
      : (() => {
          const i = name.lastIndexOf('.');
          return i >= 0 ? name.slice(i).toLowerCase() : '';
        })();
    if (TEXT_EXTS.has(ext)) return true;
    const lower = name.toLowerCase();
    return TEXT_EXTS.has(lower);
  }

  private reloadTree(): void {
    this.closeMenu();
    this.folderNodes = [];
    this.treeBody.replaceChildren();

    if (!this.fsMod || !this.pathMod) {
      this.treeBody.appendChild(
        el('div', 'pt-empty', 'Интерактивное дерево доступно в приложении Obsidian.')
      );
      return;
    }

    if (!this.opts.rootPath || !this.fsMod.existsSync(this.opts.rootPath)) {
      this.treeBody.appendChild(el('div', 'pt-empty', 'Папка проекта не найдена на диске.'));
      return;
    }

    const entries = this.readDirSorted(this.opts.rootPath);
    if (entries.length === 0) {
      this.treeBody.appendChild(el('div', 'pt-empty', 'Папка пуста.'));
      return;
    }

    this.renderEntriesInto(this.treeBody, this.opts.rootPath, entries, 0);
  }

  private readDirSorted(dir: string): FsDirent[] {
    if (!this.fsMod) return [];
    let raw: FsDirent[];
    try {
      raw = this.fsMod.readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }

    const dirs: FsDirent[] = [];
    const files: FsDirent[] = [];
    for (const ent of raw) {
      if (ent.isSymbolicLink()) continue;
      const lower = ent.name.toLowerCase();
      if (ent.isDirectory()) {
        if (IGNORED_DIRS.has(lower)) continue;
        dirs.push(ent);
      } else if (ent.isFile()) {
        if (IGNORED_FILES.has(lower)) continue;
        files.push(ent);
      }
    }

    const cmp = (a: FsDirent, b: FsDirent) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    dirs.sort(cmp);
    files.sort(cmp);
    return [...dirs, ...files];
  }

  private renderEntriesInto(
    parentEl: HTMLElement,
    dirPath: string,
    entries: FsDirent[],
    depth: number
  ): void {
    if (!this.pathMod) return;
    for (const ent of entries) {
      const fullPath = this.pathMod.join(dirPath, ent.name);
      if (ent.isDirectory()) {
        parentEl.appendChild(this.createFolderNode(fullPath, ent.name, depth));
      } else {
        parentEl.appendChild(this.createFileNode(fullPath, ent.name, depth));
      }
    }
  }

  private createFolderNode(fullPath: string, name: string, depth: number): HTMLDivElement {
    const node = el('div', 'pt-folder-node');
    const row = el('div', 'pt-row is-folder');
    row.style.paddingLeft = `${8 + depth * 16}px`;

    const mainBtn = el('button', 'pt-row-main');
    mainBtn.type = 'button';
    const chevron = el('span', 'pt-chevron', '▸');
    const icon = el('span', 'pt-icon', '📂');
    const label = el('span', 'pt-name', name);
    const countEl = el('span', 'pt-count');
    countEl.hidden = true;
    mainBtn.append(chevron, icon, label, countEl);

    const actions = el('div', 'pt-row-actions');
    const openBtn = el('button', 'pt-act-btn', '↗');
    openBtn.type = 'button';
    openBtn.title = 'Открыть папку';
    openBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openDefault(fullPath);
    });

    const moreBtn = el('button', 'pt-act-btn', '⋯');
    moreBtn.type = 'button';
    moreBtn.title = 'Открыть с помощью…';
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openActionMenu(moreBtn, fullPath, true);
    });
    actions.append(openBtn, moreBtn);

    row.append(mainBtn, actions);

    const childrenWrap = el('div', 'pt-children-wrap');
    const childrenInner = el('div', 'pt-children-inner');
    childrenWrap.appendChild(childrenInner);

    let loaded = false;
    let isOpen = false;

    const toggle = (next: boolean): void => {
      isOpen = next;
      if (isOpen && !loaded) {
        loaded = true;
        const items = this.readDirSorted(fullPath);
        countEl.textContent = String(items.length);
        countEl.hidden = false;
        if (items.length === 0) {
          const empty = el('div', 'pt-empty is-nested', 'Пусто');
          empty.style.paddingLeft = `${28 + (depth + 1) * 16}px`;
          childrenInner.appendChild(empty);
        } else {
          this.renderEntriesInto(childrenInner, fullPath, items, depth + 1);
        }
      }
      chevron.classList.toggle('is-open', isOpen);
      childrenWrap.classList.toggle('is-open', isOpen);
    };

    mainBtn.addEventListener('click', () => toggle(!isOpen));
    this.folderNodes.push({ toggle });

    node.append(row, childrenWrap);
    return node;
  }

  private createFileNode(fullPath: string, name: string, depth: number): HTMLDivElement {
    const editable = this.isEditableFile(name);
    const row = el('div', 'pt-row is-file');
    row.style.paddingLeft = `${8 + depth * 16}px`;

    const mainBtn = el('button', 'pt-row-main');
    mainBtn.type = 'button';
    const spacer = el('span', 'pt-chevron-spacer');
    const icon = el('span', 'pt-icon', '📄');
    const label = el('span', 'pt-name', name);
    mainBtn.append(spacer, icon, label);
    mainBtn.addEventListener('click', () => {
      if (editable) {
        this.openEditor(fullPath, name);
      } else {
        this.openDefault(fullPath);
      }
    });

    const actions = el('div', 'pt-row-actions');
    if (editable) {
      const editBtn = el('button', 'pt-act-btn', '✎');
      editBtn.type = 'button';
      editBtn.title = 'Редактировать';
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openEditor(fullPath, name);
      });
      actions.appendChild(editBtn);
    }

    const openBtn = el('button', 'pt-act-btn', '↗');
    openBtn.type = 'button';
    openBtn.title = 'Открыть по умолчанию';
    openBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openDefault(fullPath);
    });

    const moreBtn = el('button', 'pt-act-btn', '⋯');
    moreBtn.type = 'button';
    moreBtn.title = 'Выбрать приложение…';
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openActionMenu(moreBtn, fullPath, false);
    });

    actions.append(openBtn, moreBtn);
    row.append(mainBtn, actions);
    return row;
  }

  private openEditor(fullPath: string, name: string): void {
    if (!this.fsMod) return;
    try {
      const stat = this.fsMod.statSync(fullPath);
      if (stat.size > MAX_EDIT_BYTES) {
        this.notify('Файл слишком большой для встроенного редактора (>512 КБ)');
        this.openDefault(fullPath);
        return;
      }
      const content = this.fsMod.readFileSync(fullPath, 'utf8');
      this.editingPath = fullPath;
      this.editingOriginal = content;
      this.editorTitleEl.textContent = name;
      this.editorTextarea.value = content;
      this.syncEditorDirty();
      this.treeBody.hidden = true;
      this.editorWrap.hidden = false;
      this.editorTextarea.focus();
    } catch {
      this.notify('Не удалось прочитать файл');
    }
  }

  private closeEditor(): void {
    this.closeMenu();
    this.editingPath = '';
    this.editingOriginal = '';
    this.editorWrap.hidden = true;
    this.treeBody.hidden = false;
  }

  private syncEditorDirty(): void {
    const dirty = this.editorTextarea.value !== this.editingOriginal;
    this.editorDirtyEl.hidden = !dirty;
    this.editorSaveBtn.disabled = !dirty;
  }

  private saveEditorFile(): void {
    if (!this.fsMod || !this.editingPath) return;
    try {
      const next = this.editorTextarea.value;
      this.fsMod.writeFileSync(this.editingPath, next, 'utf8');
      this.editingOriginal = next;
      this.syncEditorDirty();
      this.notify('Файл сохранён');
    } catch {
      this.notify('Ошибка сохранения файла');
    }
  }

  private openDefault(fullPath: string): void {
    const openPath = this.electronMod?.shell?.openPath;
    if (openPath) {
      void openPath(fullPath);
    } else {
      this.notify('Открытие файлов доступно в приложении Obsidian');
    }
  }

  private showInExplorer(fullPath: string): void {
    const show = this.electronMod?.shell?.showItemInFolder;
    if (show) {
      show(fullPath);
    } else {
      this.openDefault(fullPath);
    }
  }

  private spawnDetached(cmd: string, args: string[], verbatim = false): void {
    if (!this.cpMod) {
      this.notify('Запуск внешних приложений недоступен');
      return;
    }
    try {
      const child = this.cpMod.spawn(cmd, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        windowsVerbatimArguments: verbatim,
      });
      child.unref?.();
    } catch {
      this.notify('Не удалось запустить приложение');
    }
  }

  private openActionMenu(anchor: HTMLElement, fullPath: string, isFolder: boolean): void {
    if (this.activeMenu && this.activeMenuAnchor === anchor) {
      this.closeMenu();
      return;
    }
    this.closeMenu();

    const menu = el('div', 'pt-menu');
    menu.setAttribute('role', 'menu');

    const addItem = (label: string, onClick: () => void): void => {
      const btn = el('button', 'pt-menu-item', label);
      btn.type = 'button';
      btn.setAttribute('role', 'menuitem');
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeMenu();
        onClick();
      });
      menu.appendChild(btn);
    };

    if (isFolder) {
      addItem('Открыть в Проводнике', () => this.openDefault(fullPath));
      addItem('Открыть в VS Code', () =>
        this.spawnDetached(this.isWin ? 'code.cmd' : 'code', [fullPath])
      );
    } else {
      const name = this.getBaseName(fullPath);
      if (this.isEditableFile(name)) {
        addItem('Редактировать здесь', () => this.openEditor(fullPath, name));
      }
      addItem('Открыть по умолчанию', () => this.openDefault(fullPath));
      if (this.isWin) {
        addItem('Выбрать приложение…', () =>
          this.spawnDetached('rundll32.exe', ['shell32.dll,OpenAs_RunDLL', fullPath], true)
        );
      }
      addItem('Показать в Проводнике', () => this.showInExplorer(fullPath));
      addItem('VS Code', () =>
        this.spawnDetached(this.isWin ? 'code.cmd' : 'code', [fullPath])
      );
      if (this.isWin) {
        addItem('Блокнот', () => this.spawnDetached('notepad.exe', [fullPath]));
      }
    }

    document.body.appendChild(menu);
    const rect = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth || 210;
    const mh = menu.offsetHeight || 180;
    const left = Math.max(8, Math.min(window.innerWidth - mw - 8, rect.right - mw));
    const top =
      rect.bottom + mh + 8 > window.innerHeight
        ? Math.max(8, rect.top - mh - 4)
        : Math.max(8, rect.bottom + 4);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    this.activeMenu = menu;
    this.activeMenuAnchor = anchor;
  }

  private closeMenu(): void {
    if (this.activeMenu) {
      this.activeMenu.remove();
      this.activeMenu = null;
      this.activeMenuAnchor = null;
    }
  }
}
