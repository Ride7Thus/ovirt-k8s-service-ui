// BFF: serves the SPA and proxies the API of ovirt-k8s-service. The browser
// only talks to this server (same origin as the engine through Apache). The
// SSO token passes through: X-Auth-Token to the service, which validates it;
// Authorization: Bearer to the engine; to ovirt-provider-ovn, which takes it
// at its Keystone. The BFF neither validates nor stores it, and writes
// neither tokens nor bodies to its log: a kubeconfig passes here.
//
//   /api/ovks/v1/*          -> OVKS_URL/v1/*; the paths for nodes and hooks are not proxied
//   /api/engine/catalog     -> what the dialogs can name: clusters, vNIC profiles, templates
//   /api/provider/catalog   -> networks, subnets and routers of ovirt-provider-ovn
//   /api/capabilities, /healthz
//
// Engine and provider are only read: every change goes through the service.
// The engine lists are read without ?follow (the engine answers 500 for the
// whole list when following one link fails) and joined by id. The provider
// lists are read at the endpoint of its Keystone v2.0 catalog. The catalogs
// are kept per token for ENGINE_CACHE_SECONDS.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { Agent, request } from 'undici';
import type { Capabilities, EngineCatalog, ProviderCatalog } from '@k8s-ui/shared';
import type { Config } from './config';

const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'content-length', 'content-encoding']);
const BLANK_TEMPLATE_ID = '00000000-0000-0000-0000-000000000000';
/** the description ovirt-autoscaling gives to the vNIC profiles of its groups */
const MANAGED = /^managed by ovirt-autoscaling\b/;
const API_PREFIX = '/api/ovks';

/**
 * The path and query for the service, or null for a path that is not proxied:
 * only /v1/ is. Anything a URL parser could read as another path (dot
 * segments, encoded slashes) is refused.
 */
