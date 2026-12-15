import type { Kri, RiskTier } from '@regtrail/contracts';

/** high: any breach > 10 pts below threshold or >= 2 breached KRIs; elevated: any breach or trend alert; else normal. */
export function riskTier(kris: Kri[]): RiskTier {
  const breached = kris.filter((k) => k.breached);
  if (breached.length >= 2) return 'high';
  if (breached.some((k) => k.value !== null && k.threshold - k.value > 0.1 + 1e-9)) return 'high';
  if (breached.length > 0 || kris.some((k) => k.trendAlert)) return 'elevated';
  return 'normal';
}
