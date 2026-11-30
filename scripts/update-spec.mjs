// npm run spec:update [-- <url or file>]
// Copies the public OpenAPI spec into spec/openapi.json. With --if-published it doesn't mind that there
// is no spec at the address yet.
import { readFileSync, writeFileSync } from 'node:fs';

const PUBLIC_SPEC = 'https://chatwise.so/docs/openapi.json';
const TARGET = new URL('../spec/openapi.json', import.meta.url);

const args = process.argv.slice(2);
const source = args.find((arg) => !arg.startsWith('--')) ?? PUBLIC_SPEC;

async function read(from) {
  if (!/^https:\/\//.test(from)) return readFileSync(from, 'utf8');
  const response = await fetch(from, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
  if (response.status === 404 && args.includes('--if-published')) return null;
  if (!response.ok) throw new Error(`${from} answered ${response.status}`);
  return response.text();
}

const found = await read(source);
if (found === null) {
  console.log(`${source} is not published yet.`);
  process.exit();
}
const spec = JSON.parse(found);
if (!/^3\.1\./.test(spec.openapi) || !spec.paths || !spec.components?.schemas) {
  throw new Error(`${source} is not the Chatwise OpenAPI 3.1 spec`);
}
// Only the title and version of `info`, so that a reworded introduction is not a change.
spec.info = { title: spec.info.title, version: spec.info.version };

const text = `${JSON.stringify(spec, null, 2)}\n`;
let current = '';
try {
  current = readFileSync(TARGET, 'utf8');
} catch {
  // The first import.
}
if (text === current) {
  console.log('spec/openapi.json is up to date.');
} else {
  writeFileSync(TARGET, text);
  console.log(`spec/openapi.json: ${Object.values(spec.paths).flatMap(Object.keys).length} operations.`);
}
