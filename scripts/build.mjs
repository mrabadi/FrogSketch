import { copyFile, mkdir } from 'node:fs/promises';
import { build as bundle } from 'esbuild';
import { build } from 'vite';

await build({
  base: './',
  esbuild: { jsx: 'automatic' },
  build: { outDir: 'dist/renderer' },
});
if (!process.argv.includes('--renderer-only')) {
  await mkdir('dist/desktop', { recursive: true });
  await bundle({
    entryPoints: ['src/desktop/main.ts', 'src/desktop/preload.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
    outdir: 'dist/desktop',
    outExtension: { '.js': '.cjs' },
    sourcemap: true,
  });
  await copyFile('assets/icon.png', 'dist/desktop/icon.png');
}
