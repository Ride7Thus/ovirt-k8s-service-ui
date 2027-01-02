// Control of the mock backend from the tests.
import type { Cluster, ClusterEvent, KubernetesVersion, Node, NodeGroup } from '@k8s-ui/shared';

export const MOCK_URL = 'http://127.0.0.1:9000';

export type Scenario = 'default' | 'empty' | 'no-versions' | 'old-autoscaling' | 'unavailable' | 'load-balancers';

export async function newSession(scenario: Scenario = 'default'): Promise<string> {
  const r = await fetch(`${MOCK_URL}/__mock/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scenario }),
  });
  if (!r.ok) throw new Error(`mock session: ${r.status}`);
  return (await r.json()).token;
}

/**
 * Makes the next `times` calls of an operation fail: "ovks:listClusters" (an
 * operationId of the contract), "engine:listTemplates" (the fake engine) or
 * "provider:listSubnets" (the fake ovirt-provider-ovn); see
 * mock-backend/src/server.ts.
 */
export async function injectFault(token: string, op: string, status = 502, message = 'Injected failure', times = 1) {
  const r = await fetch(`${MOCK_URL}/__mock/sessions/${token}/faults`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op, status, message, times }),
  });
  if (!r.ok) throw new Error(`mock fault: ${r.status}`);
}

export interface MockState {
  versions: KubernetesVersion[];
  clusters: Cluster[];
  groups: NodeGroup[];
  nodes: (Node & { cluster_id: string })[];
  events: (ClusterEvent & { cluster_id: string })[];
}

/** Lets the mock take `times` steps of everything that is on its way. */
export async function tick(token: string, times = 1) {
  await fetch(`${MOCK_URL}/__mock/sessions/${token}/tick`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ times }) });
}

/** Ends the session: the token is not valid any more. */
export async function expire(token: string) {
  await fetch(`${MOCK_URL}/__mock/sessions/${token}/expire`, { method: 'POST' });
}

export async function mockState(token: string): Promise<MockState> {
  return (await fetch(`${MOCK_URL}/__mock/sessions/${token}/state`)).json();
}

export interface CallLog {
  calls: Record<string, number>;
  violations: { op: string; token?: string; kind: string; status?: number; errors: string[] }[];
  operations: { api: string; operationId: string; method: string; path: string }[];
}

export async function callLog(): Promise<CallLog> {
  return (await fetch(`${MOCK_URL}/__mock/calls`)).json();
}
