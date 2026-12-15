/**
 * Extract request text from an A2A message as Jira sends it (test/fixtures/a2a/*-SendMessage.json):
 * parts[0].text = generic instruction; parts[1].data = invocation data (issue, invocationType, accountIds);
 * further data parts (browsing context; on mentions the comment body, exact key unrecorded).
 */
import type { JiraInvocationData, Message, Part } from '@regtrail/contracts';
import { adfToText, isAdf } from '../jira/adf.js';

const GENERIC_TEXT = [
  /^\s*You have been (assigned|mentioned)\b/i,
  /Analyze the details of the work item/i,
  /^\s*You have been invoked\b/i,
];

/** Keys whose values are identifiers/metadata, never request text. */
const SKIP_KEY =
  /^(id|ids|key|type|version|tenant|filename|mediaType|mimeType|product|invocationType|browsingContext|issue|url|href|self|localId|accessLevel)$|Id$|Ids$|AccountId$|accountId|Url$|url$/;

const SKIP_VALUE = [
  /^https?:\/\//i,
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  /^\d+:[0-9a-f-]{20,}$/i, // accountId
  /^ari:cloud:/i,
  /^ISSUE_[A-Z_]+$/,
  /^\s*$/,
];

export function isGenericText(t: string): boolean {
  return GENERIC_TEXT.some((r) => r.test(t));
}

/** Collects user-visible strings from a data part, skipping ids/accountIds/urls; ADF bodies are flattened. */
export function collectStrings(value: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 10 || value == null) return out;
  if (typeof value === 'string') {
    if (!SKIP_VALUE.some((r) => r.test(value))) out.push(value.trim());
    return out;
  }
  if (Array.isArray(value)) {
    for (const v of value) collectStrings(v, out, depth + 1);
    return out;
  }
  if (typeof value === 'object') {
    if (isAdf(value)) {
      const t = adfToText(value).trim();
      if (t) out.push(t);
      return out;
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SKIP_KEY.test(k)) continue;
      collectStrings(v, out, depth + 1);
    }
  }
  return out;
}

export interface ExtractedInvocation {
  invocationType: string;
  issueKey: string | null;
  issueId: string | null;
  summary: string;
  description: string;
  /** summary + description (assignments). */
  issueText: string;
  /** Non-generic text parts + strings found in data parts (comment body on mentions). */
  requestText: string;
  userAccountId: string | null;
  browsingUrl: string | null;
}

const isText = (p: Part): p is Extract<Part, { text: string }> => typeof (p as { text?: unknown }).text === 'string';
const isData = (p: Part): p is Extract<Part, { data: Record<string, unknown> }> =>
  !!(p as { data?: unknown }).data && typeof (p as { data?: unknown }).data === 'object';

export function extractInvocation(message: Message): ExtractedInvocation {
  const parts = Array.isArray(message.parts) ? message.parts : [];
  const texts = parts.filter(isText).map((p) => p.text);
  const dataParts = parts.filter(isData).map((p) => p.data);
  const inv = dataParts.find((d) => 'invocationType' in d || 'issue' in d) as JiraInvocationData | undefined;
  const fields = inv?.issue?.fields;
  const summary = typeof fields?.summary === 'string' ? fields.summary : '';
  const description = fields?.description == null ? '' : adfToText(fields.description).trim();
  const browsing = dataParts.find((d) => 'browsingContext' in d) as { browsingContext?: { url?: string } } | undefined;

  const strings: string[] = [];
  for (const t of texts) if (!isGenericText(t) && t.trim()) strings.push(t.trim());
  for (const d of dataParts) collectStrings(d, strings);
  const requestText = [...new Set(strings)].join('\n').trim();

  const key = typeof fields?.key === 'string' ? fields.key : null;
  return {
    invocationType:
      typeof inv?.invocationType === 'string'
        ? inv.invocationType
        : texts.length || dataParts.length
          ? 'CHAT'
          : 'UNKNOWN',
    issueKey: key,
    issueId: typeof inv?.issue?.id === 'string' ? inv.issue.id : null,
    summary,
    description,
    issueText: [summary, description].filter(Boolean).join('\n'),
    requestText,
    userAccountId: typeof inv?.userAccountId === 'string' ? inv.userAccountId : null,
    browsingUrl: browsing?.browsingContext?.url ?? null,
  };
}
