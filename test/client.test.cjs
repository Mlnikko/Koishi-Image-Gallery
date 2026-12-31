'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../client/index.js'), 'utf8')
  .replace(/^import \{([^}]+)\} from '([^']+)';$/gm, (_, names, mod) => `const {${names}} = imports[${JSON.stringify(mod)}];`)
  .replace(/^export default /m, 'globalThis.activate = ');

const nodesOf = node => !node || typeof node !== 'object' ? [] : Array.isArray(node)
  ? node.flatMap(nodesOf) : [node, ...nodesOf(node.children)];
const textOf = node => !node ? '' : typeof node === 'string' ? node : Array.isArray(node)
  ? node.map(textOf).join(' ') : textOf(node.children);
const isBtn = node => node && (node.type === 'button' || node.type === 'el-button');

async function mountGallery({ listResponse, rpcHandlers = {}, storeInit = {}, existingStyle = null, prefs = {}, koiShell = null, locationHref = '', fileReaderResult = 'data:image/png;base64,iVBORw0KGgo=' } = {}) {
  const pages = new Map();
  const mounted = [];
  const unmounted = [];
  const activated = [];
  const deactivated = [];
  const watchers = [];
  const calls = [];
  const revoked = [];
  const keyListeners = new Map();
  const localData = new Map(Object.entries(prefs));
  let blobCount = 0;

  const h = (type, props, children) => {
    if (children === undefined && (typeof props !== 'object' || props === null || Array.isArray(props))) {
      children = props;
      props = {};
    }
    if (children && typeof children === 'object' && !Array.isArray(children) && !('type' in children)) {
      children = Object.values(children).flatMap(slot => (typeof slot === 'function' ? slot() : slot));
    }
    return { type, props: props || {}, children };
  };

  const defaultList = listResponse || {
    items: [
      {
        id: 'img1',
        provider: 'chatgpt',
        source: 'coser',
        platform: 'qq',
        channelId: 'group-a',
        isDirect: false,
        width: 1024,
        height: 768,
        size: 204800,
        ext: 'png',
        mime: 'image/png',
        prompt: 'a scenic sunrise',
        caption: 'sunrise caption',
        tags: ['art'],
        favorite: false,
        createdAt: Date.UTC(2026, 11, 31, 10, 0, 0),
        mediaUrl: '/image-gallery/media/img1?exp=9999999999&sig=ok',
        downloadUrl: '/image-gallery/media/img1?exp=9999999999&sig=ok&download=1',
        syncs: [
          { id: 'img1:t1', imageId: 'img1', targetId: 't1', status: 'failed', lastError: 'HTTP 401', httpStatus: 401 },
        ],
      },
    ],
    total: 1,
    page: 1,
    pageSize: 36,
    mediaMode: 'server',
    retentionConfigured: true,
    facets: { providers: ['chatgpt'], sources: ['coser'], platforms: ['qq'], channels: ['group-a'], tags: ['art'] },
    stats: { totalImages: 1, totalBytes: 204800, favoriteCount: 0, syncCounts: { pending: 0, synced: 0, failed: 1, ignored: 0 } },
    syncTargets: [
      {
        id: 't1',
        name: '我的站点',
        type: 'koishi-gallery',
        enabled: true,
        configError: '',
        endpoint: 'https://g.invalid/api/koishi/publish',
        filterSummary: '仅群聊 · qq · 频道 group-a',
        counts: { pending: 0, synced: 0, failed: 1, ignored: 0 },
        lastError: 'HTTP 401',
      },
    ],
  };

  const styleEl = existingStyle;
  const store = { ...storeInit };
  const sandbox = {
    imports: {
      vue: {
        h,
        ref: value => ({ value }),
        computed: fn => ({ get value() { return fn(); } }),
        watch: (sourceFn, cb) => { watchers.push({ sourceFn, cb }); },
        onMounted: fn => mounted.push(fn),
        onUnmounted: fn => unmounted.push(fn),
        onActivated: fn => activated.push(fn),
        onDeactivated: fn => deactivated.push(fn),
        resolveComponent: name => name,
      },
      '@koishijs/client': {
        store,
        send: async (name, payload) => {
          calls.push({ name, payload });
          if (rpcHandlers[name]) return rpcHandlers[name](payload);
          if (name === 'image-gallery/list') return defaultList;
          if (name === 'image-gallery/update') return { ...defaultList.items[0], ...payload };
          if (name === 'image-gallery/delete') return { deletedIds: payload.ids, deletedCount: payload.ids.length, freedBytes: 1 };
          if (name === 'image-gallery/sync-action') return { count: 1, ok: true, targets: defaultList.syncTargets };
          if (name === 'image-gallery/media-url') return { id: payload.id, mediaUrl: '/image-gallery/media/img1?exp=9999999999&sig=resigned', downloadUrl: '/dl' };
          if (name === 'image-gallery/prune') return { deletedCount: 0, freedBytes: 0 };
          if (name === 'image-gallery/image-data') return { id: payload.id, mime: 'image/png', filename: 'a.png', base64: 'iVBORw0KGgo=' };
          if (name === 'image-gallery/upload') return { deduplicated: false, image: { id: 'up1' } };
          if (name === 'image-gallery/export-local') {
            return {
              exportedCount: payload?.ids?.length || 1,
              skippedCount: 0,
              totalBytes: 204800,
              exportDir: '/Users/test/Downloads/koishi-image-gallery',
              filePath: payload?.single ? '/Users/test/Downloads/koishi-image-gallery/image-gallery-img1.png' : '',
              destinationMode: 'downloads',
              truncated: false,
            };
          }
          if (name === 'image-gallery/export-zip') {
            return {
              mode: 'url',
              downloadUrl: '/image-gallery/export/mock-token',
              filename: 'image-gallery-test.zip',
              count: payload?.ids?.length || 1,
              totalBytes: 204800,
              truncated: false,
            };
          }
          return {};
        },
      },
    },
    localStorage: {
      getItem: k => (localData.has(k) ? localData.get(k) : null),
      setItem: (k, v) => localData.set(k, v),
    },
    URL: {
      createObjectURL: () => `blob:mock-${++blobCount}`,
      revokeObjectURL: url => revoked.push(url),
    },
    Blob,
    Uint8Array,
    atob,
    FileReader: class MockFileReader {
      readAsDataURL() {
        this.result = fileReaderResult;
        setTimeout(() => { this.onload?.(); }, 0);
      }
    },
    navigator: {},
    document: {
      getElementById: () => styleEl || {},
      head: { appendChild: () => {} },
      createElement: () => ({ style: {}, setAttribute: () => {}, click: () => {}, remove: () => {}, select: () => {} }),
      body: { appendChild: () => {} },
    },
    window: {
      __KOI_SHELL__: koiShell || undefined,
      location: locationHref ? { href: locationHref } : undefined,
      addEventListener: (name, fn) => keyListeners.set(name, fn),
      removeEventListener: name => keyListeners.delete(name),
    },
    setTimeout,
    clearTimeout,
  };

  vm.runInNewContext(source, sandbox, { filename: 'client/index.js' });
  sandbox.activate({ page: def => pages.set(def.path, def) });
  const page = pages.get('/image-gallery');
  const render = page.component.setup();
  for (const fn of mounted) await fn();
  await new Promise(resolve => setTimeout(resolve, 20));
  return {
    page,
    render,
    calls,
    revoked,
    store,
    watchers,
    keyListeners,
    localData,
    activate: () => activated.forEach(fn => fn()),
    deactivate: () => deactivated.forEach(fn => fn()),
    unmount: () => unmounted.forEach(fn => fn()),
  };
}

