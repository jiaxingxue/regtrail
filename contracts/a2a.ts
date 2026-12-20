/**
 * A2A 1.0 JSON-RPC types as Jira actually sends/accepts them.
 * DERIVED FROM test/fixtures/a2a/*.json (recorded Dec 14, 2026) and the spike gateway (accepted by Jira).
 * Normative enum names cross-checked against a2aproject/A2A specification/a2a.proto (v1.0).
 * COORDINATOR-OWNED.
 *
 * Verified (fixtures / spike):  SendMessage request, GetTask request, unwrapped GetTask result,
 *   TASK_STATE_WORKING / COMPLETED / CANCELED, ROLE_AGENT message, artifacts, push callback body.
 * UNVERIFIED (flagged in docs/build-log/NEEDS-CHRIS.md):  TASK_STATE_INPUT_REQUIRED rendering in Jira, and how the user's
 *   reply arrives (expected: a new SendMessage whose message.taskId / contextId = the paused task's ids).
 */

// ----------------------------------------------------------------------------- JSON-RPC envelope

export interface JsonRpcRequest<M extends string = string, P = unknown> {
  jsonrpc: '2.0';
  id: string | number;
  method: M;
  params: P;
}

export interface JsonRpcSuccess<R> {
  jsonrpc: '2.0';
  id: string | number;
  result: R;
}

export interface JsonRpcError {
  jsonrpc: '2.0';
  id: string | number | null;
  error: { code: number; message: string; data?: unknown };
}

/** JSON-RPC / A2A error codes the gateway uses. */
export const A2A_ERRORS = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL: -32603,
  TASK_NOT_FOUND: -32001,
  TASK_NOT_CANCELABLE: -32002,
} as const;

/** Header Jira sends on every A2A call. */
export const A2A_VERSION_HEADER = 'a2a-version';
export const A2A_VERSION = '1.0';

// ----------------------------------------------------------------------------- Parts and messages

export interface PartBase {
  metadata?: Record<string, unknown>;
  /** Jira sends "" for these. */
  filename?: string;
  mediaType?: string;
}
export interface TextPart extends PartBase {
  text: string;
}
export interface DataPart extends PartBase {
  data: Record<string, unknown>;
}
export type Part = TextPart | DataPart;

export type Role = 'ROLE_USER' | 'ROLE_AGENT';

export interface Message {
  messageId: string;
  /** "" on a new conversation (fixture). */
  contextId?: string;
  /** "" on a new task (fixture). Set to the paused task id when Jira continues an INPUT_REQUIRED task (unverified). */
  taskId?: string;
  role: Role;
  parts: Part[];
  metadata?: Record<string, unknown>;
  extensions?: string[];
  referenceTaskIds?: string[];
}

// ----------------------------------------------------------------------------- Jira data parts

export type InvocationType =
  | 'ISSUE_ASSIGNMENT'
  | 'ISSUE_COMMENT_MENTION'
  // Seen in Atlassian docs / design, not yet recorded in a fixture:
  | 'ISSUE_WORKFLOW_ASSIGNMENT'
  | 'ISSUE_MANUAL_TRIGGER'
  | 'AUTOMATION'
  | 'CHAT'
  | (string & {});

/** parts[1].data on assignment (fixture). On mention, the comment body is in a data part too (spikes K11). */
export interface JiraInvocationData {
  userAccountId: string;
  agentAccountId: string;
  issue: {
    id: string;
    fields: {
      key: string;
      summary: string;
      /** Plain string in the fixture (""); may be ADF in other cases — parse both. */
      description: string | Record<string, unknown> | null;
      [k: string]: unknown;
    };
  };
  invocationType: InvocationType;
  /** Comment body on ISSUE_COMMENT_MENTION — exact key not recorded; search all data parts for text. */
  [k: string]: unknown;
}

/** parts[2].data (metadata.mediaType application/vnd.atlassian.rovo.browsing-context+json). */
export interface BrowsingContextData {
  browsingContext: { url: string; product: 'jira' | 'confluence' | (string & {}) };
}
export const BROWSING_CONTEXT_MEDIA_TYPE = 'application/vnd.atlassian.rovo.browsing-context+json';

// ----------------------------------------------------------------------------- SendMessage

export interface PushNotificationConfig {
  tenant?: string;
  /** "convoai-placeholder-push-config" in the fixture. */
  id: string;
  taskId?: string;
  /** https://a2a.atlassian.com/v1/forge/callback/push/<cloudId>/<uuid> */
  url: string;
  authentication: { scheme: 'ForgeToken' | (string & {}) };
}

export interface SendMessageConfiguration {
  acceptedOutputModes?: string[];
  taskPushNotificationConfig?: PushNotificationConfig;
  /** true in the fixture: respond at once with a WORKING task, then push. */
  returnImmediately?: boolean;
}

export interface SendMessageParams {
  tenant?: string;
  message: Message;
  configuration?: SendMessageConfiguration;
  metadata?: Record<string, unknown>;
}

