// Names for the generated types of contracts/ovks-v1.yaml, and the shapes of
// the BFF. Nothing of the API is written by hand here.
import type { components, paths } from './gen/ovks';

export type OvksPaths = paths;
type S = components['schemas'];

export type Info = S['Info'];
export type Dependency = S['Dependency'];
export type KubernetesVersion = S['KubernetesVersion'];
export type NodeImage = S['NodeImage'];
export type NodeImageUpdate = S['NodeImageUpdate'];
export type KubernetesVersionCreate = S['KubernetesVersionCreate'];
export type KubernetesVersionUpdate = S['KubernetesVersionUpdate'];
export type Cluster = S['Cluster'];
export type ClusterCreate = S['ClusterCreate'];
export type ClusterUpdate = S['ClusterUpdate'];
export type ClusterUpgrade = S['ClusterUpgrade'];
export type ClusterStatus = S['ClusterStatus'];
export type ClusterStep = S['ClusterStep'];
export type HealthIssue = S['HealthIssue'];
export type Kubeconfig = S['Kubeconfig'];
export type Node = S['Node'];
export type ClusterEvent = S['Event'];
export type Backup = S['Backup'];
export type LoadBalancer = S['LoadBalancer'];
export type ClusterRestore = S['ClusterRestore'];
export type NodeGroup = S['NodeGroup'];
export type NodeGroupCreate = S['NodeGroupCreate'];
export type NodeGroupUpdate = S['NodeGroupUpdate'];
export type NodeGroupStatus = S['NodeGroupStatus'];
export type Taint = S['Taint'];
export type FieldError = S['FieldError'];

/** GET /api/capabilities of the BFF. */
export interface Capabilities {
  version: string;
  build: { commit: string; date: string };
  /** the engine and ovirt-provider-ovn are configured */
  engine: boolean;
  provider: boolean;
}

/** An object of the engine a dialog can name. */
export interface EngineItem {
  id: string;
  name: string;
}

export interface EngineVnicProfile extends EngineItem {
  /** name of its network: all the engine and ovirt-provider-ovn have in common */
  network?: string;
  /** name of its data center: a profile of another one may have the same name */
  dataCenter?: string;
  /** ovirt-autoscaling has made it for a group of its own and removes it with the group */
  managed?: boolean;
}

export interface EngineTemplate extends EngineItem {
  version?: string;
  cluster?: string;
  status?: string;
}

/** GET /api/engine/catalog of the BFF; a list the engine refused is empty and named in `unavailable`. */
export interface EngineCatalog {
  clusters: EngineItem[];
  vnicProfiles: EngineVnicProfile[];
  templates: EngineTemplate[];
  unavailable: string[];
}

export interface ProviderSubnet {
  id: string;
  name: string;
  cidr: string;
  networkId: string;
  network: string;
  /** the routers with an interface in the subnet */
  routerIds: string[];
}

export interface ProviderRouter {
  id: string;
  name: string;
  /** the network of its external gateway */
  externalNetworkId?: string;
}

export interface ProviderNetwork {
  id: string;
  name: string;
  /** it has a physical network: floating IPs of it can be reached */
  external: boolean;
}

/** GET /api/provider/catalog of the BFF. */
export interface ProviderCatalog {
  networks: ProviderNetwork[];
  subnets: ProviderSubnet[];
  routers: ProviderRouter[];
}
