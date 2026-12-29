// Loads contracts/ovks-v1.yaml (the OpenAPI 3.0 contract of
// ovirt-k8s-service) and validates requests and responses against it with
// Ajv. `nullable` of OpenAPI 3.0 is not JSON Schema: it becomes a type list
// here. Only /v1 is served: /node/v1 and /csi/v1 are for the clusters, /hooks/v1
// for ovirt-autoscaling. Ajv and ajv-formats are CommonJS: their default
// export may come wrapped in `default`.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020Import, { type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormatsImport from 'ajv-formats';
import { parse } from 'yaml';

const Ajv2020 = (Ajv2020Import as unknown as { default?: typeof Ajv2020Import }).default ?? Ajv2020Import;
const addFormats = (addFormatsImport as unknown as { default?: typeof addFormatsImport }).default ?? addFormatsImport;

export const SPEC_FILE = 'ovks-v1.yaml';
export const API = 'ovks';

export interface Operation {
  method: string;
  path: string;
  operationId: string;
  regex: RegExp;
  paramNames: string[];
  requestSchema?: string;
  /** status ("200", "404", "default") -> schema ref; null for no body */
  responses: Record<string, string | null>;
  secured: boolean;
}

export interface Violation {
  /** "network.subnet_id"; empty for the body as a whole */
  field: string;
  message: string;
}

const here = dirname(fileURLToPath(import.meta.url));

export function contractsDir(): string {
  return process.env.CONTRACTS_DIR ?? resolve(here, '../../../contracts');
}

function escapePointer(s: string): string {
  return s.replace(/~/g, '~0').replace(/\//g, '~1');
}

const METHODS = ['get', 'post', 'put', 'delete', 'patch'];

type Json = Record<string, any>;

/** OpenAPI 3.0 -> JSON Schema: `nullable: true` next to a type. */
function nullableToType(node: unknown): void {
  if (!node || typeof node !== 'object') return;
  const o = node as Json;
  if (o.nullable === true && typeof o.type === 'string') {
    o.type = [o.type, 'null'];
    delete o.nullable;
  }
  for (const v of Object.values(o)) nullableToType(v);
}

export class Contracts {
  readonly doc: Json;
  readonly operations: Operation[];
  private readonly ajv: InstanceType<typeof Ajv2020>;
  private readonly cache = new Map<string, ValidateFunction>();

  constructor(dir = contractsDir()) {
    this.doc = parse(readFileSync(resolve(dir, SPEC_FILE), 'utf8')) as Json;
    nullableToType(this.doc);
    this.ajv = new Ajv2020({ strict: false, allErrors: true, validateSchema: false });
    addFormats(this.ajv);
    this.ajv.addSchema(this.doc, API);
    this.operations = this.collect();
  }

  /** The JSON pointer of an object of the document, behind its $ref if it is one. */
  private follow(pointer: string): { pointer: string; value: Json } {
    const at = (p: string) =>
      p
        .slice(2)
        .split('/')
        .reduce<Json>((o, k) => o[k.replace(/~1/g, '/').replace(/~0/g, '~')], this.doc);
    const value = at(pointer);
    return typeof value.$ref === 'string' ? this.follow(value.$ref) : { pointer, value };
  }

  private collect(): Operation[] {
    const out: Operation[] = [];
    for (const [path, item] of Object.entries<Json>(this.doc.paths)) {
      if (!path.startsWith('/v1/')) continue;
      for (const method of METHODS) {
        const op = item[method] as Json | undefined;
        if (!op) continue;
        const ptr = `#/paths/${escapePointer(path)}/${method}`;
        const paramNames: string[] = [];
        const pattern = path.replace(/\{([^}]+)\}/g, (_m, name: string) => {
          paramNames.push(name);
          return '([^/]+)';
        });
        const responses: Record<string, string | null> = {};
        for (const status of Object.keys(op.responses)) {
          const r = this.follow(`${ptr}/responses/${status}`);
          responses[status] = r.value.content ? `${API}${r.pointer}/content/application~1json/schema` : null;
        }
        out.push({
          method: method.toUpperCase(),
          path,
          operationId: op.operationId,
          regex: new RegExp(`^${pattern}$`),
          paramNames,
          requestSchema: op.requestBody ? `${API}${ptr}/requestBody/content/application~1json/schema` : undefined,
          responses,
          secured: (op.security ?? this.doc.security ?? []).length > 0,
        });
      }
    }
    return out;
  }

  match(method: string, path: string): { op: Operation; params: Record<string, string> } | null {
    for (const op of this.operations) {
      const m = op.method === method ? op.regex.exec(path) : null;
      if (m) return { op, params: Object.fromEntries(op.paramNames.map((n, i) => [n, decodeURIComponent(m[i + 1])])) };
    }
    return null;
  }

  validateRequest(op: Operation, body: unknown): Violation[] {
    return op.requestSchema ? this.run(op.requestSchema, body) : [];
  }

  validateResponse(op: Operation, status: number, body: unknown): string[] {
    // `default` is for errors: a success outside the contract is not one
    const ref = op.responses[String(status)] ?? (status >= 400 ? op.responses.default : op.responses[String(status)]);
    if (ref === undefined) return [`status ${status} is not documented for ${op.operationId}`];
    if (ref === null) return body === undefined ? [] : [`${op.operationId} ${status} must have no body`];
    return this.run(ref, body).map((v) => `${v.field} ${v.message}`);
  }

  private run(ref: string, data: unknown): Violation[] {
    let v = this.cache.get(ref);
    if (!v) {
      v = this.ajv.compile({ $ref: ref });
      this.cache.set(ref, v);
    }
    if (v(data)) return [];
    return (v.errors ?? []).map((e: ErrorObject) => ({ field: e.instancePath.slice(1).replace(/\//g, '.'), message: `${e.message} ${JSON.stringify(e.params)}` }));
  }

  operationIds(): { api: string; operationId: string; method: string; path: string }[] {
    return this.operations.map(({ operationId, method, path }) => ({ api: API, operationId, method, path }));
  }
}
