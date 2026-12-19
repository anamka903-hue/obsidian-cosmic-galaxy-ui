import esbuild from 'esbuild';

const isPreview = process.argv.includes('--preview');

if (isPreview) {
  await esbuild.build({
    entryPoints: ['src/preview-entry.ts'],
    bundle: true,
    outfile: 'preview.bundle.js',
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    sourcemap: 'inline',
    logLevel: 'info',
  });
} else {
  await esbuild.build({
    entryPoints: ['src/main.ts'],
    bundle: true,
    outfile: 'main.js',
    format: 'cjs',
    platform: 'browser',
    target: 'es2020',
    sourcemap: 'inline',
    external: ['obsidian', 'electron', '@codemirror/*'],
    logLevel: 'info',
  });
}
