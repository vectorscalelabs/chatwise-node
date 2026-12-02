// node scripts/check-release.mjs <ref>
// Whether the Release workflow publishes the version in package.json. A version that is on npm
// already, or has its tag, was released: then nothing is published and nothing fails, which is what
// most merges are. A new one is published from main only, and only when CHANGELOG.md describes it
// and, unless it is a prerelease, it is higher than npm's latest. Writes publish=true or false, and
// version, to $GITHUB_OUTPUT when there is one.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

const [ref = ''] = process.argv.slice(2);
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const end = (publish, message) => {
  console.log(message);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `publish=${publish}\nversion=${version}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${message}\n`);
  process.exit(0);
};

if (ref !== 'refs/heads/main') fail(`Release from main, not from ${ref}.`);

const manifest = JSON.parse(read('package.json'));
const { name, version } = manifest;
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$/;
if (!semver.test(version)) fail(`"${version}" in package.json is not a semantic version.`);

const response = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}`, {
  headers: { accept: 'application/vnd.npm.install-v1+json' }, signal: AbortSignal.timeout(30_000),
});
let published = { versions: {}, 'dist-tags': {} };
if (response.status !== 404) {
  if (!response.ok) fail(`npm answered ${response.status}.`);
  published = await response.json();
}
if (Object.hasOwn(published.versions, version)) end(false, `${name} ${version} is on npm already, so there is nothing to publish.`);

// The workflow tags a version after publishing it. So it was published, even if npm doesn't list it yet.
const repository = manifest.repository.url.replace(/^git\+/, '');
if (execFileSync('git', ['ls-remote', repository, `refs/tags/v${version}`], { encoding: 'utf8' })) {
  console.log(`::warning::The tag v${version} exists, but npm doesn't list ${version} yet.`);
  end(false, `${name} ${version} has its tag already, so there is nothing to publish.`);
}

if (!read('CHANGELOG.md').split('\n').includes(`## ${version}`)) fail(`CHANGELOG.md has no "## ${version}".`);

// A release becomes npm's latest, so it can't be lower than the one before.
const latest = published['dist-tags'].latest;
const numbers = (text) => text.split('-')[0].split('.').map(Number);
const lower = (a, b) => {
  for (let index = 0; index < 3; index += 1) if (a[index] !== b[index]) return a[index] < b[index];
  return false;
};
if (!version.includes('-') && latest !== undefined && lower(numbers(version), numbers(latest))) {
  fail(`${version} is lower than ${latest}, npm's latest.`);
}

end(true, `${name} ${version} is new, so it is published.`);
