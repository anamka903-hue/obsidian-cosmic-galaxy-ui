import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MAX_TURNS = 100;
export const MAX_CHARS_PER_TURN = 3500;
export const MAX_TOTAL_CHARS = 96000;

function defaultBrainDir() {
  const geminiHome = process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini');
  return path.join(geminiHome, 'antigravity', 'brain');
}

export function cleanUserText(raw) {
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

export function cleanAssistantText(raw) {
  return String(raw ?? '')
    .replace(/<!--\s*GOAL_COMPLETE\s*-->/g, '')
    .replace(/<!--\s*GOAL_CANCELLED\s*-->/g, '')
    .replace(/\[Open the Swarm UI\]\(sidecar:\/\/[^)]+\)/g, '')
    .trim();
}

export function clipTurnText(rawText) {
  const text = rawText.trim();
  if (!text) return '';
  if (text.length > MAX_CHARS_PER_TURN) {
    return `${text.slice(0, MAX_CHARS_PER_TURN - 3)}...`;
  }
  return text;
}

export function trimTurnsTail(allTurns) {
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

export function extractTranscriptDigest(
  conversationId,
  ftsRows,
  transcriptPathOverride = '',
  brainDir = ''
) {
  const resolvedBrainDir = brainDir || defaultBrainDir();
  const logsDir = path.join(resolvedBrainDir, conversationId, '.system_generated', 'logs');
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
    const raw = fs.readFileSync(transcriptPath, 'utf8').replace(/^\uFEFF/, '');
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
  const convBrainDir = path.join(resolvedBrainDir, conversationId);
  if (fs.existsSync(convBrainDir)) {
    for (const item of fs.readdirSync(convBrainDir, { withFileTypes: true })) {
      if (item.isFile() && item.name.endsWith('.md')) {
        artifacts.push(item.name);
      }
    }
  }

  return { turns, artifacts };
}
