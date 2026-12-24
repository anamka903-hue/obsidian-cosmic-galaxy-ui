import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));
export const TITLES_PATH = path.resolve(LIB_DIR, '..', 'chat-titles.json');

export function resolveTitlesPath(titlesPath) {
  if (typeof titlesPath === 'string' && titlesPath.trim()) {
    return titlesPath.trim();
  }
  const envPath = process.env.OBSIDIAN_GALAXY_TITLES;
  if (typeof envPath === 'string' && envPath.trim()) {
    return envPath.trim();
  }
  return TITLES_PATH;
}

export function loadCustomTitles(titlesPath) {
  const targetPath = resolveTitlesPath(titlesPath);
  if (!fs.existsSync(targetPath)) return {};
  try {
    const data = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

export function saveCustomTitles(titles, titlesPath) {
  const targetPath = resolveTitlesPath(titlesPath);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, JSON.stringify(titles, null, 2) + '\n', 'utf8');
}

export function applyCliSetTitle(customTitles, argv = process.argv.slice(2), titlesPath) {
  const idx = argv.indexOf('--set-title');
  if (idx === -1) return '';
  const convId = String(argv[idx + 1] ?? '').trim();
  const titleParts = argv.slice(idx + 2).join(' ').trim();
  if (convId && titleParts) {
    customTitles[convId] = titleParts;
    saveCustomTitles(customTitles, titlesPath);
    return convId;
  }
  return '';
}

export function isGenericTitle(raw) {
  const t = String(raw ?? '').trim();
  if (!t) return true;
  if (/^untitled(\s+chat)?$/i.test(t)) return true;
  if (/^new\s+(chat|conversation)$/i.test(t)) return true;
  if (/^(привет|приветик|хай|ку|здравствуй|здравствуйте|hi|hello|hey|test|тест|ок|ok)[!.,?\s]*$/i.test(t)) {
    return true;
  }
  return false;
}

export function deriveTitleFromText(raw, maxLen = 58) {
  const s = String(raw ?? '')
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

export function resolveChatTitle(convId, rowTitle, rowPreview, turns, ftsRows, customTitles, folder, dateStr) {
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
