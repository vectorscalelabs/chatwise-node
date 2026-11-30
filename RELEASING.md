# Releasing

Publishing to npm happens only through [release.yml](.github/workflows/release.yml), started by hand for a version someone chose. A merge publishes nothing, and neither does a change of the API's specification.

## Each release

1. In a pull request, choose the version. Change it in `package.json`, `package-lock.json` (`npm version <version> --no-git-tag-version` does both) and `src/version.ts`, and describe the changes in `CHANGELOG.md` under `## <version>`.
2. Merge it.
3. Under **Actions → Release → Run workflow**, on `main`, enter the version.

The workflow refuses a version that isn't the one on `main`, has no changelog or is on npm already. It runs every check, publishes the tarball it checked, and then makes the tag and the GitHub release. A version with a hyphen, such as `0.2.0-beta.1`, is published under the `next` tag.

Versions follow [semantic versioning](https://semver.org). While it is 0.x, a change that breaks callers is a new minor version, and anything else a patch. Not every change of the specification needs a version: release when callers gain something.

## Once, before the first release

1. Check the copyright holder at the end of [README.md](README.md). The license is Apache-2.0.
2. On [npmjs.com](https://www.npmjs.com), create the organization `chatwise` with the free plan for public packages. It owns the `@chatwise` scope.
3. Under **Settings → Environments** of this repository, create the environment `npm`. Allow only the branch `main`, require a reviewer, turn on **Prevent self-review**, and turn off **Allow administrators to bypass configured protection rules**. Whoever starts a release can't approve it then, so it takes two people: name a reviewer who isn't the one who starts it. With a single maintainer, leave self-review allowed.
4. Create the package on npm, because a trusted publisher can only be set for a package that exists. From a clean checkout of `main`, signed in to npm with two-factor authentication and with npm 11.15 or later:

   ```bash
   npm ci && npm run check && npm stage publish --access public
   ```

   For a package that doesn't exist yet, npm then publishes a placeholder, `0.0.0-stage`, and keeps 0.1.0 in its [staging area](https://docs.npmjs.com/staged-publishing). Reject the staged 0.1.0 on npmjs.com: the workflow publishes it, with provenance. According to npm's manual its number is free again then. If npm still refuses it, release 0.1.1.

   If npm says that the package must exist, as the manual of older npm versions did, publish a prerelease by hand instead, and don't commit its version:

   ```bash
   npm version 0.1.0-setup.0 --no-git-tag-version && npm run build && npm publish --access public --tag setup
   ```

   ```bash
   git restore package.json package-lock.json
   ```

   It has no provenance, so it isn't a release. Once 0.1.0 is out, `latest` points to that.
5. In the package's settings on npmjs.com, under **Publishing access**, choose **Require two-factor authentication and disallow tokens**, before anything is released. Trusted publishing keeps working.
6. There, add a trusted publisher: GitHub Actions, organization `vectorscalelabs`, repository `chatwise-node`, workflow `release.yml`, environment `npm`, and allow `npm publish`. npm removes it if nothing is published within two days.
7. Run the release workflow for 0.1.0. It fails, and publishes nothing, if npm can't record the provenance.
8. Deprecate what step 4 published: `npm deprecate @chatwise/node@0.0.0-stage 'A placeholder. Use a later version.'`, or the same with `0.1.0-setup.0`.
9. For the pull requests of [spec.yml](.github/workflows/spec.yml), allow workflows to create pull requests under **Settings → Actions → General**. For private security reports, enable them under **Settings → Security**.
