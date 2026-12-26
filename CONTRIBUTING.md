# 参与开发

使用仓库固定的 Node.js、pnpm 和 Bun 版本。首次运行请参阅 [README](README.md)。在根目录执行 `pnpm install --frozen-lockfile`，安装后 Git 会自动使用 Vite+ 提交钩子。

## 代码规则

- 使用双引号，导入语句按格式化工具排序，并在最后一条导入后留空行。Tailwind CSS 类名由格式化工具排序；执行 `pnpm fmt` 应用这些规则，`pnpm fmt:check` 检查格式和空行。
- 单元测试放在所属应用或包的 `tests/unit/` 目录，按源代码目录组织；根目录脚本的单元测试放在根目录 `tests/unit/`。
- TS、JS、TSX、JSX、CSS 和 HTML 源文件中禁止写注释，包括文档注释、工具豁免指令和 JSX 注释。说明设计取舍时更新文档或 PR 描述。桌面端的 `.test.ts` 使用 Node 环境，需用 DOM 的组件测试放在 `.test.tsx`，使用 jsdom。
- `packages/` 下的共享包不能依赖应用、Bun 或 Electrobun。Web 不能导入桌面代码、Bun 或 Electrobun。跨端逻辑应下沉到共享包。
- 外部依赖在 `pnpm-workspace.yaml` 的 Catalog 中维护，包清单使用 `catalog:`。内部包使用 `workspace:*`。依赖变动后执行 `pnpm install` 并一并提交锁文件。
- 仅在各应用的本地环境文件中设置环境变量。客户端变量不得包含密钥。修改环境变量时同步更新示例、校验逻辑和测试。

## 提交与验证

委派任务时，交接当前基准、已获授权的决策、完成标准和验证范围；任务结束时报告实际改动、检查结果及阻塞原因。已确认的范围无需重复向用户确认。

1. 日常按改动运行单文件测试。交付前依次执行 `pnpm check`、`pnpm test:node` 和 `pnpm test:coverage`。后者包含 Vitest 和 Bun 集成测试。Vitest 报告位于 `coverage/index.html`。
2. 桌面变更在图形环境中运行 `pnpm verify:desktop`，一次覆盖第 1 步和桌面启动测试，期间避免并行构建。Web 变更还需执行 `pnpm test:e2e`，共享组件变更验证两端。
3. 提交消息采用 Conventional Commits，例如 `fix(web): 修正空标题校验`。提交钩子会检查暂存文件、工作区和提交消息。合并提交也要写规范标题。推送前按[提交预检](docs/agents/commit-preflight.md)核对实际分支范围。
4. 在 PR 中列明变更目的、影响范围、验证结果与尚未验证的平台。界面变更请附截图。

PR 和推送到 `main` 的提交会触发三平台 CI，检查依赖安全、代码规范、测试及各平台构建。PR 还会检查提交记录。高危及以上依赖漏洞会阻止检查通过。覆盖率报告保留 14 天。
