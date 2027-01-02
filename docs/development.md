# Development

Nothing is installed on the host but podman or docker: node, npm, Playwright
and rpmbuild run in containers through `make` (`make help` lists the targets).

```sh
make deps            # dev image (node + Playwright) and npm install into volumes
make contracts-sync  # copy the contract from ../ovirt-k8s-service (BACKEND_SRC=...) and generate types
make dev             # mock + BFF + Vite (HMR) + fake WebAdmin
```

`make dev` serves:

- http://localhost:5173/ — the UI on its own (log in with any user name and
  any password but `wrong`);
- http://localhost:8080/ovirt-engine/webadmin/ — a fake WebAdmin with the real
  plugin: Compute -> Kubernetes (token `dev`).

## Checks

```sh
make typecheck lint test   # TypeScript, ESLint, vitest (shared, mock, BFF, prepare, translations)
make e2e                   # Playwright against the mock, compared with screenshots/
make e2e-browsers          # @browsers tests in Firefox and WebKit
make screenshots           # re-take screenshots/ and rebuild screenshots/index.html
make coverage              # every operationId of the contract used by e2e
```

One spec with updated screenshots:

```sh
make run CMD='npm run build && npx playwright test -c tests/e2e/playwright.config.ts --update-snapshots=changed specs/02'
make run CMD='npx tsx tests/e2e/gallery.ts'
```

With Docker Desktop, wait a few seconds between saving a file and starting a
container: a container may still see the old size of the file.

## Screenshots

`screenshots/<section>/<NN-name>.png` are both the visual baseline of
`make e2e` and the review gallery: open `screenshots/index.html`. After a UI
change run `make screenshots` and look at `git diff --stat screenshots/` and
the changed images before committing.

## Mock backend

`packages/mock-backend` answers like ovirt-k8s-service: the same statuses,
messages and errors by field. Nothing in it moves by itself in tests: a
creation, a deletion or a change of size takes one step per
`POST /__mock/sessions/<token>/tick` (`make dev` ticks every 4 s).

Each test gets its own session (`POST /__mock/sessions` with a scenario:
`default`, `empty`, `no-versions`, `old-autoscaling`, `unavailable`, `load-balancers`), and
`/expire` ends one. Faults are injected per operation with
`POST /__mock/sessions/<token>/faults`: `ovks:<operationId>`,
`engine:<list>` and `provider:<list>`, for example `engine:listTemplates`,
`provider:createToken`, `provider:listSubnets` (all of them:
`packages/mock-backend/src/neighbours.ts`). Use statuses the contract
documents, otherwise the answer is recorded as a contract violation.

The pages of e2e run on the fixed clock of the seed (`NOW` of
`packages/mock-backend`). When the service changes, change the mock too.

## Packages

```sh
make image                       # ovirt-k8s-service-ui:<version> and :latest
make image-tar PLATFORM=linux/amd64
make rpm                         # dist/rpmbuild/RPMS
```

CI (`.github/workflows`):

| Workflow | What |
|---|---|
| `ci.yml` | checks, the image and the RPMs; for a tag `v<version>` also the GitHub release with the RPMs and `SHA256SUMS` |
| `image.yml` | publishes the image to `ghcr.io/ride7thus/ovirt-k8s-service-ui` (amd64, arm64) for a tag and for `master`; pull requests only build it |

To publish a release tag again: Actions -> image -> Run workflow, tag
`v<version>`. Releases: [Maintainers.md](../Maintainers.md).