test('registers /image-gallery page, shows sync failure panel and filterSummary, toggles favorite via click and F key, and uses inline delete confirmation', async () => {
  const existingStyle = { textContent: '/* stale */' };
  const { page, render, calls, keyListeners, localData, unmount } = await mountGallery({ existingStyle });
  assert.equal(page.name, '图片画廊');
  assert.equal(page.authority, 4);
  assert.ok(existingStyle.textContent.includes('.ig-page'), 'ensureStyles updates stale style text');

  const tree = render();
  const fullText = textOf(tree);
  assert.ok(fullText.includes('图片画廊'));
  assert.ok(fullText.includes('我的站点'));
  assert.ok(fullText.includes('仅群聊 · qq · 频道 group-a'));
  assert.ok(fullText.includes('HTTP 401'));
  assert.ok(nodesOf(tree).some(n => Array.isArray(n.props?.class) && n.props.class.includes('ig-badge')), 'uses theme-aware ig-badge pills');
  assert.equal(nodesOf(tree).some(n => n.type === 'main'), false, 'avoids nested <main> inside k-layout');

  // Toggle favorite segmented filter ("收藏" -> "全部")
  const favFilterBtn = nodesOf(tree).find(n => n.type === 'button' && textOf(n).includes('收藏') && n.props.title !== '收藏' && n.props['aria-pressed'] !== undefined);
  assert.ok(favFilterBtn);
  favFilterBtn.props.onClick();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(calls.some(c => c.name === 'image-gallery/list' && c.payload.favorite === true), true);
  // Restore all via "全部" segment
  nodesOf(render()).find(n => n.type === 'button' && textOf(n).trim() === '全部').props.onClick();
  await new Promise(resolve => setTimeout(resolve, 10));

  // Toggle filter drawer open and verify provider select uses friendly labels
  nodesOf(render()).find(n => isBtn(n) && textOf(n).includes('筛选')).props.onClick();
  assert.ok(textOf(render()).includes('ChatGPT'));

  // Toggle fitMode & density segmented control -> verify persisted preference
  const fitBtn = nodesOf(render()).find(n => isBtn(n) && textOf(n).trim() === '完整原图');
  assert.ok(fitBtn);
  fitBtn.props.onClick();
  assert.equal(JSON.parse(localData.get('koishi-image-gallery:prefs')).fitMode, 'contain');
  const compactBtn = nodesOf(render()).find(n => n.type === 'button' && textOf(n).trim() === '紧凑');
  assert.ok(compactBtn);
  compactBtn.props.onClick();
  assert.equal(JSON.parse(localData.get('koishi-image-gallery:prefs')).density, 'compact');

  // Toggle favorite on card
  const favBtn = nodesOf(render()).find(n => n.type === 'button' && n.props.title === '收藏');
  assert.ok(favBtn);
  await favBtn.props.onClick({ stopPropagation: () => {} });
  assert.equal(calls.some(c => c.name === 'image-gallery/update' && c.payload.favorite === true), true);

  // Trigger image error -> auto re-sign media URL once
  const cardImg = nodesOf(render()).find(n => n.type === 'img');
  assert.ok(cardImg);
  cardImg.props.onError();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(calls.some(c => c.name === 'image-gallery/media-url' && c.payload.id === 'img1'), true);
  assert.match(nodesOf(render()).find(n => n.type === 'img').props.src, /sig=resigned/);

  // Retry all failed from sync drawer (auto-opened because failed > 0)
  const retryAllBtn = nodesOf(render()).find(n => isBtn(n) && textOf(n).includes('重试全部失败'));
  assert.ok(retryAllBtn);
  await retryAllBtn.props.onClick();
  assert.equal(calls.some(c => c.name === 'image-gallery/sync-action' && c.payload.action === 'retry-all-failed'), true);

  // Sync pill toggles drawer collapsed/open
  const syncPill = nodesOf(render()).find(n => n.type === 'button' && Array.isArray(n.props?.class) && n.props.class.includes('ig-sync-pill'));
  assert.ok(syncPill);
  syncPill.props.onClick();
  assert.equal(textOf(render()).includes('重试全部失败'), false);
  nodesOf(render()).find(n => n.type === 'button' && Array.isArray(n.props?.class) && n.props.class.includes('ig-sync-pill')).props.onClick();
  assert.ok(textOf(render()).includes('重试全部失败'));

  // Open lightbox & toggle favorite with F key
  const thumbWrap = nodesOf(render()).find(n => n.props?.class === 'ig-thumb-wrap');
  thumbWrap.props.onClick();
  const modalTree = render();
  assert.ok(nodesOf(modalTree).some(n => n.props?.role === 'dialog'));
  assert.ok(textOf(modalTree).includes('1 / 1'));
  const prevUpdates = calls.filter(c => c.name === 'image-gallery/update').length;
  keyListeners.get('keydown')({ key: 'f', target: { tagName: 'div' } });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(calls.filter(c => c.name === 'image-gallery/update').length, prevUpdates + 1);

  // Inline delete confirmation (not window.confirm)
  const deleteBtn = nodesOf(render()).find(n => isBtn(n) && textOf(n).trim() === '删除图片');
  deleteBtn.props.onClick();
  const confirmBtn = nodesOf(render()).find(n => isBtn(n) && textOf(n).trim() === '确认删除');
  assert.ok(confirmBtn);
  await confirmBtn.props.onClick();
  assert.equal(calls.some(c => c.name === 'image-gallery/delete' && c.payload.ids[0] === 'img1'), true);

  unmount();
});

