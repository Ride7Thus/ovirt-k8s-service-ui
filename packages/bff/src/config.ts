import { resolve } from 'node:path';

export interface Config {
  host: string;
  port: number;
  /** The ovirt-k8s-service API, without /v1, e.g. http://127.0.0.1:8096 */
  ovksUrl: string;
  /** Engine base URL incl. context, e.g. https://engine.example.com/ovirt-engine; empty = the dialogs take IDs. */
  engineUrl: string;
  /**
   * Keystone v2.0 of ovirt-provider-ovn, e.g. https://engine.example.com:35357/v2.0: its
   * catalog gives the network endpoint. Empty = the dialogs take IDs of networks.
   */
  providerKeystoneUrl: string;
  caFile?: string;
  tlsInsecure: boolean;
  staticDir?: string;
  /** seconds the lists of the engine and the provider are kept per token */
  engineCacheSeconds: number;
  timeoutMs: number;
  version: string;
  build: { commit: string; date: string };
  logLevel: string;
}

/** The Keystone of ovirt-provider-ovn on the engine host, as the provider installs it (port 35357). */
function defaultKeystone(engineUrl: string): string {
  try {
    return engineUrl ? `https://${new URL(engineUrl).hostname}:35357/v2.0` : '';
  } catch {
    return '';
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const strip = (s: string | undefined) => (s ?? '').trim().replace(/\/+$/, '');
  const engineUrl = strip(env.ENGINE_URL ?? '');
  return {
    host: env.BFF_HOST ?? '0.0.0.0',
    port: Number(env.BFF_PORT ?? 8095),
    ovksUrl: strip(env.OVKS_URL ?? 'http://127.0.0.1:8096'),
    engineUrl,
    // set and empty: off
    providerKeystoneUrl: env.PROVIDER_KEYSTONE_URL !== undefined ? strip(env.PROVIDER_KEYSTONE_URL) : defaultKeystone(engineUrl),
    caFile: env.CA_FILE || undefined,
    tlsInsecure: env.TLS_INSECURE === '1' || env.TLS_INSECURE === 'true',
    staticDir: env.STATIC_DIR ? resolve(env.STATIC_DIR) : undefined,
    engineCacheSeconds: Number(env.ENGINE_CACHE_SECONDS ?? 30),
    timeoutMs: Number(env.UPSTREAM_TIMEOUT_MS ?? 30000),
    version: env.APP_VERSION ?? '0.0.0-dev',
    build: { commit: env.APP_COMMIT || 'dev', date: env.APP_BUILD_DATE || '' },
    logLevel: env.LOG_LEVEL ?? 'info',
  };
}
