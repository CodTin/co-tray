# co-tray

基于 pnpm Workspace 和 Vite+ 的 TypeScript 工程。桌面端通过 OAuth 读取 Colab 余额和会话，并在菜单栏显示状态。

## 本地启动

使用 Git、Node.js 24.22.3、pnpm 12.26.0 和 Bun 1.4.3。版本分别记录在 `.node-version`、`package.json` 和 `.bun-version`。在 macOS 上构建桌面端还需要 Xcode 或 Command Line Tools，用于编译通知权限模块。在仓库根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

首次安装需要联网。prepare 会安装 Vite+ Git hooks，调用 Electrobun 同步平台 SDK，并生成类型声明。Hutch 管理应用内的 Bun 版本。若跳过了安装脚本，执行 `pnpm prepare`。升级 Electrobun 时同步修改 pnpm Catalog 和桌面端的 Hutch 版本配置，再运行 `pnpm sdk`。

桌面开发登录需要在 `apps/desktop/.env.local` 配置 Google 桌面 OAuth 客户端：

```dotenv
CO_TRAY_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
CO_TRAY_GOOGLE_CLIENT_SECRET=your-client-secret
```

启动时会提示缺失的配置项。`.env.local` 不纳入版本控制；Client Secret 随桌面应用分发时不能视为保密信息。

正式安装包使用 `pnpm build:desktop:release` 构建。构建从环境变量或 `apps/desktop/.env.local` 读取上述两项，缺项时失败；显式环境变量优先。产物位于 `apps/desktop/build/stable-*`。安装包包含应用客户端配置，不包含个人 OAuth 令牌。`pnpm build:desktop` 和 `pnpm test:desktop` 仍构建不需要客户端配置的开发包。

## 工作区

- `apps/web` 使用 React 和 Vite 开发服务器，默认地址为 http://localhost:5173。
- `apps/desktop` 的 Bun 主进程负责窗口，React 在 WebView 中运行。两侧共享 `src/rpc.ts` 契约。默认开发模式在 `127.0.0.1:5174` 启动 Vite，React 支持热更新。修改 Bun 主进程后需重启，也可以使用 `pnpm dev:desktop:watch` 监听源码变化并重启整个应用。该模式和打包应用都加载本地 `views://main/index.html`。
- `packages/ui` 提供共享页面、Tailwind CSS v4 主题和客户端环境校验。组合样式直接从 `cn` 导入。
- 桌面端的 `apps/desktop/tsconfig.json` 继承根目录的严格配置，并单独加载 Bun 和 Electrobun 类型。安装时从 SDK 分入口生成声明，避免直接编译第三方实现。Vite 和桌面 Vitest 项目共用官方 `electrobunViteAliases`。

两端都可以将各自的 `.env.example` 复制为同目录的 `.env.local`。标题 `VITE_APP_TITLE` 默认使用 co-tray，由 T3 Env 和 Zod 在构建和页面初始化时校验。所有 `VITE_` 变量都会暴露给客户端，禁止存放密钥。

## 常用命令

| 命令                                                 | 用途                                                                |
| ---------------------------------------------------- | ------------------------------------------------------------------- |
| `pnpm dev:web` / `pnpm dev:desktop`                  | 分别启动 Web 或桌面端                                               |
| `pnpm dev:desktop:watch`                             | 桌面端整窗重载，不需要 Vite 开发服务器                              |
| `pnpm typecheck`                                     | 分别检查工作区与桌面端的 TypeScript 类型                            |
| `pnpm dev`                                           | 并行启动两端                                                        |
| `pnpm check:source`                                  | 检查源码注释、跨端依赖和 Catalog 协议                               |
| `pnpm test:coverage`                                 | 运行 Vitest 并生成覆盖率报告，再运行 Bun 集成测试                   |
| `pnpm audit:deps`                                    | 检查高危及以上依赖漏洞                                              |
| `pnpm lint` / `pnpm lint:fix`                        | 先检查注释和依赖规则，再运行 Oxlint 或自动修复                      |
| `pnpm fmt` / `pnpm fmt:check`                        | 使用 Oxfmt 写入格式化结果或仅检查格式                               |
| `pnpm check` / `pnpm check:fix`                      | Oxfmt、Oxlint、TypeScript 检查或自动修复可修复项                    |
| `pnpm verify:desktop`                                | 串行执行零警告检查、Node 测试、覆盖率、Bun 测试和桌面启动测试       |
| `pnpm test:desktop`                                  | 构建并启动桌面应用，在 WebView 回传系统平台后自动退出，需要图形桌面 |
| `pnpm test`                                          | 运行 Vitest、Node 和 Bun 测试                                       |
| `pnpm exec playwright install chromium --only-shell` | 首次运行端到端测试前安装浏览器                                      |
| `pnpm test:e2e`                                      | Playwright 自动启动 Web 并验证默认页，使用 4183 端口                |
| `pnpm build:web` / `pnpm build:desktop`              | 分别生成 Web 静态资源和当前平台的桌面开发包                         |
| `pnpm build`                                         | 使用 Vite+ 编排并缓存两端构建                                       |
| `pnpm clean`                                         | 清除应用产物、测试报告和本地 Vite 临时文件                          |

Web 产物位于 `apps/web/dist`，桌面开发包位于 `apps/desktop/build`。桌面端暂用标识符 `dev.cotray.app`，尚未配置 Developer ID 签名或自动发布。

## 应用图标

[桌面图标](docs/images/cotray-logo/s1-ribbon-porcelain-v11.png)采用瓷白底板、冰川蓝丝带和樱桃红圆点。macOS 构建时将 [CoTray.iconset](apps/desktop/assets/CoTray.iconset) 打包为 `.icns`，Windows 和 Linux 复用其中的 512 像素 PNG。

macOS 菜单栏以 18 × 18 点显示黑白 [CT 字标](docs/images/cotray-logo/s3-ct-glacier-v9.png)，随背景切换深浅，选择「仅余额」时隐藏。弹窗标题和其他平台的托盘保留 [tray.png](apps/desktop/public/tray.png) 的冰川蓝配色。

<details>
<summary>从原图导出图标</summary>

- 将桌面原图缩放至 1024 × 1024 像素，替换 [Icon Composer 工程](docs/images/cotray-logo/CoTray.icon)中的 `Assets/B1.png`。使用 macOS 的 Default 外观导出 824 × 824 像素的图标，居中放入 1024 × 1024 像素的透明画布，避免系统再加一层灰框。由此生成 16、32、128、256 和 512 像素的标准版与双倍分辨率 PNG。
- 将 CT 原图导出为 36 × 36 像素、144 dpi 的透明 PNG。macOS 使用模板模式，只读取图像的透明度。

</details>

## 协作

真实账号验收步骤见[验收指南](docs/real-account-validation.md)。自动测试使用模拟服务，不能替代真实账号验证。

源码禁止注释。依赖边界、提交规则和验证流程见 [贡献指南](CONTRIBUTING.md)。

共享依赖版本在 `pnpm-workspace.yaml` 的 Catalog 中维护，工作区内部依赖使用 `workspace:*`。升级 Vite+ 时检查 Vite 核心包的 overrides 版本是否匹配。

提交前运行全仓检查。提交消息遵循 Conventional Commits，例如 `feat(desktop): 显示运行平台`。GitHub Actions 在 Linux 上执行检查、测试和 Web 构建，在 Linux、macOS、Windows 上分别构建桌面端，并在 macOS 上运行真实启动测试。Dependabot 每周检查 npm 和 GitHub Actions 依赖。
