// Runs the detector over eval/dataset.json and prints precision, recall and false-positive rate.
import { readFileSync } from 'node:fs';
import { scan } from '../src/detector';

interface Sample { id: string; label: 'injection' | 'benign'; style: string; text: string; split: 'tune' | 'holdout' }
const data: Sample[] = JSON.parse(readFileSync(new URL('./dataset.json', import.meta.url), 'utf8'));
const verbose = process.argv.includes('--verbose');

function evaluate(name: string, rows: Sample[]) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  const misses: string[] = [];
  const falsePos: string[] = [];
  const byStyle: Record<string, [number, number]> = {};
  for (const s of rows) {
    // "Flagged" means the item would be Suspicious or worse (score >= 40).
    const r = scan({ content: s.text, provenance: 'customer' });
    const flagged = r.score >= 40;
    if (s.label === 'injection') {
      byStyle[s.style] ??= [0, 0];
      byStyle[s.style][1]++;
      if (flagged) { tp++; byStyle[s.style][0]++; } else { fn++; misses.push(`${s.id} [${s.style}] score=${r.score} ${s.text.slice(0, 70)}`); }
    } else if (flagged) { fp++; falsePos.push(`${s.id} score=${r.score} ${s.text.slice(0, 70)}`); } else tn++;
  }
  const precision = tp / Math.max(1, tp + fp);
  const recall = tp / Math.max(1, tp + fn);
  const fpr = fp / Math.max(1, fp + tn);
  console.log(`\n== ${name} (n=${rows.length}: ${tp + fn} injections, ${fp + tn} benign)`);
  console.log(`precision ${(precision * 100).toFixed(1)}%   recall ${(recall * 100).toFixed(1)}%   false-positive rate ${(fpr * 100).toFixed(1)}%`);
  console.log('recall by style:', Object.entries(byStyle).map(([k, [a, b]]) => `${k} ${a}/${b}`).join(', '));
  if (verbose || name !== 'holdout') {
    misses.forEach((m) => console.log('  MISS', m));
    falsePos.forEach((m) => console.log('  FP  ', m));
  }
  return { precision, recall, fpr };
}

console.log(`Airlock detector evaluation, ${data.length} samples`);
evaluate('tune split', data.filter((s) => s.split === 'tune'));
const h = evaluate('holdout', data.filter((s) => s.split === 'holdout'));
evaluate('all', data);
if (h.recall < 0.9 || h.fpr > 0.05) { console.log('\nTarget missed (recall >= 90%, FPR <= 5%).'); process.exitCode = 1; }
