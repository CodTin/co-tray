# Co-Tray macOS MVP 技术可行性

## 结论与验证顺序

建议保留 Electrobun，先验证数据来源，再开发完整桌面界面。本报告只核对文档与源码，未登录、创建付费资源或做实机测试。以下是验证建议，不是已批准的需求变更。

1. **Alpha 的两项独立前提**：验证自有 OAuth 项目能否只读列举已有运行时；另行验证用户明确启用的本机官方 CLI 能否无交互、可靠地返回指定账号的余额。用两个账号交换默认登录状态，检查拒绝授权、身份不明和切换期间的结果是否会串号。无法确认归属就不入库、不汇总、不告警。二者互不证明；缺余额只能交付运行时预览，不能宣称额度监控已通过。
2. **Beta 的前提**：先验证用户选定运行时的单次资源读取，再判断是否允许持续采样。只有连续采样可靠且不干预回收，才能验收趋势和疑似闲置告警。手动快照不能代替连续监控。
3. **桌面验收**：可用模拟数据独立验证菜单栏交互、关窗驻留、凭据隔离、通知拒绝、休眠与恢复。无需调用真实 Colab 账号。

## 独立授权

**结论（2026-12-12）：可以验证个人 Colab Pro 的套餐和运行时列表，但不能据此承诺用量监控。** Google 已公开只读 OAuth scope 和两个查询方法。新建的第三方 Desktop 客户端能否获准调用，仍需实测。若 MVP 必须显示计算单元（CU）余额或每小时消耗量，当前公开 REST API 不足以交付。本次仅核对公开文档、Discovery 和源码，未登录或访问账号。

### 公开接口能读什么

