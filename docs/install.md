# Installation on the engine host

Requirements: oVirt Engine 4.5 on EL9 (CentOS Stream 9, AlmaLinux, Rocky),
podman 4.4 or newer **or** docker (20.10 or newer), and ovirt-k8s-service
installed and set up on the same host.

## Packages

| Package | Content |
|---|---|
| `ovirt-k8s-service-ui-plugin-podman` (noarch) | for hosts with **podman**: WebAdmin UI plugin `KubernetesPlugin` (Compute -> Kubernetes), Apache config, quadlet unit `ovirt-k8s-service-ui`, `/etc/ovirt-k8s-service-ui/ui.env` |
| `ovirt-k8s-service-ui-plugin-docker` (noarch) | for hosts with **docker**: the same, with a systemd unit `ovirt-k8s-service-ui` that runs `docker run` |
| `ovirt-k8s-service-ui-image` (x86_64, aarch64) | optional: the container image, loaded into podman or docker |

The `-podman` and `-docker` packages conflict with each other; install the
one for the container engine of the host.

```sh
dnf install ./ovirt-k8s-service-ui-plugin-podman-<version>-1.el9.noarch.rpm
# or, on a docker host:
dnf install ./ovirt-k8s-service-ui-plugin-docker-<version>-1.el9.noarch.rpm
# the image: from the RPM ...
dnf install ./ovirt-k8s-service-ui-image-<version>-1.el9.x86_64.rpm
# ... or built or pulled by hand, see "The image" below
```

Then reload WebAdmin: **Compute -> Kubernetes**, the last item of the menu.

## What is installed

```
WebAdmin -> https://<engine>/ovirt-k8s-service-ui/ -> Apache -> 127.0.0.1:8095 container ovirt-k8s-service-ui
                                                                ├─> ovirt-k8s-service API 127.0.0.1:8096 (/v1)
                                                                ├─> engine /ovirt-engine/api (clusters, vNIC profiles, templates)
                                                                └─> ovirt-provider-ovn (networks, subnets, routers)
```

- `/usr/share/ovirt-engine/ui-plugins/kubernetes.json` and
  `kubernetes-resources/`: the UI plugin. `config.menuContainerId` in
  `kubernetes.json` is the WebAdmin primary menu (`compute`);
  `config.menuPriority` (1000) is the index of the item in that menu: an
  index past the end puts it last. `config.uiUrl` is the page.
- `/etc/httpd/conf.d/z-ovirt-k8s-service-ui.conf`: `ProxyPass` of
  `/ovirt-k8s-service-ui/` to `127.0.0.1:8095`, frames allowed for the same
  origin only. SELinux: port 8095 gets the `http_port_t` type.
- The unit `ovirt-k8s-service-ui.service` (started on boot): host network,
  BFF on `127.0.0.1:8095`, read-only root, no capabilities, user 1001
  (`/usr/libexec/ovirt-k8s-service-ui/engine` prints the container engine):
  - `-podman`: systemd generates the unit from the quadlet file
    `/etc/containers/systemd/ovirt-k8s-service-ui.container`.
  - `-docker`: `/usr/lib/systemd/system/ovirt-k8s-service-ui.service` runs
    `docker run`; the package enables it.
- `ovirt-k8s-service-ui-prepare.service`
  (`/usr/libexec/ovirt-k8s-service-ui/prepare`, run before every start of the
  container) writes `/run/ovirt-k8s-service-ui/auto.env` from the
  configuration of ovirt-k8s-service (`/run/ovirt-k8s-service/auto.conf`,
  `/etc/ovirt-k8s-service/ovirt-k8s-service.conf`, `conf.d/*.conf`):
  - `OVKS_URL`: `[API] host` and `port` (default `http://127.0.0.1:8096`);
  - `ENGINE_URL`: `[ENGINE] url`, otherwise `https://<ENGINE_FQDN>/ovirt-engine`
    from `/etc/ovirt-engine/engine.conf.d`;
  - `PROVIDER_KEYSTONE_URL`: `[PROVIDER_OVN] keystone-url`, when it is set.
    Otherwise the BFF uses `https://<host of ENGINE_URL>:35357/v2.0`, the
    Keystone of ovirt-provider-ovn on the engine host;

  and `/run/ovirt-k8s-service-ui/ca.pem`, the CA of the engine and the one of
  its Apache (`ca.pem` and `apache-ca.pem` in `/etc/pki/ovirt-engine`).
