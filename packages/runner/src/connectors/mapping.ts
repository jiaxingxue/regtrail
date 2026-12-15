import { readFile } from 'node:fs/promises';
import { canonicalJson, sha256Hex } from '../canonical.js';
import { SafeRunnerError } from '../errors.js';
import { normalizeColumnName } from './pii.js';

/** A mapping entry: a source column name, or `{ column, unit }` for money columns held in dollars. */
export type MappingEntry = string | { column: string; unit?: 'cents' | 'dollars' };

/** Mapping file: `{ "disputes": { "<canonicalField>": "<sourceColumn>" }, "complaints": { ... } }`. */
export interface MappingFile {
  disputes?: Record<string, MappingEntry>;
  complaints?: Record<string, MappingEntry>;
}

export async function loadMapping(mappingPath: string | undefined): Promise<MappingFile> {
  if (!mappingPath) return {};
  let text: string;
  try {
    text = await readFile(mappingPath, 'utf8');
  } catch {
    throw new SafeRunnerError('MAPPING_ERROR', 'Mapping file could not be read');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SafeRunnerError('MAPPING_ERROR', 'Mapping file is not valid JSON');
  }
  return validateMapping(parsed);
}

export function validateMapping(parsed: unknown): MappingFile {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SafeRunnerError(
      'MAPPING_ERROR',
      'Mapping file must be a JSON object with "disputes" and/or "complaints"',
    );
  }
  const out: MappingFile = {};
  for (const section of ['disputes', 'complaints'] as const) {
    const s = (parsed as Record<string, unknown>)[section];
    if (s === undefined) continue;
    if (!s || typeof s !== 'object' || Array.isArray(s)) {
      throw new SafeRunnerError(
        'MAPPING_ERROR',
        `Mapping "${section}" must be an object of canonicalField -> sourceColumn`,
      );
    }
    const entries: Record<string, MappingEntry> = {};
    for (const [field, v] of Object.entries(s as Record<string, unknown>)) {
      if (typeof v === 'string' && v.length > 0) entries[field] = v;
      else if (
        v &&
        typeof v === 'object' &&
        typeof (v as { column?: unknown }).column === 'string' &&
        [undefined, 'cents', 'dollars'].includes((v as { unit?: string }).unit)
      ) {
        const e = v as { column: string; unit?: 'cents' | 'dollars' };
        entries[field] = e.unit ? { column: e.column, unit: e.unit } : { column: e.column };
      } else {
        throw new SafeRunnerError(
          'MAPPING_ERROR',
          `Mapping "${section}.${field}" must be a column name or {column, unit}`,
        );
      }
    }
    out[section] = entries;
  }
  return out;
}

/** sha256 over canonicalJson(mapping); the identity mapping hashes as `{}`. */
export function mappingHash(mapping: MappingFile): string {
  return sha256Hex(canonicalJson(mapping));
}

export interface ResolvedColumn {
  field: string;
  /** Source column, or null when absent (nullable fields become null). */
  column: string | null;
  unit: 'cents' | 'dollars';
}

/**
 * Resolves canonical fields to source columns: explicit mapping first, otherwise a column whose normalized name
 * matches the field (caseRef ~ case_ref ~ CaseRef). Throws when a mapped column is missing or a required field
 * has no column.
 */
export function resolveColumns(
  section: 'disputes' | 'complaints',
  fields: readonly { name: string; required: boolean }[],
  mapping: Record<string, MappingEntry> | undefined,
  columns: string[],
): ResolvedColumn[] {
  const byNorm = new Map<string, string>();
  for (const c of columns) if (!byNorm.has(normalizeColumnName(c))) byNorm.set(normalizeColumnName(c), c);
  const known = new Set(fields.map((f) => f.name));
  for (const key of Object.keys(mapping ?? {})) {
    if (!known.has(key))
      throw new SafeRunnerError('MAPPING_ERROR', `Mapping "${section}.${key}" is not a canonical field`);
  }
  return fields.map((f) => {
    const entry = mapping?.[f.name];
    if (entry !== undefined) {
      const col = typeof entry === 'string' ? entry : entry.column;
      const unit = typeof entry === 'string' ? 'cents' : (entry.unit ?? 'cents');
      const actual = columns.includes(col) ? col : byNorm.get(normalizeColumnName(col));
      if (!actual) {
        throw new SafeRunnerError(
          'MAPPING_ERROR',
          `Mapping "${section}.${f.name}" points to column "${col}", which is not in the source`,
        );
      }
      return { field: f.name, column: actual, unit };
    }
    const actual = byNorm.get(normalizeColumnName(f.name)) ?? null;
    if (!actual && f.required) {
      throw new SafeRunnerError(
        'MAPPING_ERROR',
        `Source for ${section} has no column for required field "${f.name}"; add it to the mapping file`,
      );
    }
    return { field: f.name, column: actual, unit: 'cents' };
  });
}
