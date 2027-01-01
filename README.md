# NAS-Tools Web

NAS-Tools 的 Vue 3、Quasar 和 TypeScript 前端。Docker 版由 [后端镜像](https://github.com/Coolkids/nas-tools) 打包匹配的前端。

## 版本对应

| 前端 | 后端 |
| --- | --- |
| v4.x | NAS-Tools v4.x（FastAPI、MongoDB 和 Valkey） |
| v2.x 归档 | NAS-Tools v3.x |

旧版前端保留在 [v2 分支](https://github.com/Coolkids/nas-tools-web/tree/v2)。单独部署 v4 时，以后端 Release 附件 `nastools-release.json` 记录的前端提交为准。

## 本地开发

先按 [后端说明](https://github.com/Coolkids/nas-tools#本地运行) 启动 FastAPI，默认监听 3000。使用 Node.js 26 和锁定依赖构建前端。

```sh
npm ci
npm run dev
```

开发服务默认监听 5174，将管理 API 和登录请求同源代理至后端。打开 `http://localhost:5174` 并使用后端配置中的管理员账号登录。

## 生产构建

```sh
npm ci
npm run build
```

产物输出到 `dist/`。Docker 部署已包含由 Nginx 托管的前端，统一使用 3010 端口。单独部署时按 [后端 Nginx 配置](https://github.com/Coolkids/nas-tools/blob/main/docker/nginx.conf) 设置静态目录、SPA 路由回退与同源代理。SSE 请求和 MCP 入口需要保留对应的代理规则。

前端 `main` 版本变更会触发版本发布工作流。构建通过后生成对应的 `v4.x.x` 标签及 ZIP 产物。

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
