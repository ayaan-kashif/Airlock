// Bundles every Forge entrypoint with esbuild to catch missing imports or unsupported syntax before deploy.
const esbuild = require('esbuild');
const entries = [
  ['src/triggers/index.ts', 'node'], ['src/workers/index.ts', 'node'], ['src/resolvers/index.ts', 'node'], ['src/actions/index.ts', 'node'],
  ['src/frontend/trust-panel.tsx', 'browser'], ['src/frontend/blast-radius.tsx', 'browser'], ['src/frontend/admin.tsx', 'browser'],
];
(async () => {
  let bad = 0;
  for (const [file, platform] of entries) {
    try {
      const r = await esbuild.build({ entryPoints: [file], bundle: true, write: false, platform, format: 'cjs', target: 'es2022', jsx: 'automatic', logLevel: 'silent' });
      console.log('ok  ', file, (r.outputFiles[0].contents.length / 1024).toFixed(0) + ' KB');
    } catch (e) {
      bad++;
      console.log('FAIL', file, e.errors?.[0]?.text ?? e.message);
    }
  }
  process.exit(bad ? 1 : 0);
})();
