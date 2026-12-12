# Co-Tray 桌面技术原型验证

2026-12-12 · Apple Silicon · Electrobun 2.0.8 · [接口证据与限制](desktop-feasibility.md)

**结论**　可以保留 Electrobun 做桌面原型。Alpha 尚缺第三方 OAuth 项目准入实测和可靠的账号余额来源。当前所有余额、账号、GPU 数据均为模拟值，未访问个人账号、CLI 登录状态或真实运行时。

## 复现

最低系统版本为 macOS 14 Sonoma。请在 Apple Silicon Mac 的仓库根目录执行。桌面原型需要已准备好的 Electrobun devkit 和 Swift 编译器，使用独立应用标识，退出后清理临时构建。前三项分别模拟授权、余额归属和资源快照。

```sh
vpx ./apps/desktop/prototype/oauth.ts
vpx ./apps/desktop/prototype/balance.ts
vpx ./apps/desktop/prototype/resources.ts
bash apps/desktop/prototype/desktop.sh
```

默认进入手动模式，也可显式传入 `manual`。主窗口关闭后仍驻留菜单栏，点击芯片图标直接打开 Popover，可勾选余额、GPU 利用率和内存，也可打开主窗口或退出。菜单栏默认仅显示图标，可在 Popover 中选择一项指标常显。选择仅在本次运行期间有效。手动模式监听系统休眠事件，使用模拟账号，无自动退出计时器。

运行 `bash apps/desktop/prototype/desktop.sh smoke` 可自动验证关窗驻留、菜单栏指标切换、弹窗显隐和重复打开主窗口，完成后自动退出。

## 01 · 独立授权与运行时发现

[授权原型](../../apps/desktop/prototype/oauth.ts)实际监听 `127.0.0.1` 随机端口。模拟服务拒绝错误和重复 state、错误 PKCE 与拒绝授权的回调。两个账号分别返回 0 和 1 个运行时。401 最多刷新一次，403 停止，账号 A 刷新失败不影响账号 B。日志仅输出结果和计数。

匿名核对 [Discovery](https://colaboratory.googleapis.com/$discovery/rest?version=v1beta) 版本 `20261211`。两个 GET 均列出只读 scope，`runtimeSpec` 使用 `accelerator`、`variant`、`shape`。经独立授权后仍需实测系统浏览器、真实换码、两个 GET 及刷新后的结果，并与同账号网页核对。无已有运行时则仅验空态。

## 02 · 计算单元余额归属受阻

[余额原型](../../apps/desktop/prototype/balance.ts)使用本机官方 CLI 0.8.1 源码对应的三行模拟输出。`usage` 能显示余额、小时费率和实例数，缺少同次响应中的账号标识。单独的 `whoami` 无法排除两次调用之间发生账号切换。调用还可能触发授权、刷新凭据或更新检查，本轮未执行 CLI。

只有假设存在可验证的同次账号绑定时，模拟余额才被接受。身份未知、不匹配、切换、输出异常和命令失败均被拒绝。当前应显示余额不可用，跳过历史、汇总和低余额告警。即使只接入一个 OAuth 账号，仍不能推断它与 CLI 账号相同。

## 03 · 单次增强监控

[资源原型](../../apps/desktop/prototype/resources.ts)构造固定路径 GET，使用内存响应。模拟 T4 返回 42% 利用率、6/15 GiB 显存、8/12 GiB RAM、30/100 GiB 磁盘。空 GPU 标记未知。其他实例、不同来源、HTTP、授权过期、重定向、403 和格式错误均无法产生有效新快照。60 秒过期仅供演示。

仍需确认只读授权是否能取得可用连接信息，以及是否允许第三方读取资源。获准后只对用户选定的已有实例手动读一次。未启用轮询，资源曲线和疑似闲置告警仍待验证回收影响。

## 04 · 菜单栏与原生桥接

[桌面原型](../../apps/desktop/prototype/tray.ts)在本机真实运行。首次把驻留配置写入 `build` 后，最后一个窗口关闭就退出。移至[顶层 runtime](../../apps/desktop/prototype/electrobun.config.ts) 后，关窗隐藏 Dock，菜单栏仍可用，重开后 Dock 恢复。

主屏 1920 × 1080 点、2 倍缩放。托盘 `y=1048`，弹窗使用 `1080 - 1048 + 4`，系统窗口几何信息确认 `Y=36`。无边框窗口可显示和隐藏。多屏、全屏空间、真实左右键、失焦和原生 NSPopover 仍待验证。

[Swift 辅助进程](../../apps/desktop/prototype/Power.swift)以 macOS 14 为目标编译，模拟通知通过管道令 Bun 暂停和恢复。未让设备真实休眠。模拟通知权限被拒后内存中仍有一条告警，未申请系统通知权限。未验证签名分发、登录启动或钥匙串。

`otool -l` 显示当前 arm64 开发构建中 Bun 的 `minos` 为 13.0，启动器、ElectrobunCore、NativeWrapper 和 libasar 均为 14.0。正式应用和原型共用[构建脚本](../../apps/desktop/set-minimum-macos.ts)，在 Info.plist 中声明 `LSMinimumSystemVersion` 为 `14.0`。尚未在 macOS 14 实机上验证。
