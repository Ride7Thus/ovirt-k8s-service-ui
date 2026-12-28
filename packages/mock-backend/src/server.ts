// Mock ovirt-k8s-service on one port:
//   /ovks/v1/...                      the API of the service (real one: 127.0.0.1:8096)
//   /engine/ovirt-engine/api/...      fake engine REST API
//   /provider/keystone/v2.0/tokens    fake ovirt-provider-ovn: Keystone v2.0 with its catalog
//   /provider/neutron/v2.0/...        and the networking lists
//   /__mock/...                       test control: sessions, ticks, faults, call log
// Every request and response of the API is validated against
// contracts/ovks-v1.yaml; any violation is recorded and served by
// GET /__mock/calls.
//
// The fake engine rejects ?follow: the real one answers 500 for the whole
// list when following one link fails, so the BFF must not use it.
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { API, Contracts } from './contracts';
import { ENGINE_LISTS, keystoneTokens, PROVIDER_LISTS } from './neighbours';
import { ovksHandlers } from './ovks';
import { SCENARIOS, seed } from './seed';
import { HttpError, Session } from './state';

export interface MockOptions {
  /** Token of a pre-created "default" session for dev (e.g. "dev"); it lives on by itself. */
  staticToken?: string;
  /** Take a step of what is on its way every so often (dev). */
  tickMs?: number;
  logger?: boolean;
}

export interface CallViolation {
  op: string;
  token?: string;
  kind: 'request' | 'response';
  status?: number;
  errors: string[];
}

function tokenOf(req: FastifyRequest): string | undefined {
  const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ''));
  const header = req.headers['x-auth-token'];
  return m ? m[1] : typeof header === 'string' && header ? header : undefined;
}

