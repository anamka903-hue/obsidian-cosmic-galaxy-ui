import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import {
  isGenericTitle,
  deriveTitleFromText,
  resolveChatTitle,
  loadCustomTitles,
  applyCliSetTitle,
} from '../lib/titles.mjs';
import {
  cleanUserText,
  cleanAssistantText,
  trimTurnsTail,
  extractTranscriptDigest,
  MAX_TURNS,
} from '../lib/transcript.mjs';
import { classifyStage, MS_PER_DAY } from '../lib/markdown.mjs';
import { isAgSyncFile, safeWriteAgFile, extractFirstUri } from '../lib/storage.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_SCRIPT = path.resolve(TEST_DIR, '..', 'sync-antigravity.mjs');

const tempDirs = [];
function makeTempDir(prefix = 'ag-bridge-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createIsolatedEnv(rootDir) {
  const geminiHome = path.join(rootDir, 'gemini-home');
  const vaultDir = path.join(rootDir, 'vault');
  const titlesPath = path.join(rootDir, 'chat-titles.json');
  fs.mkdirSync(path.join(geminiHome, 'antigravity', 'brain'), { recursive: true });
  fs.mkdirSync(path.join(geminiHome, 'config', 'projects'), { recursive: true });
  fs.mkdirSync(vaultDir, { recursive: true });
  return { geminiHome, vaultDir, titlesPath };
}

function createTestDb(dbPath, rows = []) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id TEXT PRIMARY KEY,
        title TEXT,
        preview TEXT,
        step_count INTEGER,
        last_modified_time INTEGER,
        last_user_input_time INTEGER,
        workspace_uris TEXT,
        project_id TEXT,
        nesting_depth INTEGER DEFAULT 0,
        parent_conversation_id TEXT DEFAULT ''
      );
      CREATE TABLE conversations_fts (
        conversation_id TEXT,
        chunk_index INTEGER,
        title TEXT,
        user_body TEXT,
        agent_body TEXT
      );
    `);
    const insert = db.prepare(`
      INSERT INTO conversation_summaries (
        conversation_id, title, preview, step_count,
        last_modified_time, last_user_input_time,
        workspace_uris, project_id, nesting_depth, parent_conversation_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of rows) {
      insert.run(
        r.conversation_id,
        r.title ?? '',
        r.preview ?? '',
        r.step_count ?? 1,
        r.last_modified_time ?? Date.now(),
        r.last_user_input_time ?? Date.now(),
        r.workspace_uris ?? '[]',
        r.project_id ?? '',
        r.nesting_depth ?? 0,
        r.parent_conversation_id ?? '',
      );
    }
  } finally {
    db.close();
  }
}

function runBridgeCli(args, envOverrides, stdin = '') {
  return spawnSync(process.execPath, [BRIDGE_SCRIPT, ...args], {
    input: stdin,
    encoding: 'utf8',
    env: {
      ...process.env,
      GEMINI_HOME: envOverrides.geminiHome,
      OBSIDIAN_VAULT_DIR: envOverrides.vaultDir,
      OBSIDIAN_GALAXY_TITLES: envOverrides.titlesPath,
    },
  });
}

describe('bridge/lib/titles.mjs', () => {
  it('detects generic titles and derives clean titles from text', () => {
    assert.equal(isGenericTitle(''), true);
    assert.equal(isGenericTitle('Untitled Chat'), true);
    assert.equal(isGenericTitle('New conversation'), true);
    assert.equal(isGenericTitle('Привет!'), true);
    assert.equal(isGenericTitle('Fix shader bloom pass'), false);

    const raw =
      '<USER_REQUEST># /ponytail optimize galaxy filter. More details at https://example.com\n```ts\nconst x = 1;\n```</USER_REQUEST><ADDITIONAL_METADATA>ignored</ADDITIONAL_METADATA>';
    const derived = deriveTitleFromText(raw);
    assert.equal(derived, 'Optimize galaxy filter');
    assert.equal(deriveTitleFromText('hello'), '');
  });

  it('resolves chat titles in priority order and writes custom titles to isolated path', () => {
    const tmp = makeTempDir();
    const titlesPath = path.join(tmp, 'titles.json');
    const customTitles = {};

    const convId = applyCliSetTitle(
      customTitles,
      ['--set-title', 'conv-alpha', 'Custom', 'Title', 'Here'],
      titlesPath,
    );
    assert.equal(convId, 'conv-alpha');
    assert.deepEqual(loadCustomTitles(titlesPath), { 'conv-alpha': 'Custom Title Here' });

    assert.equal(
      resolveChatTitle('conv-alpha', 'Row Title', 'Preview', [], [], customTitles, 'Proj', '2026-01-01'),
      'Custom Title Here',
    );
    assert.equal(
      resolveChatTitle('conv-beta', 'Real Row Title', 'Preview', [], [], customTitles, 'Proj', '2026-01-01'),
      'Real Row Title',
    );
    assert.equal(
      resolveChatTitle(
        'conv-gamma',
        'Untitled',
        'Fallback preview',
        [{ speaker: 'User', text: 'Implement search filter bar. Add tests too.' }],
        [],
        customTitles,
        'Proj',
        '2026-01-01',
      ),
      'Implement search filter bar',
    );
    assert.equal(
      resolveChatTitle('conv-delta', '', '', [], [], customTitles, 'Proj', '2026-01-01'),
      'Диалог — Proj (2026-01-01)',
    );
  });
});

