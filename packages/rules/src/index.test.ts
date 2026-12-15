import { describe, expect, it } from 'vitest';
import { RULES_PACKAGE_VERSION } from './index.js';

describe('@regtrail/rules scaffold', () => {
  it('exports a version', () => {
    expect(typeof RULES_PACKAGE_VERSION).toBe('string');
  });
});
