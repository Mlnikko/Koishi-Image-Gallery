'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { randomUUID } = require('node:crypto');

let crcTable;
function getCrcTable() {
  if (crcTable) return crcTable;
  crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crcTable[i] = c >>> 0;
  }
  return crcTable;
}

function crc32(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (typeof zlib.crc32 === 'function') {
    return zlib.crc32(buf) >>> 0;
  }
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function safeDownloadFilename(image) {
  const ext = String(image?.ext || 'png').replace(/[^a-z0-9]/gi, '') || 'png';
  const id = String(image?.id || 'image').replace(/[^a-z0-9_-]/gi, '') || 'image';
  return `image-gallery-${id}.${ext}`;
}

function sanitizeZipEntryName(rawName) {
  const base = path.posix.basename(String(rawName || '').replace(/\\/g, '/'));
  const cleaned = base
    .replace(/\.\.+/g, '_')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120);
  return cleaned || 'image.png';
}

function dedupeFilename(name, used) {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let idx = 2;
  while (used.has(`${stem}-${idx}${ext}`)) idx += 1;
  const next = `${stem}-${idx}${ext}`;
  used.add(next);
  return next;
}

function toDosDateTime(ts) {
  const d = new Date(Number(ts) || Date.now());
  const year = Math.max(1980, d.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  return { dosTime, dosDate };
}

function buildStoreZip(entries, { now = Date.now } = {}) {
  const { dosTime, dosDate } = toDosDateTime(now());
  const localParts = [];
  const centralParts = [];
  const usedNames = new Set();
  let offset = 0;

  for (const entry of entries) {
    if (!entry) continue;
    const data = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(entry.data?.buffer || entry.data || []);
    const safeName = dedupeFilename(sanitizeZipEntryName(entry.name), usedNames);
    const nameBuf = Buffer.from(safeName, 'utf8');
    const crc = crc32(data);
    const size = data.length;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(0, 8); // STORE method
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28); // extra len
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    central.writeUInt16LE(0, 10); // STORE method
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30); // extra len
    central.writeUInt16LE(0, 32); // comment len
    central.writeUInt16LE(0, 34); // disk start
    central.writeUInt16LE(0, 36); // internal attrs
    central.writeUInt32LE(0, 38); // external attrs
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, data);
    centralParts.push(central);
    offset += local.length + data.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4); // disk num
  eocd.writeUInt16LE(0, 6); // central start disk
  eocd.writeUInt16LE(centralParts.length, 8);
  eocd.writeUInt16LE(centralParts.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function formatBatchDirName(ts) {
  const d = new Date(Number(ts) || Date.now());
  const pad = n => String(n).padStart(2, '0');
  return `export-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function isExistingDir(dirPath) {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function resolveUserDir(rawPath, baseDir, homeDir = os.homedir()) {
  if (typeof rawPath !== 'string') return '';
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0')) return '';
  if (trimmed === '~' && homeDir) return path.resolve(homeDir);
  if (/^~[\\/]/.test(trimmed) && homeDir) {
    return path.resolve(homeDir, trimmed.slice(2));
  }
  return path.resolve(baseDir, trimmed);
}

function resolveExportRoot({ dataDir, exportDir = '', destination = 'downloads', homeDir = os.homedir() }) {
  if (destination !== 'data' && typeof exportDir === 'string' && exportDir.trim()) {
    const customRoot = resolveUserDir(exportDir, dataDir, homeDir);
    if (customRoot) {
      return {
        root: customRoot,
        mode: 'custom',
      };
    }
  }
  if (destination === 'downloads' && homeDir) {
    const downloadsDir = path.join(homeDir, 'Downloads');
    if (isExistingDir(downloadsDir)) {
      return {
        root: path.resolve(downloadsDir, 'koishi-image-gallery'),
        mode: 'downloads',
      };
    }
  }
  return {
    root: path.resolve(dataDir, 'exports'),
    mode: 'data',
  };
}

function uniqueBatchDir(root, baseName) {
  let candidate = path.resolve(root, baseName);
  let idx = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.resolve(root, `${baseName}-${idx}`);
    idx += 1;
  }
  return candidate;
}

function writeAtomicFile(dest, buffer) {
  fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
  const temp = `${dest}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, buffer, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, dest);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function runExportAttempt({ images, storage, root, mode, single, now }) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const resolvedRoot = path.resolve(root);
  const targetDir = single ? resolvedRoot : uniqueBatchDir(resolvedRoot, formatBatchDirName(now()));
  if (!single) {
    if (!targetDir.startsWith(resolvedRoot + path.sep)) {
      throw new Error('导出目录路径越界');
    }
    fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  }

  let exportedCount = 0;
  let skippedCount = 0;
  let totalBytes = 0;
  let lastFilePath = '';
  const usedNames = new Set();

  for (const image of images) {
    let bytes;
    try {
      bytes = storage.readFileBytes(image);
    } catch {
      skippedCount += 1;
      continue;
    }
    const rawName = sanitizeZipEntryName(safeDownloadFilename(image));
    const filename = single ? rawName : dedupeFilename(rawName, usedNames);
    const dest = path.resolve(targetDir, filename);
    if (!dest.startsWith(targetDir + path.sep)) {
      skippedCount += 1;
      continue;
    }
    writeAtomicFile(dest, bytes);
    exportedCount += 1;
    totalBytes += bytes.length;
    lastFilePath = dest;
  }

  return {
    exportedCount,
    skippedCount,
    totalBytes,
    exportDir: targetDir,
    filePath: single && exportedCount === 1 ? lastFilePath : '',
    destinationMode: mode,
  };
}

function exportImagesToLocal({
  images,
  storage,
  dataDir,
  exportDir = '',
  destination = 'downloads',
  single = false,
  now = Date.now,
  homeDir = os.homedir(),
}) {
  const target = resolveExportRoot({ dataDir, exportDir, destination, homeDir });
  try {
    return runExportAttempt({ images, storage, root: target.root, mode: target.mode, single, now });
  } catch (err) {
    if (err?.code === 'EPERM' || err?.code === 'EACCES') {
      if (target.mode === 'downloads') {
        const fallbackRoot = path.resolve(dataDir, 'exports');
        return runExportAttempt({ images, storage, root: fallbackRoot, mode: 'data-fallback', single, now });
      }
      if (target.mode === 'custom') {
        throw new Error(`无法写入导出目录「${target.root}」，请检查目录权限`);
      }
    }
    throw err;
  }
}

module.exports = {
  crc32,
  safeDownloadFilename,
  sanitizeZipEntryName,
  buildStoreZip,
  formatBatchDirName,
  resolveUserDir,
  resolveExportRoot,
  exportImagesToLocal,
};
