# Releasing @crashdummy/docs

The first npm release of `@crashdummy/docs`, step by step, for the maintainer. CD-40 prepared the package; nothing is published until step 3.

The Release workflow (`.github/workflows/release.yml`) runs on every push to `main`. While changesets are pending it opens or updates a "Version Packages" PR; once that PR is merged it runs `pnpm release` (`pnpm build && changeset publish`) and publishes through npm trusted publishing (OIDC, no token).

## Before you start: what the Version PR will contain

The Version PR releases every package with a pending changeset, not only this one. When CD-40 merged, `pnpm changeset status` listed:

- `@crashdummy/docs` 0.0.0 → 0.1.0 (CD-40)
- `crashdummy` 0.0.2 → 0.1.0 (nine CLI changesets already on `main`)

`@crashdummy/shared` and `@crashdummy/core` are private and never published. Run `pnpm changeset status` again before step 3 to see the current list.

## Checklist

1. **Set up npm.**
   - On npmjs.com, check that the `crashdummy` org owns the `@crashdummy` scope and that your account can publish to it.
   - Set this repo (`latir/crashdummy`) and the workflow file `release.yml` as the trusted publisher of `@crashdummy/docs` (package settings, "Trusted publishing", GitHub Actions).
   - **Unverified:** npm's docs were not reachable when this was written. As far as known, npm sets a trusted publisher in the settings of a package that already exists and has no "pending publisher" flow for new names. If the settings page cannot be reached for a package that does not exist yet, publish once by hand first: from a clean checkout of the CD-40 branch (on `main` before it merges the package is still `private` and pnpm refuses), `pnpm install && pnpm build`, delete `"provenance": true` from `packages/docs/package.json` locally (provenance only works from CI), and run `pnpm --filter @crashdummy/docs publish --no-git-checks` (npm login with 2FA; `--no-git-checks` because pnpm otherwise refuses a feature branch and the dirty checkout). That publishes `0.0.0`; discard the local edit, then set the trusted publisher and continue.
2. **Merge the CD-40 PR.** The workflow opens the "Version Packages" PR.
3. **Review and merge the "Version Packages" PR.** Check the versions and changelogs. Merging it publishes.
4. **Check the release.**
   - `npm view @crashdummy/docs` shows `0.1.0` and a provenance attestation.
   - `npx @crashdummy/docs --help` prints the usage; `npx @crashdummy/docs --format agent` in a repo prints a report.
5. **Publish the unscoped `crashdummy-docs` placeholder** that points to `@crashdummy/docs`. It is prepared outside this repo and published by hand.
