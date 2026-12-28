# CLAUDE.md

oVirt WebAdmin UI for ovirt-k8s-service (Compute -> Kubernetes). The plugin
(`plugin/`) only adds the menu entry. The UI is a React + PatternFly 5 SPA
served by a Fastify BFF in a container on the engine host. The BFF proxies
the API of the service (`/v1`) and reads catalogs from the engine and
ovirt-provider-ovn. Details: `docs/development.md`, `docs/architecture.md`,
`docs/install.md`.

## Rules

- Nothing is installed on the host: every command runs in containers
  through `make`. Use `make run CMD='...'`: single quotes outside, double
  quotes inside, and no `$var` (make expands it).
- `../ovirt-k8s-service` is the backend. Its OpenAPI contract
  (`api/openapi/ovks-v1.yaml`) is the source of truth: types come only from
  the generated `packages/shared/src/gen` (via `packages/shared/src/types.ts`).
  After the backend changes: `make contracts-sync`.
- The BFF proxies `/v1/` only, and never logs tokens or a kubeconfig.
- Commit or push only when asked.

## Versions

The version lives in `package.json` (RPMs, image tag and the dashboard take
it from there). `0.X.(Y+1)`: fixes and minor changes; `0.(X+1).0`: new
functionality.

## Checks

```sh
make typecheck lint test        # TypeScript, ESLint, vitest
make e2e                        # Playwright against the mock backend, compared with screenshots/
make e2e-browsers               # @browsers tests in Firefox and WebKit
make screenshots                # re-take screenshots/ and rebuild screenshots/index.html
make coverage                   # every operationId of the contract used by e2e
make rpm                        # RPMs in a CentOS Stream 9 container
```

## Tests and screenshots

- Every UI feature gets a Playwright test in `tests/e2e/specs/NN-<section>.spec.ts`
  and screenshots via `shot(page, '<section>', '<NN-name>')`. Look at new or
  changed screenshots before reporting.
- The mock behaves like the real service and validates every request and
  response against `contracts/`. When the service changes, change the mock.
- Nothing moves in the mock by itself in tests: `tick(token, times)`.
- Test hooks: `?noanim=1&autorefresh=0`. Fields are addressed by `#id`,
  errors of fields by the test id `error-<id>`.

## UI conventions

- WebAdmin look: compact tables (`ResourceList`), list -> details with
  sub-tabs in the URL, New/Edit/Remove toolbar, oVirt-style dialogs.
- Every user-visible text goes through `useT()` with keys in
  `packages/ui/src/i18n/en.ts` and a Russian translation in `ru.ts`
  (typecheck catches a missing key).
- Lifecycle states use the AWS names (InService, Pending:Wait, ...),
  untranslated.
- Ports: BFF 127.0.0.1:8095, the API of the service 127.0.0.1:8096.