export function buildMock(opts: MockOptions = {}): FastifyInstance {
  const contracts = new Contracts();
  const sessions = new Map<string, Session>();
  const calls = new Map<string, number>();
  const violations: CallViolation[] = [];
  let tokens = 0;

  const newSession = (scenario: string, token?: string) => {
    const t = token ?? `mock-token-${String(++tokens).padStart(4, '0')}-${Math.random().toString(36).slice(2, 10)}`;
    const s = new Session(t, scenario, !!opts.tickMs);
    seed(s, scenario);
    sessions.set(t, s);
    return s;
  };
  if (opts.staticToken) newSession('default', opts.staticToken);

  // "norole" is a user of the engine without the role for the service
  const handlers = ovksHandlers({ login: (u, p) => (p === 'wrong' ? null : newSession(u.startsWith('norole') ? 'norole' : 'default').token) });

  const app = Fastify({ logger: opts.logger ?? false });
  const timer = opts.tickMs ? setInterval(() => sessions.forEach((s) => s.tick()), opts.tickMs) : undefined;
  app.addHook('onClose', async () => clearInterval(timer));

  const count = (key: string) => calls.set(key, (calls.get(key) ?? 0) + 1);

  app.all('/ovks/*', async (req, reply) => {
    const m = contracts.match(req.method, `/${(req.params as { '*': string })['*']}`);
    if (!m) return reply.code(404).send({ detail: 'Not found' });
    const { op, params } = m;
    const key = `${API}:${op.operationId}`;
    count(key);
    const token = tokenOf(req);
    const known = token ? sessions.get(token) : undefined;

    const respond = (status: number, body?: unknown) => {
      const errors = contracts.validateResponse(op, status, body);
      if (errors.length) violations.push({ op: key, token, kind: 'response', status, errors });
      return reply.code(status).send(body);
    };
    if (op.secured && !token) return respond(401, { detail: 'An SSO token of the engine is missing' });
    if (op.secured && !known) return respond(401, { detail: 'The token is not valid, or it has ended' });
    if (known?.scenario === 'norole') return respond(403, { detail: 'The user does not have the role for this service' });
    // signing in has no session yet
    const session = known ?? new Session('anonymous', 'empty');

    const bad = contracts.validateRequest(op, req.body);
    if (bad.length) {
      violations.push({ op: key, token, kind: 'request', errors: bad.map((v) => `${v.field} ${v.message}`) });
      return respond(422, { detail: bad.map((v) => `${v.field}: ${v.message}`).join('; '), errors: bad });
    }
    const fault = session.takeFault(key);
    if (fault) return respond(fault.status, { detail: fault.message });
    try {
      // a copy: what the handler returns is the state itself
      const r = handlers[op.operationId](session, { params, query: req.query as Record<string, string>, body: structuredClone(req.body ?? {}) });
      return respond(r.status, r.body);
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      return respond(e.status, e.fields.length ? { detail: e.message, errors: e.fields } : { detail: e.message });
    }
  });

  app.get('/engine/ovirt-engine/api/:list', async (req, reply) => {
    const list = ENGINE_LISTS[(req.params as { list: string }).list];
    const s = sessions.get(tokenOf(req) ?? '');
    if (!list) return reply.code(404).send({ fault: { reason: 'Not Found' } });
    if (!s) return reply.code(401).send({ detail: 'Unauthorized' });
    if ((req.query as { follow?: string }).follow) return reply.code(400).send({ detail: 'follow is not expected' });
    count(`engine:${list.op}`);
    const fault = s.takeFault(`engine:${list.op}`);
    return fault ? reply.code(fault.status).send({ fault: { reason: fault.message } }) : list.body(s);
  });

  // Keystone takes the engine SSO token (token auth); networking takes it as X-Auth-Token
  app.post('/provider/keystone/v2.0/tokens', async (req, reply) => {
    const s = sessions.get((req.body as { auth?: { token?: { id?: string } } } | undefined)?.auth?.token?.id ?? '');
    count('provider:createToken');
    if (!s) return reply.code(403).send({ error: { code: 403, title: 'Forbidden', message: 'The token is not valid' } });
    const fault = s.takeFault('provider:createToken');
    if (fault) return reply.code(fault.status).send({ error: { code: fault.status, message: fault.message } });
    return keystoneTokens(`${req.protocol}://${req.headers.host}`, s.token);
  });
  app.get('/provider/neutron/v2.0/:list', async (req, reply) => {
    const list = PROVIDER_LISTS[(req.params as { list: string }).list];
    const s = sessions.get(tokenOf(req) ?? '');
    if (!list) return reply.code(404).send({ error: { code: 404 } });
    if (!s) return reply.code(401).send({ error: { code: 401, message: 'Unauthorized' } });
    count(`provider:${list.op}`);
    const fault = s.takeFault(`provider:${list.op}`);
    return fault ? reply.code(fault.status).send({ error: { code: fault.status, message: fault.message } }) : list.body(s);
  });

  app.post('/__mock/sessions', async (req) => {
    const scenario = ((req.body as { scenario?: string }) ?? {}).scenario ?? 'default';
    if (!(SCENARIOS as readonly string[]).includes(scenario)) throw new Error(`unknown scenario ${scenario}`);
    return { token: newSession(scenario).token };
  });
  const control = (path: string, method: 'GET' | 'POST', run: (s: Session, body: any) => unknown) =>
    app.route({
      method,
      url: `/__mock/sessions/:token/${path}`,
      handler: async (req, reply) => {
        const s = sessions.get((req.params as { token: string }).token);
        return s ? run(s, req.body ?? {}) : reply.code(404).send({ error: 'no session' });
      },
    });
  control('faults', 'POST', (s, b: { op: string; status?: number; message?: string; times?: number }) => {
    s.faults.push({ op: b.op, status: b.status ?? 502, message: b.message ?? 'Injected failure', times: b.times ?? 1 });
    return { ok: true };
  });
  control('tick', 'POST', (s, b: { times?: number }) => {
    for (let i = 0; i < (b.times ?? 1); i++) s.tick();
    return { ok: true };
  });
  control('expire', 'POST', (s) => ({ ok: sessions.delete(s.token) }));
  control('state', 'GET', (s) => ({
    versions: [...s.versions.values()],
    clusters: [...s.clusters.values()].map((c) => s.clusterView(c)),
    groups: [...s.groups.values()].map((g) => s.groupView(g)),
    nodes: s.nodes,
    events: s.events,
  }));
  app.get('/__mock/calls', async () => ({ calls: Object.fromEntries([...calls.entries()].sort()), violations, operations: contracts.operationIds() }));
  app.get('/__mock/healthz', async () => ({ ok: true }));

  return app;
}
