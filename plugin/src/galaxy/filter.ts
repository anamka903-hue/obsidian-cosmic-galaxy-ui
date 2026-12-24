import type { GalaxyFilterState, NoteLink, NoteNode } from '../types';

export type { GalaxyFilterState };

export const DEFAULT_GALAXY_FILTER: GalaxyFilterState = {
  query: '',
  tag: null,
  stage: 'all',
};

export interface HubMetric {
  node: NoteNode;
  inDegree: number;
  outDegree: number;
  totalDegree: number;
}

export interface VaultHealthSummary {
  totalNotes: number;
  activeNotes: number;
  blackHoles: NoteNode[];
  orphans: NoteNode[];
  topHubs: HubMetric[];
}

export function normalizeTag(tag: string): string {
  const trimmed = tag.trim().toLowerCase();
  if (!trimmed || trimmed === '#') return '';
  return trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
}

export function isFilterActive(filter: GalaxyFilterState): boolean {
  return (
    filter.query.trim().length > 0 ||
    normalizeTag(filter.tag ?? '').length > 0 ||
    filter.stage !== 'all'
  );
}

export function matchesGalaxyFilter(node: NoteNode, filter: GalaxyFilterState): boolean {
  const active = isFilterActive(filter);
  if (node.isArk) {
    return !active;
  }
  if (!active) {
    return true;
  }

  if (filter.stage !== 'all' && node.stage !== filter.stage) {
    return false;
  }

  const targetTag = filter.tag ? normalizeTag(filter.tag) : '';
  if (targetTag) {
    const hasTag = node.tags.some((t) => normalizeTag(t) === targetTag);
    if (!hasTag) return false;
  }

  const q = filter.query.trim().toLowerCase();
  if (q) {
    const haystack = [
      node.title,
      node.id,
      node.folder,
      node.excerpt ?? '',
      node.tags.join(' '),
    ]
      .join('\n')
      .toLowerCase();
    if (!haystack.includes(q)) return false;
  }

  return true;
}

export function collectGalaxyTags(nodes: NoteNode[]): string[] {
  const seen = new Set<string>();
  for (const node of nodes) {
    if (node.isArk) continue;
    for (const raw of node.tags) {
      const norm = normalizeTag(raw);
      if (norm) seen.add(norm);
    }
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b));
}

export function computeVaultHealth(
  nodes: NoteNode[],
  links: NoteLink[],
  topHubsLimit = 5,
): VaultHealthSummary {
  const notes = nodes.filter((n) => !n.isArk);
  const noteIds = new Set(notes.map((n) => n.id));
  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();

  for (const link of links) {
    if (!noteIds.has(link.source) || !noteIds.has(link.target) || link.source === link.target) {
      continue;
    }
    outDeg.set(link.source, (outDeg.get(link.source) ?? 0) + 1);
    inDeg.set(link.target, (inDeg.get(link.target) ?? 0) + 1);
  }

  const useDegreeFallback = links.length === 0;
  const blackHoles = notes
    .filter((n) => n.stage === 'blackhole')
    .sort((a, b) => b.ageDays - a.ageDays || a.title.localeCompare(b.title));

  const orphans: NoteNode[] = [];
  const hubMetrics: HubMetric[] = [];

  for (const node of notes) {
    const inDegree = inDeg.get(node.id) ?? 0;
    const outDegree = outDeg.get(node.id) ?? 0;
    const totalDegree = useDegreeFallback ? Math.max(0, node.degree ?? 0) : inDegree + outDegree;

    if (inDegree === 0 && outDegree === 0 && (!useDegreeFallback || totalDegree === 0)) {
      orphans.push(node);
    }
    if (totalDegree > 0) {
      hubMetrics.push({ node, inDegree, outDegree, totalDegree });
    }
  }

  orphans.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  hubMetrics.sort(
    (a, b) =>
      b.totalDegree - a.totalDegree ||
      b.inDegree - a.inDegree ||
      a.node.title.localeCompare(b.node.title),
  );

  const limit = Math.max(0, topHubsLimit);
  return {
    totalNotes: notes.length,
    activeNotes: notes.length - blackHoles.length,
    blackHoles,
    orphans,
    topHubs: hubMetrics.slice(0, limit),
  };
}

export function pickRandomForgottenStar(
  nodes: NoteNode[],
  rng: () => number = Math.random,
): NoteNode | null {
  const notes = nodes.filter((n) => !n.isArk);
  if (notes.length === 0) return null;

  const blackHoles = notes.filter((n) => n.stage === 'blackhole');
  const fading = notes.filter((n) => n.stage === 'fading');
  const warm = notes.filter((n) => n.stage === 'warm');

  const pool =
    blackHoles.length > 0
      ? blackHoles
      : fading.length > 0
        ? fading
        : warm.length > 0
          ? warm
          : notes;

  const raw = rng();
  const r = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999999999, raw)) : 0;
  const idx = Math.min(pool.length - 1, Math.floor(r * pool.length));
  return pool[idx];
}