export function upstreamPath(url: string): string | null {
  const rest = url.slice(API_PREFIX.length);
  const path = rest.split('?', 1)[0];
  if (!path.startsWith('/v1/') || /%2f|%5c|%2e|\\|\/\.\.?(\/|$)|\/\//i.test(path)) return null;
  return rest;
}

/** `logTo` is where the log goes in a test. */
export function buildApp(cfg: Config, logTo?: { write(line: string): void }): FastifyInstance {
  const app = Fastify({ logger: { level: cfg.logLevel, ...(logTo ? { stream: logTo } : {}) }, bodyLimit: 1024 * 1024 });
  // an empty file: the certificate authorities of Node, an empty list would trust none
  const ca = (cfg.caFile && existsSync(cfg.caFile) && readFileSync(cfg.caFile, 'utf8').trim()) || undefined;
  const dispatcher = new Agent({
    connect: { ca, rejectUnauthorized: !cfg.tlsInsecure },
    headersTimeout: cfg.timeoutMs,
    bodyTimeout: cfg.timeoutMs,
  });

  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  // nothing of the API is kept by a browser or a proxy
  app.addHook('onSend', async (req, reply, payload) => {
    if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
    return payload;
  });

  const fail = (reply: FastifyReply, status: number, detail: string) => reply.code(status).send({ detail });

  app.all(`${API_PREFIX}/*`, async (req, reply) => {
    const path = upstreamPath(req.url);
    if (path === null) return fail(reply, 404, 'Not found');
    const headers: Record<string, string> = { accept: 'application/json' };
    for (const h of ['x-auth-token', 'authorization']) {
      const v = req.headers[h];
      if (typeof v === 'string') headers[h] = v;
    }
    const body = req.body as Buffer | undefined;
    if (body?.length) headers['content-type'] = String(req.headers['content-type'] ?? 'application/json');
    try {
      const res = await request(cfg.ovksUrl + path, { method: req.method as 'GET', headers, body: body?.length ? body : undefined, dispatcher });
      reply.code(res.statusCode);
      for (const [k, v] of Object.entries(res.headers)) {
        if (!HOP_BY_HOP.has(k.toLowerCase()) && v !== undefined) reply.header(k, v);
      }
      const buf = Buffer.from(await res.body.arrayBuffer());
      return reply.send(buf.length ? buf : undefined);
    } catch (e) {
      req.log.warn({ err: e }, 'request to ovirt-k8s-service failed');
      return fail(reply, 502, `ovirt-k8s-service is not reachable at ${cfg.ovksUrl}: ${describeError(e)}`);
    }
  });

  /** JSON of an upstream; an error answer is an UpstreamError. */
  async function read(who: string, url: string, headers: Record<string, string>, body?: unknown): Promise<Record<string, any>> {
    const res = await request(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      dispatcher,
    });
    const text = await res.body.text();
    if (res.statusCode >= 400) throw new UpstreamError(who, res.statusCode, url);
    return JSON.parse(text || '{}') as Record<string, any>;
  }

  /** A catalog read with the user's token, kept per token for ENGINE_CACHE_SECONDS. */
  function catalog<T extends object>(path: string, upstream: Upstream, load: (req: FastifyRequest, token: string) => Promise<T>) {
    const cache = new Map<string, { at: number; body: T }>();
    app.get(path, async (req, reply) => {
      const base = upstream.url(cfg);
      if (!base) return fail(reply, 503, upstream.off);
      const token = req.headers['x-auth-token'];
      if (typeof token !== 'string' || !token) return fail(reply, 401, 'An SSO token of the engine is missing');
      const key = createHash('sha256').update(token).digest('hex');
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < cfg.engineCacheSeconds * 1000) return hit.body;
      try {
        const body = await load(req, token);
        cache.set(key, { at: Date.now(), body });
        if (cache.size > 100) cache.delete(cache.keys().next().value as string);
        return body;
      } catch (e) {
        if (e instanceof UpstreamError) {
          req.log.warn({ status: e.status, upstream: e.url }, `${e.who} answered an error`);
          // the Keystone of the provider refuses a token it does not accept with 403
          const code = e.status === 401 ? 401 : e.status === 403 && e.who === PROVIDER.name ? 403 : 502;
          return fail(reply, code, e.message);
        }
        if (e instanceof Refusal) return fail(reply, 502, e.message);
        req.log.warn({ err: e }, `${upstream.name} request failed`);
        return fail(reply, 502, `The ${upstream.name} is not reachable at ${base}: ${describeError(e)}`);
      }
    });
  }

  // Every list is optional: when the engine refuses it, it is empty and named in `unavailable`, and
  // the dialogs take an ID there. When it refuses all of them, the answer is the error.
  catalog('/api/engine/catalog', ENGINE, async (req, token) => {
    const get = async (name: string, key: string): Promise<any[]> =>
      (await read(ENGINE.name, `${cfg.engineUrl}/api/${name}`, { authorization: `Bearer ${token}`, version: '4' }))[key] ?? [];
    const names = ['clusters', 'vnicProfiles', 'templates'] as const;
    const networks = get('networks', 'network');
    // looked at only with the profiles: without this a refusal would be an unhandled rejection
    networks.catch(() => undefined);
    const dataCenters = get('datacenters', 'data_center');
    dataCenters.catch(() => undefined);
    const lists = await Promise.allSettled([get('clusters', 'cluster'), Promise.all([get('vnicprofiles', 'vnic_profile'), networks]).then(([p]) => p), get('templates', 'template')]);
    const failed = lists.filter((l) => l.status === 'rejected');
    if (failed.length === lists.length) throw failed[0].reason;
    lists.forEach((l, i) => l.status === 'rejected' && req.log.warn({ err: l.reason }, `engine ${names[i]} not available`));
    const [clusters, profiles, templates] = lists.map((l) => (l.status === 'fulfilled' ? l.value : []));
    const networkOf = new Map((await networks.catch(() => [])).map((n) => [n.id as string, n]));
    const dataCenterNames = new Map((await dataCenters.catch(() => [])).map((d) => [d.id as string, d.name as string]));
    const clusterNames = new Map(clusters.map((c) => [c.id as string, c.name as string]));
    return {
      clusters: clusters.map((c) => ({ id: c.id, name: c.name })).sort(byName),
      vnicProfiles: profiles
        .map((p) => {
          const network = networkOf.get(p.network?.id);
          return { id: p.id, name: p.name, network: network?.name, dataCenter: dataCenterNames.get(network?.data_center?.id), managed: MANAGED.test(p.description ?? '') || undefined };
        })
        .sort(byName),
      templates: templates
        .filter((t) => t.id !== BLANK_TEMPLATE_ID)
        .map((t) => {
          const number = t.version?.version_number;
          return {
            id: t.id,
            name: t.name,
            version: t.version?.version_name ?? (number && number !== '1' ? String(number) : undefined),
            cluster: clusterNames.get(t.cluster?.id),
            status: t.status,
          };
        })
        .sort(byName),
      unavailable: names.filter((_n, i) => lists[i].status === 'rejected'),
    } satisfies EngineCatalog;
  });

  catalog('/api/provider/catalog', PROVIDER, async (_req, token) => {
    const access = (await read(PROVIDER.name, `${cfg.providerKeystoneUrl}/tokens`, {}, { auth: { token: { id: token } } })).access ?? {};
    const own: string = access.token?.id ?? token;
    const service = (access.serviceCatalog ?? []).find((s: { type?: string }) => s.type === 'network');
    const base = (service?.endpoints ?? []).map((x: { publicURL?: string }) => x.publicURL).find(Boolean);
    if (!base) throw new Refusal('The catalog of ovirt-provider-ovn has no network endpoint');
    const get = async (path: string, key: string): Promise<any[]> => (await read(PROVIDER.name, `${versioned(base, 'v2.0')}/${path}`, { 'x-auth-token': own }))[key] ?? [];
    const [networks, subnets, routers, ports] = await Promise.all([
      get('networks', 'networks'),
      get('subnets', 'subnets'),
      get('routers', 'routers'),
      get('ports?device_owner=network:router_interface', 'ports'),
    ]);
    const networkNames = new Map(networks.map((n) => [n.id as string, n.name as string]));
    // a subnet is behind the routers that have a port in it, as the service looks at it
    const routersOf = (subnet: string) => [
      ...new Set(ports.filter((p) => (p.fixed_ips ?? []).some((ip: { subnet_id?: string }) => ip.subnet_id === subnet)).map((p) => p.device_id as string)),
    ];
    return {
      networks: networks.map((n) => ({ id: n.id, name: n.name ?? '', external: !!n['provider:physical_network'] })).sort(byName),
      subnets: subnets
        .map((s) => ({ id: s.id, name: s.name ?? '', cidr: s.cidr ?? '', networkId: s.network_id, network: networkNames.get(s.network_id) ?? '', routerIds: routersOf(s.id) }))
        .sort(byName),
      routers: routers.map((r) => ({ id: r.id, name: r.name ?? '', externalNetworkId: r.external_gateway_info?.network_id ?? undefined })).sort(byName),
    } satisfies ProviderCatalog;
  });

  app.get('/api/capabilities', async (): Promise<Capabilities> => ({ version: cfg.version, build: cfg.build, engine: !!cfg.engineUrl, provider: !!cfg.providerKeystoneUrl }));
  app.get('/healthz', async () => ({ ok: true, version: cfg.version, build: cfg.build }));

  if (cfg.staticDir && existsSync(cfg.staticDir)) {
    app.register(fastifyStatic, { root: cfg.staticDir, index: ['index.html'], cacheControl: true, maxAge: '1h' });
    app.addHook('onSend', async (req, reply, payload) => {
      if (req.url === '/' || req.url.startsWith('/?') || req.url.startsWith('/index.html')) reply.header('cache-control', 'no-cache');
      return payload;
    });
  }
  return app;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** "fetch failed" says nothing: undici keeps the reason (TLS, DNS, refused) in `cause`. */
