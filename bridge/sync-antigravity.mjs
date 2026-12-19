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
  if (idx === -1) return;
  const convId = String(args[idx + 1] ?? '').trim();
  const titleParts = args.slice(idx + 2).join(' ').trim();
  if (convId && titleParts) {
    customTitles[convId] = titleParts;
    saveCustomTitles(customTitles);
  }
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
        return false;
      }
    } finally {
      fs.closeSync(fd);
    }
  }
  fs.writeFileSync(filePath, content, 'utf8');
  fs.utimesSync(filePath, mtimeDate, mtimeDate);
  return true;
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

const MAX_TURNS = 60;
const MAX_CHARS_PER_TURN = 3500;
const MAX_TOTAL_CHARS = 42000;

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

function pushTurn(turns, state, speaker, rawText) {
  if (turns.length >= MAX_TURNS || state.totalChars >= MAX_TOTAL_CHARS) return;
  let text = rawText.trim();
  if (!text) return;
  if (text.length > MAX_CHARS_PER_TURN) {
    text = `${text.slice(0, MAX_CHARS_PER_TURN - 3)}...`;
  }
  if (state.totalChars + text.length > MAX_TOTAL_CHARS) {
    const remaining = Math.max(0, MAX_TOTAL_CHARS - state.totalChars);
    if (remaining < 40) return;
    text = `${text.slice(0, remaining)}...`;
  }
  turns.push({ speaker, text });
  state.totalChars += text.length;
}

function extractTranscriptDigest(conversationId, ftsRows) {
  const logsDir = path.join(BRAIN_DIR, conversationId, '.system_generated', 'logs');
  const fullPath = path.join(logsDir, 'transcript_full.jsonl');
  const compactPath = path.join(logsDir, 'transcript.jsonl');
  const transcriptPath = fs.existsSync(fullPath) ? fullPath : compactPath;

  const turns = [];
  const state = { totalChars: 0 };

  if (fs.existsSync(transcriptPath)) {
    const raw = fs.readFileSync(transcriptPath, 'utf8');
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      if (turns.length >= MAX_TURNS || state.totalChars >= MAX_TOTAL_CHARS) break;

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
        const cleaned = cleanUserText(rawContent);
        if (cleaned) pushTurn(turns, state, 'User', cleaned);
      } else if (isAssistant) {
        const cleaned = cleanAssistantText(rawContent);
        if (cleaned) pushTurn(turns, state, 'Antigravity', cleaned);
      }
    }
  }

  if (turns.length === 0 && Array.isArray(ftsRows) && ftsRows.length > 0) {
    for (const chunk of ftsRows) {
      if (turns.length >= MAX_TURNS || state.totalChars >= MAX_TOTAL_CHARS) break;
      if (typeof chunk.user_body === 'string' && chunk.user_body.trim()) {
        const cleaned = cleanUserText(chunk.user_body);
        if (cleaned) pushTurn(turns, state, 'User', cleaned);
      }
      if (typeof chunk.agent_body === 'string' && chunk.agent_body.trim()) {
        const cleaned = cleanAssistantText(chunk.agent_body);
        if (cleaned) pushTurn(turns, state, 'Antigravity', cleaned);
      }
    }
  }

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

function main() {
  const nowMs = Date.now();
  const customTitles = loadCustomTitles();
  applyCliSetTitle(customTitles);
  const projects = loadProjects();
  const folderMap = new Map();

  for (const proj of projects.list) {
    if (!folderMap.has(proj.safeFolder)) {
      folderMap.set(proj.safeFolder, {
        safeFolder: proj.safeFolder,
        latestMtimeMs: proj.mtimeMs,
        chats: [],
      });
    }
  }
  if (!folderMap.has(GENERAL_FOLDER)) {
    folderMap.set(GENERAL_FOLDER, {
      safeFolder: GENERAL_FOLDER,
      latestMtimeMs: nowMs,
      chats: [],
    });
  }

  let rows = [];
  const ftsByConv = new Map();
  if (fs.existsSync(DB_PATH)) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-sync-'));
    const tmpDb = path.join(tmpDir, 'conversation_summaries.db');
    let db = null;
    try {
      fs.copyFileSync(DB_PATH, tmpDb);
      for (const suffix of ['-wal', '-shm']) {
        const sidecar = `${DB_PATH}${suffix}`;
        if (fs.existsSync(sidecar)) {
          fs.copyFileSync(sidecar, `${tmpDb}${suffix}`);
        }
      }
      db = new DatabaseSync(tmpDb, { open: true, readOnly: true });
      rows = db
        .prepare(
          `SELECT conversation_id, title, preview, step_count, last_modified_time, last_user_input_time, workspace_uris, project_id
           FROM conversation_summaries
           WHERE nesting_depth = 0 AND (parent_conversation_id = '' OR parent_conversation_id IS NULL)
           ORDER BY last_modified_time ASC`
        )
        .all();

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
          let list = ftsByConv.get(cid);
          if (!list) {
            list = [];
            ftsByConv.set(cid, list);
          }
          list.push(chunk);
        }
      } catch {
        // conversations_fts table optional
      }
    } finally {
      try {
        db?.close();
      } catch {
        // Ignore close error
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  for (const row of rows) {
    const convId = String(row.conversation_id ?? '');
    if (!convId) continue;

    let targetFolder = GENERAL_FOLDER;
    const projMatch = row.project_id ? projects.byId.get(String(row.project_id)) : null;
    if (projMatch) {
      targetFolder = projMatch.safeFolder;
    } else {
      const firstUri = extractFirstUri(row.workspace_uris);
      const decodedWs = decodeFileUri(firstUri);
      if (decodedWs) {
        const wsMatch = projects.byWorkspace.get(path.resolve(decodedWs).toLowerCase());
        if (wsMatch) {
          targetFolder = wsMatch.safeFolder;
        } else {
          targetFolder = sanitizeName(path.basename(decodedWs), GENERAL_FOLDER, 70);
        }
      }
    }

    if (!folderMap.has(targetFolder)) {
      folderMap.set(targetFolder, {
        safeFolder: targetFolder,
        latestMtimeMs: nowMs,
        chats: [],
      });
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

      const chatFilePath = path.join(chatsDir, `${chat.noteStem}.md`);
      const chatDate = new Date(chat.mtimeMs);
      if (safeWriteAgFile(chatFilePath, lines.join('\n'), chatDate)) {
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

    const hubLines = [
      '---',
      'ag_sync: true',
      `project: "${folder.replace(/"/g, '\\"')}"`,
      `chat_count: ${bucket.chats.length}`,
      'tags:',
      '  - antigravity',
      '  - project-hub',
      '---',
      '',
      `# Antigravity — ${folder}`,
      '',
      `- **Master Ark:** [[${GENERAL_FOLDER}/Ковчег — Antigravity|Ковчег — Antigravity]]`,
      `- **Total Chats:** ${bucket.chats.length}`,
      '',
      '## Project Chats',
      '',
    ];

    if (bucket.chats.length === 0) {
      hubLines.push('_No root conversations recorded yet._');
    } else {
      for (let i = bucket.chats.length - 1; i >= 0; i--) {
        const chat = bucket.chats[i];
        hubLines.push(`- [[${chat.relPath}|${chat.title}]]`);
      }
    }

    safeWriteAgFile(hubFilePath, hubLines.join('\n'), new Date(bucket.latestMtimeMs));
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

main();
