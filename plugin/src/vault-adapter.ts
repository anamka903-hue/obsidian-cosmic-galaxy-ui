import type { App, TAbstractFile, TFile } from 'obsidian';
import { computeLifecycle } from './galaxy/lifecycle';
import type { GalaxyData, NoteLink, NoteNode } from './types';

function isMarkdownTFile(file: TAbstractFile | null): file is TFile {
  return (
    file !== null &&
    'stat' in file &&
    'extension' in file &&
    typeof (file as TFile).extension === 'string' &&
    (file as TFile).extension.toLowerCase() === 'md'
  );
}

export async function resurrectObsidianNote(
  app: App,
  nodeId: string,
): Promise<boolean> {
  const file = app.vault.getAbstractFileByPath(nodeId);
  if (!isMarkdownTFile(file)) {
    return false;
  }

  const content = await app.vault.read(file);
  await app.vault.modify(file, content, {
    mtime: Date.now(),
    ctime: file.stat.ctime,
  });
  await app.workspace.openLinkText(file.path, '', true);
  return true;
}

function extractTags(app: App, file: TFile): string[] {
  const cache = app.metadataCache.getFileCache(file);
  if (!cache) return [];

  const tags = new Set<string>();
  if (cache.tags) {
    for (const item of cache.tags) {
      tags.add(item.tag.startsWith('#') ? item.tag : `#${item.tag}`);
    }
  }
  const fmTags = cache.frontmatter?.tags;
  if (Array.isArray(fmTags)) {
    for (const t of fmTags) {
      if (typeof t === 'string' && t.trim()) {
        const clean = t.trim();
        tags.add(clean.startsWith('#') ? clean : `#${clean}`);
      }
    }
  } else if (typeof fmTags === 'string' && fmTags.trim()) {
    const clean = fmTags.trim();
    tags.add(clean.startsWith('#') ? clean : `#${clean}`);
  }
  return Array.from(tags);
}

export function readObsidianVault(app: App, blackHoleDays = 30): GalaxyData {
  const files = app.vault.getMarkdownFiles();
  const nowMs = Date.now();
  const fileSet = new Set(files.map((f) => f.path));

  const links: NoteLink[] = [];
  const degreeMap = new Map<string, number>();
  const resolvedLinks = app.metadataCache.resolvedLinks ?? {};

  for (const [source, targets] of Object.entries(resolvedLinks)) {
    if (!fileSet.has(source)) continue;
    for (const target of Object.keys(targets)) {
      if (!fileSet.has(target) || source === target) continue;
      links.push({ source, target });
      degreeMap.set(source, (degreeMap.get(source) ?? 0) + 1);
      degreeMap.set(target, (degreeMap.get(target) ?? 0) + 1);
    }
  }

  const nodes: NoteNode[] = files.map((file) => {
    const lifecycle = computeLifecycle(file.stat.mtime, nowMs, blackHoleDays);
    const raw = file.parent?.path;
    const topFolder = raw && raw !== '/' ? raw.split('/')[0] : 'Root';
    return {
      id: file.path,
      title: file.basename,
      folder: topFolder,
      tags: extractTags(app, file),
      mtime: file.stat.mtime,
      ageDays: lifecycle.ageDays,
      stage: lifecycle.stage,
      brightness: lifecycle.brightness,
      degree: degreeMap.get(file.path) ?? 0,
    };
  });

  return { nodes, links };
}

interface MockSpec {
  id: string;
  title: string;
  folder: string;
  tags: string[];
  ageDays: number;
  excerpt: string;
}

const DAY_MS = 86_400_000;