export function describeError(e: unknown): string {
  const parts: string[] = [];
  for (let cur: unknown = e; cur && parts.length < 3; cur = (cur as { cause?: unknown }).cause) {
    const { code, message } = cur as { code?: string; message?: string };
    const text = [code, message].filter(Boolean).join(' ');
    if (text && !parts.includes(text)) parts.push(text);
  }
  return parts.join(': ') || String(e);
}

/** Where a catalog is read: its base URL and the answer when it is not configured. */
interface Upstream {
  name: string;
  url: (cfg: Config) => string;
  off: string;
}

const ENGINE: Upstream = { name: 'engine', url: (c) => c.engineUrl, off: 'The engine API is not configured' };
const PROVIDER: Upstream = { name: 'ovirt-provider-ovn', url: (c) => c.providerKeystoneUrl, off: 'The Keystone of ovirt-provider-ovn is not configured' };

/** An endpoint of a Keystone catalog with its API version: the provider gives them without. */
function versioned(base: string, version: string): string {
  const b = base.replace(/\/+$/, '');
  return b.endsWith(`/${version}`) ? b : `${b}/${version}`;
}

class UpstreamError extends Error {
  constructor(
    readonly who: string,
    readonly status: number,
    readonly url: string,
  ) {
    super(`The ${who} answered ${status} for ${url}`);
  }
}

/** The upstream answered, but not what is needed: 502 with this message. */
class Refusal extends Error {}
