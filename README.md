# ovirt-k8s-service-ui

oVirt WebAdmin UI for [ovirt-k8s-service](https://github.com/Ride7Thus/ovirt-k8s-service):
**Compute -> Kubernetes**.

**Status: early development.** The UI works against a mock of the service; it
has not been used with a real oVirt yet.

- Dashboard: clusters by status, nodes ready and desired, versions in the
  catalog, the controller, what needs attention.
- Clusters: status, version, API endpoint, nodes; a creation wizard (details,
  network, control plane, node group, review) that offers the networks,
  subnets and routers of ovirt-provider-ovn and the vNIC profiles and clusters
  of the engine, and tells which subnets a cluster cannot use and why.
- A cluster: the steps of its creation, its problems with what to do about
  them, its network and resources; edit, deletion protection, upgrade,
  remove, a kubeconfig for a limited time.
- Node groups: size, labels, taints, operating system, size of the VMs; scale,
  edit, upgrade to a newer image, remove.
- Nodes: the lifecycle state of the VM next to the state in Kubernetes, and why
  a node did not join. Events of the cluster.
- Backups of a cluster: the list, a new one, remove, and going back to one.
- Kubernetes versions: the catalog of releases and VM templates; add,
  deprecate, remove.
- Service info: the services ovirt-k8s-service depends on and whether it can
  use them.

English and Russian.

The WebAdmin plugin only adds the menu item; the UI is a React + PatternFly 5
page served by a small Fastify server (BFF) in a container on the engine
host, behind the engine's Apache. It uses the SSO token of the WebAdmin
session.

![Dashboard](screenshots/01-dashboard/01-dashboard.png)

All screenshots: [screenshots/index.html](screenshots/index.html).

## Documentation

- [docs/install.md](docs/install.md) — packages, installation, configuration
- [docs/architecture.md](docs/architecture.md) — plugin, BFF, token handshake, contract
- [docs/development.md](docs/development.md) — `make dev`, tests, screenshots
- [Maintainers.md](Maintainers.md) — contributing and releases

## License

GNU General Public License, version 2 or (at your option) any later version
(`GPL-2.0-or-later`, [LICENSE](LICENSE)). Authors: [AUTHORS](AUTHORS).
