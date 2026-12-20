// Exercise package self-references after tsup, including entry points unused by Space.
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
assert.equal(manifest.name, "@ekza/ts-sdk");
for (const [key, entry] of Object.entries(manifest.exports)) {
  const name = manifest.name + key.slice(1);
  const esm = await import(name);
  const cjs = require(name);
  await access(new URL("../" + entry.types, import.meta.url));
  assert.deepEqual(Object.keys(esm).sort(), Object.keys(cjs).sort(), name);
  console.log("PASS", name, "ESM, CommonJS and declarations");
}
