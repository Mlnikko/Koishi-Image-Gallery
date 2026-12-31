'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');

function collectCjs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return ['node_modules', 'dist', 'data'].includes(entry.name) ? [] : collectCjs(file);
    return entry.name.endsWith('.cjs') ? [file] : [];
  });
}

function checkMetadata() {
  const pkg = require('../package.json');
  const lock = require('../package-lock.json');
  const plugin = require('..');
  assert.equal(pkg.name, `koishi-plugin-${plugin.name}`);
  assert.ok(pkg.peerDependencies?.koishi, 'missing peerDependencies.koishi');
  assert.ok(pkg.koishi?.service?.implements?.includes('imageGallery'), 'missing imageGallery service metadata');
  assert.deepEqual(pkg.koishi.service.required, plugin.inject.required);
  assert.deepEqual(pkg.koishi.service.optional, plugin.inject.optional);
  assert.equal(lock.name, pkg.name);
  assert.equal(lock.version, pkg.version);
  for (const key of ['name', 'version', 'engines', 'peerDependencies', 'devDependencies']) {
    assert.deepEqual(lock.packages[''][key], pkg[key], `package-lock.json is out of sync for ${key}`);
  }
}

function checkTypes(targetDir = root) {
  const ts = require('typescript');
  const pkg = require('../package.json');
  const local = targetDir === root;
  const source = path.join(root, 'test/fixtures/gallery-consumer.ts');
  const file = local ? source : path.join(targetDir, 'consumer.ts');
  if (!local) fs.copyFileSync(source, file);
  const options = {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: ['node'],
    typeRoots: [path.join(targetDir, 'node_modules/@types')],
    // In the isolated installation the package name must resolve without any mapping.
    paths: local ? { [pkg.name]: [path.join(root, pkg.types)] } : undefined,
  };
  const program = ts.createProgram([file], options);
  const errors = ts.getPreEmitDiagnostics(program);
  if (errors.length) {
    throw new Error(`TypeScript 类型检查失败：\n${ts.formatDiagnostics(errors, ts.createCompilerHost(options))}`);
  }
}

function main() {
  const files = [
    path.join(root, 'index.cjs'),
    ...collectCjs(path.join(root, 'src')),
    ...collectCjs(path.join(root, 'scripts')),
    ...collectCjs(path.join(root, 'test')),
  ];
  for (const file of files) {
    new vm.Script(fs.readFileSync(file, 'utf8'), { filename: path.relative(root, file) });
  }
  const clientFile = path.join(root, 'client/index.js');
  const clientCheck = spawnSync(process.execPath, ['--input-type=module', '--check'], {
    input: fs.readFileSync(clientFile, 'utf8'),
    encoding: 'utf8',
  });
  if (clientCheck.status !== 0) {
    throw new Error(`控制台入口语法无效：${clientCheck.stderr}`);
  }
  checkMetadata();
  checkTypes(root);
  console.log(`检查通过：${files.length} 个 CJS 脚本、控制台 ESM 入口、元数据与 TypeScript 类型声明。`);
}

if (require.main === module) main();

module.exports = { checkMetadata, checkTypes };
