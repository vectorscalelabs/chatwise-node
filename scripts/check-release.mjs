// node scripts/check-release.mjs <version> <ref>
// Whether the Release workflow may publish this version: a version someone chose, on main, that is
// written down, isn't on npm yet and has no tag.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [version = '', ref = ''] = process.argv.slice(2);
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$/.test(version)) fail(`"${version}" is not a semantic version.`);
if (ref !== 'refs/heads/main') fail(`Release from main, not from ${ref}.`);

const manifest = JSON.parse(read('package.json'));
if (manifest.version !== version) fail(`package.json has version ${manifest.version}, not ${version}.`);
if (!read('CHANGELOG.md').split('\n').includes(`## ${version}`)) fail(`CHANGELOG.md has no "## ${version}".`);

const response = await fetch(`https://registry.npmjs.org/${manifest.name.replace('/', '%2f')}`, {
  headers: { accept: 'application/vnd.npm.install-v1+json' }, signal: AbortSignal.timeout(30_000),
});
if (response.status !== 404) {
  if (!response.ok) fail(`npm answered ${response.status}.`);
  const { versions } = await response.json();
  if (Object.hasOwn(versions, version)) fail(`${manifest.name} ${version} is already on npm.`);
}

// An existing tag would be kept, on whatever commit it is.
const repository = manifest.repository.url.replace(/^git\+/, '');
if (execFileSync('git', ['ls-remote', repository, `refs/tags/v${version}`], { encoding: 'utf8' })) fail(`The tag v${version} exists already.`);

console.log(`${manifest.name} ${version} can be released.`);
