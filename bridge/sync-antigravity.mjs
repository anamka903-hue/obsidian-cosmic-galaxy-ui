import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const GEMINI_HOME = path.join(os.homedir(), '.gemini');
const PROJECTS_DIR = path.join(GEMINI_HOME, 'config', 'projects');
const ANTIGRAVITY_DIR = path.join(GEMINI_HOME, 'antigravity');
const DB_PATH = path.join(ANTIGRAVITY_DIR, 'conversation_summaries.db');
const BRAIN_DIR = path.join(ANTIGRAVITY_DIR, 'brain');
const VAULT_DIR = process.env.OBSIDIAN_VAULT_DIR || path.join(os.homedir(), 'Documents', 'Obsidian Vault');
const GENERAL_FOLDER = 'Antigravity — General';
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const TITLES_PATH = path.join(SCRIPT_DIR, 'chat-titles.json');

const MS_PER_DAY = 86_400_000;
const BLACK_HOLE_DAYS = 30;

function loadCustomTitles() {
  if (!fs.existsSync(TITLES_PATH)) return {};
  try {
    const data = JSON.parse(fs.readFileSync(TITLES_PATH, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function saveCustomTitles(titles) {
  fs.mkdirSync(path.dirname(TITLES_PATH), { recursive: true });
  fs.writeFileSync(TITLES_PATH, JSON.stringify(titles, null, 2) + '\n', 'utf8');
}

function applyCliSetTitle(customTitles) {
  const args = process.argv.slice(2);
  const idx = args.indexOf('--set-title');
  if (idx === -1) return '';
  const convId = String(args[idx + 1] ?? '').trim();
  const titleParts = args.slice(idx + 2).join(' ').trim();
  if (convId && titleParts) {
    customTitles[convId] = titleParts;
    saveCustomTitles(customTitles);
    return convId;
  }
  return '';
}

function isGenericTitle(raw) {
  const t = String(raw ?? '').trim();
  if (!t) return true;
  if (/^untitled(\s+chat)?$/i.test(t)) return true;
  if (/^new\s+(chat|conversation)$/i.test(t)) return true;
  if (/^(привет|приветик|хай|ку|здравствуй|здравствуйте|hi|hello|hey|test|тест|ок|ok)[!.,?\s]*$/i.test(t)) {
    return true;
  }
  return false;
}

function deriveTitleFromText(raw, maxLen = 58) {
  let s = String(raw ?? '')
    .replace(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/g, '$1')
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, ' ')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, ' ')
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\/(goal|swarm|ponytail|compact|schedule|browser|plan|grill-me|teamwork|learn|boost)\b/gi, ' ')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/[*_`~>|]+/g, ' ')
    .replace(/^\s*[-+•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || isGenericTitle(s)) return '';

  const clause = s.split(/(?:[.!?;\n]\s+|\n)/)[0].trim();
  const candidate = clause.length >= 6 ? clause : s;
  let clipped = candidate;
  if (clipped.length > maxLen) {
    const cut = clipped.slice(0, maxLen);
    const lastSpace = cut.lastIndexOf(' ');
    clipped = (lastSpace > 18 ? cut.slice(0, lastSpace) : cut).trim();
  }
  clipped = clipped.replace(/[,:;—–-]+$/g, '').trim();
  if (!clipped || isGenericTitle(clipped)) return '';
  return clipped.charAt(0).toUpperCase() + clipped.slice(1);
}

function resolveChatTitle(convId, rowTitle, rowPreview, turns, ftsRows, customTitles, folder, dateStr) {
  const custom = customTitles[convId];
  if (typeof custom === 'string' && custom.trim()) {
    return custom.trim();
  }
  if (!isGenericTitle(rowTitle)) {
    return String(rowTitle).trim();
  }
  for (const t of turns) {
    if (t.speaker === 'User') {
      const derived = deriveTitleFromText(t.text);
      if (derived) return derived;
    }
  }
  for (const t of turns) {
    if (t.speaker === 'Antigravity') {
      const derived = deriveTitleFromText(t.text);
      if (derived) return derived;
    }
  }
  const fromPreview = deriveTitleFromText(rowPreview);
  if (fromPreview) return fromPreview;

  if (Array.isArray(ftsRows)) {
    for (const chunk of ftsRows) {
      if (!isGenericTitle(chunk.title)) return String(chunk.title).trim();
      const fromUser = deriveTitleFromText(chunk.user_body);
      if (fromUser) return fromUser;
      const fromAgent = deriveTitleFromText(chunk.agent_body);
      if (fromAgent) return fromAgent;
    }
  }
  return `Диалог — ${folder} (${dateStr})`;
}

function scanExistingChatsDir(chatsDir) {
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

function isAgSyncFile(filePath) {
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

function sanitizeName(raw, fallback = 'Untitled', maxLen = 70) {
  const cleaned = String(raw ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '—')
    .replace(/\.+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const sliced = cleaned.slice(0, maxLen).replace(/\.+$/g, '').trim();
  return sliced || fallback;
}

function decodeFileUri(uri) {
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
    trimmed.replace(/^file:\/\/\/?/i, '').replace(/\//g, path.sep)
  );
}

function parseTimestampMs(val, fallbackMs = Date.now()) {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val < 1e12 ? val * 1000 : val;
  }
  if (typeof val === 'string' && val.trim()) {
    const num = Number(val);
    if (Number.isFinite(num)) {
      return num < 1e12 ? num * 1000 : num;
    }
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallbackMs;
}

function formatDateYmd(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function classifyStage(mtimeMs, nowMs) {
  const ageDays = Math.max(0, (nowMs - mtimeMs) / MS_PER_DAY);
  if (ageDays >= BLACK_HOLE_DAYS) return 'blackhole';
  if (ageDays < 3) return 'radiant';
  if (ageDays < 12) return 'warm';
  return 'fading';
}

function safeWriteAgFile(filePath, content, mtimeDate) {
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

function withReadOnlyDb(fn) {
  if (!fs.existsSync(DB_PATH)) return fn(null);
  let db = null;
  try {
    db = new DatabaseSync(DB_PATH, { open: true, readOnly: true });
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
    fs.copyFileSync(DB_PATH, tmpDb);
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${DB_PATH}${suffix}`;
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

function resolveTargetFolder(row, projects) {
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
    return sanitizeName(path.basename(decodedWs), GENERAL_FOLDER, 70);
  }
  return GENERAL_FOLDER;
}

function buildProjectHubContent(folder, workspacePath, chatItems) {
  const hubLines = [
    '---',
    'ag_sync: true',
    `project: "${folder.replace(/"/g, '\\"')}"`,
    `chat_count: ${chatItems.length}`,
    'tags:',
    '  - antigravity',
    '  - project-hub',
    '---',
    '',
    `# Antigravity — ${folder}`,
    '',
    `- **Master Ark:** [[${GENERAL_FOLDER}/Ковчег — Antigravity|Ковчег — Antigravity]]`,
    `- **Total Chats:** ${chatItems.length}`,
  ];

  const validWs =
    folder !== GENERAL_FOLDER && workspacePath && fs.existsSync(workspacePath)
      ? workspacePath
      : '';
  if (validWs) {
    hubLines.push('', '## Project Structure', '', '```project-tree', `path: ${validWs}`, '```');
  }

  hubLines.push('', '## Project Chats', '');

  if (chatItems.length === 0) {
    hubLines.push('_No root conversations recorded yet._');
  } else {
    for (let i = chatItems.length - 1; i >= 0; i--) {
      const chat = chatItems[i];
      hubLines.push(`- [[${chat.relPath}|${chat.title}]]`);
    }
  }

  return hubLines.join('\n');
}

function loadProjects() {
  const byId = new Map();
  const byWorkspace = new Map();
  const list = [];

  if (!fs.existsSync(PROJECTS_DIR)) {
    return { byId, byWorkspace, list };
  }

  for (const entry of fs.readdirSync(PROJECTS_DIR)) {
    if (!entry.endsWith('.json')) continue;
    const fullPath = path.join(PROJECTS_DIR, entry);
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

function extractFirstUri(workspaceUrisRaw) {
  if (!workspaceUrisRaw) return '';
  if (typeof workspaceUrisRaw === 'string') {
    const trimmed = workspaceUrisRaw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const arr = JSON.parse(trimmed);
        if (Array.isArray(arr) && arr.length > 0) return String(arr[0] ?? '');
      } catch {
        // Fallback below
      }
    }
    return trimmed.split(',')[0].trim();
  }
  return '';
}

const MAX_TURNS = 100;
const MAX_CHARS_PER_TURN = 3500;
const MAX_TOTAL_CHARS = 96000;

function cleanUserText(raw) {
  let text = String(raw ?? '');
  const reqMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
  if (reqMatch) {
    text = reqMatch[1];
  } else if (text.includes('<SYSTEM_MESSAGE>')) {
    return '';
  }
  return text
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, '')
    .trim();
}

function cleanAssistantText(raw) {
  return String(raw ?? '')
    .replace(/<!--\s*GOAL_COMPLETE\s*-->/g, '')
    .replace(/<!--\s*GOAL_CANCELLED\s*-->/g, '')
    .replace(/\[Open the Swarm UI\]\(sidecar:\/\/[^)]+\)/g, '')
    .trim();
}

