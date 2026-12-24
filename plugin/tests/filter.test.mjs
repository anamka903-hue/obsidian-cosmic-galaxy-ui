import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GALAXY_FILTER,
  normalizeTag,
  isFilterActive,
  matchesGalaxyFilter,
  collectGalaxyTags,
  computeVaultHealth,
  pickRandomForgottenStar,
} from '../src/galaxy/filter.ts';

function makeNode(overrides = {}) {
  const id = overrides.id ?? 'folder/note.md';
  return {
    id,
    title: overrides.title ?? 'Note',
    folder: overrides.folder ?? 'Alpha',
    tags: overrides.tags ?? [],
    mtime: overrides.mtime ?? 0,
    ageDays: overrides.ageDays ?? 0,
    stage: overrides.stage ?? 'radiant',
    brightness: overrides.brightness ?? 1,
    degree: overrides.degree ?? 0,
    excerpt: overrides.excerpt ?? '',
    isArk: overrides.isArk ?? false,
    ...overrides,
  };
}

describe('normalizeTag & isFilterActive', () => {
  it('normalizes tags with lowercase, trim, and leading #', () => {
    assert.equal(normalizeTag('work'), '#work');
    assert.equal(normalizeTag('  #Project/Obsidian  '), '#project/obsidian');
    assert.equal(normalizeTag(''), '');
    assert.equal(normalizeTag('   '), '');
    assert.equal(normalizeTag('#'), '');
  });

  it('detects active filters across query, tag, and stage', () => {
    assert.equal(isFilterActive(DEFAULT_GALAXY_FILTER), false);
    assert.equal(isFilterActive({ query: '   ', tag: '#', stage: 'all' }), false);
    assert.equal(isFilterActive({ query: 'shader', tag: null, stage: 'all' }), true);
    assert.equal(isFilterActive({ query: '', tag: 'research', stage: 'all' }), true);
    assert.equal(isFilterActive({ query: '', tag: null, stage: 'blackhole' }), true);
  });
});

describe('matchesGalaxyFilter', () => {
  const ark = makeNode({
    id: 'ark.md',
    title: 'Ковчег',
    folder: 'Root',
    tags: ['#ark', '#shader'],
    stage: 'radiant',
    isArk: true,
  });

  const starA = makeNode({
    id: 'Graphics/webgl-bloom.md',
    title: 'WebGL Bloom Notes',
    folder: 'Graphics',
    tags: ['#Shader', '#Rendering'],
    excerpt: 'Tone mapping and HDR threshold',
    stage: 'warm',
  });

  const starB = makeNode({
    id: 'Archive/old-spec.md',
    title: 'Legacy Architecture',
    folder: 'Archive',
    tags: ['#archive'],
    excerpt: 'Deprecated module notes',
    stage: 'blackhole',
    ageDays: 45,
  });

  it('matches all nodes including Ark when filter is inactive', () => {
    assert.equal(matchesGalaxyFilter(ark, DEFAULT_GALAXY_FILTER), true);
    assert.equal(matchesGalaxyFilter(starA, DEFAULT_GALAXY_FILTER), true);
    assert.equal(matchesGalaxyFilter(starB, DEFAULT_GALAXY_FILTER), true);
  });

  it('excludes Ark whenever any filter is active', () => {
    assert.equal(matchesGalaxyFilter(ark, { query: 'ковчег', tag: null, stage: 'all' }), false);
    assert.equal(matchesGalaxyFilter(ark, { query: '', tag: '#ark', stage: 'all' }), false);
    assert.equal(matchesGalaxyFilter(ark, { query: '', tag: null, stage: 'radiant' }), false);
  });

  it('matches text query case-insensitively across title, id, folder, excerpt, and tags', () => {
    assert.equal(matchesGalaxyFilter(starA, { query: '  BLOOM  ', tag: null, stage: 'all' }), true);
    assert.equal(matchesGalaxyFilter(starA, { query: 'webgl-bloom.md', tag: null, stage: 'all' }), true);
    assert.equal(matchesGalaxyFilter(starA, { query: 'graphics', tag: null, stage: 'all' }), true);
    assert.equal(matchesGalaxyFilter(starA, { query: 'threshold', tag: null, stage: 'all' }), true);
    assert.equal(matchesGalaxyFilter(starA, { query: '#rendering', tag: null, stage: 'all' }), true);
    assert.equal(matchesGalaxyFilter(starB, { query: 'threshold', tag: null, stage: 'all' }), false);
  });

  it('matches normalized tag, lifecycle stage, and combined criteria', () => {
    assert.equal(matchesGalaxyFilter(starA, { query: '', tag: 'shader', stage: 'all' }), true);
    assert.equal(matchesGalaxyFilter(starB, { query: '', tag: '#SHADER', stage: 'all' }), false);
    assert.equal(matchesGalaxyFilter(starB, { query: '', tag: null, stage: 'blackhole' }), true);
    assert.equal(matchesGalaxyFilter(starA, { query: '', tag: null, stage: 'blackhole' }), false);

    assert.equal(
      matchesGalaxyFilter(starA, { query: 'tone mapping', tag: '#shader', stage: 'warm' }),
      true,
    );
    assert.equal(
      matchesGalaxyFilter(starA, { query: 'tone mapping', tag: '#shader', stage: 'fading' }),
      false,
    );
  });
});

