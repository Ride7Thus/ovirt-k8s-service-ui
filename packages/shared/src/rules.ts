// The rules of the service for what a user types (internal/validation of
// ovirt-k8s-service), so that the dialogs tell a mistake at once. The service
// checks everything again; the mock checks with these functions too.
//
// A problem is a code: the UI has a text for each (`rule.<code>`).
import { cidrOverlap, formatCidr, parseCidr } from './ip';
import type { Taint } from './types';

export type RuleCode =
  | 'name'
  | 'version'
  | 'patch'
  | 'patchOf'
  | 'os'
  | 'uuid'
  | 'cidr'
  | 'cidrHostBits'
  | 'cidrPrefix'
  | 'cidrOverlap'
  | 'sshPrivate'
  | 'sshKey'
  | 'tagKey'
  | 'tagReserved'
  | 'tagValue'
  | 'keyDuplicate'
  | 'labelKey'
  | 'labelReserved'
  | 'labelValue'
  | 'taintDuplicate'
  | 'minDesired'
  | 'desiredMax'
  | 'minMax';

export interface Problem {
  code: RuleCode;
  vars?: Record<string, string | number>;
}

const problem = (code: RuleCode, vars?: Problem['vars']): Problem => ({ code, vars });

export const MAX_NAME = 40;

export function checkName(name: string): Problem | undefined {
  return name.length <= MAX_NAME && /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name) ? undefined : problem('name');
}

export function checkUuid(id: string): Problem | undefined {
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? undefined : problem('uuid');
}

export function checkVersion(version: string): Problem | undefined {
  return /^1\.(0|[1-9]\d{0,3})$/.test(version) ? undefined : problem('version');
}

export function checkPatch(version: string, patch: string): Problem | undefined {
  if (!/^1\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/.test(patch)) return problem('patch');
  return patch.startsWith(`${version}.`) ? undefined : problem('patchOf', { version });
}

export function checkOs(os: string): Problem | undefined {
  return os.length <= MAX_NAME && /^[a-z][a-z0-9]*(-[a-z0-9]+(\.[a-z0-9]+)*)*$/.test(os) ? undefined : problem('os');
}

/** Newest first: 1.38, 1.37, 1.9 */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
  return 0;
}

export const POD_PREFIX = [8, 24] as const;
export const SERVICE_PREFIX = [12, 28] as const;

export function checkCidr(value: string, [shortest, longest]: readonly [number, number]): Problem | undefined {
  const c = parseCidr(value);
  if (!c) return problem('cidr');
  if (formatCidr(c) !== value.trim()) return problem('cidrHostBits', { cidr: formatCidr(c) });
  return c.prefix < shortest || c.prefix > longest ? problem('cidrPrefix', { shortest, longest }) : undefined;
}

/** The first of the other networks this one overlaps; one that is not valid has a problem of its own. */
export function checkOverlap(value: string, others: { name: string; cidr: string | undefined }[]): Problem | undefined {
  const own = parseCidr(value);
  if (!own) return undefined;
  for (const o of others) {
    const c = parseCidr(o.cidr);
    if (c && cidrOverlap(own, c)) return problem('cidrOverlap', { name: o.name, cidr: formatCidr(c) });
  }
  return undefined;
}

/** The lines of a field with public keys, one per line; a private key is found before it goes anywhere. */
export function sshKeys(text: string): { keys: string[]; problem?: Problem } {
  const keys = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (/PRIVATE KEY/.test(text)) return { keys: [], problem: problem('sshPrivate') };
  const bad = keys.findIndex((k) => !isPublicKey(k));
  return bad < 0 ? { keys } : { keys, problem: problem('sshKey', { line: bad + 1 }) };
}

/** "[options] <type> <base64> [comment]", where the base64 starts with the type once more. */
function isPublicKey(line: string): boolean {
  const m = /(?:^|\s)((?:ssh|ecdsa|sk)-[a-z0-9@.-]+)\s+([A-Za-z0-9+/]+=*)(?:\s|$)/.exec(line);
  if (!m) return false;
  try {
    const raw = atob(m[2]);
    const n = (raw.charCodeAt(0) << 24) | (raw.charCodeAt(1) << 16) | (raw.charCodeAt(2) << 8) | raw.charCodeAt(3);
    return raw.slice(4, 4 + n) === m[1] && raw.length > 4 + n;
  } catch {
    return false;
  }
}