function clipTurnText(rawText) {
  const text = rawText.trim();
  if (!text) return '';
  if (text.length > MAX_CHARS_PER_TURN) {
    return `${text.slice(0, MAX_CHARS_PER_TURN - 3)}...`;
  }
  return text;
}

function trimTurnsTail(allTurns) {
  const kept = [];
  let totalChars = 0;
  for (let i = allTurns.length - 1; i >= 0; i--) {
    if (kept.length >= MAX_TURNS || totalChars >= MAX_TOTAL_CHARS) break;
    const t = allTurns[i];
    let text = t.text;
    if (totalChars + text.length > MAX_TOTAL_CHARS) {
      const remaining = Math.max(0, MAX_TOTAL_CHARS - totalChars);
      if (remaining < 40) break;
      text = `${text.slice(0, remaining)}...`;
    }
    kept.push({ speaker: t.speaker, text });
    totalChars += text.length;
  }
  kept.reverse();
  return kept;
}

function extractTranscriptDigest(conversationId, ftsRows, transcriptPathOverride = '') {
  const logsDir = path.join(BRAIN_DIR, conversationId, '.system_generated', 'logs');
  const fullPath = path.join(logsDir, 'transcript_full.jsonl');
  const compactPath = path.join(logsDir, 'transcript.jsonl');
  let transcriptPath = '';
  if (fs.existsSync(fullPath)) {
    transcriptPath = fullPath;
  } else if (transcriptPathOverride && fs.existsSync(transcriptPathOverride)) {
    transcriptPath = transcriptPathOverride;
  } else if (fs.existsSync(compactPath)) {
    transcriptPath = compactPath;
  }

  const allTurns = [];

  if (transcriptPath && fs.existsSync(transcriptPath)) {
    const raw = fs.readFileSync(transcriptPath, 'utf8');
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;

      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }

      const source = String(entry.source ?? '').toUpperCase();
      const kind = String(entry.type ?? entry.role ?? '').toUpperCase();
      const rawContent = typeof entry.content === 'string'
        ? entry.content
        : typeof entry.text === 'string'
          ? entry.text
          : '';
      if (!rawContent.trim()) continue;

      const isUser =
        kind === 'USER_INPUT' ||
        kind === 'USER_EXPLICIT' ||
        kind === 'USER' ||
        source === 'USER_EXPLICIT';
      const isAssistant =
        kind === 'PLANNER_RESPONSE' ||
        kind === 'ASSISTANT' ||
        (source === 'MODEL' && kind !== 'GENERIC');

      if (isUser) {
        const cleaned = clipTurnText(cleanUserText(rawContent));
        if (cleaned) allTurns.push({ speaker: 'User', text: cleaned });
      } else if (isAssistant) {
        const cleaned = clipTurnText(cleanAssistantText(rawContent));
        if (cleaned) allTurns.push({ speaker: 'Antigravity', text: cleaned });
      }
    }
  }

  if (allTurns.length === 0 && Array.isArray(ftsRows) && ftsRows.length > 0) {
    for (const chunk of ftsRows) {
      if (typeof chunk.user_body === 'string' && chunk.user_body.trim()) {
        const cleaned = clipTurnText(cleanUserText(chunk.user_body));
        if (cleaned) allTurns.push({ speaker: 'User', text: cleaned });
      }
      if (typeof chunk.agent_body === 'string' && chunk.agent_body.trim()) {
        const cleaned = clipTurnText(cleanAssistantText(chunk.agent_body));
        if (cleaned) allTurns.push({ speaker: 'Antigravity', text: cleaned });
      }
    }
  }

  const turns = trimTurnsTail(allTurns);

  const artifacts = [];
  const convBrainDir = path.join(BRAIN_DIR, conversationId);
  if (fs.existsSync(convBrainDir)) {
    for (const item of fs.readdirSync(convBrainDir, { withFileTypes: true })) {
      if (item.isFile() && item.name.endsWith('.md')) {
        artifacts.push(item.name);
      }
    }
  }

  return { turns, artifacts };
}

