// npm test [-- file]
// Compiles the tests and runs them against the built package, as its users import it.
import { spawnSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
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
const { status } = spawnSync(process.execPath, ['--test', ...tests], { cwd: root, stdio: 'inherit' });
process.exitCode = status ?? 1;
