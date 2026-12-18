// Writes one 1280x720 HTML title card per scene; render-cards.ps1 turns them into PNGs with headless Edge.
const fs = require('fs');
const path = require('path');
const cards = {
  c01: { tag: 'Codegeist 2026 · Forge app for Jira & JSM', title: 'Airlock', sub: 'Every ticket is now a prompt.<br>Airlock checks it before your AI agents do.' },
  c02: { tag: 'The problem', title: 'Agents read what anyone can write', sub: 'Customers write tickets. AI agents read them.<br>Hidden text in a ticket can steer an agent into leaking data.' },
  c08: { tag: 'Beyond Jira screens', title: 'Agents can check first', sub: 'Airlock Sentinel (read-only Rovo agent) · a reusable skill<br>MCP preflight tool · Teamwork Graph blast radius' },
  c09: { tag: 'Honest results', title: 'One layer, not a silver bullet', sub: 'Blind stress test: 60% recall at first → 100%, 0 false alarms after fixes.<br>Real attackers rephrase. 57 automated tests, tested live on Jira. Runs on Atlassian.' },
  c10: { tag: 'github.com/ayaan-kashif/Airlock', title: 'Airlock', sub: 'Every ticket is now a prompt.<br>Check it before your agents do.' },
};
const css = `html,body{margin:0;width:1280px;height:720px;overflow:hidden}body{background:#0B1F3A;font-family:"Segoe UI",Arial,sans-serif;color:#fff;position:relative}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.05) 1px,transparent 1px);background-size:40px 40px}
.wrap{position:absolute;left:96px;right:96px;top:50%;transform:translateY(-50%)}.tag{display:inline-block;background:#1D7AFC;padding:8px 18px;border-radius:6px;font-size:24px;font-weight:600}
h1{font-size:84px;margin:28px 0 18px;letter-spacing:-2px;line-height:1.05}p{font-size:36px;margin:0;color:#C7D7F0;line-height:1.35}`;
for (const [id, c] of Object.entries(cards)) {
  fs.writeFileSync(path.join(__dirname, 'cards', `${id}.html`), `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div class="grid"></div><div class="wrap"><span class="tag">${c.tag}</span><h1>${c.title}</h1><p>${c.sub}</p></div></body></html>`);
}
console.log('cards:', Object.keys(cards).join(' '));