test('click tag filters list, stale concurrent responses are ignored, and empty filter state is distinct', async () => {
  let reqCount = 0;
  let resolveFirst;
  const { render, calls, unmount } = await mountGallery({
    rpcHandlers: {
      'image-gallery/list': payload => {
        reqCount += 1;
        if (reqCount === 1) {
          return {
            items: [{
              id: 't1', provider: 'chatgpt', source: 'chat', width: 10, height: 10, size: 10,
              ext: 'png', mime: 'image/png', tags: ['portrait'], favorite: false, createdAt: Date.now(),
              mediaUrl: '/m1', downloadUrl: '/d1', syncs: [],
            }],
            total: 1, page: 1, pageSize: 36, mediaMode: 'server',
            facets: { providers: ['chatgpt'], sources: ['chat'], platforms: [], channels: [], tags: ['portrait'] },
            stats: { totalImages: 1, totalBytes: 10, favoriteCount: 0, syncCounts: { pending: 0, synced: 0, failed: 0, ignored: 0 } },
            syncTargets: [],
          };
        }
        if (reqCount === 2) {
          return new Promise(resolve => { resolveFirst = resolve; });
        }
        return {
          items: [], total: 0, page: 1, pageSize: 36, mediaMode: 'server',
          facets: { providers: ['chatgpt'], sources: ['chat'], platforms: [], channels: [], tags: ['portrait'] },
          stats: { totalImages: 1, totalBytes: 10, favoriteCount: 0, syncCounts: { pending: 0, synced: 0, failed: 0, ignored: 0 } },
          syncTargets: [],
        };
      },
    },
  });

  // Click #portrait tag -> triggers req #2 (slow), active chip appears
  const tagBtn = nodesOf(render()).find(n => n.type === 'button' && textOf(n).trim() === '#portrait');
  assert.ok(tagBtn);
  tagBtn.props.onClick({ stopPropagation: () => {} });
  assert.ok(nodesOf(render()).some(n => n.type === 'button' && n.props['aria-label'] === '移除筛选 #portrait'));
  // Trigger req #3 (fast empty result) via reset/refresh
  const refreshBtn = nodesOf(render()).find(n => isBtn(n) && (n.props?.['aria-label'] === '刷新' || textOf(n).includes('刷新')));
  await refreshBtn.props.onClick();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(textOf(render()).includes('没有符合当前筛选条件的图片'));

  // Now resolve stale req #2 with bogus item; UI must ignore it!
  resolveFirst({
    items: [{ id: 'stale-item', provider: 'stale', source: 'stale', width: 1, height: 1, size: 1, tags: [], favorite: false, createdAt: Date.now(), mediaUrl: '/s', syncs: [] }],
    total: 1, page: 1, pageSize: 36, mediaMode: 'server',
    facets: { providers: [], sources: [], platforms: [], channels: [], tags: [] },
    stats: { totalImages: 1, totalBytes: 1, favoriteCount: 0, syncCounts: { pending: 0, synced: 0, failed: 0, ignored: 0 } },
    syncTargets: [],
  });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(textOf(render()).includes('stale'), false);
  assert.equal(calls.some(c => c.name === 'image-gallery/list' && c.payload.tag === 'portrait'), true);
  unmount();
});