function buildChatNoteContent(chat, folder, hubRelPath, prevChat, nextChat) {
  const { turns, artifacts } = chat;
  const lines = [
    '---',
    'ag_sync: true',
    `conversation_id: "${chat.id}"`,
    `project: "${folder.replace(/"/g, '\\"')}"`,
    `date: "${chat.dateStr}"`,
    `step_count: ${chat.stepCount}`,
    'tags:',
    '  - antigravity',
    '  - chat',
    '---',
    '',
    `# ${chat.title}`,
    '',
    `- **Project Hub:** [[${hubRelPath}|Antigravity — ${folder}]]`,
    `- **Master Ark:** [[${GENERAL_FOLDER}/Ковчег — Antigravity|Ковчег — Antigravity]]`,
  ];

  if (prevChat) {
    lines.push(`- **Previous Chat:** [[${prevChat.relPath}|${prevChat.title}]]`);
  }
  if (nextChat) {
    lines.push(`- **Next Chat:** [[${nextChat.relPath}|${nextChat.title}]]`);
  }

  if (chat.preview.trim()) {
    lines.push('', '## Summary', '', chat.preview.trim());
  }

  if (artifacts.length > 0) {
    lines.push('', '## Artifacts', '');
    for (const art of artifacts) {
      lines.push(`- \`${art}\``);
    }
  }

  if (turns.length > 0) {
    lines.push('', '## Transcript Digest', '');
    for (const turn of turns) {
      lines.push(`### ${turn.speaker}`, '', turn.text, '');
    }
  }

  return lines.join('\n');
}

