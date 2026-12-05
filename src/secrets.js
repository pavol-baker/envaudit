// Real credentials that sometimes end up in .env.example by accident.
// Deliberately high-precision: we only flag well-known key formats.

const PATTERNS = [
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['Stripe live key', /\b(?:sk|rk)_live_[0-9a-zA-Z]{20,}\b/],
  ['GitHub token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b/],
  ['GitLab token', /\bglpat-[A-Za-z0-9_-]{20,}\b/],
  ['Slack token', /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/],
  ['Slack webhook', /hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{20,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{20,}\b/],
  ['OpenAI API key', /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}\b/],
  ['SendGrid key', /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/],
  ['Twilio key', /\bSK[0-9a-f]{32}\b/],
  ['npm token', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['Private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY/],
  ['Connection string with password', /\b[a-z][a-z0-9+]*:\/\/[^:\s/@]+:(?!password\b|pass\b|secret\b|changeme\b|postgres\b|root\b|example\b|\$\{|<|\*)[^@\s]{6,}@(?!localhost\b|127\.0\.0\.1\b|db\b|postgres\b|mysql\b|redis\b|mongo\b|host\b|example\.)/i],
];

/** @returns {string|null} a description of the secret found, or null */
export function detectSecret(value) {
  if (!value || value.length < 16) return null;
  if (/example|placeholder|xxxx|your[_-]/i.test(value)) return null; // documented dummy values
  for (const [label, re] of PATTERNS) if (re.test(value)) return label;
  return null;
}