test('falls back to RPC base64 blob URLs without server plugin and revokes blobs on unmount', async () => {
  const { render, calls, revoked, unmount } = await mountGallery({
    listResponse: {
      items: [{
        id: 'rpc1',
        provider: 'gemini',
        source: 'chat',
        width: 16,
        height: 16,
        size: 100,
        ext: 'png',
        mime: 'image/png',
        tags: [],
        favorite: false,
        createdAt: Date.now(),
        mediaUrl: '',
        downloadUrl: '',
        syncs: [],
      }],
      total: 1,
      page: 1,
      pageSize: 36,
      mediaMode: 'rpc',
      facets: { providers: ['gemini'], sources: ['chat'], platforms: [], channels: [], tags: [] },
      stats: { totalImages: 1, totalBytes: 100, favoriteCount: 0, syncCounts: { pending: 0, synced: 0, failed: 0, ignored: 0 } },
      syncTargets: [],
    },
  });

  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(calls.some(c => c.name === 'image-gallery/image-data' && c.payload.id === 'rpc1'), true);
  const img = nodesOf(render()).find(n => n.type === 'img');
  assert.ok(img);
  assert.match(img.props.src, /^blob:mock-/);

  unmount();
  assert.equal(revoked.length, 1);
  assert.equal(revoked[0], img.props.src);
});

