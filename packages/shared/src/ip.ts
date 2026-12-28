// IPv4 networks (as in ip.ts of ovirt-provider-ovn-ui; the service has no IPv6 yet).

export interface Cidr {
  network: number;
  prefix: number;
}

function parseIpv4(s: string): number | null {
  const parts = s.split('.');
  if (parts.length !== 4) return null;
  let v = 0;
  for (const p of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(p) || Number(p) > 255) return null;
    v = v * 256 + Number(p);
  }
  return v;
}

const size = (prefix: number) => 2 ** (32 - prefix);

function formatIpv4(v: number): string {
  return [24, 16, 8, 0].map((s) => Math.floor(v / 2 ** s) % 256).join('.');
}

/** The network of a CIDR; host bits are cut off. null: not an IPv4 CIDR. */
export function parseCidr(s: string | null | undefined): Cidr | null {
  const [addr, prefix, ...rest] = (s ?? '').trim().split('/');
  if (rest.length || prefix === undefined || !/^(\d|[12]\d|3[0-2])$/.test(prefix)) return null;
  const ip = parseIpv4(addr);
  if (ip === null) return null;
  const n = size(Number(prefix));
  return { network: Math.floor(ip / n) * n, prefix: Number(prefix) };
}

export function formatCidr(c: Cidr): string {
  return `${formatIpv4(c.network)}/${c.prefix}`;
}

export function cidrOverlap(a: Cidr, b: Cidr): boolean {
  return a.network < b.network + size(b.prefix) && b.network < a.network + size(a.prefix);
}
