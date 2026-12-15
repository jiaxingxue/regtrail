import { describe, expect, it } from 'vitest';
import { screenForPii } from '../src/index.js';

describe('screenForPii', () => {
  it('accepts tokenized, synthetic data', () => {
    expect(
      screenForPii(
        ['case_ref', 'partner_id', 'amount_cents', 'notice_received_date', 'issue_category', 'partner_name'],
        [{ case_ref: 'KST-2b8c44', partner_id: 'kestrel', amount_cents: '1250', notice_received_date: '2026-11-02' }],
      ),
    ).toEqual({ ok: true });
  });

  it.each([
    'name',
    'first_name',
    'LastName',
    'Full Name',
    'cardholder_name',
    'email',
    'Email_Address',
    'pan',
    'card_number',
    'CardNumber',
    'account_number',
    'acct_no',
    'ssn',
    'phone',
    'phone_number',
    'mobile',
    'address',
    'street_address',
    'date_of_birth',
  ])('rejects a column named %s', (col) => {
    const r = screenForPii(['case_ref', col], []);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain(`"${col}"`);
  });

  it('rejects a Luhn-valid card number in any column without echoing it', () => {
    const pan = '4111111111111111'; // well-known test PAN (synthetic)
    const r = screenForPii(['case_ref', 'notes'], [{ case_ref: 'KST-2b8c44', notes: `ref ${pan}` }]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toMatch(/card number/);
      expect(r.reason).toContain('row 1');
      expect(r.reason).not.toContain(pan);
    }
    const spaced = screenForPii(['memo'], [{ memo: '4111 1111 1111 1111' }]);
    expect(spaced.ok).toBe(false);
  });

  it('ignores long digit runs that fail Luhn', () => {
    expect(screenForPii(['batch'], [{ batch: '4111111111111112' }]).ok).toBe(true);
    expect(screenForPii(['amount_cents'], [{ amount_cents: 123456789 }]).ok).toBe(true);
  });

  it('rejects email-looking values without echoing them', () => {
    const email = 'someone@example.com';
    const r = screenForPii(['memo'], [{ memo: 'ok' }, { memo: email }]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toContain('row 2');
      expect(r.reason).not.toContain(email);
    }
  });
});