/** A row of an editor with a key and a value. */
export interface Pair {
  key: string;
  value: string;
}

export interface PairsResult {
  values: Record<string, string>;
  row?: number;
  problem?: Problem;
}

/** The rows as an object, or the first bad row. Rows without a key and a value are left out. */
function pairs(rows: Pair[], check: (key: string, value: string) => Problem | undefined): PairsResult {
  const values: Record<string, string> = {};
  for (const [row, r] of rows.entries()) {
    const key = r.key.trim();
    const value = r.value.trim();
    if (!key && !value) continue;
    const p = check(key, value) ?? (Object.hasOwn(values, key) ? problem('keyDuplicate', { key }) : undefined);
    if (p) return { values, row, problem: p };
    values[key] = value;
  }
  return { values };
}

export function checkTags(rows: Pair[]): PairsResult {
  return pairs(rows, (key, value) => {
    if (!key || [...key].length > 128) return problem('tagKey');
    if (key.startsWith('ovks:')) return problem('tagReserved');
    return value.length > 256 ? problem('tagValue') : undefined;
  });
}

function checkLabelKey(key: string): Problem | undefined {
  const slash = key.indexOf('/');
  const prefix = key.slice(0, Math.max(slash, 0));
  const name = key.slice(slash + 1);
  const ok =
    name.length <= 63 &&
    /^([A-Za-z0-9][-A-Za-z0-9_.]*)?[A-Za-z0-9]$/.test(name) &&
    (slash < 0 || (prefix.length <= 253 && /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/.test(prefix)));
  return ok ? undefined : problem('labelKey');
}

function checkLabelValue(value: string): Problem | undefined {
  return value.length <= 63 && /^(([A-Za-z0-9][-A-Za-z0-9_.]*)?[A-Za-z0-9])?$/.test(value) ? undefined : problem('labelValue');
}

const within = (name: string, domain: string) => name === domain || name.endsWith(`.${domain}`);

/** Labels the kubelet of a node may not set itself. */
function isReservedLabel(key: string): boolean {
  if (key === 'topology.kubernetes.io/region' || key === 'topology.kubernetes.io/zone') return false;
  const slash = key.indexOf('/');
  if (slash < 0) return false;
  const prefix = key.slice(0, slash);
  if (within(prefix, 'node.kubernetes.io') || within(prefix, 'kubelet.kubernetes.io')) return false;
  return within(prefix, 'kubernetes.io') || within(prefix, 'k8s.io');
}

export function checkLabels(rows: Pair[]): PairsResult {
  return pairs(rows, (key, value) => checkLabelKey(key) ?? (isReservedLabel(key) ? problem('labelReserved') : undefined) ?? checkLabelValue(value));
}

export interface TaintRow extends Pair {
  effect: Taint['effect'];
}

export function checkTaints(rows: TaintRow[]): { taints: Taint[]; row?: number; problem?: Problem } {
  const taints: Taint[] = [];
  for (const [row, r] of rows.entries()) {
    const key = r.key.trim();
    const value = r.value.trim();
    if (!key && !value) continue;
    const twice = taints.some((t) => t.key === key && t.effect === r.effect);
    const p = checkLabelKey(key) ?? checkLabelValue(value) ?? (twice ? problem('taintDuplicate') : undefined);
    if (p) return { taints, row, problem: p };
    taints.push({ key, value, effect: r.effect });
  }
  return { taints };
}

export interface Sizes {
  min_size: number;
  desired_size: number;
  max_size: number;
}

export function checkScaling(s: Sizes): { field: keyof Sizes; problem: Problem } | undefined {
  if (s.min_size > s.max_size) return { field: 'max_size', problem: problem('minMax') };
  if (s.desired_size < s.min_size) return { field: 'desired_size', problem: problem('minDesired') };
  if (s.desired_size > s.max_size) return { field: 'desired_size', problem: problem('desiredMax') };
  return undefined;
}
