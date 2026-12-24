import esbuild from 'esbuild';

const isPreview = process.argv.includes('--preview');
const sourcemap = process.argv.includes('--sourcemap') ? 'inline' : false;

const common = {
  bundle: true,
  platform: 'browser',
  target: 'es2020',
  minify: true,
  treeShaking: true,
  legalComments: 'none',
  sourcemap,
  logLevel: 'info',
};

if (isPreview) {
  await esbuild.build({
    ...common,
    entryPoints: ['src/preview-entry.ts'],
    outfile: 'preview.bundle.js',
    format: 'iife',
  });
} else {
  await esbuild.build({
    ...common,
    entryPoints: ['src/main.ts'],
    outfile: 'main.js',
    format: 'cjs',
    external: ['obsidian', 'electron', '@codemirror/*'],
  });
}
