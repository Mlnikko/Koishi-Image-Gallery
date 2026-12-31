'use strict';
const fs = require('node:fs');
const { createHash } = require('node:crypto');

const DEFAULT_MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3,
  0xc5, 0xc6, 0xc7,
  0xc9, 0xca, 0xcb,
  0xcd, 0xce, 0xcf,
]);

function parsePng(buf) {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (buf.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error('PNG 图片头已损坏');
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (!width || !height) throw new Error('PNG 图片尺寸无效');
  return { mime: 'image/png', ext: 'png', width, height };
}

function parseGif(buf) {
  if (buf.length < 10) return null;
  const header = buf.toString('ascii', 0, 6);
  if (header !== 'GIF87a' && header !== 'GIF89a') return null;
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  if (!width || !height) throw new Error('GIF 图片尺寸无效');
  return { mime: 'image/gif', ext: 'gif', width, height };
}

function parseJpeg(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return null;
  let offset = 2;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < buf.length && buf[offset] === 0xff) offset += 1;
    if (offset >= buf.length) break;
    const marker = buf[offset];
    offset += 1;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) break;
    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segLen < 7) throw new Error('JPEG 图片尺寸段已损坏');
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      if (!width || !height) throw new Error('JPEG 图片尺寸无效');
      return { mime: 'image/jpeg', ext: 'jpg', width, height };
    }
    offset += segLen;
  }
  throw new Error('JPEG 图片缺少有效的尺寸信息');
}

function parseWebp(buf) {
  if (buf.length < 20) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = buf.toString('ascii', 12, 16);
  const chunkSize = buf.readUInt32LE(16);
  if (chunk === 'VP8X') {
    if (buf.length < 30 || chunkSize < 10) throw new Error('WebP VP8X 数据已损坏');
    const width = 1 + buf.readUIntLE(24, 3);
    const height = 1 + buf.readUIntLE(27, 3);
    return { mime: 'image/webp', ext: 'webp', width, height };
  }
  if (chunk === 'VP8L') {
    if (buf.length < 25 || chunkSize < 5 || buf[20] !== 0x2f) throw new Error('WebP VP8L 数据已损坏');
    const bits = buf.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return { mime: 'image/webp', ext: 'webp', width, height };
  }
  if (chunk === 'VP8 ') {
    if (buf.length < 30 || chunkSize < 10) throw new Error('WebP VP8 数据已损坏');
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) throw new Error('WebP VP8 帧头无效');
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    if (!width || !height) throw new Error('WebP 图片尺寸无效');
    return { mime: 'image/webp', ext: 'webp', width, height };
  }
  throw new Error('不支持的 WebP 编码格式');
}

function inspectImageBuffer(input, { maxBytes = DEFAULT_MAX_IMAGE_BYTES } = {}) {
  const buf = Buffer.isBuffer(input)
    ? input
    : input instanceof Uint8Array
      ? Buffer.from(input.buffer, input.byteOffset, input.byteLength)
      : null;
  if (!buf || buf.length < 1) throw new Error('图片内容为空或类型无效');
  if (buf.length > maxBytes) {
    throw new Error(`图片体积超过上限（${Math.round(maxBytes / 1024 / 1024)} MB）`);
  }
  const detected = parsePng(buf) || parseGif(buf) || parseJpeg(buf) || parseWebp(buf);
  if (!detected) throw new Error('不支持的图片格式（仅支持 PNG、JPEG、GIF、WebP）');
  const sha256 = createHash('sha256').update(buf).digest('hex');
  return {
    mime: detected.mime,
    ext: detected.ext,
    size: buf.length,
    width: detected.width,
    height: detected.height,
    sha256,
  };
}

function inspectImageFile(filePath, { maxBytes = DEFAULT_MAX_IMAGE_BYTES } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) throw new Error('图片文件路径无效');
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile()) throw new Error('目标不是普通图片文件');
  if (stat.size < 1) throw new Error('图片文件为空');
  if (stat.size > maxBytes) {
    throw new Error(`图片体积超过上限（${Math.round(maxBytes / 1024 / 1024)} MB）`);
  }
  const buffer = fs.readFileSync(filePath);
  return {
    ...inspectImageBuffer(buffer, { maxBytes }),
    buffer,
  };
}

module.exports = {
  DEFAULT_MAX_IMAGE_BYTES,
  inspectImageBuffer,
  inspectImageFile,
};