describe('bridge/lib/transcript.mjs', () => {
  it('cleans user/assistant messages and trims turns tail', () => {
    assert.equal(
      cleanUserText('<ADDITIONAL_METADATA>meta</ADDITIONAL_METADATA><USER_REQUEST>  Build tests  </USER_REQUEST>'),
      'Build tests',
    );
    assert.equal(cleanUserText('<SYSTEM_MESSAGE>internal</SYSTEM_MESSAGE>'), '');
    assert.equal(
      cleanAssistantText('Done!<!-- GOAL_COMPLETE --> [Open the Swarm UI](sidecar://panel)'),
      'Done!',
    );

    const manyTurns = Array.from({ length: MAX_TURNS + 15 }, (_, i) => ({
      speaker: i % 2 === 0 ? 'User' : 'Antigravity',
      text: `turn-${i}`,
    }));
    const trimmed = trimTurnsTail(manyTurns);
    assert.equal(trimmed.length, MAX_TURNS);
    assert.equal(trimmed[0].text, 'turn-15');
    assert.equal(trimmed[trimmed.length - 1].text, `turn-${MAX_TURNS + 14}`);
  });

  it('extracts digest and markdown artifacts from temp JSONL transcript', () => {
    const tmp = makeTempDir();
    const brainDir = path.join(tmp, 'brain');
    const convDir = path.join(brainDir, 'conv-transcript-1');
    const logsDir = path.join(convDir, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    fs.writeFileSync(path.join(convDir, 'SPEC.md'), '# Spec\n', 'utf8');

    const lines = [
      '\uFEFF' + JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>How does bloom work?</USER_REQUEST>' }),
      'not valid json line',
      JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'Use UnrealBloomPass.<!-- GOAL_COMPLETE -->' }),
    ];
    fs.writeFileSync(path.join(logsDir, 'transcript_full.jsonl'), lines.join('\n'), 'utf8');

    const digest = extractTranscriptDigest('conv-transcript-1', [], '', brainDir);
    assert.deepEqual(digest.turns, [
      { speaker: 'User', text: 'How does bloom work?' },
      { speaker: 'Antigravity', text: 'Use UnrealBloomPass.' },
    ]);
    assert.deepEqual(digest.artifacts, ['SPEC.md']);
  });
});

describe('bridge/lib/markdown.mjs & bridge/lib/storage.mjs', () => {
  it('classifies lifecycle stages and parses extractFirstUri edge cases', () => {
    const now = 1_750_000_000_000;
    assert.equal(classifyStage(now - 1 * MS_PER_DAY, now), 'radiant');
    assert.equal(classifyStage(now - 5 * MS_PER_DAY, now), 'warm');
    assert.equal(classifyStage(now - 15 * MS_PER_DAY, now), 'fading');
    assert.equal(classifyStage(now - 30 * MS_PER_DAY, now), 'blackhole');

    assert.equal(extractFirstUri('[]'), '');
    assert.equal(extractFirstUri('["/ws/alpha", "/ws/beta"]'), '/ws/alpha');
    assert.equal(extractFirstUri('/ws/one, /ws/two'), '/ws/one');
    assert.equal(extractFirstUri(''), '');
    assert.equal(extractFirstUri(null), '');
  });

  it('refuses to overwrite user notes without ag_sync: true and writes ag_sync notes as UTF-8 without BOM', () => {
    const tmp = makeTempDir();
    const userNote = path.join(tmp, 'user-note.md');
    const userContent = '---\ntitle: Personal\n---\nKeep my text untouched.\n';
    fs.writeFileSync(userNote, userContent, 'utf8');

    assert.equal(isAgSyncFile(userNote), false);
    const blocked = safeWriteAgFile(userNote, '---\nag_sync: true\n---\nOverwrite', new Date(1_700_000_000_000));
    assert.deepEqual(blocked, { ok: false, changed: false });
    assert.equal(fs.readFileSync(userNote, 'utf8'), userContent);

    const agNote = path.join(tmp, 'nested', 'ag-note.md');
    const mtime = new Date(1_710_000_000_000);
    const content1 = '---\nag_sync: true\n---\n# Initial\n';
    const firstWrite = safeWriteAgFile(agNote, content1, mtime);
    assert.deepEqual(firstWrite, { ok: true, changed: true });
    assert.equal(isAgSyncFile(agNote), true);

    const rawBytes = fs.readFileSync(agNote);
    assert.notDeepEqual(Array.from(rawBytes.subarray(0, 3)), [0xef, 0xbb, 0xbf]);

    const sameWrite = safeWriteAgFile(agNote, content1, mtime);
    assert.deepEqual(sameWrite, { ok: true, changed: false });

    const newMtime = new Date(1_720_000_000_000);
    const content2 = '---\nag_sync: true\n---\n# Updated\n';
    const overwrite = safeWriteAgFile(agNote, content2, newMtime);
    assert.deepEqual(overwrite, { ok: true, changed: true });
    assert.equal(fs.readFileSync(agNote, 'utf8'), content2);
    assert.ok(Math.abs(fs.statSync(agNote).mtimeMs - newMtime.getTime()) < 2000);
  });
});

