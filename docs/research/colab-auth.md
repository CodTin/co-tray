# CoTray 登录与数据接口调研

调研日期：2026-12-17。原始调研基于官方文档和本机 CLI 源码；后续验证由用户完成 OAuth 授权，并确认面板能读取余额及会话。

## 结论

- 桌面应用可使用 Google 推荐的 **loopback 授权码 + PKCE**：打开系统浏览器，回调本机随机端口，应用交换授权码；无需用户复制。需要自己的桌面 OAuth client ID，Google 的令牌请求文档包含对应 client secret；安装包中的 secret 不能视作保密凭据。还需配置同意屏幕、必要 scope 和适用的测试用户或验证。[Google 桌面 OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)
- 用户希望的“浏览器登录后复制代码到应用”在官方 Colab CLI 中确实存在：CLI 使用 Google Cloud SDK 专用 HTTPS landing page、`token_usage=remote`，让用户复制授权码。它不是已经弃用的 OOB redirect；本机 CLI 源码明确指出该 landing page 只注册给所附 Google Cloud SDK client，其他 client 会发生 `redirect_uri_mismatch`。不能据此假设 CoTray 自己的 client 可使用该页面或照搬 Google 的 client 作为受支持的第三方集成。[CLI 认证源码](https://github.com/googlecolab/google-colab-cli/blob/main/src/colab_cli/auth.py)；[gcloud 登录](https://docs.cloud.google.com/sdk/gcloud/reference/auth/login)；[OOB 弃用说明](https://developers.google.com/identity/protocols/oauth2/resources/oob-migration)
- Google device authorization 的方向是应用显示代码、用户在浏览器输入代码、应用轮询；并非浏览器给应用代码。官方支持的 scope 列表不含 `colaboratory`，因此不能将它当作 Colab 登录可行方案。该流程需要设备类型 client ID 和 secret。[设备流程和 scope](https://developers.google.com/identity/protocols/oauth2/limited-input-device)

## 数据和复用

- Google 的 CLI 支持 `colab usage` 和 `colab sessions`；前者使用 session backend 的 `GET /tun/m/ccu-info`，后者默认使用 `/tun/m/assignments`；源码另有 `colaboratory.googleapis.com/v1beta/runtimes` 路径。不能推断公开 runtimes API 提供余额，或将 session backend 当作稳定公开 API 承诺。[CLI 使用说明](https://github.com/googlecolab/google-colab-cli/blob/main/docs/04_automation_and_utility.md)；[会话说明](https://github.com/googlecolab/google-colab-cli/blob/main/docs/01_session_management.md)；[CLI 客户端](https://github.com/googlecolab/google-colab-cli/blob/main/src/colab_cli/client.py)
- 复用 CLI 登录最直接的受支持入口是调用 CLI 命令，让 CLI 管理 keyring 和刷新；其首次登录有交互输入，GUI 需明确管理进程输入、超时及错误。直接读取或复制 CLI keyring 凭据是不同的集成，涉及 keychain 访问权限、token 刷新和 client 绑定，不能假定自动互通。CLI 也支持 ADC，但必须具备适用 scope；普通 gcloud 登录不等同 ADC。[CLI 认证文档](https://github.com/googlecolab/google-colab-cli/blob/main/docs/01_session_management.md)；[CLI 认证指南](https://github.com/googlecolab/google-colab-cli/blob/main/skills/colab-operator/SKILL.md)；[gcloud 登录](https://docs.cloud.google.com/sdk/gcloud/reference/auth/login)
- 授权码、refresh token 和 client secret 不应写入日志或粘贴到其他服务；使用 PKCE、随机 state、短期回调和系统 keychain。授权码不是长期 API key。客户端 secret 在桌面应用中不能作为真正秘密。[Google 桌面 OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)

## 当前分支的具体风险

- [登录实现](../../apps/desktop/src/bun/oauth-login.ts) 已使用 loopback、PKCE、state 和 `colaboratory`/`userinfo.email`，不是复制代码流程。[入口](../../apps/desktop/src/bun/index.ts) 在首次配置时要求 client ID 和 secret；配置完成后收起设置并显示 Sign in。密钥存于系统 Keychain。
- [令牌请求](../../apps/desktop/src/bun/oauth-token.ts) 将所有非成功响应归并为 `OAuth token request failed`，隐藏 Google 的错误类型；[登录实现](../../apps/desktop/src/bun/oauth-login.ts) 要求返回 refresh token。真实验证中该桌面客户端的 token 交换需要 client secret；用户必须授予 Colab scope。应用现在校验授予的 scope，并在缺失时提示重新登录。
- [数据层](../../apps/desktop/src/bun/colab-data.ts) 直接请求 session backend，和 CLI 的 keyring 独立；已登录 CLI 不会自动登录当前 OAuth 服务。会话名称通过 endpoint 与本地 CLI 状态匹配，缺少匹配时显示 `?`；直接依赖响应结构和 backend 可用性。官方 CLI 文档要求 session backend 的 `colaboratory` 与 `userinfo.email` scope，本项目的测试客户端在用户授予所需权限后已成功读取余额和会话，但这不能保证任意 client 可访问。[CLI scope 说明](https://github.com/googlecolab/google-colab-cli/blob/main/skills/colab-operator/SKILL.md)
- [旧 CLI RPC](../../apps/desktop/src/rpc.ts) 关闭 stdin 且限制 10 秒；缺凭据时无法完成交互式代码输入。当前面板刷新使用 OAuth 服务而非该旧采集路径，故不能把旧路径的问题直接判为当前登录失败原因。[入口](../../apps/desktop/src/bun/index.ts)
