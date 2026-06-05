# Zapvol Marketing Site

Zapvol 产品营销站点 + 技术文档，基于 [Astro](https://astro.build) 构建，部署在
[Cloudflare Pages](https://pages.cloudflare.com)。

## 技术栈

- **框架**: Astro 6 (静态输出)
- **样式**: Tailwind CSS 4
- **组件**: React 19 (岛屿架构)
- **文档**: MDX + Mermaid (序列图)
- **字体**: Geist Variable + Geist Mono Variable（Vercel 开源,Sans + Mono 同家族同设计师,metrics 完全匹配）+ Noto Sans
  SC 400/700（CJK fallback）
- **部署**: Cloudflare Pages

## 本地开发

```bash
# 从 monorepo 根目录
pnpm install
pnpm dev:marketing    # 或 pnpm --filter marketing dev

# 直接在 apps/marketing/ 目录
pnpm dev              # http://localhost:8004
```

## 构建 & 预览

```bash
pnpm build            # 输出到 dist/
pnpm preview          # 本地预览构建产物
```

## 部署到 Cloudflare Pages

### 方式一：CLI 手动部署

**前置条件**:

```bash
pnpm add -g wrangler
wrangler login
```

**部署**:

```bash
# 从 monorepo 根目录
pnpm --filter marketing run deploy:cf

# 或分步执行
pnpm --filter marketing build
wrangler pages deploy apps/marketing/dist --project-name=zapvol-marketing
```

### 方式二：Cloudflare Dashboard 连接 Git (推荐生产环境)

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com) → Workers & Pages → Create → Pages → Connect to Git
2. 选择仓库，配置如下：

| 配置项                 | 值                              |
| ---------------------- | ------------------------------- |
| Production branch      | `main`                          |
| Framework preset       | `Astro`                         |
| Build command          | `pnpm --filter marketing build` |
| Build output directory | `apps/marketing/dist`           |
| Root directory         | `/`                             |

3. 添加环境变量：

| 变量           | 值   | 说明              |
| -------------- | ---- | ----------------- |
| `NODE_VERSION` | `22` | 匹配 engines 要求 |
| `PNPM_VERSION` | `10` | 使用 pnpm 10.x    |

4. 点击 Save and Deploy

### 自定义域名

部署成功后，在 Cloudflare Pages 项目设置 → Custom domains 中添加域名。Cloudflare 自动签发 SSL 证书。

### 预览部署

连接 Git 后，每个 PR 会自动生成预览 URL（`<commit-hash>.zapvol-marketing.pages.dev`），方便在合并前预览变更。

## 项目结构

```
apps/marketing/
├── public/
│   └── docs/images/       # 文档 SVG 图表 (支持 dark mode)
│                          # webfont 由 fontsource 从 node_modules 注入 globals.css，无 public/fonts/ 目录
├── src/
│   ├── components/        # Astro + React 组件
│   ├── content/docs/      # 文档内容 (en / zh-cn)
│   ├── integrations/      # Remark 插件 (Mermaid)
│   ├── layouts/           # 页面布局
│   ├── pages/             # 路由页面
│   └── styles/            # 全局样式
├── astro.config.mjs
├── wrangler.toml
└── package.json
```

## 文档编写

文档位于 `src/content/docs/{lang}/{section}/{slug}.md`，支持中英双语 (en / zh-cn)。

详细的文档规范、SVG 设计标准、图表制作指南请参考 `.claude/rules/docs.md`。
