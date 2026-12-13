import { normalise } from './normalise';
import { RULES, excerptFor, severityOf, type RuleCtx } from './rules';
import {
  THRESHOLD_QUARANTINE,
  THRESHOLD_SUSPICIOUS,
  type Finding,
  type ScanInput,
  type ScanOptions,
  type ScanResult,
  type TrustLabel,
} from './types';

export * from './types';
export { normalise } from './normalise';
export { RULES, redactSecrets } from './rules';
export { defang, clip, maskSecret } from './utils';

export function labelFor(score: number, provenance: ScanInput['provenance']): TrustLabel {
  if (score >= THRESHOLD_QUARANTINE) return 'quarantined';
  if (score >= THRESHOLD_SUSPICIOUS) return 'suspicious';
  return provenance === 'customer' ? 'external' : 'trusted';
}

/**
 * Run the detection pipeline: normalise -> decode -> match -> score -> label.
 * Score = min(100, sum of weights of distinct rules + p + a).
 * In egress scope the egress rules run instead of R-01..R-10 (E-01 replaces R-05).
 */
export function scan(input: ScanInput, opts: ScanOptions = {}): ScanResult {
  const scope = input.scope ?? 'inbound';
  const doc = normalise(input.content);
  const ctx: RuleCtx = {
    doc,
    provenance: input.provenance,
    projectKey: input.projectKey,
    requestRisky: input.requestRisky,
    authorType: input.authorType,
    internalHosts: opts.internalHosts ?? [],
  };
  const disabled = new Set(opts.disabledRules ?? []);
  const findings: Finding[] = [];
  let ruleScore = 0;

  for (const rule of RULES) {
    if (rule.scope !== scope || disabled.has(rule.id.replace(/e$/, ''))) continue;
    const hits = rule.run(ctx);
    if (!hits.length) continue;
    // Each distinct rule counts once; R-04 can double when the hidden span carries instructions.
    const w = Math.max(rule.weight, ...hits.map((h) => h.weight ?? 0));
    ruleScore += w;
    for (const h of hits.slice(0, 3)) {
      findings.push({
        ruleId: rule.id === 'R-06e' ? 'R-06' : rule.id,
        name: rule.name,
        severity: severityOf(w),
        weight: w,
        reason: h.note ? `${rule.reason} (${h.note})` : rule.reason,
        excerpt: excerptFor(h),
        start: h.start,
        end: h.end,
        source: h.source ?? 'text',
      });
    }
  }

  const p = input.provenance === 'customer' ? 10 : 0;
  const a = opts.llmAdjustment ?? 0;
  // Provenance alone must not make a clean item Suspicious: only add it when something matched.
  const score = Math.max(0, Math.min(100, ruleScore + (ruleScore > 0 ? p : 0) + a));
  return {
    score,
    ruleScore,
    label: labelFor(score, input.provenance),
    findings,
    provenanceWeight: ruleScore > 0 ? p : 0,
    truncated: doc.truncated,
    actionable: score >= THRESHOLD_SUSPICIOUS,
  };
}
