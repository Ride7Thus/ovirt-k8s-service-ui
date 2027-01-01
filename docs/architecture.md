# Architecture

```
WebAdmin ──iframe──> /ovirt-k8s-service-ui/ (Apache ProxyPass) ──> BFF 127.0.0.1:8095 (container)
   │ KubernetesPlugin                                               ├─ static SPA (packages/ui/dist)
   │ postMessage: token                                             ├─ /api/ovks/v1/* ─> ovirt-k8s-service 127.0.0.1:8096
   └──────────────────────────────────────────────────────────────  ├─ /api/engine/catalog ─> engine /ovirt-engine/api
                                                                    ├─ /api/provider/catalog ─> ovirt-provider-ovn (Keystone v2.0 → networking)
                                                                    ├─ /api/capabilities (version, build, engine and provider configured)
                                                                    └─ /healthz
```

## Packages

| Path | What |
|---|---|
| `plugin/` | WebAdmin UI plugin: `kubernetes.json` (descriptor) and `kubernetes-resources/plugin.js` (ES5, no build) |
| `packages/shared` | types generated from `contracts/ovks-v1.yaml`, API client (openapi-fetch), errors, the rules for what a user types |
| `packages/bff` | Fastify: serves the SPA, proxies the API of the service with the token, reads the catalogs of the engine and of ovirt-provider-ovn |
| `packages/mock-backend` | ovirt-k8s-service, a fake engine and a fake ovirt-provider-ovn; validates all traffic against the contract |
| `packages/ui` | React 18 + PatternFly 5 SPA |
| `tests/e2e` | Playwright: fake WebAdmin harness, specs, screenshots |
| `packaging/` | RPM specs, units, Apache config, prepare |

## Token handshake

1. WebAdmin loads `plugin.html` (hidden iframe); `plugin.js` adds
   Compute -> Kubernetes with `addSecondaryMenuPlace('compute', …, {priority: 1000})`.
   WebAdmin inserts the item at that index; past the end it goes last.
2. The UI page (iframe of the place, `?embedded=1&locale=…`) posts
   `k8s-ui:ready` to WebAdmin.
3. The plugin answers with `k8s-ui:token` (SSO token, locale), only to the
   origin of `uiUrl`.
4. The UI sends the token as `X-Auth-Token`; on a 401 it asks again with
   `k8s-ui:token-request`, and with another token it reads everything again. A
   403 is about the role of the user: another token would not help.
5. A link to an object outside of this UI posts `k8s-ui:open` with the place of
   WebAdmin (`place`) and, for the UIs of ovirt-autoscaling and
   ovirt-provider-ovn, the path and the hash of the page (`path`, `hash`). The
   plugin opens the place and sets the hash of the iframe that appears there.
   The `href` of the same link is for a new tab and for the standalone UI. A
   name is plain text when the UI behind it does not answer on `healthz`.

Standalone (no `embedded=1`) the UI shows a login form and calls
`POST /v1/tokens`; the token stays in `sessionStorage` (`k8s-ui.token`).

## The BFF

- It proxies `/v1/` of the service and nothing else: the API of the nodes
  (`/node/v1`), the hooks and the metrics are on the same port of the service
  and must not be reachable through WebAdmin. Paths with dot segments or
  encoded slashes are refused.
- Answers under `/api/` are `no-store`: a kubeconfig must not stay in a cache.
- `/api/engine/catalog` gives the dialogs clusters, vNIC profiles (with the
  network name) and templates in one answer. A list the engine refuses comes
  empty and is named in `unavailable`; the dialog then takes an ID.
- `/api/provider/catalog` changes the SSO token of the user for a Keystone
  token of ovirt-provider-ovn and reads networks, subnets, routers and router
  ports. A subnet carries the routers it is behind, looked at as the service
  does.
- Both are kept per token for `ENGINE_CACHE_SECONDS` (30). The BFF only
  reads there: every change goes through the service, which checks the IDs
  again.

## Data

- One query per collection (`packages/ui/src/app/data.ts`); lists are small,
  so pages filter and sort on the client. Auto refresh every 10 s (switch in
  the toolbars, `?autorefresh=0` turns it off). An error of a refresh is shown
  above the list that is there.
- The rules for names, networks, labels, taints, SSH keys and sizes
  (`packages/shared/src/rules.ts`) are the ones of `internal/validation` of
  the service, so that the dialogs tell a mistake at once. The service checks
  everything again, and its answer by field is shown at the field.
- The engine does not tell the ID of an OVN network: a vNIC profile and a
  subnet are matched by the name of the network. The wizard therefore offers
  the subnets of the network of the profile first, and only warns about others.
- The wizard makes the cluster and then its node group, two requests. When the
  second is refused, the page of the new cluster says so and offers the
  dialog with what was typed.
- The lifecycle state of a node is the one of ovirt-autoscaling (AWS names,
  not translated). VMs are managed by ovirt-autoscaling: the UI has no actions
  on single nodes.

## Contract

`contracts/ovks-v1.yaml` is a copy of
`../ovirt-k8s-service/api/openapi/ovks-v1.yaml` (`make contracts-sync`,
`contracts/SOURCE` records the commit). The types of `packages/shared/src/gen`
are generated from it; the mock checks every request and answer against it,
so an e2e test fails on traffic outside the contract, and `make coverage`
requires every operation to be used by e2e (except those listed in
`tests/coverage-check.ts`).
