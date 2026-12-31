# Koishi Image Gallery 开发约定

- 零构建纯 CJS 后端（`index.cjs`、`src/**/*.cjs`）与纯 ESM Vue 3 控制台页（`client/index.js`）。
- 优先复用 Koishi 基础设施：插件过滤器控制采集范围、`ctx.http` 承接出站请求（含代理、超时、取消）、`ctx.model` 投影查询、`Service` 基类暴露 `ctx.imageGallery`。
- 涉及媒体路径读取、下载、导出时必须校验路径不越界，不暴露未鉴权的静态图片目录。
- 同步目标配置校验失败时降级为 `enabled: false` + `configError`，不得阻塞本地画廊启动。
- 错误日志与控制台摘要必须脱敏密钥、鉴权头和敏感请求头。
- 改动后运行 `npm run check`；涉及入口、导出类型、依赖或发布文件时运行 `npm run check:package`。
