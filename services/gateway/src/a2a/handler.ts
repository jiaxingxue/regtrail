/** POST /a2a/json-rpc — A2A 1.0 JSON-RPC (SendMessage, GetTask, CancelTask). Body is parsed here for -32700. */
import express, { type Request, type Response, type Router } from 'express';
import { A2A_ERRORS, type JsonRpcError, type SendMessageParams } from '@regtrail/contracts';
import { forgeOf } from '../auth/fit.js';
import { errFields, type Logger } from '../log.js';
import { A2AError, type Agent } from './agent.js';

export function createA2ARouter(deps: { agent: Agent; log: Logger }): Router {
  const { agent, log } = deps;
  const router = express.Router();
  router.use(express.text({ type: () => true, limit: '1mb' }));

  const rpcError = (res: Response, id: JsonRpcError['id'], code: number, message: string) =>
    res.status(200).json({ jsonrpc: '2.0', id, error: { code, message } } satisfies JsonRpcError);

  router.post('/json-rpc', (req: Request, res: Response) => {
    let body: unknown;
    try {
      body = JSON.parse(typeof req.body === 'string' ? req.body : '');
    } catch {
      return rpcError(res, null, A2A_ERRORS.PARSE_ERROR, 'Parse error');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return rpcError(res, null, A2A_ERRORS.INVALID_REQUEST, 'Invalid Request');
    }
    const { id = null, method, params } = body as { id?: string | number | null; method?: unknown; params?: unknown };
    if (typeof method !== 'string') return rpcError(res, id, A2A_ERRORS.INVALID_REQUEST, 'Invalid Request');
    const forge = forgeOf(res);
    const p = (params ?? {}) as Record<string, unknown>;
    log.info('a2a request', { method, tenantId: forge.tenantId });
    try {
      switch (method) {
        case 'SendMessage':
        case 'message/send': {
          const result = agent.sendMessage(forge, p as unknown as SendMessageParams);
          return res.json({ jsonrpc: '2.0', id, result });
        }
        case 'GetTask':
        case 'tasks/get':
          // UNWRAPPED: result is the Task itself (verified with Jira).
          return res.json({ jsonrpc: '2.0', id, result: agent.getTask(forge, String(p.id ?? '')) });
        case 'CancelTask':
        case 'tasks/cancel':
          return res.json({ jsonrpc: '2.0', id, result: agent.cancelTask(forge, String(p.id ?? '')) });
        default:
          return rpcError(res, id, A2A_ERRORS.METHOD_NOT_FOUND, `Method not found: ${method}`);
      }
    } catch (e) {
      if (e instanceof A2AError) return rpcError(res, id, e.code, e.message);
      log.error('a2a handler error', { method, ...errFields(e) });
      return rpcError(res, id, A2A_ERRORS.INTERNAL, 'Internal error');
    }
  });
  return router;
}
