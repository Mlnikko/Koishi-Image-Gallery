# Koishi Image Gallery

开箱即用的 Koishi 4 图片画廊插件：自动归档聊天与生图插件（如 `chatgpt-bridge`）生成的图片，在 Koishi 控制台提供可视化预览、筛选、收藏、标签、下载和批量管理；并可选同步到外部画廊站点、通用 Webhook 或本地目录。

## 特性

- **零部署本地画廊**：复用 Koishi `database` 存储元数据与同步状态（`image_gallery_item`、`image_gallery_sync`），图片独立落在 `<dataDir>/images/YYYY-MM/`，不受上游插件清理影响；内置并发 SHA-256 去重与空月目录清理。
- **充分复用 Koishi 基础设施**：
  - 采集的平台、群聊/私聊与频道范围直接由 **Koishi 插件过滤器** 控制；
  - 可选复用 `ctx.http`（继承宿主代理、超时与卸载取消，未启用 `http` 插件时自动回退原生 `fetch`）；
  - 使用 Minato 字段投影降低统计、清理与同步摘要查询开销；
  - 暴露 `ctx.imageGallery` 服务供其他插件直接入库与查询。
- **隐私与鉴权安全**：不暴露公开静态图片目录；有 `@koishijs/plugin-server` 时通过 Console RPC 签发窗口分桶短期 HMAC 签名 URL（支持 `ETag`/`304` 浏览器缓存与 `?download=1` 附件下载，页面久置过期自动重签恢复），无 `server` 时自动降级 RPC base64 预览。
- **控制台高效管理**（`/image-gallery`）：自适应深浅色主题、人像友好裁剪与完整原图切换、三档网格密度（本地持久化）、多维筛选与点击 `#tag` 筛选、上传按钮与拖拽/粘贴上传（`⌘V` / `Ctrl+V`；macOS Koishi 桌面端自动弹出拖放/粘贴引导）、批量导出到本机目录（默认 `~/Downloads/koishi-image-gallery`，支持在 `advanced.exportDir` 自定义目录）与浏览器 `.zip` 打包下载、灯箱快捷键（`←`/`→` 切换、`F` 收藏、`Esc` 关闭）及手动清理过期图片。
- **可选多目标外部同步**：每个同步目标可独立配置过滤规则（例如本地全量留存，外部只推指定 QQ 群）：
  - `koishi-gallery`：完全兼容 `/api/koishi/publish` 协议，支持从 `legacyDataDir` 读取旧版 `gallery-upload.json` 并无损导入 `gallery-outbox/`。
  - `webhook`：通用 HTTP/HTTPS 推送（支持 `multipart` 和 `binary`、自定义鉴权头、JSON URL 提取路径）。
  - `local-dir`：导出到本地/NAS 目录，方便对接 Immich / Alist / 相册工具。
- **可靠队列**：遵守 `Retry-After` 与指数退避；4xx 永久拒绝持久化落库，重启不再死循环重试，可在控制台查看原因并一键重试或忽略。

## 与 `chatgpt-bridge` 的版本说明

- 搭配 `koishi-plugin-chatgpt-bridge` **0.8.3** 即可正常自动收图、预览与外部同步。
- 搭配包含扩展事件字段（`source`、`userId`、`guildId`、`prompt`、`caption`）的新版主桥后，画廊会自动记录提示词、说明和来源插件名。

## 快速开始（纯本地模式）

1. 在 Koishi 启用数据库插件（如 `database-sqlite`）、`console`（推荐同时启用 `server` 与 `http`）。
2. 安装并启用 `koishi-plugin-image-gallery`：
   ```sh
   npm install koishi-plugin-image-gallery
   ```
3. 如需限定采集的平台、群聊或私聊范围，直接在 Koishi 插件配置页设置 **过滤器**；打开控制台左侧 **图片画廊**（`/image-gallery`）即可使用。

## 外部同步配置示例

插件配置页默认只展示常用核心项（`基础设置` 4 项与 `外部同步`）；存储路径、单图上限、去重、采集微调及各同步目标的名称/过滤范围/请求细节均收纳在默认折叠的 `advanced` 区块中（运行时同时兼容旧版平铺字段）。

