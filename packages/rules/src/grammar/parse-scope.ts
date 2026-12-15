import type { ScopeContext, ScopeParseResult } from '@regtrail/contracts';

export function parseScope(_text: string, _ctx: ScopeContext): ScopeParseResult {
  return { kind: 'unrecognized', reason: 'Scope grammar not implemented yet', examples: [] };
}
