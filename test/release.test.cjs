'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const pkg = require('../package.json');
const { readArtifact, publish, integrity } = require('../scripts/release.cjs');

const fakeResponse = (status, data) => ({
  status,
  body: { cancel: async () => {} },
  json: async () => data,
});

test('readArtifact validates tag, tarball count, manifest, and computes sha512 integrity', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-release-'));
  const pkgDir = path.join(root, 'pkg');
  const distDir = path.join(root, 'dist');
  fs.mkdirSync(path.join(pkgDir, 'package'), { recursive: true });
  fs.mkdirSync(distDir, { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  fs.writeFileSync(path.join(pkgDir, 'package', 'package.json'), JSON.stringify({ name: pkg.name, version: pkg.version }));
  const archive = path.join(distDir, `${pkg.name}-${pkg.version}.tgz`);
  execFileSync('tar', ['-czf', archive, '-C', pkgDir, 'package']);

  assert.throws(() => readArtifact(distDir, 'v9.9.9'), /Tag does not match/);
  const result = readArtifact(distDir, `v${pkg.version}`);
  assert.equal(result.file, path.resolve(archive));
  assert.equal(result.digest, integrity(fs.readFileSync(archive)));
});

test('publish handles fresh npm publish, idempotent verification, integrity mismatch, and non-404 errors', async t => {
  const origFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = origFetch; });

  const bytes = Buffer.from('fake-tarball');
  const digest = integrity(bytes);
  const artifact = { file: '/tmp/fake.tgz', digest };
  const calls = [];
  let lookupCount = 0;

  // Fresh npm publish (404 -> publish -> 200 matching integrity)
  globalThis.fetch = async () => {
    lookupCount += 1;
    if (lookupCount === 1) return fakeResponse(404);
    return fakeResponse(200, { name: pkg.name, version: pkg.version, dist: { integrity: digest } });
  };
  await publish('npm', artifact, {
    run: (cmd, args) => { calls.push([cmd, ...args]); },
    wait: async () => {},
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'npm');
  assert.equal(calls[0][1], 'publish');

  // Idempotent when already published with matching integrity
  calls.length = 0;
  globalThis.fetch = async () => fakeResponse(200, { name: pkg.name, version: pkg.version, dist: { integrity: digest } });
  await publish('npm', artifact, {
    run: () => { calls.push('unexpected'); },
    wait: async () => {},
  });
  assert.equal(calls.length, 0);

  // Rejects integrity mismatch
  globalThis.fetch = async () => fakeResponse(200, { name: pkg.name, version: pkg.version, dist: { integrity: 'sha512-wrong' } });
  await assert.rejects(publish('npm', artifact, { run: () => {}, wait: async () => {} }), /integrity differs/);

  // Non-404 registry error stops immediately without publishing
  globalThis.fetch = async () => fakeResponse(500);
  await assert.rejects(publish('npm', artifact, { run: () => calls.push('bad'), wait: async () => {} }), /HTTP 500/);
  assert.equal(calls.length, 0);
});
