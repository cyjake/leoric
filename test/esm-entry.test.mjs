import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

// Some ESM module runners expose a CommonJS-like module object whose exports are read-only.
// Importing Leoric's ESM condition must not attempt to mutate that object.
Object.defineProperty(globalThis, 'module', {
  configurable: true,
  value: Object.freeze({ exports: {} }),
});

const leoric = await import('leoric');

assert.equal(typeof leoric.default, 'function');
assert.equal(leoric.default, leoric.default.default);

const require = createRequire(import.meta.url);
const commonjs = require('leoric');

assert.equal(typeof commonjs, 'function');
assert.equal(commonjs, commonjs.default);

const models = fileURLToPath(new URL('./fixtures/esm%23files/models', import.meta.url));
const migrations = fileURLToPath(new URL('./fixtures/esm%23files/migrations', import.meta.url));
async function checkSqlite({ connect, disconnect }, modelDirectory) {
  const realm = await connect({
    dialect: 'sqlite',
    client: 'sqlite3',
    database: ':memory:',
    models: modelDirectory,
    migrations,
  });
  try {
    await realm.sync();
    const { Item } = realm.models;
    await Item.create({ id: 1 });
    assert.equal(await Item.count(), 1);

    await realm.migrate();
    const tables = () => realm.driver.query("SELECT name FROM sqlite_master WHERE name = 'esm_migration_items'");
    assert.equal((await tables()).rows.length, 1);
    await realm.rollback();
    assert.equal((await tables()).rows.length, 0);
  } finally {
    await disconnect(realm);
  }
}

await checkSqlite(leoric, models);

// Bundle Leoric itself and keep its third-party packages external, as a Node server can do.
const bundleDir = await mkdtemp(path.join(process.cwd(), '.esm#test-'));
try {
  const { dependencies, peerDependencies } = require('../package.json');
  await build({
    entryPoints: { server: 'leoric', 'models/item': path.join(models, 'item.mjs') },
    outdir: bundleDir,
    outExtension: { '.js': '.mjs' },
    splitting: true,
    bundle: true,
    platform: 'node',
    format: 'esm',
    external: [...Object.keys(dependencies), ...Object.keys(peerDependencies)],
  });
  const server = await import(pathToFileURL(path.join(bundleDir, 'server.mjs')).href);
  await checkSqlite(server, path.join(bundleDir, 'models'));
} finally {
  await rm(bundleDir, { recursive: true, force: true });
}

const browserBuild = await build({
  stdin: {
    contents: `import Realm, { AbstractDriver, DataTypes } from 'leoric';
      const realm = new Realm({ driver: class extends AbstractDriver {} });
      const Item = realm.define('Item', { id: { type: DataTypes.INTEGER, primaryKey: true } });
      Item.load([]);
      globalThis.sql = Item.find({ id: 1 }).toString();`,
    resolveDir: process.cwd(),
    sourcefile: 'browser-consumer.js',
  },
  bundle: true,
  platform: 'browser',
  format: 'iife',
  write: false,
  metafile: true,
  logLevel: 'silent',
  alias: {
    util: './docs/shims/util-shim.mjs',
    perf_hooks: './docs/shims/perf-hooks-shim.mjs',
  },
  define: { 'process.env': '{}' },
});

const browserInputs = Object.keys(browserBuild.metafile.inputs)
  .map(file => file.replaceAll('\\', '/'));

assert.ok(browserInputs.some(file => file.endsWith('/dist/browser.js') || file === 'dist/browser.js'));
assert.ok(!browserInputs.some(file => file.endsWith('/dist/index.js') || file === 'dist/index.js'));

const browser = {};
runInNewContext(browserBuild.outputFiles[0].text, browser);
assert.equal(browser.sql, 'SELECT * FROM `items` WHERE `id` = 1');