test('shows upload guidance dialog in macOS Koishi Desktop shell and triggers file input in regular browsers', async () => {
  const mac = await mountGallery({
    koiShell: { agent: 'shellmac' },
    locationHref: 'http://127.0.0.1:5140/image-gallery',
  });
  let inputClicks = 0;
  const macInput = nodesOf(mac.render()).find(n => n.type === 'input' && n.props.type === 'file');
  assert.ok(macInput && typeof macInput.props.ref === 'function');
  macInput.props.ref({ click: () => { inputClicks += 1; } });

  const macUploadBtn = nodesOf(mac.render()).find(n => isBtn(n) && textOf(n).trim() === '上传图片');
  assert.ok(macUploadBtn);
  macUploadBtn.props.onClick();
  assert.equal(inputClicks, 0);

  const dialogText = textOf(mac.render());
  assert.ok(dialogText.includes('上传图片到画廊'));
  assert.ok(dialogText.includes('⌘V'));
  assert.ok(dialogText.includes('复制页面地址'));

  mac.keyListeners.get('keydown')({ key: 'Escape', target: { tagName: 'div' } });
  assert.equal(textOf(mac.render()).includes('上传图片到画廊'), false);
  mac.unmount();

  const browser = await mountGallery();
  let browserClicks = 0;
  const browserInput = nodesOf(browser.render()).find(n => n.type === 'input' && n.props.type === 'file');
  browserInput.props.ref({ click: () => { browserClicks += 1; } });
  const browserUploadBtn = nodesOf(browser.render()).find(n => isBtn(n) && textOf(n).trim() === '上传图片');
  browserUploadBtn.props.onClick();
  assert.equal(browserClicks, 1);
  assert.equal(textOf(browser.render()).includes('上传图片到画廊'), false);
  browser.unmount();
});

test('handles paste and drop image uploads from transfer items, ignores plain text paste, and pauses while deactivated', async () => {
  const { render, calls, keyListeners, deactivate, activate, unmount } = await mountGallery({
    koiShell: { agent: 'shellmac' },
  });
  const paste = keyListeners.get('paste');
  assert.equal(typeof paste, 'function');

  // Plain text paste must be ignored without preventDefault or upload.
  let textPrevented = false;
  paste({
    preventDefault: () => { textPrevented = true; },
    clipboardData: { items: [{ kind: 'string', type: 'text/plain', getAsFile: () => null }] },
  });
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(textPrevented, false);
  assert.equal(calls.some(c => c.name === 'image-gallery/upload'), false);

  // Deactivated page must ignore paste uploads.
  deactivate();
  let inactivePrevented = false;
  paste({
    preventDefault: () => { inactivePrevented = true; },
    clipboardData: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => ({ type: 'image/png' }) }] },
  });
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(inactivePrevented, false);
  assert.equal(calls.some(c => c.name === 'image-gallery/upload'), false);

  // Active page handles image paste from clipboardData.items and reloads list.
  activate();
  const listBeforePaste = calls.filter(c => c.name === 'image-gallery/list').length;
  let imgPrevented = false;
  paste({
    preventDefault: () => { imgPrevented = true; },
    clipboardData: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => ({ type: 'image/png' }) }] },
  });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(imgPrevented, true);
  assert.equal(calls.filter(c => c.name === 'image-gallery/upload').length, 1);
  assert.ok(calls.filter(c => c.name === 'image-gallery/list').length > listBeforePaste);

  // Drop with dataTransfer.items (empty files list) also uploads.
  const pageDiv = nodesOf(render()).find(n => Array.isArray(n.props?.class) && n.props.class.includes('ig-page'));
  assert.ok(pageDiv);
  pageDiv.props.onDrop({
    preventDefault: () => {},
    dataTransfer: {
      files: [],
      items: [{ kind: 'file', type: 'image/webp', getAsFile: () => ({ type: 'image/webp' }) }],
    },
  });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(calls.filter(c => c.name === 'image-gallery/upload').length, 2);

  unmount();
  assert.equal(keyListeners.has('paste'), false);
  assert.equal(keyListeners.has('keydown'), false);
});

