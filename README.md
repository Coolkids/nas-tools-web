# NAStool Web

基于 **Vue 3 + Quasar + Quasar CLI (Vite) + TypeScript** 的 NAStool 前端界面。

> NAStool 的前后端分离前端，需配合 [nas-tools](https://github.com/Coolkids/nas-tools) 后端使用。

## 技术栈

| 能力 | 选型 |
|------|------|
| 框架 | Vue 3 (`<script setup lang="ts">`) |
| 构建 | Quasar CLI with Vite |
| UI | Quasar 2 |
| 路由 | Vue Router 4 |
| 状态 | Pinia |
| HTTP | Axios |
| 类型 | TypeScript 5 + vue-tsc |

## 架构

```
浏览器 ──→ nginx:80 (生产) / Vite:5173 (开发)
              │  静态资源：nas-tools-web/dist
              │  反向代理 /do /login_json /api/v1 ... →
              └──→ Flask:3000 (nas-tools 后端)
```

- **开发模式**：Vite dev server 自带反向代理，把后端接口转发到 Flask :3000，同源请求，无 CORS 问题。
- **生产模式**：nginx 托管 `dist` 静态文件，反向代理 API 到 Flask（见 `nginx.conf`）。

## 目录结构

```
nas-tools-web/
├── index.html                # Vite 入口
├── quasar.config.ts         # Quasar CLI + Vite 配置、开发反向代理
├── nginx.conf                # 生产 nginx 配置示例
├── .env.development          # 开发环境变量
├── .env.production           # 生产环境变量
├── src/
│   ├── boot/app.ts           # Pinia、Viewer 初始化
│   ├── App.vue               # 根据 route.meta.public 切换登录页/主布局
│   ├── router/index.ts       # 全部路由 + 登录守卫
│   ├── api/                  # Axios 封装 + 各业务 API 模块
│   │   ├── request.ts        # doAction()，未登录跳 /login
│   │   ├── auth.ts           # login / logout / checkAuth
│   │   ├── config.ts / site.ts / rss.ts / download.ts
│   │   ├── rename.ts / discovery.ts / media.ts / system.ts / brush.ts
│   ├── stores/               # Pinia（app / modal）
│   ├── components/           # 通用组件（MediaCard/PersonCard/PageHeader...）
│   ├── composables/          # useConfigForm 等
│   ├── layouts/DefaultLayout.vue
│   └── views/                # 40+ 个页面
└── dist/                     # 构建产物（git 忽略）
```

## 开发流程

### 1. 启动后端 Flask

在 [nas-tools](https://github.com/Coolkids/nas-tools) 项目根目录：

```bash
export NASTOOL_CONFIG=./config/config.yaml
.venv/bin/python run.py
# Flask 监听 :3000
```

### 2. 启动前端 Dev Server

```bash
pnpm install     # 首次
pnpm dev         # Quasar dev :5174，自动反向代理 API 到 :3000
```

打开 `http://localhost:5174/`，自动跳转到 Vue 登录页（admin / password）。

### 3. 登录流程

- 表单提交到 `/login_json`（经 Vite 代理同源请求）。
- 登录成功后设置 Flask session cookie，后续 `/do` 请求自动带 cookie。
- 未登录时路由守卫拦截，重定向到 `/login?redirect=原路径`。

## 生产部署

### 1. 构建前端

```bash
pnpm install
pnpm build      # 产物输出到 dist/
```

### 2. 配置 nginx

```bash
cp nginx.conf /etc/nginx/conf.d/nastool-web.conf
vim /etc/nginx/conf.d/nastool-web.conf
# 主要改：server_name、root 指向 <项目路径>/dist

nginx -t && nginx -s reload
```

nginx 会：
- 托管 `dist` 静态文件（`/assets/` 长缓存）
- 反向代理 `/do` `/login_json` `/api/v1` `/img` 等到 Flask :3000
- SPA history 模式回退（`try_files $uri /index.html`）

### 3. 访问

浏览器打开 `http://<服务器IP>/`，进入 Vue 登录页。

## 构建产物

| 产物 | 大小（gzip） |
|------|------|
| 主 chunk（Vue+EP+Pinia+Router） | ~410 KB |
| 各页面 chunk | 1-23 KB（按需懒加载） |

## 相关项目

- [nas-tools](https://github.com/Coolkids/nas-tools) — NAStool Python 后端


## 媒体识别设置验收

`/basic?tab=ai` 的五组设置与缓存页、服务清理编辑器共用后端配置版本。单元测试使用 Vitest/Vue Test Utils；E2E 使用 Playwright 桌面和手机 Chromium，自动启动 Quasar 和仅监听本机的 Node.js 模拟服务。

识别设置的测试数据由前端仓库独立维护，单元测试和 Playwright 设置用例共用 `tests/config/recognition-settings.json`。接口字段变化时请同步更新这份示例响应。单元测试只需要前端依赖。

运行 E2E 时请留出本机的 5178 和 19091 端口。`tests/tools/mock-api.mjs` 模拟登录、设置版本、连接测试与缓存接口，`tests/tools/mock-history.mjs` 提供历史记录、候选、清理任务和 SSE 事件。每个浏览器上下文都有独立的内存数据，测试结束后随服务退出而清空。无需 Python 环境、后端仓库或运行配置。

```bash
npm ci
npx playwright install chromium --only-shell
npm run type-check
npm run build
npm run test:unit
npm run test:e2e
```

每次报告保存在 `.test-runtime/recognition-v3/{unit|e2e}-<UTC>-<id>/`，含环境摘要、JUnit、日志与退出码，E2E另有HTML和截图。设置用例关闭 HTTP trace，连接测试仅检查浏览器发出的请求参数和模拟响应的显示结果。测试不会访问外部模型，也不验证真实后端的持久化、密钥存储和厂商协议转换。


记录页保留 `/recognition` 和 `/ai_recognition` 重定向，详情可通过 `?request_id=<id>` 直接打开。流程图使用 Vue Flow 1.48.2；实时与历史回放共用事件 reducer，未留存和已清理不伪造空历史。开发代理与生产 Nginx 均需转发原 JSONL/Excel 导出地址。

单独运行历史记录用例可执行 `npm run test:e2e -- tests/e2e/history.spec.ts`。测试专用的 `_test/history`、`_test/release` 和 `_test/collect` 路由只在本地模拟服务中提供。