const MOCK_SPECS: MockSpec[] = [
  // Core/Architecture (10 notes)
  { id: 'Core/Architecture/Cosmic-UI-Spec.md', title: 'Cosmic UI Spec', folder: 'Core/Architecture', tags: ['#spec', '#raycast'], ageDays: 0, excerpt: 'Raycast surface hierarchy combined with 3D Three.js galaxy navigation.' },
  { id: 'Core/Architecture/Galaxy-Shader-Pipeline.md', title: 'Galaxy Shader Pipeline', folder: 'Core/Architecture', tags: ['#webgl', '#glsl'], ageDays: 0, excerpt: 'Custom vertex and fragment shaders for stars, corona, and accretion disks.' },
  { id: 'Core/Architecture/Zen-Dock-Interactions.md', title: 'Zen Dock Interactions', folder: 'Core/Architecture', tags: ['#ui', '#dock'], ageDays: 2, excerpt: 'Draggable floating ribbon with edge snapping and collapsed capsule mode.' },
  { id: 'Core/Architecture/Zoom-LOD-Levels.md', title: 'Zoom LOD Levels', folder: 'Core/Architecture', tags: ['#lod', '#camera'], ageDays: 2, excerpt: 'Three-tier detail transitions from nebula overview to orbital star plasma.' },
  { id: 'Core/Architecture/Vault-Graph-Adapter.md', title: 'Vault Graph Adapter', folder: 'Core/Architecture', tags: ['#obsidian', '#graph'], ageDays: 7, excerpt: 'Maps resolvedLinks and file.stat.mtime into 3D constellation coordinates.' },
  { id: 'Core/Architecture/Lifecycle-Thresholds.md', title: 'Lifecycle Thresholds', folder: 'Core/Architecture', tags: ['#lifecycle', '#design'], ageDays: 7, excerpt: '30-day decay curve from radiant white-gold star to event horizon.' },
  { id: 'Core/Architecture/Overlay-Card-System.md', title: 'Overlay Card System', folder: 'Core/Architecture', tags: ['#ui', '#overlay'], ageDays: 18, excerpt: 'Translucent Raycast card with fullscreen toggle and Esc dismissal.' },
  { id: 'Core/Architecture/Performance-Budget.md', title: 'Performance Budget', folder: 'Core/Architecture', tags: ['#perf', '#webgl'], ageDays: 18, excerpt: 'Instanced star rendering and adaptive quality presets for 60fps.' },
  { id: 'Core/Architecture/Legacy-CSS-Tokens.md', title: 'Legacy CSS Tokens', folder: 'Core/Architecture', tags: ['#archive', '#css'], ageDays: 35, excerpt: 'Deprecated theme variables replaced by Raycast hairline tokens.' },
  { id: 'Core/Architecture/Old-2D-Force-Graph.md', title: 'Old 2D Force Graph', folder: 'Core/Architecture', tags: ['#archive', '#graph'], ageDays: 65, excerpt: 'Superseded 2D canvas experiment before migrating to Three.js.' },

  // Research/Physics (10 notes)
  { id: 'Research/Physics/Accretion-Disk-Dynamics.md', title: 'Accretion Disk Dynamics', folder: 'Research/Physics', tags: ['#physics', '#blackhole'], ageDays: 0, excerpt: 'Relativistic Doppler beaming and swirling plasma ring equations.' },
  { id: 'Research/Physics/Stellar-Corona-Noise.md', title: 'Stellar Corona Noise', folder: 'Research/Physics', tags: ['#glsl', '#simplex'], ageDays: 2, excerpt: '3D simplex turbulence for animated solar flares at LOD 2.' },
  { id: 'Research/Physics/Spiral-Arm-Distribution.md', title: 'Spiral Arm Distribution', folder: 'Research/Physics', tags: ['#math', '#galaxy'], ageDays: 2, excerpt: 'Logarithmic spiral arm clustering with golden-angle jitter.' },
  { id: 'Research/Physics/Gravitational-Lensing.md', title: 'Gravitational Lensing', folder: 'Research/Physics', tags: ['#blackhole', '#optics'], ageDays: 7, excerpt: 'Subtle rim distortion around collapsed knowledge black holes.' },
  { id: 'Research/Physics/Planck-Color-Ramp.md', title: 'Planck Color Ramp', folder: 'Research/Physics', tags: ['#color', '#stars'], ageDays: 7, excerpt: 'Blackbody radiation palette from 12000K blue-white to 2200K ember.' },
  { id: 'Research/Physics/Orbital-Mechanics.md', title: 'Orbital Mechanics', folder: 'Research/Physics', tags: ['#math', '#animation'], ageDays: 18, excerpt: 'Keplerian orbital speeds for linked satellite notes around a star.' },
  { id: 'Research/Physics/Nebula-Volumetrics.md', title: 'Nebula Volumetrics', folder: 'Research/Physics', tags: ['#webgl', '#particles'], ageDays: 18, excerpt: 'Soft additive particle clouds defining galactic arm silhouettes.' },
  { id: 'Research/Physics/Event-Horizon-Decay.md', title: 'Event Horizon Decay', folder: 'Research/Physics', tags: ['#lifecycle', '#blackhole'], ageDays: 35, excerpt: 'Entropy model for dormant notes collapsing past the 30-day mark.' },
  { id: 'Research/Physics/Dark-Matter-Halos.md', title: 'Dark Matter Halos', folder: 'Research/Physics', tags: ['#physics', '#archive'], ageDays: 35, excerpt: 'Unlinked orphan notes drifting in the outer galactic halo.' },
  { id: 'Research/Physics/Thermodynamic-Notes.md', title: 'Thermodynamic Notes', folder: 'Research/Physics', tags: ['#physics', '#archive'], ageDays: 65, excerpt: 'Early analogies between information entropy and star cooling.' },

  // Projects/Obsidian (10 notes)
  { id: 'Projects/Obsidian/Release-Checklist-v1.md', title: 'Release Checklist v1', folder: 'Projects/Obsidian', tags: ['#release', '#milestone'], ageDays: 0, excerpt: 'Final verification of plugin bundle, theme.css, and preview harness.' },
  { id: 'Projects/Obsidian/Plugin-Settings-Tab.md', title: 'Plugin Settings Tab', folder: 'Projects/Obsidian', tags: ['#obsidian', '#settings'], ageDays: 2, excerpt: 'Controls for Black Hole threshold, render quality, and dock reset.' },
  { id: 'Projects/Obsidian/File-Explorer-Cleanup.md', title: 'File Explorer Cleanup', folder: 'Projects/Obsidian', tags: ['#ui', '#minimal'], ageDays: 2, excerpt: 'Keep New Note & New Folder visible; tuck secondary actions on hover.' },
  { id: 'Projects/Obsidian/Keyboard-Shortcuts.md', title: 'Keyboard Shortcuts', folder: 'Projects/Obsidian', tags: ['#ux', '#shortcuts'], ageDays: 7, excerpt: 'Esc to close overlay, R to reset camera, Cmd+P for command palette.' },
  { id: 'Projects/Obsidian/Inter-SS03-Typography.md', title: 'Inter SS03 Typography', folder: 'Projects/Obsidian', tags: ['#typography', '#raycast'], ageDays: 7, excerpt: 'OpenType stylistic set ss03 with crisp 1px #242728 borders.' },
  { id: 'Projects/Obsidian/Theme-Manifest.md', title: 'Theme Manifest', folder: 'Projects/Obsidian', tags: ['#theme', '#obsidian'], ageDays: 18, excerpt: 'Obsidian theme registration and dark-mode surface ladder.' },
  { id: 'Projects/Obsidian/Mobile-Touch-Pass.md', title: 'Mobile Touch Pass', folder: 'Projects/Obsidian', tags: ['#mobile', '#ux'], ageDays: 18, excerpt: 'Pinch-to-zoom and tap selection considerations for iPad/Android.' },
  { id: 'Projects/Obsidian/Community-Plugin-PR.md', title: 'Community Plugin PR', folder: 'Projects/Obsidian', tags: ['#release', '#archive'], ageDays: 35, excerpt: 'Draft submission notes for the Obsidian community plugin directory.' },
  { id: 'Projects/Obsidian/Legacy-Ribbon-Icons.md', title: 'Legacy Ribbon Icons', folder: 'Projects/Obsidian', tags: ['#archive', '#ui'], ageDays: 65, excerpt: 'Old multi-row toolbar mockup replaced by the 7-icon Zen Dock.' },
  { id: 'Projects/Obsidian/Abandoned-Electron-Hack.md', title: 'Abandoned Electron Hack', folder: 'Projects/Obsidian', tags: ['#archive'], ageDays: 65, excerpt: 'Rejected native window transparency experiment.' },

  // Journal/Daily (9 notes)
  { id: 'Journal/Daily/2026-12-18.md', title: '2026-12-18', folder: 'Journal/Daily', tags: ['#daily', '#focus'], ageDays: 0, excerpt: 'Wired up the 3D GalaxyEngine with live Black Hole reignition.' },
  { id: 'Journal/Daily/2026-12-16.md', title: '2026-12-16', folder: 'Journal/Daily', tags: ['#daily'], ageDays: 2, excerpt: 'Refined accretion ring glow and Raycast translucent card blur.' },
  { id: 'Journal/Daily/2026-12-11.md', title: '2026-12-11', folder: 'Journal/Daily', tags: ['#daily'], ageDays: 7, excerpt: 'Switched Black Hole collapse threshold from 60 days to 30 days.' },
  { id: 'Journal/Daily/2026-11-30.md', title: '2026-11-30', folder: 'Journal/Daily', tags: ['#daily'], ageDays: 18, excerpt: 'Prototyped smooth camera fly-to easing on star selection.' },
  { id: 'Journal/Daily/2026-11-13.md', title: '2026-11-13', folder: 'Journal/Daily', tags: ['#daily', '#retro'], ageDays: 35, excerpt: 'Monthly review: pruned stale tasks and consolidated architecture.' },
  { id: 'Journal/Daily/2026-11-10.md', title: '2026-11-10', folder: 'Journal/Daily', tags: ['#daily'], ageDays: 35, excerpt: 'Notes on reducing visual noise in the left sidebar.' },
  { id: 'Journal/Daily/2026-10-14.md', title: '2026-10-14', folder: 'Journal/Daily', tags: ['#daily', '#archive'], ageDays: 65, excerpt: 'Initial brainstorm for turning Obsidian into a living universe.' },
  { id: 'Journal/Daily/2026-10-12.md', title: '2026-10-12', folder: 'Journal/Daily', tags: ['#daily', '#archive'], ageDays: 65, excerpt: 'Collected Raycast design tokens and surface contrast ratios.' },
  { id: 'Journal/Daily/2026-10-08.md', title: '2026-10-08', folder: 'Journal/Daily', tags: ['#daily', '#archive'], ageDays: 65, excerpt: 'Early sketches of draggable dock and collapsed tab strip.' },

  // Archive/Legacy (9 notes)
  { id: 'Archive/Legacy/Knowledge-Garden-v0.md', title: 'Knowledge Garden v0', folder: 'Archive/Legacy', tags: ['#garden', '#archive'], ageDays: 7, excerpt: 'Comparison between static evergreen notes and stellar lifecycles.' },
  { id: 'Archive/Legacy/Zettelkasten-Index.md', title: 'Zettelkasten Index', folder: 'Archive/Legacy', tags: ['#zettelkasten'], ageDays: 18, excerpt: 'Hub note linking core evergreen concepts across folders.' },
  { id: 'Archive/Legacy/Reading-List-2026.md', title: 'Reading List 2026', folder: 'Archive/Legacy', tags: ['#reading'], ageDays: 18, excerpt: 'Books on shaders, typography, and spatial interfaces.' },
  { id: 'Archive/Legacy/Unfinished-Essay.md', title: 'Unfinished Essay', folder: 'Archive/Legacy', tags: ['#writing', '#dormant'], ageDays: 35, excerpt: 'Dormant draft awaiting revision — currently a Black Hole!' },
  { id: 'Archive/Legacy/Cold-Storage-Ideas.md', title: 'Cold Storage Ideas', folder: 'Archive/Legacy', tags: ['#ideas', '#dormant'], ageDays: 35, excerpt: 'Half-baked concepts waiting to be reignited into active stars.' },
  { id: 'Archive/Legacy/Old-Tag-Taxonomy.md', title: 'Old Tag Taxonomy', folder: 'Archive/Legacy', tags: ['#taxonomy', '#archive'], ageDays: 65, excerpt: 'Previous hierarchical tag system before folder constellations.' },
  { id: 'Archive/Legacy/Deprecated-Templates.md', title: 'Deprecated Templates', folder: 'Archive/Legacy', tags: ['#templates', '#archive'], ageDays: 65, excerpt: 'Legacy templater snippets from 2025.' },
  { id: 'Archive/Legacy/Q3-Retrospective.md', title: 'Q3 Retrospective', folder: 'Archive/Legacy', tags: ['#retro', '#archive'], ageDays: 65, excerpt: 'Quarterly reflection now resting in deep galactic space.' },
  { id: 'Archive/Legacy/Singularity-Seed.md', title: 'Singularity Seed', folder: 'Archive/Legacy', tags: ['#blackhole', '#dormant'], ageDays: 65, excerpt: 'Edit this note in the overlay to reignite it into a radiant star.' },
];

