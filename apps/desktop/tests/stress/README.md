# Dense 菜单栏压力测试

从仓库根目录运行以下命令，打开 [测试页](http://127.0.0.1:5188/tests/stress/?data=worst)。

```sh
cd apps/desktop
pnpm exec vp dev --config tests/stress/vite.config.mjs
```

测试页使用正式渲染入口。独立的 Vite 配置只在该进程中替换 Electrobun RPC。测试不会读取钥匙串、连接 Colab、打开真实 Dashboard 或退出桌面应用。请勿输入真实凭据。

底部选择场景，URL 保存选择。Reset 重新加载当前场景。主题跟随浏览器的 prefers-color-scheme。200% 按钮将内部视口缩为 160 × 255，再放大两倍，模拟固定窗口的布局空间。它不会修改系统缩放。

| 场景              | 验证方式                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| Demo data         | 四个会话。排序，展开 Account，用 Escape 收起，点击底部操作查看 RPC 回执                                       |
| Worst case        | 对比首两行的版本号和 ID，查看长型号、空白名称、中文、组合 emoji、阿拉伯文、重音、重复名、换行、缺失和未来时间 |
| Large CU          | 与 Worst case 对比 9999.99 和 12345678.90 的字号、精度和单位                                                  |
| Empty / One       | 验证零余额、空态、单行、0.1 + 0.2 的显示精度                                                                  |
| 1,000 rows        | 滚到末行，检查表头、页脚、排序和时长更新                                                                      |
| Loading           | 首次响应延迟五秒                                                                                              |
| Offline / Partial | 首次双请求失败或仅会话失败。点击 Refresh 恢复                                                                 |
| Stale             | 24 小时前的缓存，检查时长冻结和时间标签，点击 Refresh 恢复                                                    |
| Expired           | 模拟授权失效。展开配置，点击 Sign in 后恢复                                                                   |
| Setup             | 初次配置，点击 Sign in 模拟 OAuth 网络错误                                                                    |

## 字段与限制

依据 src/rpc.ts、src/bun/colab-data.ts、src/bun/session-metadata.ts、src/bun/desktop-auth.ts、src/bun/desktop-refresh.ts 及 src/renderer 下的渲染代码。未发现上限只表示本地契约未限制。极大余额和列表为合成负载，不代表实际账号配额。

| 显示字段                         | 来源                                     | 类型和限制                                                     | 可缺失         |
| -------------------------------- | ---------------------------------------- | -------------------------------------------------------------- | -------------- |
| Balance 和 CU                    | balance.balance                          | 有限数值，未发现业务上限，保留两位小数                         | 是             |
| Last updated 和完整时间提示      | balance.updatedAt                        | ISO 字符串，未发现长度上限                                     | 是             |
| 会话列表和 Active                | sessions.sessions 及数组长度             | 数组，未见分页或条数上限，成功可为空                           | 请求失败时     |
| GPUs                             | 列表中过滤非空且非 CPU、TPU 的 hardware  | 计数，不超过列表长度                                           | 无列表时       |
| Updated 和完整时间提示           | sessions.updatedAt                       | 毫秒时间戳，成功时缺失则使用本机时间                           | 是             |
| Name 和悬停提示                  | session.name，来自本地名称映射           | 字符串，未发现长度上限，未知时为问号                           | 否             |
| 会话 ID 和悬停提示               | session.endpoint                         | 非空字符串，未发现长度上限，超过 16 个字符保留头六尾七         | 否             |
| Device 和悬停提示                | session.hardware                         | 字符串，未发现长度上限，空值显示破折号                         | 否             |
| Uptime 和 Estimated              | createdAt、estimated、上次成功时间       | 时间字符串和布尔值，未发现时长上限，未来或无效时间显示 Unknown | 是             |
| 错误和过期提示                   | balance.error、sessions.error、authError | 字符串，后端固定文案，RPC 未限制长度                           | 是             |
| OAuth ID 和 secret               | oauthClientId、用户输入                  | 字符串，ID 受字符集和域名后缀校验，输入框没有 maxLength        | 首次可空       |
| 登录、配置、刷新、加载、排序状态 | oauthSignedIn、oauthConfigured、组件状态 | 布尔值、初始化空值、三列双向排序，标签为固定英文               | 登录初始化可空 |
| 图标和底部操作                   | 本地 gpu.svg、内联路径和固定标签         | 静态资源，按钮名称固定                                         | 否             |
