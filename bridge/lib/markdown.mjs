import fs from 'node:fs';

export const GENERAL_FOLDER = 'Antigravity — General';
export const MS_PER_DAY = 86_400_000;
export const BLACK_HOLE_DAYS = 30;

export function sanitizeName(raw, fallback = 'Untitled', maxLen = 70) {
  const cleaned = String(raw ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '—')
    .replace(/\.+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const sliced = cleaned.slice(0, maxLen).replace(/\.+$/g, '').trim();
  return sliced || fallback;
}

export function parseTimestampMs(val, fallbackMs = Date.now()) {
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

export function formatDateYmd(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function classifyStage(mtimeMs, nowMs) {
  const ageDays = Math.max(0, (nowMs - mtimeMs) / MS_PER_DAY);
  if (ageDays >= BLACK_HOLE_DAYS) return 'blackhole';
  if (ageDays < 3) return 'radiant';
  if (ageDays < 12) return 'warm';
  return 'fading';
}

export function buildProjectHubContent(folder, workspacePath, chatItems) {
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

export function buildChatNoteContent(chat, folder, hubRelPath, prevChat, nextChat) {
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

export function buildArkContent(hubLinks, totalChats) {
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
    `Master index across **${hubLinks.length}** project universes and **${totalChats}** root conversations.`,
    '',
    '## Project Universes',
    '',
  ];
  for (const hub of [...hubLinks].sort((a, b) => a.folder.localeCompare(b.folder))) {
    arkLines.push(`- [[${hub.hubRelPath}|${hub.folder}]] (${hub.count} chats)`);
  }
  return arkLines.join('\n');
}
