// npm run build
// Compiles src to dist/esm and dist/cjs, each with its own types.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const tsc = path.join(root, 'node_modules/typescript/bin/tsc');
const dist = path.join(root, 'dist');
const work = path.join(root, '.tmp/build');

const FORMATS = {
  esm: { type: 'module', compilerOptions: {} },
  // tsc would write ESM because of this package's own "type", so it is told the format.
  cjs: { type: 'commonjs', compilerOptions: { module: 'CommonJS', moduleResolution: 'bundler', verbatimModuleSyntax: false } },
};

rmSync(dist, { recursive: true, force: true });
for (const [format, { type, compilerOptions }] of Object.entries(FORMATS)) {
  const outDir = path.join(dist, format);
  mkdirSync(outDir, { recursive: true });
  // The package.json nearest to a file tells Node and TypeScript which format it is.
  writeFileSync(path.join(outDir, 'package.json'), `${JSON.stringify({ type })}\n`);

  const project = path.join(work, `${format}.json`);
  mkdirSync(work, { recursive: true });
  writeFileSync(project, JSON.stringify({
    extends: path.join(root, 'tsconfig.json'),
    compilerOptions: { noEmit: false, declaration: true, outDir, rootDir: path.join(root, 'src'), paths: {}, ...compilerOptions },
    include: [path.join(root, 'src')],
  }));
  execFileSync(process.execPath, [tsc, '-p', project], { stdio: 'inherit' });
}
