/** JSON-lines logger with redaction. Never pass tokens, keys or request bodies of /runner/* results. */

export interface Logger {
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

const SECRET_KEY =
  /^(authorization|x-forge-oauth-.*|x-regtrail-signature|cookie|set-cookie|.*token.*|.*secret.*|.*password.*|runnerkey|runner_key|.*apikey.*|debug_key|debugkey|key|signature)$/i;

/** Deep-copies `value`, replacing secret-looking fields with a length marker. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[depth]';
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY.test(k)) {
        out[k] = v === undefined || v === null || v === '' ? v : `<redacted:${String(v).length}>`;
      } else {
        out[k] = redact(v, depth + 1);
      }
    }
    return out;
  }
  if (typeof value === 'string' && /^Bearer\s+/i.test(value)) return '<redacted:bearer>';
  return value;
}

export function createLogger(
  opts: { write?: (line: string) => void; now?: () => Date; base?: Record<string, unknown> } = {},
): Logger {
  const write = opts.write ?? ((line: string) => process.stdout.write(line + '\n'));
  const now = opts.now ?? (() => new Date());
  const emit = (level: string, msg: string, fields?: Record<string, unknown>) => {
    const rec = {
      t: now().toISOString(),
      level,
      msg,
      ...(opts.base ?? {}),
      ...((redact(fields ?? {}) as object) ?? {}),
    };
    try {
      write(JSON.stringify(rec));
    } catch {
      write(JSON.stringify({ t: rec.t, level, msg }));
    }
  };
  return {
    info: (m, f) => emit('info', m, f),
    warn: (m, f) => emit('warn', m, f),
    error: (m, f) => emit('error', m, f),
  };
}

export const silentLogger: Logger = { info() {}, warn() {}, error() {} };

/** Error -> loggable fields, without stack-embedded secrets. */
export function errFields(e: unknown): Record<string, unknown> {
  if (e instanceof Error)
    return { err: e.message, errName: e.name, ...('code' in e ? { code: (e as { code: unknown }).code } : {}) };
  return { err: String(e) };
}