function resolveLatestConversationId() {
  return withReadOnlyDb((db) => {
    if (!db) return '';
    const row = db
      .prepare(
        `SELECT conversation_id
         FROM conversation_summaries
         WHERE nesting_depth = 0 AND (parent_conversation_id = '' OR parent_conversation_id IS NULL)
         ORDER BY last_modified_time DESC
         LIMIT 1`
      )
      .get();
    return row ? String(row.conversation_id ?? '') : '';
  });
}

function buildHubAndArkSingle(folder, projects, allRootRows, customTitles, nowMs) {
  const chatsDir = path.join(VAULT_DIR, folder, 'Chats');
  const { byConvId, userStems } = scanExistingChatsDir(chatsDir);
  const usedStems = new Set(userStems);

  const bucketRows = [];
  for (const r of allRootRows) {
    if (resolveTargetFolder(r, projects) === folder) {
      bucketRows.push(r);
    }
  }

  const items = bucketRows.map((r) => {
    const cid = String(r.conversation_id ?? '');
    const mtimeMs = parseTimestampMs(r.last_modified_time ?? r.last_user_input_time, nowMs);
    const dateStr = formatDateYmd(mtimeMs);
    const oldPath = byConvId.get(cid);
    const title =
      (typeof customTitles[cid] === 'string' && customTitles[cid].trim()) ||
      (!isGenericTitle(r.title) && String(r.title).trim()) ||
      (oldPath ? path.basename(oldPath, '.md') : '') ||
      deriveTitleFromText(r.preview) ||
      `Диалог — ${folder} (${dateStr})`;
    const baseStem = sanitizeName(title, `Диалог — ${folder}`, 64);
    let stem = oldPath ? path.basename(oldPath, '.md') : baseStem;
    if (usedStems.has(stem.toLowerCase())) {
      stem = `${baseStem} (${dateStr})`;
    }
    if (usedStems.has(stem.toLowerCase())) {
      stem = `${baseStem} (${cid.slice(0, 8)})`;
    }
    usedStems.add(stem.toLowerCase());
    return {
      id: cid,
      title,
      mtimeMs,
      relPath: `${folder}/Chats/${stem}`,
    };
  });

  const latestMtimeMs = items.length > 0 ? Math.max(...items.map((x) => x.mtimeMs)) : nowMs;
  const hubFilePath = path.join(VAULT_DIR, folder, `Antigravity — ${folder}.md`);
  let workspacePath = '';
  if (folder !== GENERAL_FOLDER) {
    const proj = projects.list.find((p) => p.safeFolder === folder && p.workspacePath);
    if (proj && fs.existsSync(proj.workspacePath)) {
      workspacePath = proj.workspacePath;
    } else {
      for (const r of bucketRows) {
        const decodedWs = decodeFileUri(extractFirstUri(r.workspace_uris));
        if (decodedWs && fs.existsSync(decodedWs)) {
          workspacePath = decodedWs;
          break;
        }
      }
    }
  }
  const hubContent = buildProjectHubContent(folder, workspacePath, items);
  const hubRes = safeWriteAgFile(hubFilePath, hubContent, new Date(latestMtimeMs));
  return hubRes.changed;
}

