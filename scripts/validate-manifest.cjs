// Validates manifest.yml with Forge's own manifest validators (works without login).
const { validate } = require('@forge/manifest');
validate(false, undefined).then((r) => {
  console.log('success:', r.success);
  for (const e of r.errors ?? []) console.log('ERROR', e.reference ?? '', '|', e.message, '|', e.fix ?? '', e.line ?? '');
  for (const w of r.warnings ?? []) console.log('WARN ', w.message ?? JSON.stringify(w));
  process.exit(0);
}).catch((e) => { console.error('threw', e.message); process.exit(1); });
