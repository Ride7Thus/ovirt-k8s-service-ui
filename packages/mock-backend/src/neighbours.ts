// What the BFF reads from the other services, in their own formats:
//  - the engine REST API: like the engine without ?follow, an object refers
//    to its cluster or network by id and href only; numbers are strings;
//  - ovirt-provider-ovn: Keystone v2.0 with a catalog that points back to the
//    mock, and the networking API.
import type { Session } from './state';

const API = '/ovirt-engine/api';
const ref = (kind: string, id: string | undefined) => (id ? { id, href: `${API}/${kind}/${id}` } : undefined);
const DATA_CENTER = { id: '00000000-0000-4000-8000-0000000dc001', name: 'Default' };
const BLANK_TEMPLATE_ID = '00000000-0000-0000-0000-000000000000';

export const ENGINE_LISTS: Record<string, { op: string; body: (s: Session) => unknown }> = {
  clusters: { op: 'listClusters', body: (s) => ({ cluster: s.engine.clusters.map((c) => ({ ...ref('clusters', c.id), name: c.name })) }) },
  networks: { op: 'listNetworks', body: (s) => ({ network: s.engine.networks.map((n) => ({ ...ref('networks', n.id), name: n.name, data_center: ref('datacenters', DATA_CENTER.id) })) }) },
  datacenters: { op: 'listDataCenters', body: () => ({ data_center: [{ ...ref('datacenters', DATA_CENTER.id), name: DATA_CENTER.name }] }) },
  vnicprofiles: {
    op: 'listVnicProfiles',
    body: (s) => ({
      vnic_profile: s.engine.vnicProfiles.map((p) => ({ ...ref('vnicprofiles', p.id), name: p.name, description: p.description, network: ref('networks', s.engine.networks.find((n) => n.name === p.network)?.id) })),
    }),
  },
  templates: {
    op: 'listTemplates',
    body: (s) => ({
      template: [
        { ...ref('templates', BLANK_TEMPLATE_ID), name: 'Blank', version: { version_number: '1' }, status: 'ok' },
        ...s.engine.templates.map((t) => ({
          ...ref('templates', t.id),
          name: t.name,
          status: t.status,
          version: { version_number: String(t.versionNumber ?? 1) },
          cluster: ref('clusters', s.engine.clusters.find((c) => c.name === t.cluster)?.id),
        })),
      ],
    }),
  },
};

export function keystoneTokens(base: string, token: string) {
  const endpoint = (type: string, url: string) => ({ type, name: type, endpoints: [{ publicURL: url, region: 'RegionOne' }] });
  return {
    access: {
      token: { id: token, expires: '2030-01-01T00:00:00Z' },
      serviceCatalog: [endpoint('identity', `${base}/provider/keystone/v2.0`), endpoint('network', `${base}/provider/neutron`), endpoint('load-balancer', `${base}/provider/octavia`)],
    },
  };
}

export const PROVIDER_LISTS: Record<string, { op: string; body: (s: Session) => unknown }> = {
  networks: { op: 'listNetworks', body: (s) => ({ networks: s.provider.networks.map((n) => ({ id: n.id, name: n.name, 'provider:physical_network': n.physical ?? null, port_security_enabled: true })) }) },
  subnets: { op: 'listSubnets', body: (s) => ({ subnets: s.provider.subnets.map((x) => ({ ...x, ip_version: 4 })) }) },
  routers: {
    op: 'listRouters',
    body: (s) => ({ routers: s.provider.routers.map((r) => ({ id: r.id, name: r.name, external_gateway_info: r.external ? { network_id: r.external } : null })) }),
  },
  ports: {
    op: 'listPorts',
    body: (s) => ({
      ports: s.provider.routers.flatMap((r) =>
        r.subnets.map((subnet_id) => ({ id: `${r.id}:${subnet_id}`, device_owner: 'network:router_interface', device_id: r.id, fixed_ips: [{ subnet_id, ip_address: '10.0.0.1' }] })),
      ),
    }),
  },
};
