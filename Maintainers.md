# Maintainers

| Name | GitHub | Area |
|---|---|---|
| Ride7Thus | [@Ride7Thus](https://github.com/Ride7Thus) | everything: UI plugin, web UI and BFF, packaging, releases |

## Contributing

- Bugs and feature requests: [GitHub issues](https://github.com/Ride7Thus/ovirt-k8s-service-ui/issues).
- Changes: pull requests against `master` from a `feature/...` or `fix/...`
  branch; CI (`make lint typecheck test e2e e2e-browsers coverage`) must pass.
- The backend is [ovirt-k8s-service](https://github.com/Ride7Thus/ovirt-k8s-service);
  its OpenAPI contract is the source of truth (`make contracts-sync`).

## Releases

Fixes and minor changes raise the patch version (`0.1.0` -> `0.1.1`), new
functionality the minor version (`0.1.x` -> `0.2.0`).

1. In a `release/<version>` branch, set the version in `package.json` and
   `packages/*/package.json` (`npm install` updates `package-lock.json`) and
   add a `%changelog` entry to both specs in `packaging/`; pull request,
   merge.
2. Tag the merge commit on `master` with `v<version>` and push the tag.
3. `ci.yml` (job `release`) creates the GitHub release with the RPMs and
   `SHA256SUMS`; `image.yml` pushes `ghcr.io/ride7thus/ovirt-k8s-service-ui:<version>`,
   `:<major>.<minor>` and `:latest`. Both check that the tag matches
   `package.json`. A new ghcr package starts private: make it public once in
   its package settings.
4. Write the release notes (`gh release edit v<version> --notes-file ...`):
   what is new, the packages, upgrade steps and the version of the service it
   needs.