- `/etc/ovirt-k8s-service-ui/ui.env`: overrides of those values.

With ovirt-k8s-service on a VM of its own the UI stays on the engine host. Set the address of the
service, the one behind the Apache of that VM, in `ui.env`:

```sh
OVKS_URL=https://ovks.example.com/ovirt-k8s-service-api
```

The certificate of the VM must be of an authority in `ca.pem`: let the engine sign it, see the README
of ovirt-k8s-service.

## Authentication

The UI uses the SSO token of the WebAdmin session (handed over by the UI
plugin) as `X-Auth-Token`. ovirt-k8s-service checks it and the role of the
user (`[AUTH] admin-role-id`, by default SuperUser). The BFF reads the lists
for the dialogs with the same token: clusters, vNIC profiles and templates
from the engine API; networks, subnets and routers from ovirt-provider-ovn,
whose Keystone v2.0 exchanges the SSO token for a provider token. A list that
cannot be read is no obstacle: the dialogs then take an ID.

Opened on its own (`https://<engine>/ovirt-k8s-service-ui/`), the UI asks for
a user name and password and gets a token from `POST /v1/tokens`.

A downloaded kubeconfig gives access to the cluster until it expires. The UI
does not keep it, and the BFF does not log it.

## The image

The units use a local image named `ovirt-k8s-service-ui:<version>` (the
version of the RPM), without a registry, and never pull it. Provide it in one
of these ways:

```sh
# the -image RPM (podman load / docker load)
dnf install ./ovirt-k8s-service-ui-image-<version>-1.el9.x86_64.rpm
# built on the host from the sources (tags :<version> and :latest)
make image ENGINE=podman            # or ENGINE=docker
# pulled from GitHub Container Registry and tagged with the local name
podman pull ghcr.io/ride7thus/ovirt-k8s-service-ui:<version>
podman tag ghcr.io/ride7thus/ovirt-k8s-service-ui:<version> ovirt-k8s-service-ui:<version>
# (docker: the same with docker pull / docker tag)
```

Tags in the registry (linux/amd64 and linux/arm64): `<version>`,
`<major>.<minor>` and `latest` for releases; `master` and `sha-<commit>` for
the current `master`, not a release.

## Updating the UI

Provide the new image (as above), then point the unit at it if the tag
changed and restart:

```sh
# podman: a drop-in of the quadlet unit
mkdir -p /etc/containers/systemd/ovirt-k8s-service-ui.container.d
printf '[Container]\nImage=ovirt-k8s-service-ui:latest\n' \
  > /etc/containers/systemd/ovirt-k8s-service-ui.container.d/60-image.conf
systemctl daemon-reload
# docker: IMAGE= in /etc/ovirt-k8s-service-ui/ui.env
echo IMAGE=ovirt-k8s-service-ui:latest >> /etc/ovirt-k8s-service-ui/ui.env

systemctl restart ovirt-k8s-service-ui
```

The plugin RPM changes only when the plugin, the Apache config or the units
change.

## Checks

```sh
/usr/libexec/ovirt-k8s-service-ui/engine     # podman or docker
systemctl status ovirt-k8s-service-ui
curl -s http://127.0.0.1:8095/healthz
curl -sk https://$(hostname -f)/ovirt-k8s-service-ui/healthz
cat /run/ovirt-k8s-service-ui/auto.env
journalctl -u ovirt-k8s-service-ui -u ovirt-k8s-service-ui-prepare
```

`502` in the UI with "not reachable": check `systemctl status
ovirt-k8s-service` and `OVKS_URL` in `auto.env`. Service info shows whether
the service can use the engine, ovirt-autoscaling and ovirt-provider-ovn.
"The user does not have the role": see `[AUTH]` of ovirt-k8s-service.

## Building

```sh
make image            # production image ovirt-k8s-service-ui:<version> and :latest
make image-tar PLATFORM=linux/amd64   # image tarball for the -image RPM
make rpm              # dist/rpmbuild/RPMS/...: -podman and -docker (the -image RPM too when the tarball exists)
```