### 1. 兼容 Koishi 画廊站点（含旧版 `group-gallery` 迁移）

> **防泄露默认值**：`koishi-gallery` 目标若未显式设置 `scope` / `platforms` / `channels`（默认留空跟随目标默认策略），会自动限定为 `scope: 'group'`、`platforms: ['qq']`、`channels: [groupId]`，避免把私聊或其他群的图片推到外部站点。

```yaml
plugins:
  image-gallery:
    syncTargets:
      - type: koishi-gallery
        advanced:
          name: 我的 GPT 画廊
          legacyDataDir: data/chatgpt-bridge
          # 若 url / groupId / key 三项同时留空，自动读取 <legacyDataDir>/gallery-upload.json
          # 并无损迁移 <legacyDataDir>/gallery-outbox/ 中的遗留待传图片
```

停用旧版 `group-gallery` 后启用 `image-gallery` 即可无缝接管。

### 2. 通用 Webhook

```yaml
plugins:
  image-gallery:
    syncTargets:
      - type: webhook
        url: https://gallery.example.com/upload
        authValue: Bearer your-token
        bodyFormat: multipart # 或 binary
        advanced:
          name: 自建图床
          method: POST
          authHeader: Authorization
          urlJsonPath: data.url # 从 2xx JSON 响应中提取远程 URL
```

- `multipart` 请求包含：`file`（图片文件）与 `metadata`（JSON 字符串，含 `id`、`sha256`、`provider`、`source`、`platform`、`channelId`、`prompt`、`caption`、`tags`、`createdAt` 等）。
- `binary` 请求直接发送原始图片字节，`Content-Type` 为图片 MIME，附带 `X-Gallery-Id`、`X-Gallery-SHA256`、`X-Gallery-Provider`、`X-Gallery-Source`、`X-Gallery-Platform`、`X-Gallery-Channel-Id`、`X-Gallery-Is-Direct`、`X-Gallery-Width`、`X-Gallery-Height`。
- 最小 Node.js 接收端示例（`binary` 模式）：

```js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/upload') {
    res.writeHead(404).end();
    return;
  }
  if (req.headers.authorization !== 'Bearer your-token') {
    res.writeHead(401).end();
    return;
  }
  const chunks = [];
  req.on('data', chunk => chunks.push(chunk));
  req.on('end', () => {
    const id = String(req.headers['x-gallery-id'] || Date.now()).replace(/[^a-z0-9_-]/gi, '');
    const ext = req.headers['content-type'] === 'image/jpeg' ? 'jpg' : 'png';
    fs.writeFileSync(path.join('/tmp', `${id}.${ext}`), Buffer.concat(chunks));
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ url: `https://gallery.example.com/files/${id}.${ext}` }));
  });
}).listen(8080, '127.0.0.1');
```

### 3. 本地目录导出（NAS / Immich / Alist）

```yaml
plugins:
  image-gallery:
    syncTargets:
      - type: local-dir
        dir: /path/to/nas/ai-images
        layout: date-channel # flat | date | channel | date-channel
        writeMetadata: true
        advanced:
          name: NAS 归档
```

## 扩展服务 `ctx.imageGallery`

其他插件可声明 `inject: { optional: ['imageGallery'] }` 直接入库或查询：

```js
const gallery = ctx.imageGallery;
await gallery.ingest({
  buffer,
  source: 'my-plugin',
  provider: 'chatgpt',
  platform: 'qq',
  channelId: 'group-1',
  isDirect: false,
  prompt: 'draw a cat',
  tags: ['cat'],
});
```

## 开发与发布

```sh
npm run check          # 语法检查 + 元数据检查 + TypeScript 类型检查 + 全部测试
npm run check:package  # 打包 .tgz 并做隔离安装与 Koishi 启动冒烟验证
```

发版流程见 [RELEASING.md](RELEASING.md)，版本变更见 [更新记录](docs/changelog.md)。
