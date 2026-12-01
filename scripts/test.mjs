// npm test [-- file]
// Compiles the tests and runs them against the built package, as its users import it.
import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = path.join(root, '.tmp/test');
const sources = readdirSync(path.join(root, 'test'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'));

rmSync(out, { recursive: true, force: true });
await build({ entryPoints: sources.map((file) => path.join(root, 'test', file)), outbase: path.join(root, 'test'), outdir: out, format: 'esm', platform: 'node', target: 'node20', logLevel: 'warning' });

const wanted = process.argv.slice(2);
const tests = sources.filter((file) => file.endsWith('.test.ts') && (!wanted.length || wanted.some((name) => file.includes(name))))
  .map((file) => path.join(out, file.replace(/\.ts$/, '.js')));
if (!tests.length) throw new Error('There is no such test.');
process.chdir(root);
// Not `node --test`: in some versions of Node it succeeds when a suite failed before it had any test.
const results = run({ files: tests, concurrency: true });
results.on('test:fail', () => { process.exitCode = 1; });
results.compose(new spec()).pipe(process.stdout);