describe('bridge/sync-antigravity.mjs CLI subprocess (isolated)', () => {
  it('outputs exact {"decision":"allow"} on --hook for empty, malformed, and valid payloads', () => {
    const tmp = makeTempDir();
    const env = createIsolatedEnv(tmp);

    const emptyRes = runBridgeCli(['--hook'], env, '');
    assert.equal(emptyRes.status, 0);
    assert.equal(emptyRes.stdout, '{"decision":"allow"}\n');

    const badJsonRes = runBridgeCli(['--hook'], env, '{bad json');
    assert.equal(badJsonRes.status, 0);
    assert.equal(badJsonRes.stdout, '{"decision":"allow"}\n');

    const transcriptPath = path.join(tmp, 'hook-transcript.jsonl');
    fs.writeFileSync(
      transcriptPath,
      [
        JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>Verify hook sync</USER_REQUEST>' }),
        JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'Hook sync verified.' }),
      ].join('\n'),
      'utf8',
    );
    const wsDir = path.join(tmp, 'sample-workspace');
    fs.mkdirSync(wsDir, { recursive: true });

    const payload = JSON.stringify({
      conversationId: 'conv-hook-01',
      terminationReason: 'END_TURN',
      transcriptPath,
      workspacePaths: [wsDir],
    });
    const validRes = runBridgeCli(['--hook'], env, payload);
    assert.equal(validRes.status, 0);
    assert.equal(validRes.stdout, '{"decision":"allow"}\n');

    const syncedChat = path.join(env.vaultDir, 'sample-workspace', 'Chats', 'Verify hook sync.md');
    assert.equal(fs.existsSync(syncedChat), true);
    assert.equal(isAgSyncFile(syncedChat), true);
  });

  it('handles --conversation missing/unknown and --set-title / --latest against isolated DB and titles', () => {
    const tmp = makeTempDir();
    const env = createIsolatedEnv(tmp);

    const missingArg = runBridgeCli(['--conversation'], env);
    assert.equal(missingArg.status, 1);
    assert.deepEqual(JSON.parse(missingArg.stdout.trim()), { ok: false, error: 'Missing conversation id' });

    const unknownConv = runBridgeCli(['--conversation', 'conv-does-not-exist'], env);
    assert.equal(unknownConv.status, 0);
    const unknownJson = JSON.parse(unknownConv.stdout.trim());
    assert.equal(unknownJson.ok, true);
    assert.equal(unknownJson.skipped, true);
    assert.equal(unknownJson.reason, 'empty');

    const noLatest = runBridgeCli(['--latest'], env);
    assert.equal(noLatest.status, 0);
    assert.deepEqual(JSON.parse(noLatest.stdout.trim()), {
      ok: true,
      mode: 'single',
      skipped: true,
      reason: 'none',
    });

    const dbPath = path.join(env.geminiHome, 'antigravity', 'conversation_summaries.db');
    const now = Date.now();
    createTestDb(dbPath, [
      {
        conversation_id: 'conv-db-01',
        title: 'Untitled',
        preview: 'First test note',
        last_modified_time: now - 10_000,
        last_user_input_time: now - 10_000,
      },
      {
        conversation_id: 'conv-db-02',
        title: 'Latest Root Chat',
        preview: 'Latest test note',
        last_modified_time: now,
        last_user_input_time: now,
      },
    ]);

    const setTitleRes = runBridgeCli(['--set-title', 'conv-db-01', 'Renamed', 'Galaxy', 'Chat'], env);
    assert.equal(setTitleRes.status, 0);
    const setTitleJson = JSON.parse(setTitleRes.stdout.trim());
    assert.equal(setTitleJson.ok, true);
    assert.equal(setTitleJson.conversationId, 'conv-db-01');
    assert.deepEqual(loadCustomTitles(env.titlesPath), { 'conv-db-01': 'Renamed Galaxy Chat' });
    assert.equal(
      fs.existsSync(path.join(env.vaultDir, 'Antigravity — General', 'Chats', 'Renamed Galaxy Chat.md')),
      true,
    );

    const latestRes = runBridgeCli(['--latest'], env);
    assert.equal(latestRes.status, 0);
    const latestJson = JSON.parse(latestRes.stdout.trim());
    assert.equal(latestJson.ok, true);
    assert.equal(latestJson.conversationId, 'conv-db-02');
    assert.equal(
      fs.existsSync(path.join(env.vaultDir, 'Antigravity — General', 'Chats', 'Latest Root Chat.md')),
      true,
    );
  });
});
