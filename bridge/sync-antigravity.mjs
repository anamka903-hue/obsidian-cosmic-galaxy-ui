import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadCustomTitles,
  applyCliSetTitle,
  isGenericTitle,
  deriveTitleFromText,
  resolveChatTitle,
} from './lib/titles.mjs';
import { extractTranscriptDigest } from './lib/transcript.mjs';
import {
  GENERAL_FOLDER,
  sanitizeName,
  parseTimestampMs,
  formatDateYmd,
  classifyStage,
  buildProjectHubContent,
  buildChatNoteContent,
  buildArkContent,
} from './lib/markdown.mjs';
import {
  getPaths,
  decodeFileUri,
  extractFirstUri,
  scanExistingChatsDir,
  isAgSyncFile,
  safeWriteAgFile,
  withReadOnlyDb,
  loadProjects,
  resolveTargetFolder,
} from './lib/storage.mjs';

export function resolveLatestConversationId(opts = {}) {
  const paths = getPaths(opts);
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
  }, paths.dbPath);
}

export function buildHubAndArkSingle(
  folder,
  projects,
  allRootRows,
  customTitles,
  nowMs,
  vaultDir = getPaths().vaultDir
) {
  const chatsDir = path.join(vaultDir, folder, 'Chats');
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
  const hubFilePath = path.join(vaultDir, folder, `Antigravity — ${folder}.md`);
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

export function buildArkIndex(projects, allRootRows, nowMs, vaultDir = getPaths().vaultDir) {
  const counts = new Map();
  for (const proj of projects.list) {
    if (!counts.has(proj.safeFolder)) counts.set(proj.safeFolder, 0);
  }
  if (!counts.has(GENERAL_FOLDER)) counts.set(GENERAL_FOLDER, 0);
  for (const r of allRootRows) {
    const f = resolveTargetFolder(r, projects);
    counts.set(f, (counts.get(f) || 0) + 1);
  }

  const hubLinks = [...counts.entries()].map(([folder, count]) => ({
    folder,
    hubRelPath: `${folder}/Antigravity — ${folder}`,
    count,
  }));
  const arkPath = path.join(vaultDir, GENERAL_FOLDER, 'Ковчег — Antigravity.md');
  safeWriteAgFile(arkPath, buildArkContent(hubLinks, allRootRows.length), new Date(nowMs));
}

export function syncSingleConversation(convId, opts = {}) {
  const t0 = performance.now();
  const nowMs = opts.nowMs ?? Date.now();
  const paths = getPaths(opts);
  const customTitles = opts.customTitles ?? loadCustomTitles(opts.titlesPath);
  const projects = loadProjects(paths.projectsDir);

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
  }, paths.dbPath);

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
    opts.transcriptPath || '',
    paths.brainDir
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
  const hubFilePath = path.join(paths.vaultDir, folder, `Antigravity — ${folder}.md`);
  const arkPath = path.join(paths.vaultDir, GENERAL_FOLDER, 'Ковчег — Antigravity.md');
  const chatsDir = path.join(paths.vaultDir, folder, 'Chats');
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
    hubUpdated = buildHubAndArkSingle(folder, projects, allRootRows, customTitles, nowMs, paths.vaultDir);
    if (!hubExisted || !fs.existsSync(arkPath)) {
      buildArkIndex(projects, allRootRows, nowMs, paths.vaultDir);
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

export function runFullSync(customTitles, opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  const paths = getPaths(opts);
  const titles = customTitles ?? loadCustomTitles(opts.titlesPath);
  const projects = loadProjects(paths.projectsDir);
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
  }, paths.dbPath);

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
    const hubFilePath = path.join(paths.vaultDir, folder, `Antigravity — ${folder}.md`);
    const chatsDir = path.join(paths.vaultDir, folder, 'Chats');
    hubLinks.push({ folder, hubRelPath, count: bucket.chats.length });

    // Pass 1: extract digest, resolve human-readable title, and pick collision-free clean filename
    const { byConvId, userStems } = scanExistingChatsDir(chatsDir);
    const usedStems = new Set(userStems);

    for (const chat of bucket.chats) {
      const ftsRows = ftsByConv.get(chat.id);
      const { turns, artifacts } = extractTranscriptDigest(chat.id, ftsRows, '', paths.brainDir);
      chat.turns = turns;
      chat.artifacts = artifacts;
      chat.title = resolveChatTitle(
        chat.id,
        chat.rawTitle,
        chat.preview,
        turns,
        ftsRows,
        titles,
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

  const arkPath = path.join(paths.vaultDir, GENERAL_FOLDER, 'Ковчег — Antigravity.md');
  safeWriteAgFile(arkPath, buildArkContent(hubLinks, chatsSynced), new Date(nowMs));

  const summary = {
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
  };
  console.log(JSON.stringify(summary));
  return summary;
}

export function main(argv = process.argv.slice(2)) {
  const customTitles = loadCustomTitles();

  if (argv.includes('--hook')) {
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

  const titleConvId = applyCliSetTitle(customTitles, argv);
  if (titleConvId) {
    console.log(JSON.stringify(syncSingleConversation(titleConvId, { customTitles })));
    return;
  }

  const convIdx = argv.indexOf('--conversation');
  if (convIdx !== -1) {
    const convId = String(argv[convIdx + 1] ?? '').trim();
    if (!convId) {
      console.log(JSON.stringify({ ok: false, error: 'Missing conversation id' }));
      process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify(syncSingleConversation(convId, { customTitles })));
    return;
  }

  if (argv.includes('--latest')) {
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

if (
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() ===
    path.resolve(fileURLToPath(import.meta.url)).toLowerCase()
) {
  main();
}
