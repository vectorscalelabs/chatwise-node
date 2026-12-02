# Releasing

A merge to `main` that changes the version publishes it to npm. [release.yml](.github/workflows/release.yml) runs on every push to `main`. When the version in `package.json` is on npm already, it publishes nothing and ends there, so most merges do nothing. A change of the API's specification publishes nothing by itself either.

## Each release

1. In a pull request, choose the version. Change it in `package.json`, `package-lock.json` (`npm version <version> --no-git-tag-version` does both) and `src/version.ts`, and describe the changes in `CHANGELOG.md` under `## <version>`.
2. Merge it.

The workflow runs every check, publishes the tarball it checked, with provenance, and then makes the tag `v<version>` and the GitHub release. A version with a hyphen, such as `0.2.0-beta.1`, is published under the `next` tag.

It fails, and publishes nothing, when the new version has no changelog or, unless it has a hyphen, is lower than npm's `latest`. Fix it in another pull request: merging that publishes the version.

If a job fails for another reason, re-run the failed jobs of that run. **Run workflow** under **Actions → Release** checks `main` again and publishes its version if that isn't on npm yet.

Versions follow [semantic versioning](https://semver.org). While it is 0.x, a change that breaks callers is a new minor version, and anything else a patch. Not every change of the specification needs a version: release when callers gain something.

## What keeps it safe

- Only those with write access to the repository can merge to `main`, only through a pull request, and only when CI passed. Nobody can bypass that, and nobody can push to `main` directly or force-push.
- npm trusts this repository's `release.yml` with the environment `npm` (trusted publishing), so there is no token to steal. The package requires two-factor authentication and disallows tokens.
- The environment `npm` deploys from `main` only, and the job that publishes runs only for `main` of this repository.
- That job runs no code of the repository or its development dependencies: it publishes the tarball that the checks built.
- Workflows of pull requests from forks run only after a maintainer approves them, have no secrets and can only read.

Changing npm's trusted publisher, the environment `npm` or the name of `release.yml` stops publishing until the others match.