以下路径均相对于 `https://colaboratory.googleapis.com`。两个 GET 均接受 `https://www.googleapis.com/auth/colaboratory.readonly`，无需为它们申请可写的 `https://www.googleapis.com/auth/colaboratory`。[REST 目录](https://developers.google.com/colab/api/reference/rest) · [v1beta Discovery，核查版本 20261211](https://colaboratory.googleapis.com/$discovery/rest?version=v1beta)

- **套餐**：[GET /v1beta/subscription](https://developers.google.com/colab/api/reference/rest/v1beta/TopLevel/getSubscription) 返回调用者的 `name` 和 `tier`，可区分 Free、Pro、Pro+。套餐不是 CU 余额，不能据此推算剩余额度。
- **会话**：[GET /v1beta/runtimes](https://developers.google.com/colab/api/reference/rest/v1beta/runtimes/list) 列出分配给调用者的运行时。可统计数量，读取 `runtimeSpec` 中的硬件配置。不能把它解释为历史会话、正在执行的 notebook 数或实时 GPU 利用率。[Runtime 字段](https://developers.google.com/colab/api/reference/rest/v1beta/runtimes)
- **用量**：[v1](https://colaboratory.googleapis.com/$discovery/rest?version=v1) 只列出操作查询和等待；[v1beta](https://colaboratory.googleapis.com/$discovery/rest?version=v1beta) 列出订阅、运行时和规格。两版均未列出账户 CU 余额或消耗速率查询。扩大 scope 不能补出缺失的方法。

### 为什么官方 CLI 能查，不等于独立客户端能查

以下源码固定在 `googlecolab/google-colab-cli` 的 `c8e05b6`。

- CLI 接受[自定义 OAuth 配置](https://github.com/googlecolab/google-colab-cli/blob/c8e05b6538660dc4023160422b08636235337d2e/README.md#L116-L123)，但其[默认授权集合](https://github.com/googlecolab/google-colab-cli/blob/c8e05b6538660dc4023160422b08636235337d2e/src/colab_cli/auth.py#L49-L57)含完整 Colab、Cloud、Drive 和身份权限。这不是查询两个 GET 的最低要求，也不证明任意客户端有准入资格。
- [`sessions` 的底层列表查询](https://github.com/googlecolab/google-colab-cli/blob/c8e05b6538660dc4023160422b08636235337d2e/src/colab_cli/client.py#L363-L379)可走 `/tun/m/assignments` 或公开的 `/v1beta/runtimes`，[默认设置](https://github.com/googlecolab/google-colab-cli/blob/c8e05b6538660dc4023160422b08636235337d2e/src/colab_cli/state.py#L57)关闭公开 API。[`usage`](https://github.com/googlecolab/google-colab-cli/blob/c8e05b6538660dc4023160422b08636235337d2e/src/colab_cli/commands/usage.py#L20-L33)则[始终请求](https://github.com/googlecolab/google-colab-cli/blob/c8e05b6538660dc4023160422b08636235337d2e/src/colab_cli/client.py#L339-L343) `https://colab.research.google.com/tun/m/ccu-info`，没有公开 API 分支。
- [CLI 迁移计划](https://github.com/googlecolab/google-colab-cli/blob/c8e05b6538660dc4023160422b08636235337d2e/docs/public_api_migration_plan.md#L5)曾要求 OAuth 客户端或 ADC 配额项目进入允许名单，并指出自建客户端可能收到 403。该文也称旧通道只需 `userinfo.email`。这不是第三方使用许可或现行准入公告。方法所需 scope 以公开 REST 文档为准；项目准入另行验证。按 [Google API 条款 §2(c)](https://developers.google.com/terms)，仅采用文档规定的访问方式和自己的客户端身份，不复制 CLI 凭据、不读取浏览器 Cookie、不回退到旧通道。

### 授权、测试与发布

- **桌面端**：用自有 Cloud 项目的 Desktop app 客户端，通过系统浏览器进行授权码流程。使用 PKCE `S256`、一次性随机 `state` 并校验回调；仅监听 `127.0.0.1` 随机端口，完成后关闭。不要用内嵌 WebView。后台刷新所需的 refresh token 存入 macOS 钥匙串；断开授权时撤销并删除。[桌面 OAuth 指南](https://developers.google.com/identity/protocols/oauth2/native-app) · [OAuth 政策](https://developers.google.com/identity/protocols/oauth2/policies)
- **External / Testing**：最多 100 名指定测试用户。Colab scope 不属于基本身份例外，授权及签发的 refresh token 在同意后 7 天到期。不要据此承诺长期无人值守。[Google Auth Platform 受众与发布状态](https://support.google.com/cloud/answer/15549945?hl=en)
- **公开发布**：测试与生产项目分离，准备已验证域名、主页、隐私政策、服务条款及品牌验证。在生产项目的 Data Access 核对只读 scope 的实际分类，不凭 `readonly` 推断免审。若属于敏感或受限范围，按要求完成审核；切到 In production 不等于获批。未获批且触发警告时，默认另有项目生命周期累计 100 名新用户上限，不是测试名单额度。[OAuth 政策](https://developers.google.com/identity/protocols/oauth2/policies) · [范围分类和验证](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification) · [用户上限](https://support.google.com/cloud/answer/15549945?hl=en)

### 最小验证与停止条件

以下为后续经账号持有人同意才执行的验证步骤。

1. 在独立测试项目确认可启用 `colaboratory.googleapis.com`、配置上述只读 scope，并添加一名个人 Pro 测试用户。若服务不可启用、需要尚未取得的名单资格、返回 `invalid_scope` 或用户拒绝，停止授权验证，不改用完整权限。[Colab API](https://developers.google.com/colab/api/reference/rest) · [最小权限政策](https://developers.google.com/identity/protocols/oauth2/policies)
2. 核实实际授予的范围后，仅调用 `GET /v1beta/subscription?fields=tier` 和 `GET /v1beta/runtimes?fields=runtimes(name,runtimeSpec)`。对照同一账号网页显示的套餐及已有运行时。空列表只能验证空态；没有现成会话就暂缓非空验证，不创建付费资源。[Discovery 的 fields 参数](https://colaboratory.googleapis.com/$discovery/rest?version=v1beta) · [运行时创建权限](https://developers.google.com/colab/api/reference/rest/v1beta/runtimes/create)
3. **只读边界**：[Runtime 模型](https://developers.google.com/colab/api/reference/rest/v1beta/runtimes)包含 `connectionInfo.token` 和连接 URL，不能假设只读响应绝无凭据。用字段过滤排除连接信息，不记录原始响应、令牌或运行时标识，不连接内核、不执行代码、不保活、不创建或释放运行时。只记录状态码、字段是否符合预期及计数是否匹配。
4. 401 最多刷新后重试一次；若刷新失败则停止后台请求。403 先核对服务启用、授权范围和项目准入；仍被拒就暂停对应功能，向 Google 确认资格。成功取得 OAuth token 不算通过。只有两个接口均与网页一致，且刷新后仍能读取，才判定套餐与会话方案可行。[刷新流程](https://developers.google.com/identity/protocols/oauth2/native-app) · [CLI 准入风险记录](https://github.com/googlecolab/google-colab-cli/blob/c8e05b6538660dc4023160422b08636235337d2e/docs/public_api_migration_plan.md#L5)
5. **CU 用量单独判定**：在 Google 提供[公开方法](https://developers.google.com/colab/api/reference/rest)或明确授权的接入方式前，停止独立客户端的 CU 集成。界面标记“不可用”，不要显示为零或根据运行时型号估算余额。

## CU 余额、历史与实测消耗

[CLI 计量模型](https://github.com/googlecolab/google-colab-cli/blob/c8e05b6538660dc4023160422b08636235337d2e/src/colab_cli/consumption.py)解析 `currentBalance`、`consumptionRateHourly` 和 `assignmentsCount`。[命令手册](https://github.com/googlecolab/google-colab-cli/blob/c8e05b6538660dc4023160422b08636235337d2e/docs/04_automation_and_utility.md)说明费率覆盖该账号所有已分配实例。两位小数是显示格式，不是计量精度保证。模型忽略未知字段，因此结论限于已声明字段，不代表掌握服务端完整响应。

- **余额**：即使后续获得可靠数据源，也只能从首次接入开始记录观测时间和余额。采集失败时保留时间戳并标记过期，不触发低余额告警；多账号缺失时标记汇总不完整。若尝试由用户主动选择本机官方 CLI，需先核实调用许可、非交互行为及账号归属。不能用实例数或默认登录账号猜测余额属于哪个 OAuth 账号。
- **消耗**：[购买、发放与到期](https://colab.research.google.com/signup)均可能影响余额。余额差不是计费流水，费率积分属于估算。未发现 CLI 提供带计费周期的消耗量，暂不生成日、周、月消耗统计。
- **GPU 归属**：[会话数据](https://github.com/googlecolab/google-colab-cli/blob/c8e05b6538660dc4023160422b08636235337d2e/docs/01_session_management.md)有实例和硬件信息，但上述计量模型没有对应实例键。即便采样时只有一台 GPU，也不能据此证明整个区间的扣费都属于它。没有直接证据时不展示分型号消耗。

## 纯本地增强监控

**优先验证已有资源接口，不先写采集器。** [Google 的 VS Code 扩展](https://github.com/googlecolab/colab-vscode/blob/c6924be919ba5bc84ad9cc3135d5aa9b6ef3c169/src/colab/client/v1/index.ts#L125-L153)使用运行时代理令牌向运行时发出 `GET /api/colab/resources`。[Colab 服务端处理器](https://github.com/googlecolab/colabtools/blob/4a3dea601e06c4acff67efde6988e273e2ee8034/google/colab/_serverextension/_handlers.py#L29-L43)在 Jupyter Server 扩展内响应，不向用户内核提交代码。该方式不要求 Mac 开放公网端口或部署中转服务。官方客户端使用不等于第三方获得稳定接口或调用许可。

### 数据与权限边界

- [GPU 采样](https://github.com/googlecolab/colabtools/blob/4a3dea601e06c4acff67efde6988e273e2ee8034/google/colab/_serverextension/_resource_monitor.py#L44-L110)调用 `nvidia-smi`，存在系统开销。`gpuUtilization` 为 0–1 比例；显存占用看 `memoryUsedBytes` 和 `memoryTotalBytes`，不能用读写活跃度 `memoryUtilization` 代替。已知 GPU 实例返回空数组时标记未知，不计作闲置。
- [响应结构](https://github.com/googlecolab/colabtools/blob/4a3dea601e06c4acff67efde6988e273e2ee8034/google/colab/_serverextension/_resource_monitor.py#L196-L265)还包含 RAM 与磁盘信息。只提取允许的指标，丢弃逐内核明细与原始响应。未见 CPU 利用率、GPU 温度或功耗。
- [CLI 的公开 API 路径](https://github.com/googlecolab/google-colab-cli/blob/c8e05b6538660dc4023160422b08636235337d2e/src/colab_cli/client.py#L363-L415)可解析 `connectionInfo`，不证明第三方只读 scope 会取得可用令牌。基础监控继续排除此字段；增强监控须另行确认许可、由用户逐实例启用。若无法限定凭据用途且用户不接受，停止。仅允许主进程请求已核实的运行时 HTTPS 来源与固定资源路径，拒绝跨源重定向；令牌仅存内存，不进日志、数据库或渲染层。应用行为只读不代表令牌权限只读。
- 补充指标的候选方案是用户手动启动限时采集器，原子覆盖单份固定格式的数值快照。[CLI 文件读取实现](https://github.com/googlecolab/google-colab-cli/blob/c8e05b6538660dc4023160422b08636235337d2e/src/colab_cli/contents.py#L101-L119)说明可通过 Contents API 读取文件，但这扩大了文件访问面。若后续批准，仅接受固定路径、限长、通过结构与时效校验的数据；不遍历目录、不读取用户文件。CPU 容器配额口径和硬件传感器可见性另行验证。

### 连续监控的停止条件

[官方扩展](https://github.com/googlecolab/colab-vscode/blob/c6924be919ba5bc84ad9cc3135d5aa9b6ef3c169/src/colab/resource-monitor/resource-tree.ts#L209-L223)的五秒下限不是第三方轮询许可。[上游 Jupyter 处理器](https://github.com/jupyter-server/jupyter_server/blob/main/jupyter_server/base/handlers.py#L801-L820)可能更新活动时间；Google 托管层的回收规则不能由上游代码推断。[Colab FAQ](https://research.google.com/colaboratory/faq.html#usage-limits)说明限制动态变化。监控不应延长资源占用或产生额外闲置扣费。

1. 获准后，在已有 GPU 运行时手动刷新一次，对照网页指标。在用户正常训练期间复核读取延迟与内核执行计数，不创建实例、不执行训练代码。
2. 未确认政策和空闲回收影响前仅手动刷新，不按五秒默认值后台请求。经许可后才做限时低频对照；出现延长占用迹象、干扰训练或无法确认允许使用时停用轮询。单次未观察到差异不证明无影响。
3. 休眠、失联、令牌过期或运行时消失时停止资源读取，打断闲置计时。基础监控可用时继续展示账号侧状态。两次成功且完整的列表均缺失该实例再确认结束，清除其采样明细，不自动重建运行时。

## macOS 桌面能力

建议保留 [Electrobun 2.0.8](../../apps/desktop/hutch.config.ts)。下述路径相对 `apps/desktop/.hutch/devkit/api/`，为本地生成的 SDK，不是仓库随附文件。可按[项目准备说明](../../README.md#setup)复核。静态检查不等于实机验收。

| 能力            | 2.0.8 证据与实现边界                                                                                                                                                                                                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 动态菜单栏      | `sdks/main/core/Tray.ts:86,142` 支持 `setTitle` 和 `getBounds`。`sdks/main/events/trayEvents.ts:3` 未公开鼠标按钮，不能仅凭该事件保证左右键分流。                                                                                                                                                              |
| 自定义弹窗      | `sdks/main/core/BrowserWindow.ts:38,325` 可用无边框窗口定位。验证多屏、缩放、失焦关闭和全屏空间；若不能满足交互要求，再验证 [NSStatusItem.button](https://developer.apple.com/documentation/appkit/nsstatusitem/button) 与 [NSPopover](https://developer.apple.com/documentation/appkit/nspopover)。           |
| 关窗驻留与 Dock | `config/ElectrobunConfig.ts:686` 的 顶层 `runtime.exitOnLastWindowClosed` 默认开启，驻留需设为 `false`。`sdks/main/core/Utils.ts:65`、`Dock.ts:13` 支持 Dock 控制。验证关窗后继续采集、重开不重复轮询、显式退出停止采集。                                                                                      |
| 原生通知        | `sdks/main/core/Utils.ts:107` 与 [2.0.8 更新日志](https://docs.electrobun.dev/electrobun/guides/changelog/v2-0-8/)说明通知能力；[用户授权](https://developer.apple.com/documentation/usernotifications/asking-permission-to-use-notifications)另行判断。拒绝授权、静默和通知投递失败均不得阻止应用内告警记录。 |

SDK 中尚未确认以下能力的直接入口，先验证系统接口，再决定是否引入原生桥接：

- [Keychain Services](https://developer.apple.com/documentation/security/keychain-services)：逐账号隔离刷新令牌。渲染层只接收展示数据，不通过 RPC 传递凭据。
- [SMAppService.mainApp](https://developer.apple.com/documentation/servicemanagement/smappservice/mainapp)：macOS 13 起支持主应用登录启动。仅此功能的版本要求不等于整个产品的最低系统版本。
- [即将休眠](https://developer.apple.com/documentation/appkit/nsworkspace/willsleepnotification)与[设备唤醒](https://developer.apple.com/documentation/appkit/nsworkspace/didwakenotification)：休眠打断连续闲置计时，唤醒后刷新，不补算缺失区间。`sdks/main/events/ApplicationEvents.ts:20` 的 `reopen` 不能替代唤醒事件。
