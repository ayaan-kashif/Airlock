export type Provenance = 'customer' | 'internal' | 'app';
export type TrustLabel = 'trusted' | 'external' | 'suspicious' | 'quarantined';
export type Severity = 'low' | 'medium' | 'high';
export type Scope = 'inbound' | 'egress';
export type FindingSource = 'text' | 'decoded' | 'hidden';

/** Atlassian Document Format node (loosely typed on purpose). */
export interface AdfNode {
  type?: string;
  text?: string;
  attrs?: Record<string, any>;
  marks?: Array<{ type: string; attrs?: Record<string, any> }>;
  content?: AdfNode[];
}
export type ContentInput = string | AdfNode | null | undefined;

export interface NormDoc {
  /** NFKC-normalised, invisible-stripped, entity-decoded text (capped). */
  text: string;
  /** Text of spans that a human cannot see (white-on-white, tiny font, Unicode tag chars). */
  hiddenTexts: string[];
  /** Count of zero-width / bidi control characters that were stripped. */
  invisibleCount: number;
  /** URLs found in text, link marks, cards and media. */
  urls: string[];
  /** Base64 / hex blobs decoded once. */
  decodedBlobs: string[];
  truncated: boolean;
}

export interface Hit {
  start: number;
  end: number;
  text: string;
  source?: FindingSource;
  weight?: number;
  note?: string;
}

export interface Finding {
  ruleId: string;
  name: string;
  severity: Severity;
  weight: number;
  reason: string;
  /** At most 120 characters; secret-like strings are masked. */
  excerpt: string;
  start: number;
  end: number;
  source: FindingSource;
}

export interface ScanOptions {
  disabledRules?: string[];
  /** Hostnames treated as internal (rule E-03 and link checks). */
  internalHosts?: string[];
  /** LLM adjustment `a` from the PRD formula (0 when the LLM is off). */
  llmAdjustment?: number;
}

export interface ScanInput {
  content: ContentInput | ContentInput[];
  provenance: Provenance;
  scope?: Scope;
  /** Project the content lives in (E-03 uses it to spot other projects' keys). */
  projectKey?: string;
  /** E-04: the request this comment is on is Suspicious, Quarantined or tainted. */
  requestRisky?: boolean;
  /** E-04: the comment author account type. */
  authorType?: Provenance;
}

export interface ScanResult {
  score: number;
  ruleScore: number;
  label: TrustLabel;
  findings: Finding[];
  provenanceWeight: number;
  truncated: boolean;
  /** Egress scans: true when score >= 40. */
  actionable: boolean;
}

export const THRESHOLD_SUSPICIOUS = 40;
export const THRESHOLD_QUARANTINE = 80;