describe('collectGalaxyTags', () => {
  it('returns sorted deduplicated normalized tags excluding Ark', () => {
    const nodes = [
      makeNode({ id: 'ark', tags: ['#ark-only'], isArk: true }),
      makeNode({ id: '1', tags: ['#Zebra', 'alpha', '  #Alpha ', '#'] }),
      makeNode({ id: '2', tags: ['beta', '#zebra'] }),
    ];
    assert.deepEqual(collectGalaxyTags(nodes), ['#alpha', '#beta', '#zebra']);
  });
});

describe('computeVaultHealth', () => {
  it('computes blackHoles, orphans, and topHubs excluding Ark, self-loops, and unknown targets', () => {
    const ark = makeNode({ id: 'ark', title: 'Ark', isArk: true, stage: 'blackhole', ageDays: 99 });
    const hubA = makeNode({ id: 'hub-a', title: 'Hub Alpha', stage: 'radiant' });
    const hubB = makeNode({ id: 'hub-b', title: 'Hub Beta', stage: 'warm' });
    const leaf = makeNode({ id: 'leaf', title: 'Leaf', stage: 'fading', ageDays: 18 });
    const orphanZ = makeNode({ id: 'orphan-z', title: 'Zeta Orphan', stage: 'blackhole', ageDays: 35 });
    const orphanA = makeNode({ id: 'orphan-a', title: 'Alpha Orphan', stage: 'blackhole', ageDays: 60 });

    const links = [
      { source: 'hub-a', target: 'hub-b' },
      { source: 'leaf', target: 'hub-a' },
      { source: 'leaf', target: 'hub-b' },
      { source: 'hub-b', target: 'hub-a' },
      // Ignored: self-loop, unknown node, and Ark link
      { source: 'orphan-a', target: 'orphan-a' },
      { source: 'orphan-z', target: 'missing-node' },
      { source: 'orphan-a', target: 'ark' },
    ];

    const health = computeVaultHealth([ark, hubA, hubB, leaf, orphanZ, orphanA], links, 2);

    assert.equal(health.totalNotes, 5);
    assert.equal(health.activeNotes, 3);
    assert.deepEqual(
      health.blackHoles.map((n) => n.id),
      ['orphan-a', 'orphan-z'],
    );
    assert.deepEqual(
      health.orphans.map((n) => n.id),
      ['orphan-a', 'orphan-z'],
    );
    assert.equal(health.topHubs.length, 2);
    // hub-a: inDegree=2, outDegree=1 (total 3); hub-b: inDegree=2, outDegree=1 (total 3) -> tie-break title asc
    assert.equal(health.topHubs[0].node.id, 'hub-a');
    assert.equal(health.topHubs[0].totalDegree, 3);
    assert.equal(health.topHubs[0].inDegree, 2);
    assert.equal(health.topHubs[0].outDegree, 1);
    assert.equal(health.topHubs[1].node.id, 'hub-b');
  });

  it('uses node.degree fallback only when links array is empty', () => {
    const n1 = makeNode({ id: 'n1', title: 'Connected', degree: 4 });
    const n2 = makeNode({ id: 'n2', title: 'Lonely', degree: 0 });
    const health = computeVaultHealth([n1, n2], []);
    assert.deepEqual(health.orphans.map((n) => n.id), ['n2']);
    assert.deepEqual(health.topHubs.map((h) => [h.node.id, h.totalDegree]), [['n1', 4]]);
  });
});

describe('pickRandomForgottenStar', () => {
  it('follows priority blackhole -> fading -> warm -> any -> null and excludes Ark', () => {
    const ark = makeNode({ id: 'ark', stage: 'blackhole', isArk: true });
    const radiant = makeNode({ id: 'r1', stage: 'radiant' });
    const warm = makeNode({ id: 'w1', stage: 'warm' });
    const fading = makeNode({ id: 'f1', stage: 'fading' });
    const bh1 = makeNode({ id: 'b1', stage: 'blackhole' });
    const bh2 = makeNode({ id: 'b2', stage: 'blackhole' });

    assert.equal(pickRandomForgottenStar([]), null);
    assert.equal(pickRandomForgottenStar([ark]), null);

    assert.equal(pickRandomForgottenStar([ark, radiant, warm, fading, bh1, bh2], () => 0)?.id, 'b1');
    assert.equal(pickRandomForgottenStar([ark, radiant, warm, fading, bh1, bh2], () => 0.99)?.id, 'b2');
    assert.equal(pickRandomForgottenStar([ark, radiant, warm, fading], () => 0.5)?.id, 'f1');
    assert.equal(pickRandomForgottenStar([ark, radiant, warm], () => 0.5)?.id, 'w1');
    assert.equal(pickRandomForgottenStar([ark, radiant], () => 0.5)?.id, 'r1');
  });
});