function buildArkIndex(projects, allRootRows, nowMs) {
  const counts = new Map();
  for (const proj of projects.list) {
    if (!counts.has(proj.safeFolder)) counts.set(proj.safeFolder, 0);
  }
  if (!counts.has(GENERAL_FOLDER)) counts.set(GENERAL_FOLDER, 0);
  for (const r of allRootRows) {
    const f = resolveTargetFolder(r, projects);
    counts.set(f, (counts.get(f) || 0) + 1);
  }
  const arkLines = [
    '---',
    'ag_sync: true',
    'tags:',
    '  - antigravity',
    '  - ark',
    '---',
    '',
    '# Ковчег — Antigravity',
    '',
    `Master index across **${counts.size}** project universes and **${allRootRows.length}** root conversations.`,
    '',
    '## Project Universes',
    '',
  ];
  for (const [folder, count] of [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    arkLines.push(`- [[${folder}/Antigravity — ${folder}|${folder}]] (${count} chats)`);
  }
  const arkPath = path.join(VAULT_DIR, GENERAL_FOLDER, 'Ковчег — Antigravity.md');
  safeWriteAgFile(arkPath, arkLines.join('\n'), new Date(nowMs));
}

function syncSingleConversation(convId, opts = {}) {
  const t0 = performance.now();
  const nowMs = opts.nowMs ?? Date.now();
  const customTitles = opts.customTitles ?? loadCustomTitles();
  const projects = loadProjects();

  const dbData = withReadOnlyDb((db) => {
    if (!db) return { row: null, ftsRows: [], neighborRows: [] };
    const row =
      db
        .prepare(
          `SELECT conversation_id, title, preview, step_count, last_modified_time, last_user_input_time, workspace_uris, project_id, nesting_depth, parent_conversation_id
           FROM conversation_summaries
           WHERE conversation_id = ?`
        )
        .get(convId) || null;
    if (
      row &&
      (Number(row.nesting_depth ?? 0) > 0 || String(row.parent_conversation_id ?? '').trim() !== '')
    ) {
      return { row, ftsRows: [], neighborRows: [], isSubagent: true };
    }
    let ftsRows = [];
    try {
      ftsRows = db
        .prepare(
          `SELECT conversation_id, title, user_body, agent_body
           FROM conversations_fts
           WHERE conversation_id = ?
           ORDER BY chunk_index ASC`
        )
        .all(convId);
    } catch {
      ftsRows = [];
    }
    const neighborRows = db
      .prepare(
        `SELECT conversation_id, title, preview, last_modified_time, last_user_input_time, workspace_uris, project_id
         FROM conversation_summaries
         WHERE nesting_depth = 0 AND (parent_conversation_id = '' OR parent_conversation_id IS NULL)
         ORDER BY last_modified_time ASC`
      )
      .all();
    return { row, ftsRows, neighborRows, isSubagent: false };
  });

  if (dbData.isSubagent) {
    return {
      ok: true,
      mode: 'single',
      conversationId: convId,
      folder: '',
      skipped: true,
      reason: 'subagent',
      updated: false,
      hubUpdated: false,
      elapsedMs: Math.round(performance.now() - t0),
    };
  }

  let row = dbData.row;
  const { turns, artifacts } = extractTranscriptDigest(
    convId,
    dbData.ftsRows,
    opts.transcriptPath || ''
  );

  if (!row) {
    if (turns.length === 0) {
      return {
        ok: true,
        mode: 'single',
        conversationId: convId,
        folder: '',
        skipped: true,
        reason: 'empty',
        updated: false,
        hubUpdated: false,
        elapsedMs: Math.round(performance.now() - t0),
      };
    }
    row = {
      conversation_id: convId,
      title: '',
      preview: '',
      step_count: turns.length,
      last_modified_time: nowMs,
      last_user_input_time: nowMs,
      workspace_uris: JSON.stringify(Array.isArray(opts.workspacePaths) ? opts.workspacePaths : []),
      project_id: '',
      nesting_depth: 0,
      parent_conversation_id: '',
    };
  }

  const folder = resolveTargetFolder(row, projects);
  const hubRelPath = `${folder}/Antigravity — ${folder}`;
  const hubFilePath = path.join(VAULT_DIR, folder, `Antigravity — ${folder}.md`);
  const arkPath = path.join(VAULT_DIR, GENERAL_FOLDER, 'Ковчег — Antigravity.md');
  const chatsDir = path.join(VAULT_DIR, folder, 'Chats');
  const { byConvId, userStems } = scanExistingChatsDir(chatsDir);
  const oldPath = byConvId.get(convId);

  const mtimeMs = parseTimestampMs(row.last_modified_time ?? row.last_user_input_time, nowMs);
  const dateStr = formatDateYmd(mtimeMs);
  const id8 = convId.slice(0, 8);
  const title = resolveChatTitle(
    convId,
    String(row.title || ''),
    String(row.preview || ''),
    turns,
    dbData.ftsRows,
    customTitles,
    folder,
    dateStr
  );

  const otherStems = new Set(userStems);
  for (const [cid, p] of byConvId.entries()) {
    if (cid !== convId) {
      otherStems.add(path.basename(p, '.md').toLowerCase());
    }
  }
  const baseStem = sanitizeName(title, `Диалог — ${folder}`, 64);
  let noteStem = baseStem;
  if (otherStems.has(noteStem.toLowerCase())) {
    noteStem = `${baseStem} (${dateStr})`;
  }
  if (otherStems.has(noteStem.toLowerCase())) {
    noteStem = `${baseStem} (${id8})`;
  }

  const sameFolderRows = dbData.neighborRows.filter((r) => resolveTargetFolder(r, projects) === folder);
  const idxInFolder = sameFolderRows.findIndex((r) => String(r.conversation_id) === convId);
  const mapNeighbor = (r) => {
    if (!r) return null;
    const cid = String(r.conversation_id);
    const nOld = byConvId.get(cid);
    const nDate = formatDateYmd(parseTimestampMs(r.last_modified_time ?? r.last_user_input_time, nowMs));
    const nTitle =
      (typeof customTitles[cid] === 'string' && customTitles[cid].trim()) ||
      (!isGenericTitle(r.title) && String(r.title).trim()) ||
      (nOld ? path.basename(nOld, '.md') : '') ||
      deriveTitleFromText(r.preview) ||
      `Диалог — ${folder} (${nDate})`;
    const nStem = nOld ? path.basename(nOld, '.md') : sanitizeName(nTitle, `Диалог — ${folder}`, 64);
    return { relPath: `${folder}/Chats/${nStem}`, title: nTitle };
  };
  const prevChat = idxInFolder > 0 ? mapNeighbor(sameFolderRows[idxInFolder - 1]) : null;
  const nextChat =
    idxInFolder >= 0 && idxInFolder < sameFolderRows.length - 1
      ? mapNeighbor(sameFolderRows[idxInFolder + 1])
      : null;

  const chat = {
    id: convId,
    title,
    preview: String(row.preview || ''),
    stepCount: Number(row.step_count ?? 0),
    mtimeMs,
    dateStr,
    id8,
    noteStem,
    relPath: `${folder}/Chats/${noteStem}`,
    turns,
    artifacts,
  };

  const chatFilePath = path.join(chatsDir, `${noteStem}.md`);
  const content = buildChatNoteContent(chat, folder, hubRelPath, prevChat, nextChat);
  const writeRes = safeWriteAgFile(chatFilePath, content, new Date(mtimeMs));

  const renamed = Boolean(
    oldPath && path.resolve(oldPath).toLowerCase() !== path.resolve(chatFilePath).toLowerCase()
  );
  if (writeRes.ok && renamed && isAgSyncFile(oldPath)) {
    try {
      fs.unlinkSync(oldPath);
    } catch {
      // Ignore unlink race
    }
  }

  const hubExisted = fs.existsSync(hubFilePath);
  let hubUpdated = false;
  if (!oldPath || renamed || !hubExisted) {
    const allRootRows = dbData.neighborRows.some((r) => String(r.conversation_id) === convId)
      ? dbData.neighborRows
      : [...dbData.neighborRows, row];
    hubUpdated = buildHubAndArkSingle(folder, projects, allRootRows, customTitles, nowMs);
    if (!hubExisted || !fs.existsSync(arkPath)) {
      buildArkIndex(projects, allRootRows, nowMs);
    }
  }

  return {
    ok: true,
    mode: 'single',
    conversationId: convId,
    folder,
    skipped: false,
    updated: writeRes.changed || renamed,
    hubUpdated,
    elapsedMs: Math.round(performance.now() - t0),
  };
}

function runFullSync(customTitles) {
  const nowMs = Date.now();
  const projects = loadProjects();
  const folderMap = new Map();

  for (const proj of projects.list) {
    if (!folderMap.has(proj.safeFolder)) {
      folderMap.set(proj.safeFolder, {
        safeFolder: proj.safeFolder,
        workspacePath: proj.workspacePath || '',
        latestMtimeMs: proj.mtimeMs,
        chats: [],
      });
    } else if (proj.workspacePath && !folderMap.get(proj.safeFolder).workspacePath) {
      folderMap.get(proj.safeFolder).workspacePath = proj.workspacePath;
    }
  }
  if (!folderMap.has(GENERAL_FOLDER)) {
    folderMap.set(GENERAL_FOLDER, {
      safeFolder: GENERAL_FOLDER,
      workspacePath: '',
      latestMtimeMs: nowMs,
      chats: [],
    });
  }

  const { rows, ftsByConv } = withReadOnlyDb((db) => {
    if (!db) return { rows: [], ftsByConv: new Map() };
    const r = db
      .prepare(
        `SELECT conversation_id, title, preview, step_count, last_modified_time, last_user_input_time, workspace_uris, project_id
         FROM conversation_summaries
         WHERE nesting_depth = 0 AND (parent_conversation_id = '' OR parent_conversation_id IS NULL)
         ORDER BY last_modified_time ASC`
      )
      .all();
    const map = new Map();
    try {
      const ftsAll = db
        .prepare(
          `SELECT conversation_id, title, user_body, agent_body
           FROM conversations_fts
           ORDER BY conversation_id ASC, chunk_index ASC`
        )
        .all();
      for (const chunk of ftsAll) {
        const cid = String(chunk.conversation_id ?? '');
        if (!cid) continue;
        let list = map.get(cid);
        if (!list) {
          list = [];
          map.set(cid, list);
        }
        list.push(chunk);
      }
    } catch {
      // conversations_fts table optional
    }
    return { rows: r, ftsByConv: map };
  });

  for (const row of rows) {
    const convId = String(row.conversation_id ?? '');
    if (!convId) continue;

    const targetFolder = resolveTargetFolder(row, projects);

    if (!folderMap.has(targetFolder)) {
      const decodedWs = decodeFileUri(extractFirstUri(row.workspace_uris));
      folderMap.set(targetFolder, {
        safeFolder: targetFolder,
        workspacePath: decodedWs && fs.existsSync(decodedWs) ? decodedWs : '',
        latestMtimeMs: nowMs,
        chats: [],
      });
    } else if (targetFolder !== GENERAL_FOLDER && !folderMap.get(targetFolder).workspacePath) {
      const decodedWs = decodeFileUri(extractFirstUri(row.workspace_uris));
      if (decodedWs && fs.existsSync(decodedWs)) {
        folderMap.get(targetFolder).workspacePath = decodedWs;
      }
    }

    const mtimeMs = parseTimestampMs(
      row.last_modified_time ?? row.last_user_input_time,
      nowMs
    );
    const dateStr = formatDateYmd(mtimeMs);
    const id8 = convId.slice(0, 8);

    const bucket = folderMap.get(targetFolder);
    if (mtimeMs > bucket.latestMtimeMs || bucket.chats.length === 0) {
      bucket.latestMtimeMs = mtimeMs;
    }

    bucket.chats.push({
      id: convId,
      rawTitle: String(row.title || ''),
      title: '',
      preview: String(row.preview || ''),
      stepCount: Number(row.step_count ?? 0),
      mtimeMs,
      dateStr,
      id8,
      noteStem: '',
      relPath: '',
      turns: [],
      artifacts: [],
    });
  }

  let chatsSynced = 0;
  let chatsWithAnswers = 0;
  let userTurns = 0;
  let assistantTurns = 0;
  let untitledRemaining = 0;
  let renamedOrCleaned = 0;
  let radiant = 0;
  let warm = 0;
  let fading = 0;
  let blackhole = 0;

  const hubLinks = [];

  for (const bucket of folderMap.values()) {
    const folder = bucket.safeFolder;
    const hubRelPath = `${folder}/Antigravity — ${folder}`;
    const hubFilePath = path.join(VAULT_DIR, folder, `Antigravity — ${folder}.md`);
    const chatsDir = path.join(VAULT_DIR, folder, 'Chats');
    hubLinks.push({ folder, hubRelPath, count: bucket.chats.length });

    // Pass 1: extract digest, resolve human-readable title, and pick collision-free clean filename
    const { byConvId, userStems } = scanExistingChatsDir(chatsDir);
    const usedStems = new Set(userStems);

    for (const chat of bucket.chats) {
      const ftsRows = ftsByConv.get(chat.id);
      const { turns, artifacts } = extractTranscriptDigest(chat.id, ftsRows);
      chat.turns = turns;
      chat.artifacts = artifacts;
      chat.title = resolveChatTitle(
        chat.id,
        chat.rawTitle,
        chat.preview,
        turns,
        ftsRows,
        customTitles,
        folder,
        chat.dateStr
      );
      if (/untitled/i.test(chat.title)) {
        untitledRemaining += 1;
      }

      const baseStem = sanitizeName(chat.title, `Диалог — ${folder}`, 64);
      let stem = baseStem;
      if (usedStems.has(stem.toLowerCase())) {
        stem = `${baseStem} (${chat.dateStr})`;
      }
      if (usedStems.has(stem.toLowerCase())) {
        stem = `${baseStem} (${chat.id8})`;
      }
      usedStems.add(stem.toLowerCase());
      chat.noteStem = stem;
      chat.relPath = `${folder}/Chats/${stem}`;
    }

    // Pass 2: write chat notes with updated clean wikilinks and clean up renamed old ag_sync duplicates
    for (let i = 0; i < bucket.chats.length; i++) {
      const chat = bucket.chats[i];
      const prevChat = i > 0 ? bucket.chats[i - 1] : null;
      const nextChat = i < bucket.chats.length - 1 ? bucket.chats[i + 1] : null;
      const { turns } = chat;

      const chatFilePath = path.join(chatsDir, `${chat.noteStem}.md`);
      const chatDate = new Date(chat.mtimeMs);
      const content = buildChatNoteContent(chat, folder, hubRelPath, prevChat, nextChat);
      if (safeWriteAgFile(chatFilePath, content, chatDate).ok) {
        const oldPath = byConvId.get(chat.id);
        if (
          oldPath &&
          path.resolve(oldPath).toLowerCase() !== path.resolve(chatFilePath).toLowerCase() &&
          isAgSyncFile(oldPath)
        ) {
          try {
            fs.unlinkSync(oldPath);
            renamedOrCleaned += 1;
          } catch {
            // Ignore unlink race
          }
        }

        chatsSynced += 1;
        let hasAnswer = false;
        for (const t of turns) {
          if (t.speaker === 'User') userTurns += 1;
          else if (t.speaker === 'Antigravity') {
            assistantTurns += 1;
            hasAnswer = true;
          }
        }
        if (hasAnswer) chatsWithAnswers += 1;
        const stage = classifyStage(chat.mtimeMs, nowMs);
        if (stage === 'radiant') radiant += 1;
        else if (stage === 'warm') warm += 1;
        else if (stage === 'fading') fading += 1;
        else blackhole += 1;
      }
    }

    const hubContent = buildProjectHubContent(folder, bucket.workspacePath || '', bucket.chats);
    safeWriteAgFile(hubFilePath, hubContent, new Date(bucket.latestMtimeMs));
  }

  const arkLines = [
    '---',
    'ag_sync: true',
    'tags:',
    '  - antigravity',
    '  - ark',
    '---',
    '',
    '# Ковчег — Antigravity',
    '',
    `Master index across **${folderMap.size}** project universes and **${chatsSynced}** root conversations.`,
    '',
    '## Project Universes',
    '',
  ];
  for (const hub of hubLinks.sort((a, b) => a.folder.localeCompare(b.folder))) {
    arkLines.push(`- [[${hub.hubRelPath}|${hub.folder}]] (${hub.count} chats)`);
  }

  const arkPath = path.join(VAULT_DIR, GENERAL_FOLDER, 'Ковчег — Antigravity.md');
  safeWriteAgFile(arkPath, arkLines.join('\n'), new Date(nowMs));

  console.log(
    JSON.stringify({
      ok: true,
      projectsSynced: folderMap.size,
      chatsSynced,
      chatsWithAnswers,
      userTurns,
      assistantTurns,
      untitledRemaining,
      renamedOrCleaned,
      radiant,
      warm,
      fading,
      blackhole,
    })
  );
}

function main() {
  const args = process.argv.slice(2);
  const customTitles = loadCustomTitles();

  if (args.includes('--hook')) {
    try {
      const rawStdin = fs.readFileSync(0, 'utf8').trim();
      if (rawStdin) {
        const payload = JSON.parse(rawStdin);
        const convId = String(payload?.conversationId ?? '').trim();
        const reason = String(payload?.terminationReason ?? '').trim();
        if (convId && reason !== 'USER_CANCELED') {
          syncSingleConversation(convId, {
            workspacePaths: Array.isArray(payload?.workspacePaths) ? payload.workspacePaths : [],
            transcriptPath: String(payload?.transcriptPath ?? ''),
            customTitles,
          });
        }
      }
    } catch {
      // Never break the agent Stop hook lifecycle
    }
    process.stdout.write('{"decision":"allow"}\n');
    return;
  }

  const titleConvId = applyCliSetTitle(customTitles);
  if (titleConvId) {
    console.log(JSON.stringify(syncSingleConversation(titleConvId, { customTitles })));
    return;
  }

  const convIdx = args.indexOf('--conversation');
  if (convIdx !== -1) {
    const convId = String(args[convIdx + 1] ?? '').trim();
    if (!convId) {
      console.log(JSON.stringify({ ok: false, error: 'Missing conversation id' }));
      process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify(syncSingleConversation(convId, { customTitles })));
    return;
  }

  if (args.includes('--latest')) {
    const convId = resolveLatestConversationId();
    if (!convId) {
      console.log(JSON.stringify({ ok: true, mode: 'single', skipped: true, reason: 'none' }));
      return;
    }
    console.log(JSON.stringify(syncSingleConversation(convId, { customTitles })));
    return;
  }

  runFullSync(customTitles);
}

main();
