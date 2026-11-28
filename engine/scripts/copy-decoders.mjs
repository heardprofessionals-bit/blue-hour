/**
 * Copies the Draco and Basis/KTX2 decoder binaries that ship inside the `three`
 * package into `public/decoders/`, where the loaders fetch them at runtime.
 *
 * Runs automatically after `npm install`. The generated folder is git-ignored,
 * so a fresh checkout only needs the dependency install.
 */
import { cp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const sourceRoot = path.join(root, 'node_modules', 'three', 'examples', 'jsm', 'libs');
const targetRoot = path.join(root, 'public', 'decoders');

const copies = [
  ['draco', 'draco'],
  ['basis', 'basis'],
];

if (!existsSync(sourceRoot)) {
  console.error('[decoders] three is not installed yet; run npm install first.');
  process.exit(1);
}

await rm(targetRoot, { recursive: true, force: true });
await mkdir(targetRoot, { recursive: true });

for (const [source, target] of copies) {
  const from = path.join(sourceRoot, source);
  const to = path.join(targetRoot, target);
  if (!existsSync(from)) {
    console.error(`[decoders] missing ${from}`);
    process.exit(1);
  }
  await cp(from, to, { recursive: true });
  console.log(`[decoders] copied ${source} -> public/decoders/${target}`);
}
