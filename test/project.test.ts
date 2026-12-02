import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { VERSION } from '@chatwise/node';
import { read, ROOT } from './support/spec.js';

const manifest = JSON.parse(read('package.json')) as Record<string, unknown>;

describe('the package', () => {
  it('has one version', () => {
    assert.equal(VERSION, manifest.version);
    assert.equal((JSON.parse(read('package-lock.json')) as { version: string }).version, VERSION);
    assert.match(read('CHANGELOG.md'), new RegExp(`^## ${VERSION.replaceAll('.', '\\.')}$`, 'm'));
  });

  it('has no dependencies at run time, and runs nothing when it is installed', () => {
    for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies', 'bundledDependencies', 'bundleDependencies']) assert.ok(!(field in manifest), field);
    for (const script of ['preinstall', 'install', 'postinstall', 'prepare', 'prepublish', 'prepack']) assert.ok(!(script in (manifest.scripts as object)), script);
  });

  it('imports nothing but Node\'s crypto and util', () => {
    const files = readdirSync(path.join(ROOT, 'dist'), { recursive: true, encoding: 'utf8' }).filter((file) => /\.js$|\.d\.ts$/.test(file));
    assert.ok(files.length > 20);
    const imports = files.flatMap((file) => [...read(`dist/${file}`).matchAll(/(?:\bfrom |\brequire\(|\bimport\(?)['"]([^'"]+)['"]/g)].map((match) => match[1]!))
      .filter((name) => !name.startsWith('.'));
    assert.deepEqual([...new Set(imports)], ['node:crypto', 'node:util']);
  });

  it('has the repository npm checks a release against', () => {
    assert.deepEqual(manifest.repository, { type: 'git', url: 'git+https://github.com/vectorscalelabs/chatwise-node.git' });
  });
});

// The repository is public, so anyone can open a pull request that runs these.
describe('the workflows', () => {
  const files = readdirSync(path.join(ROOT, '.github/workflows'));
  const workflow = (name: string) => read(`.github/workflows/${name}`);

  it('are the ones checked here', () => assert.deepEqual(files.sort(), ['ci.yml', 'release.yml', 'spec.yml']));

  for (const file of files) {
    const text = workflow(file);

    it(`${file} runs on GitHub's own runners only`, () => {
      const runners = [...text.matchAll(/runs-on:(.*)$/gm)].map((match) => match[1]!.trim());
      assert.ok(runners.length);
      for (const runner of runners) assert.match(runner, /^ubuntu-\d\d\.\d\d$/);
      assert.ok(!/self-hosted|container:|uses: \.\//.test(text));
    });

    it(`${file} has no secrets and no trigger that gives a fork's code any`, () => {
      assert.ok(!/secrets[.[:]|pull_request_target|workflow_run|issue_comment|NODE_AUTH_TOKEN|NPM_TOKEN|_authToken/.test(text));
    });

    it(`${file} uses only GitHub's actions, at a commit`, () => {
      for (const [, action] of text.matchAll(/uses:\s*(\S+)/g)) assert.match(action!, /^actions\/[a-z-]+@[0-9a-f]{40}$/);
      const checkouts = text.match(/actions\/checkout@/g)?.length ?? 0;
      assert.equal(text.match(/persist-credentials: false/g)?.length ?? 0, checkouts);
    });

    it(`${file} starts with no permissions`, () => assert.match(text, /^permissions: \{\}$/m));

    it(`${file} writes no expression into a script`, () => {
      // An input or a branch name could hold a command. Scripts read them from the environment.
      for (const line of text.split('\n')) {
        if (/\$\{\{/.test(line)) {
          assert.match(line, /^\s+(- )?(name|if|node-version|[A-Z_]+|group|cancel-in-progress|ref|run-name): |^run-name: |^\s+[a-z]+: \$\{\{ steps\.[a-z]+\.outputs\.[a-z]+ \}\}$/, line);
        }
      }
    });
  }

  it('ci.yml gives a pull request nothing but reading', () => {
    const permissions = [...workflow('ci.yml').matchAll(/^\s+([a-z-]+): (read|write|none)$/gm)].map((match) => `${match[1]}: ${match[2]}`);
    assert.deepEqual([...new Set(permissions)], ['contents: read']);
  });

  it('spec.yml starts CI on the branch of the pull request it opens, which GitHub wouldn\'t', () => {
    const text = workflow('spec.yml');
    const permissions = [...text.matchAll(/^\s+([a-z-]+): (read|write|none)$/gm)].map((match) => `${match[1]}: ${match[2]}`);
    assert.deepEqual(permissions.sort(), ['actions: write', 'contents: write', 'pull-requests: write']);
    const opened = text.indexOf('gh pr create');
    const started = text.indexOf('gh workflow run ci.yml --ref "$branch"');
    assert.ok(opened > 0 && started > opened, 'CI starts once the pull request exists');
    const [, triggers] = /^on:\n((?: .*\n|\n)+)/m.exec(workflow('ci.yml'))!;
    assert.deepEqual([...triggers!.matchAll(/^ {2}(\w+):/gm)].map((match) => match[1]), ['pull_request', 'push', 'workflow_dispatch']);
  });

  it('release.yml publishes from main only, from a job that runs none of the code', () => {
    const text = workflow('release.yml');
    const [, triggers] = /^on:\n((?: .*\n|\n)+)/m.exec(text)!;
    assert.deepEqual([...triggers!.matchAll(/^ {2}(\w+):/gm)].map((match) => match[1]), ['push', 'workflow_dispatch']);
    assert.match(triggers!, /^ {2}push:\n {4}branches: \[main\]\n/m);
    assert.equal(text.match(/id-token: write/g)?.length, 1);
    assert.equal(text.match(/npm publish/g)?.length, 1);
    // npm's trusted publisher names the file and the environment.
    const jobs = text.split(/\n(?= {2}[a-z]+:\n)/);
    const publishing = jobs.filter((job) => /id-token: write/.test(job));
    assert.equal(publishing.length, 1);
    const [job] = publishing as [string];
    assert.match(job, /^ {4}environment: npm$/m);
    assert.match(job, /^ {4}if: github\.repository == 'vectorscalelabs\/chatwise-node' && github\.ref == 'refs\/heads\/main' && /m);
    assert.match(job, /npm publish .*--provenance/, 'a release without provenance must fail');
    assert.match(job, /npm publish .*--ignore-scripts/);
    assert.ok(!/actions\/checkout|npm (ci|install|run|test)|node scripts/.test(job), 'the job that can publish runs no code of the repository');
    for (const other of jobs.filter((each) => each !== job)) assert.ok(!/npm publish|environment:/.test(other));
  });
});

describe('the repository', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\n')
    .filter((file) => file && existsSync(path.join(ROOT, file)));

  it('has nothing that looks like a real key, secret or account', () => {
    assert.ok(files.length > 30);
    for (const file of files.filter((name) => name !== 'package-lock.json' && name !== 'test/project.test.ts')) {
      const text = read(file);
      assert.ok(!/cw_live_[A-Za-z0-9_-]{8}|AKIA[0-9A-Z]{16}|\b\d{12}\.dkr|amazonaws\.com|-----BEGIN|gh[pousr]_[A-Za-z0-9]{20}|npm_[A-Za-z0-9]{30}/.test(text), file);
      // Every signing secret is the base64 of a text that says what it is.
      for (const [, secret] of text.matchAll(/whsec_([A-Za-z0-9+/]{20,}={0,2})/g)) {
        assert.match(Buffer.from(secret!, 'base64').toString(), /^(made-up|example-secret-do-not-use)/, file);
      }
    }
  });

  it('commits neither what is built nor what is installed', () => {
    assert.deepEqual(files.filter((file) => /^(dist|node_modules|\.tmp)\//.test(file)), []);
  });
});
