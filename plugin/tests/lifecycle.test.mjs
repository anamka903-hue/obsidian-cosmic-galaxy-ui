import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeLifecycle, layoutMultiverse } from '../src/galaxy/lifecycle.ts';

const MS_PER_DAY = 86_400_000;

function makeNode(overrides = {}) {
  const id = overrides.id ?? 'note-1.md';
  return {
    id,
    title: overrides.title ?? id,
    folder: overrides.folder ?? 'Alpha',
    tags: overrides.tags ?? [],
    mtime: overrides.mtime ?? 0,
    ageDays: overrides.ageDays ?? 0,
    stage: overrides.stage ?? 'radiant',
    brightness: overrides.brightness ?? 1,
    degree: overrides.degree ?? 1,
    ...overrides,
  };
}

describe('computeLifecycle', () => {
  const nowMs = 1_750_000_000_000;

  it('classifies radiant, warm, fading, and blackhole across default 30-day boundaries', () => {
    const fresh = computeLifecycle(nowMs, nowMs);
    assert.equal(fresh.stage, 'radiant');
    assert.equal(fresh.ageDays, 0);
    assert.equal(fresh.brightness, 1.0);

    const radiantEdge = computeLifecycle(nowMs - 2.999 * MS_PER_DAY, nowMs);
    assert.equal(radiantEdge.stage, 'radiant');
    assert.ok(radiantEdge.brightness >= 0.85 && radiantEdge.brightness <= 1.0);

    const warmStart = computeLifecycle(nowMs - 3 * MS_PER_DAY, nowMs);
    assert.equal(warmStart.stage, 'warm');
    assert.equal(warmStart.ageDays, 3);
    assert.ok(Math.abs(warmStart.brightness - 0.85) < 1e-9);

    const fadingStart = computeLifecycle(nowMs - 12 * MS_PER_DAY, nowMs);
    assert.equal(fadingStart.stage, 'fading');
    assert.equal(fadingStart.ageDays, 12);
    assert.ok(Math.abs(fadingStart.brightness - 0.45) < 1e-9);

    const blackholeStart = computeLifecycle(nowMs - 30 * MS_PER_DAY, nowMs);
    assert.equal(blackholeStart.stage, 'blackhole');
    assert.equal(blackholeStart.ageDays, 30);
    assert.equal(blackholeStart.brightness, 0.0);

    const ancient = computeLifecycle(nowMs - 120 * MS_PER_DAY, nowMs);
    assert.equal(ancient.stage, 'blackhole');
    assert.equal(ancient.brightness, 0.0);
  });

  it('honors custom blackHoleDays thresholds', () => {
    const atTenDaysShort = computeLifecycle(nowMs - 10 * MS_PER_DAY, nowMs, 10);
    assert.equal(atTenDaysShort.stage, 'blackhole');
    assert.equal(atTenDaysShort.brightness, 0.0);

    const atThirtyDaysLong = computeLifecycle(nowMs - 30 * MS_PER_DAY, nowMs, 60);
    assert.equal(atThirtyDaysLong.stage, 'fading');
    assert.ok(atThirtyDaysLong.brightness > 0);

    const atSixtyDaysLong = computeLifecycle(nowMs - 60 * MS_PER_DAY, nowMs, 60);
    assert.equal(atSixtyDaysLong.stage, 'blackhole');
  });

  it('handles future mtime and invalid blackHoleDays safely', () => {
    const future = computeLifecycle(nowMs + 5 * MS_PER_DAY, nowMs, 30);
    assert.equal(future.ageDays, 0);
    assert.equal(future.stage, 'radiant');
    assert.equal(future.brightness, 1.0);

    const zeroThreshold = computeLifecycle(nowMs - 1 * MS_PER_DAY, nowMs, 0);
    assert.equal(zeroThreshold.stage, 'blackhole');

    const nanThreshold = computeLifecycle(nowMs - 15 * MS_PER_DAY, nowMs, Number.NaN);
    assert.equal(nanThreshold.stage, 'fading');
  });
});

describe('layoutMultiverse', () => {
  it('returns empty collections for empty node input', () => {
    const res = layoutMultiverse([], []);
    assert.equal(res.galaxies.length, 0);
    assert.equal(res.nodePositions.size, 0);
  });

  it('separates folder galaxies around Central Ark (0,0,0) and separates intra-galaxy nodes', () => {
    const folders = ['Alpha', 'Beta', 'Gamma', 'Delta'];
    const nodes = [];
    const links = [];

    for (const folder of folders) {
      for (let i = 0; i < 12; i++) {
        nodes.push(
          makeNode({
            id: `${folder}/note-${i}.md`,
            title: `Note ${i}`,
            folder,
            degree: i === 0 ? 8 : i % 4,
          }),
        );
        if (i > 0) {
          links.push({ source: `${folder}/note-0.md`, target: `${folder}/note-${i}.md` });
        }
      }
    }

    const res = layoutMultiverse(nodes, links);
    assert.equal(res.galaxies.length, folders.length);
    assert.equal(res.nodePositions.size, nodes.length);

    // Every galaxy center stays far outside Central Ark (0,0,0)
    for (const g of res.galaxies) {
      const distFromArk = Math.hypot(g.center.x, g.center.y, g.center.z);
      assert.ok(distFromArk >= 520, `galaxy ${g.folder} too close to Ark: ${distFromArk}`);
      assert.ok(Math.abs(g.normal.x ** 2 + g.normal.y ** 2 + g.normal.z ** 2 - 1) < 1e-6);
    }

    // Inter-galaxy center separation >= 520
    for (let i = 0; i < res.galaxies.length; i++) {
      for (let j = i + 1; j < res.galaxies.length; j++) {
        const a = res.galaxies[i].center;
        const b = res.galaxies[j].center;
        const dist = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        assert.ok(
          dist >= 520,
          `galaxies ${res.galaxies[i].folder} and ${res.galaxies[j].folder} too close: ${dist}`,
        );
      }
    }

    // Every node stays clear of Central Ark and intra-galaxy pairwise distance >= 22
    for (const folder of folders) {
      const folderNodes = nodes.filter((n) => n.folder === folder);
      for (let i = 0; i < folderNodes.length; i++) {
        const posA = res.nodePositions.get(folderNodes[i].id);
        assert.ok(posA);
        const arkDist = Math.hypot(posA.x, posA.y, posA.z);
        assert.ok(arkDist > 200, `node ${folderNodes[i].id} too close to Ark: ${arkDist}`);
        assert.ok(posA.localRadius >= 31.9 && posA.localRadius <= 168.1);

        for (let j = i + 1; j < folderNodes.length; j++) {
          const posB = res.nodePositions.get(folderNodes[j].id);
          assert.ok(posB);
          const pairDist = Math.hypot(posB.x - posA.x, posB.y - posA.y, posB.z - posA.z);
          assert.ok(
            pairDist >= 22,
            `intra-galaxy nodes ${folderNodes[i].id} & ${folderNodes[j].id} too close: ${pairDist}`,
          );
        }
      }
    }

    // Deterministic output for identical inputs
    const resAgain = layoutMultiverse(nodes, links);
    for (const node of nodes) {
      assert.deepEqual(res.nodePositions.get(node.id), resAgain.nodePositions.get(node.id));
    }
  });
});
