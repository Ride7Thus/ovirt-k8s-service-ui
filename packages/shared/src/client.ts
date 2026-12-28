// Typed client of the ovirt-k8s-service API v1, as served through the BFF:
//   <base>/api/ovks/v1/... -> the backend (127.0.0.1:8096 on the engine host)
import createClient, { type Middleware } from 'openapi-fetch';
import type { OvksPaths } from './types';
import { ApiError } from './errors';

export interface ApiOptions {
  /** Base URL of the BFF, e.g. "./" (relative, works behind any proxy prefix). */
  baseUrl: string;
  getToken: () => string | null;
  /** Called on 401 so the app can get another SSO token. */
  onUnauthorized?: () => void;
  fetch?: typeof fetch;
}

function join(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path}`;
}

export function createApi(opts: ApiOptions) {
  const auth: Middleware = {
    onRequest({ request }) {
      const token = opts.getToken();
      if (token) request.headers.set('X-Auth-Token', token);
      return request;
    },
    async onResponse({ response, schemaPath }) {
      if (response.ok) return response;
      if (response.status === 401) opts.onUnauthorized?.();
      let body: unknown;
      const text = await response.clone().text();
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = text;
      }
      throw ApiError.fromBody(response.status, body, schemaPath);
    },
  };
  const ovks = createClient<OvksPaths>({ baseUrl: join(opts.baseUrl, 'api/ovks'), fetch: opts.fetch });
  ovks.use(auth);
  return { ovks };
}

export type Api = ReturnType<typeof createApi>;
