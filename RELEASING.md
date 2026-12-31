# 发布检查清单

适用于源码仓库。先读 [更新记录](docs/changelog.md) 和 [工作流](.github/workflows/release.yml)。

## 首次配置 npm 发布凭证

`release.yml` 已支持 **npm Trusted Publishing（OIDC）** 和 **`NPM_TOKEN`** 两种方式（推荐使用 Trusted Publishing，免长期 Token）：

1. 先用本机或一次性方式发布 `0.1.0` 后（或在 npm 包设置页预先配置 Trusted Publisher）：
   - 打开 `https://www.npmjs.com/package/koishi-plugin-image-gallery/access` → **Publishing access / Trusted Publisher**；
   - 选择 **GitHub Actions**，填写：
     - Owner: `Mlnikko`
     - Repository: `Koishi-Image-Gallery`
     - Workflow filename: `release.yml`
2. 若暂不启用 OIDC，也可在 GitHub 仓库 **Settings → Secrets and variables → Actions** 中添加 `NPM_TOKEN`（需具备发布 `koishi-plugin-image-gallery` 的权限）。

## 准备候选版本

- [ ] 检查 `git status --short --untracked-files=all`，确认无遗漏文件或临时产物。
- [ ] 更新 `docs/changelog.md` 版本号与发布日期。
- [ ] 使用 `npm version <版本号> --no-git-tag-version --ignore-scripts` 同步 `package.json` 与 `package-lock.json`。
- [ ] 在本地运行：

```sh
npm ci --ignore-scripts
npm run check
npm pack --dry-run --ignore-scripts
npm run check:package -- dist/candidate
```

## 发布与核对

将候选提交推送到 `origin/main`，确认 CI 通过后推送精确标签 `v<版本号>`：

```sh
VERSION="$(node -p "require('./package.json').version")"
git tag "v$VERSION"
git push origin "v$VERSION"
```

工作流会依次完成：
1. `ubuntu-latest` / `windows-latest` × Node `20` / `22` 矩阵测试、最低 `koishi@4.18.0` 冒烟、隔离打包校验并上传 `image-gallery-package` artifact；
2. `npm-publish` 校验 npm 不存在冲突版本后仅发布一次并核对 `dist.integrity`；
3. `github-release` 创建 GitHub Release、上传同一个 `.tgz` 附件并回拉比对 SHA-512 散列。
