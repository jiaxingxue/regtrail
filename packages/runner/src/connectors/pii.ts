/**
 * PII screen run by every connector before any row is normalized. Rejects sources that carry consumer
 * identifiers (names, emails, card numbers, account numbers, SSNs, phone numbers, addresses). Reasons name the
 * column and row number only — never the offending value.
 */

const COLUMN_RULES: { kind: string; test: (n: string) => boolean }[] = [
  {
    kind: 'name',
    test: (n) =>
      n === 'name' ||
      /(^|_)(first|last|full|middle|given|family|sur|customer|consumer|cardholder|holder|member|client|user)_?name($|_)/.test(
        n,
      ) ||
      /^(firstname|lastname|fullname|surname)$/.test(n),
  },
  { kind: 'email', test: (n) => /(^|_)e_?mail($|_|_?addr)/.test(n) || n.includes('email') },
  { kind: 'card number (PAN)', test: (n) => /(^|_)pan($|_)/.test(n) || /card_?(number|num|no|nbr)($|_)/.test(n) },
  { kind: 'account number', test: (n) => /(^|_)(account|acct)_?(number|num|no|nbr)($|_)/.test(n) },
  { kind: 'SSN', test: (n) => /(^|_)ssn($|_)/.test(n) || n.includes('social_security') },
  { kind: 'phone number', test: (n) => /phone|telephone|(^|_)mobile($|_)/.test(n) },
  { kind: 'address', test: (n) => /(^|_)address($|_)|(^|_)street($|_)|addr_?line/.test(n) },
  { kind: 'date of birth', test: (n) => /(^|_)dob($|_)|date_of_birth|birth_?date/.test(n) },
];

/** 'firstName' / 'First Name' / 'first-name' -> 'first_name'. */
export function normalizeColumnName(col: string): string {
  return col
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function luhnOk(digits: string): boolean {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
// 13–19 digits, optionally grouped with single spaces or dashes (e.g. 4111 1111 1111 1111).
const PAN_CANDIDATE_RE = /\d(?:[ -]?\d){12,18}/g;

/** True when the string contains a 13–19 digit run that passes the Luhn check. */
export function looksLikePan(s: string): boolean {
  PAN_CANDIDATE_RE.lastIndex = 0;
  for (const m of s.matchAll(PAN_CANDIDATE_RE)) {
    const digits = m[0].replace(/[ -]/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhnOk(digits)) return true;
    // Also try every 13–19 window of a longer pure run.
    if (digits.length > 19) {
      for (let len = 13; len <= 19; len++) {
        for (let i = 0; i + len <= digits.length; i++) if (luhnOk(digits.slice(i, i + len))) return true;
      }
    }
  }
  return false;
}

export function looksLikeEmail(s: string): boolean {
  return EMAIL_RE.test(s);
}

export function screenForPii(
  columns: string[],
  sampleRows: Record<string, unknown>[],
): { ok: true } | { ok: false; reason: string } {
  for (const col of columns) {
    const n = normalizeColumnName(col);
    for (const rule of COLUMN_RULES) {
      if (rule.test(n)) {
        return {
          ok: false,
          reason: `Source rejected: column "${col}" looks like consumer personal data (${rule.kind}). Remove it or export a tokenized view.`,
        };
      }
    }
  }
  for (let i = 0; i < sampleRows.length; i++) {
    const row = sampleRows[i]!;
    for (const [col, v] of Object.entries(row)) {
      if (v === null || v === undefined) continue;
      const s = typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : null;
      if (s === null || s.length < 6) continue;
      if (looksLikeEmail(s)) {
        return {
          ok: false,
          reason: `Source rejected: column "${col}" row ${i + 1} contains a value that looks like an email address.`,
        };
      }
      if (/\d{13}/.test(s.replace(/[ -]/g, '')) && looksLikePan(s)) {
        return {
          ok: false,
          reason: `Source rejected: column "${col}" row ${i + 1} contains a value that looks like a card number (PAN).`,
        };
      }
    }
  }
  return { ok: true };
}