const MOCK_LINKS_RAW: Array<[number, number]> = [
  // Core/Architecture internal
  [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [1, 3], [1, 7], [2, 6], [4, 5], [5, 8], [8, 9],
  // Research/Physics internal
  [10, 11], [10, 13], [10, 17], [11, 14], [11, 16], [12, 15], [12, 16], [13, 17], [17, 18], [18, 19],
  // Projects/Obsidian internal
  [20, 21], [20, 22], [20, 23], [20, 24], [21, 25], [22, 24], [23, 26], [25, 27], [27, 28], [28, 29],
  // Journal/Daily internal
  [30, 31], [31, 32], [32, 33], [33, 34], [34, 35], [35, 36], [36, 37], [37, 38],
  // Archive/Legacy internal
  [39, 40], [40, 41], [40, 42], [42, 43], [43, 44], [44, 45], [45, 46], [46, 47], [40, 47],
  // Cross-constellation bridges
  [0, 20], [0, 30], [1, 11], [1, 16], [3, 12], [4, 12], [5, 17], [5, 32],
  [6, 24], [10, 47], [14, 24], [15, 3], [20, 30], [22, 35], [30, 40], [32, 39],
  [34, 42], [36, 45], [41, 11], [43, 18],
];

export function createMockGalaxyData(blackHoleDays = 30): GalaxyData {
  const nowMs = Date.now();
  const degreeMap = new Map<string, number>();
  const links: NoteLink[] = [];

  for (const [sIdx, tIdx] of MOCK_LINKS_RAW) {
    const source = MOCK_SPECS[sIdx].id;
    const target = MOCK_SPECS[tIdx].id;
    links.push({ source, target });
    degreeMap.set(source, (degreeMap.get(source) ?? 0) + 1);
    degreeMap.set(target, (degreeMap.get(target) ?? 0) + 1);
  }

  const nodes: NoteNode[] = MOCK_SPECS.map((spec, idx) => {
    const mtime = nowMs - spec.ageDays * DAY_MS;
    const lifecycle = computeLifecycle(mtime, nowMs, blackHoleDays);
    let content = `# ${spec.title}\n\n${spec.excerpt}\n\n- **Folder:** \`${spec.folder}\`\n- **Tags:** ${spec.tags.join(' ')}\n- **Last modified:** ${spec.ageDays}d ago\n\nEdit this note and save to update its \`mtime\` and reignite a Black Hole into a radiant star.`;
    if (idx === 0 || idx === 47) {
      content += `\n\n## Summary\n\n${spec.excerpt}\n\n## Transcript Digest\n\n### User\n\nHow should we render **${spec.title}** inside the \`Stark Holo\` HUD and link it to [[Core/Architecture/Galaxy-Shader-Pipeline|Galaxy Shader Pipeline]]?\n\n### Antigravity\n\nUse the **J.A.R.V.I.S. Holographic Projection HUD** with:\n\n- Translucent cyan glass (\`rgba(5, 10, 18, 0.90)\`) and corner reticles\n- Floating \`holo-constellation-stage\` orbs for linked stars\n- Instant \`Raw Edit\` toggle to update \`mtime\` and reignite dormant nodes\n\n\`\`\`ts\nconst lifecycle = computeLifecycle(Date.now(), Date.now(), 30);\nengine.setHoloMode(true);\n\`\`\`\n\n### User\n\nLooks crisp — keep \`Esc\` and backdrop click closing cleanly.\n\n### Antigravity\n\nConfirmed: \`Holo View\` is default, \`Raw Edit\` preserves full Markdown editing, and **Black Hole** notes reignite immediately on save.`;
    }
    return {
      id: spec.id,
      title: spec.title,
      folder: spec.folder,
      tags: spec.tags,
      mtime,
      ageDays: lifecycle.ageDays,
      stage: lifecycle.stage,
      brightness: lifecycle.brightness,
      degree: degreeMap.get(spec.id) ?? 0,
      excerpt: spec.excerpt,
      content,
    };
  });

  return { nodes, links };
}
