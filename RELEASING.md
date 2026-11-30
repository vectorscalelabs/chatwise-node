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
3. Under **Settings → Environments** of this repository, create the environment `npm`. Require a reviewer, and allow only the branch `main`.
4. Create the package on npm, so that a trusted publisher can be set for it. From a clean checkout of `main`, signed in to npm with two-factor authentication and with npm 11.15 or later:

   ```bash
   npm ci && npm run check && npm stage publish --access public
   ```

   This puts 0.1.0 in a staging area and a public placeholder, `0.0.0-stage`, on npm. Reject the staged version on npmjs.com afterwards, so that the workflow can publish 0.1.0 itself, with provenance. npm's documentation doesn't say whether a rejected version can be published later: if npm refuses it, release 0.1.1.
5. In the package's settings on npmjs.com, add a trusted publisher: GitHub Actions, organization `vectorscalelabs`, repository `chatwise-node`, workflow `release.yml`, environment `npm`, and allow `npm publish`. npm removes it if nothing is published within two days.
6. Run the release workflow for 0.1.0.
7. In the package's settings, under **Publishing access**, choose **Require two-factor authentication and disallow tokens**. Deprecate the placeholder: `npm deprecate @chatwise/node@0.0.0-stage 'A placeholder. Use a later version.'`
8. For the pull requests of [spec.yml](.github/workflows/spec.yml), allow workflows to create pull requests under **Settings → Actions → General**. For private security reports, enable them under **Settings → Security**.
