import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GENERAL_FOLDER, sanitizeName } from './markdown.mjs';

export function getPaths(overrides = {}) {
  const geminiHome =
    overrides.geminiHome || process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini');
  const antigravityDir = path.join(geminiHome, 'antigravity');
  const vaultDir =
    overrides.vaultDir ||
    process.env.OBSIDIAN_VAULT_DIR ||
    path.join(os.homedir(), 'Documents', 'Obsidian Vault');

  return {
    geminiHome,
    projectsDir: path.join(geminiHome, 'config', 'projects'),
    antigravityDir,
    dbPath: path.join(antigravityDir, 'conversation_summaries.db'),
    brainDir: path.join(antigravityDir, 'brain'),
    vaultDir,
  };
}

export function decodeFileUri(uri) {
  if (!uri || typeof uri !== 'string') return '';
  const trimmed = uri.trim();
  if (!trimmed) return '';
  try {
    if (trimmed.startsWith('file://')) {
      return fileURLToPath(trimmed);
    }
  } catch {
    // Fallback below
  }
  return decodeURIComponent(
    trimmed.replace(/^file:\/*/i, '').replace(/\//g, path.sep)
  );
}

export function extractFirstUri(workspaceUrisRaw) {
  if (!workspaceUrisRaw) return '';
  if (typeof workspaceUrisRaw === 'string') {
    const trimmed = workspaceUrisRaw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const arr = JSON.parse(trimmed);
        if (Array.isArray(arr)) {
          return arr.length > 0 ? String(arr[0] ?? '') : '';
        }
      } catch {
        // Fallback below
      }
    }
    return trimmed.split(',')[0].trim();
  }
  return '';
}

export function scanExistingChatsDir(chatsDir) {
  const byConvId = new Map();
  const userStems = new Set();
  if (!fs.existsSync(chatsDir)) {
    return { byConvId, userStems };
  }
  for (const entry of fs.readdirSync(chatsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const fullPath = path.join(chatsDir, entry.name);
    const stemLower = path.basename(entry.name, '.md').toLowerCase();
    try {
      const fd = fs.openSync(fullPath, 'r');
      let head = '';
      try {
        const buf = Buffer.alloc(320);
        const bytesRead = fs.readSync(fd, buf, 0, 320, 0);
        head = buf.toString('utf8', 0, bytesRead);
      } finally {
        fs.closeSync(fd);
      }
      if (/^---\r?\nag_sync:\s*true\b/.test(head)) {
        const m = head.match(/^conversation_id:\s*"([^"]+)"/m);
        if (m) byConvId.set(m[1], fullPath);
      } else {
        userStems.add(stemLower);
      }
    } catch {
      userStems.add(stemLower);
    }
  }
  return { byConvId, userStems };
}

export function isAgSyncFile(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(64);
    const bytesRead = fs.readSync(fd, buf, 0, 64, 0);
    const head = buf.toString('utf8', 0, bytesRead);
    return /^---\r?\nag_sync:\s*true\b/.test(head);
  } finally {
    fs.closeSync(fd);
  }
}

export function safeWriteAgFile(filePath, content, mtimeDate) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (fs.existsSync(filePath)) {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(64);
      const bytesRead = fs.readSync(fd, buf, 0, 64, 0);
      const head = buf.toString('utf8', 0, bytesRead);
      if (!/^---\r?\nag_sync:\s*true\b/.test(head)) {
        return { ok: false, changed: false };
      }
    } finally {
      fs.closeSync(fd);
    }
    try {
      const stat = fs.statSync(filePath);
      const existing = fs.readFileSync(filePath, 'utf8');
      if (existing === content && Math.abs(stat.mtimeMs - mtimeDate.getTime()) < 2000) {
        return { ok: true, changed: false };
      }
    } catch {
      // Proceed to write below
    }
  }
  fs.writeFileSync(filePath, content, 'utf8');
  fs.utimesSync(filePath, mtimeDate, mtimeDate);
  return { ok: true, changed: true };
}

export function withReadOnlyDb(fn, dbPath = getPaths().dbPath) {
  if (!fs.existsSync(dbPath)) return fn(null);
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { open: true, readOnly: true });
    return fn(db);
  } catch {
    try {
      db?.close();
    } catch {
      // Ignore close error
    }
    db = null;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-sync-'));
  const tmpDb = path.join(tmpDir, 'conversation_summaries.db');
  try {
    fs.copyFileSync(dbPath, tmpDb);
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${dbPath}${suffix}`;
      if (fs.existsSync(sidecar)) {
        fs.copyFileSync(sidecar, `${tmpDb}${suffix}`);
      }
    }
    db = new DatabaseSync(tmpDb, { open: true, readOnly: true });
    return fn(db);
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close error
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function loadProjects(projectsDir = getPaths().projectsDir) {
  const byId = new Map();
  const byWorkspace = new Map();
  const list = [];

  if (!fs.existsSync(projectsDir)) {
    return { byId, byWorkspace, list };
  }

  for (const entry of fs.readdirSync(projectsDir)) {
    if (!entry.endsWith('.json')) continue;
    const fullPath = path.join(projectsDir, entry);
    try {
      const stat = fs.statSync(fullPath);
      const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      const id = String(data.id || path.basename(entry, '.json'));
      const folderUri = data?.projectResources?.resources?.[0]?.folderUri ?? '';
      const decodedPath = decodeFileUri(folderUri);
      const rawName = data.name || (decodedPath ? path.basename(decodedPath) : id);
      const safeFolder = sanitizeName(rawName, id, 70);

      const proj = {
        id,
        name: rawName,
        safeFolder,
        workspacePath: decodedPath,
        mtimeMs: stat.mtimeMs,
      };
      byId.set(id, proj);
      if (decodedPath) {
        byWorkspace.set(path.resolve(decodedPath).toLowerCase(), proj);
      }
      list.push(proj);
    } catch {
      // Ignore malformed project json
    }
  }
  return { byId, byWorkspace, list };
}

export function resolveTargetFolder(row, projects, generalFolder = GENERAL_FOLDER) {
  const projMatch = row.project_id ? projects.byId.get(String(row.project_id)) : null;
  if (projMatch) {
    return projMatch.safeFolder;
  }
  const firstUri = extractFirstUri(row.workspace_uris);
  const decodedWs = decodeFileUri(firstUri);
  if (decodedWs) {
    const wsMatch = projects.byWorkspace.get(path.resolve(decodedWs).toLowerCase());
    if (wsMatch) {
      return wsMatch.safeFolder;
    }
    return sanitizeName(path.basename(decodedWs), generalFolder, 70);
  }
  return generalFolder;
}
