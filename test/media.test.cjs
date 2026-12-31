'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inspectImageBuffer, inspectImageFile } = require('../src/media.cjs');
const {
  makePng,
  makeGif,
  makeJpeg,
  makeWebpLossless,
  makeWebpExtended,
  makeWebpLossy,
} = require('./helpers/image-fixtures.cjs');

test('detects PNG, GIF, JPEG, and WebP formats with dimensions and sha256', () => {
  const png = inspectImageBuffer(makePng(320, 240, 1));
  assert.equal(png.mime, 'image/png');
  assert.equal(png.ext, 'png');
  assert.equal(png.width, 320);
  assert.equal(png.height, 240);
  assert.match(png.sha256, /^[a-f0-9]{64}$/);

  const gif = inspectImageBuffer(makeGif(120, 90, 2));
  assert.deepEqual({ mime: gif.mime, ext: gif.ext, width: gif.width, height: gif.height }, {
    mime: 'image/gif', ext: 'gif', width: 120, height: 90,
  });

  const jpg = inspectImageBuffer(makeJpeg(640, 480, 3));
  assert.deepEqual({ mime: jpg.mime, ext: jpg.ext, width: jpg.width, height: jpg.height }, {
    mime: 'image/jpeg', ext: 'jpg', width: 640, height: 480,
  });

  const webpL = inspectImageBuffer(makeWebpLossless(200, 100));
  assert.deepEqual({ mime: webpL.mime, ext: webpL.ext, width: webpL.width, height: webpL.height }, {
    mime: 'image/webp', ext: 'webp', width: 200, height: 100,
  });

  const webpX = inspectImageBuffer(makeWebpExtended(512, 384));
  assert.deepEqual({ mime: webpX.mime, ext: webpX.ext, width: webpX.width, height: webpX.height }, {
    mime: 'image/webp', ext: 'webp', width: 512, height: 384,
  });

  const webp = inspectImageBuffer(makeWebpLossy(80, 60));
  assert.deepEqual({ mime: webp.mime, ext: webp.ext, width: webp.width, height: webp.height }, {
    mime: 'image/webp', ext: 'webp', width: 80, height: 60,
  });
});

test('rejects empty, oversized, spoofed, corrupt, and non-regular image files', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-gallery-media-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  assert.throws(() => inspectImageBuffer(Buffer.alloc(0)), /为空/);
  assert.throws(() => inspectImageBuffer(Buffer.from('not an image')), /不支持的图片格式/);
  assert.throws(() => inspectImageBuffer(makePng(16, 16), { maxBytes: 10 }), /超过上限/);

  const badPng = makePng(16, 16);
  badPng.write('NOPE', 12, 'ascii');
  assert.throws(() => inspectImageBuffer(badPng), /损坏/);

  const badJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);
  assert.throws(() => inspectImageBuffer(badJpeg), /尺寸信息/);

  const validFile = path.join(dir, 'sample.png');
  fs.writeFileSync(validFile, makePng(10, 20));
  const inspected = inspectImageFile(validFile);
  assert.equal(inspected.width, 10);
  assert.equal(inspected.height, 20);
  assert.ok(Buffer.isBuffer(inspected.buffer));

  const symlink = path.join(dir, 'link.png');
  fs.symlinkSync(validFile, symlink);
  assert.throws(() => inspectImageFile(symlink), /普通图片文件/);
  assert.throws(() => inspectImageFile(dir), /普通图片文件/);
  assert.throws(() => inspectImageFile(validFile, { maxBytes: 5 }), /超过上限/);
});