test('routes single download and batch export to local export RPC on macOS Koishi Desktop and ZIP download in browsers', async t => {
  const mac = await mountGallery({ koiShell: { agent: 'shellmac' } });
  t.after(() => mac.unmount());
  const cardDlBtn = nodesOf(mac.render()).find(n => n.type === 'button' && n.props.title === '下载原图');
  assert.ok(cardDlBtn);
  await cardDlBtn.props.onClick({ stopPropagation: () => {} });
  assert.equal(
    mac.calls.some(c => c.name === 'image-gallery/export-local' && c.payload.single === true && c.payload.ids[0] === 'img1'),
    true,
  );
  assert.equal(
    nodesOf(mac.render()).some(n => n.type === 'el-alert' && String(n.props.title || '').includes('已保存到本机')),
    true,
  );
  assert.ok(textOf(mac.render()).includes('复制路径'));

  // Enter batch mode -> adaptive "导出全部到本地 (1)" button
  nodesOf(mac.render()).find(n => isBtn(n) && textOf(n).trim() === '批量操作').props.onClick();
  const exportAllBtn = nodesOf(mac.render()).find(n => isBtn(n) && textOf(n).includes('导出全部到本地 (1)'));
  assert.ok(exportAllBtn);
  await exportAllBtn.props.onClick();
  assert.equal(
    mac.calls.some(c => c.name === 'image-gallery/export-local' && !c.payload.ids && !c.payload.single),
    true,
  );

  // Select card -> adaptive "导出到本地 (1)" button
  nodesOf(mac.render()).find(n => isBtn(n) && textOf(n).trim() === '全选当前页').props.onClick();
  const exportSelBtn = nodesOf(mac.render()).find(n => isBtn(n) && textOf(n).includes('导出到本地 (1)'));
  assert.ok(exportSelBtn);
  await exportSelBtn.props.onClick();
  assert.equal(
    mac.calls.some(c => c.name === 'image-gallery/export-local' && Array.isArray(c.payload.ids) && c.payload.ids[0] === 'img1'),
    true,
  );

  // Regular browser batch mode shows ZIP download and local export
  const browser = await mountGallery({
    listResponse: {
      items: [{
        id: 'capless1', provider: 'manual', source: 'console-upload',
        width: 640, height: 640, size: 102400, ext: 'png', mime: 'image/png',
        prompt: '', caption: '', tags: [], favorite: false, createdAt: Date.now(),
        mediaUrl: '/m-capless', downloadUrl: '/d-capless', syncs: [],
      }],
      total: 1, page: 1, pageSize: 36, mediaMode: 'server',
      facets: { providers: ['manual'], sources: ['console-upload'], platforms: [], channels: [], tags: [] },
      stats: { totalImages: 1, totalBytes: 102400, favoriteCount: 0, syncCounts: { pending: 0, synced: 0, failed: 0, ignored: 0 } },
      syncTargets: [],
    },
  });
  t.after(() => browser.unmount());
  assert.equal(textOf(browser.render()).includes('无说明'), false);
  nodesOf(browser.render()).find(n => isBtn(n) && textOf(n).trim() === '批量操作').props.onClick();
  const zipBtn = nodesOf(browser.render()).find(n => isBtn(n) && textOf(n).includes('打包下载全部 (1)'));
  assert.ok(zipBtn);
  await zipBtn.props.onClick();
  assert.equal(browser.calls.some(c => c.name === 'image-gallery/export-zip'), true);
  assert.equal(
    nodesOf(browser.render()).some(n => n.type === 'el-alert' && String(n.props.title || '').includes('已开始打包下载')),
    true,
  );
});