export type SendMessageRequest = JsonRpcRequest<'SendMessage', SendMessageParams>;

/** Response shape accepted by Jira (spike): result wraps the task. */
export interface SendMessageResult {
  task: Task;
}

// ----------------------------------------------------------------------------- GetTask / CancelTask

export interface GetTaskParams {
  tenant?: string;
  id: string;
  historyLength?: number;
}
export type GetTaskRequest = JsonRpcRequest<'GetTask', GetTaskParams>;
/** UNWRAPPED: `result` is the Task itself (verified: GETTASK_WRAP=false). */
export type GetTaskResult = Task;

export interface CancelTaskParams {
  tenant?: string;
  id: string;
}
export type CancelTaskRequest = JsonRpcRequest<'CancelTask', CancelTaskParams>;
export type CancelTaskResult = Task;

// ----------------------------------------------------------------------------- Task

export type TaskState =
  | 'TASK_STATE_SUBMITTED'
  | 'TASK_STATE_WORKING'
  | 'TASK_STATE_COMPLETED'
  | 'TASK_STATE_FAILED'
  | 'TASK_STATE_CANCELED'
  | 'TASK_STATE_INPUT_REQUIRED' // UNVERIFIED in Jira
  | 'TASK_STATE_REJECTED'
  | 'TASK_STATE_AUTH_REQUIRED';

export const TERMINAL_STATES: readonly TaskState[] = [
  'TASK_STATE_COMPLETED',
  'TASK_STATE_FAILED',
  'TASK_STATE_CANCELED',
  'TASK_STATE_REJECTED',
];
/** Interrupted (non-terminal) states per a2a.proto. */
export const INTERRUPTED_STATES: readonly TaskState[] = ['TASK_STATE_INPUT_REQUIRED', 'TASK_STATE_AUTH_REQUIRED'];

export interface TaskStatus {
  state: TaskState;
  /** For INPUT_REQUIRED: a ROLE_AGENT message whose text asks the question and lists the options. */
  message?: Message;
  timestamp: string;
}

export interface Artifact {
  artifactId: string;
  name: string;
  description?: string;
  parts: Part[];
  metadata?: Record<string, unknown>;
}

export interface Task {
  id: string;
  contextId: string;
  status: TaskStatus;
  artifacts?: Artifact[];
  history?: Message[];
  metadata?: Record<string, unknown>;
}

// ----------------------------------------------------------------------------- Push callback

/**
 * POST <taskPushNotificationConfig.url>
 * Authorization: Bearer <x-forge-oauth-user token from the SendMessage that created/continued the task>
 * Expected 202. Retry on 429/502/503 honoring Retry-After (max 5 attempts, exponential backoff).
 * Jira calls GetTask ~2 s after the push.
 */
export interface PushStatusUpdate {
  statusUpdate: {
    taskId: string;
    contextId: string;
    status: { state: TaskState; timestamp: string };
  };
}

// ----------------------------------------------------------------------------- Forge Invocation Token claims

export interface ForgeInvocationClaims {
  iss: 'forge/invocation-token';
  aud: string; // ari:cloud:ecosystem::app/<uuid>
  exp: number;
  nbf?: number;
  iat?: number;
  jti?: string;
  app: {
    id: string;
    version: string;
    installationId: string;
    apiBaseUrl: string; // https://api.atlassian.com/ex/jira/<cloudId>
    environment: { type: 'DEVELOPMENT' | 'STAGING' | 'PRODUCTION' | (string & {}); id: string };
    module: { type: string; key: string };
  };
  context: {
    cloudId: string;
    moduleKey: string;
    userAccess?: { enabled: boolean; hasAccess?: boolean };
    id?: string;
  };
  /** Invoking user's accountId (absent for install/scheduled triggers). */
  principal?: string;
}

export const FORGE_JWKS_URL = 'https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json';
export const FORGE_FIT_ISSUER = 'forge/invocation-token';

/** Headers carrying tokens. NEVER log or persist their values. */
export const FORGE_TOKEN_HEADERS = {
  user: 'x-forge-oauth-user',
  system: 'x-forge-oauth-system',
} as const;

// ----------------------------------------------------------------------------- Lifecycle

/** POST /atlassian/installed body (fixture 1797243816417-installed.json). */
export interface InstalledEvent {
  id: string; // installationId (uuid)
  context: string; // ari:cloud:jira::site/<cloudId>
  installerAccountId: string;
  app: { id: string; name: string; ownerAccountId: string; version: string };
  environment: { id: string };
  eventType: 'avi:forge:installed:app' | 'avi:forge:upgraded:app' | (string & {});
  selfGenerated?: boolean;
  permissions?: { scopes: string[]; external?: { fetch?: { backend?: string[] } } };
}

/** POST /atlassian/uninstalled body. UNVERIFIED shape (assumed to mirror InstalledEvent). */
export type UninstalledEvent = Omit<InstalledEvent, 'eventType'> & {
  eventType: 'avi:forge:uninstalled:app' | (string & {});
};
