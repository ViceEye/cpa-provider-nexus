# CPA Provider Nexus

Repository: <https://github.com/ViceEye/cpa-provider-nexus>

`cpa-provider-nexus` is an independent AGPL-3.0 native provider plugin for
CLIProxyAPI. It connects multiple credential and model sources behind one CPA
provider identity. The current release supports Kiro, Cline and WorkBuddy OAuth.

The production runtime consists only of CLIProxyAPI and
`cpa-provider-nexus-v0.13.0.so` (or `.dylib` on macOS, `.dll` on Windows). Kiro Gateway is the protocol reference and is not a
sidecar or runtime dependency.

## Current release

### v0.13.0 · 2027-01-02

- WorkBuddy Intl: show available and frozen credits, check-in status, daily and monthly spending and per-model monthly totals. Partial results are marked after 10 pages or an interrupted query. Prompts are not included in console responses.

### v0.12.1 · 2026-12-30

- Refresh WorkBuddy recurring quotas, Kiro trial usage and ClinePass limits.
- Restore visible Antigravity, WorkBuddy and Cline quota bars.

### v0.12.0 · 2026-12-27

- 原生额度查询、UA、解析及展示使用官方 CPA Management Center 的 `QUOTA_ADAPTERS`，保留 Nexus 自有提供商、登录与刷新队列。
- `console-ui` 的 `cpa-panel` 依赖锁定官方 Git 提交。更新时用 `npm install cpa-panel@https://codeload.github.com/router-for-me/Cli-Proxy-API-Management-Center/tar.gz/<commit>`，运行测试及 `npm run build` 后同步内嵌页面。构建同时生成 Antigravity 唤醒 UA；运行时不下载远程代码。

### v0.11.6 · 2026-12-27

- 移除 Antigravity 沙箱查询。汇总缺少 Gemini 时使用模型额度和重置时间，不推断窗口长度。

### v0.11.5 · 2026-12-27

- Antigravity 首个额度接口只返回 Claude/GPT 时继续查询 Gemini，合并窗口并保留已取得的额度。

### v0.11.4 · 2026-12-18

- 统一凭证和唤醒计划开关的尺寸、颜色与滑块位置。凭证文字随实际启停状态变化，刷新完成前避免重复切换。

### v0.11.3 · 2026-12-17

- 修复 WorkBuddy 计费字段及秒/毫秒时间戳解析，分别展示周期包与赠送包的剩余积分、比例和截止日期。
- 对照 9router v0.6.3（`44e0aa4`）更新 CodeBuddy 国内模型目录。国际版合并并保留客户端 system/developer 文本；流式输出在明确收到 `[DONE]` 且没有结束原因时补齐 `stop` 或 `tool_calls`。

### v0.11.2 · 2026-12-17

- 宽屏四列，卡片支持收起；请求记录显示 CPA 的累计计数和最近 20 个十分钟时段的成功率。
- 唤醒计划按提供方和账户区分，列表与编辑分开；新建或编辑时可添加多个时间和模型。保存前核对 CPA 配置和运行状态，按 ID 合并独立变更。写入后只轮询调度器，超时提示重新核对，不重复提交。宿主未提供原子条件写入，跨设备同时编辑仍需避免。

### v0.11.1 · 2026-12-17

- 恢复 CPA 原生风格、动态提供方标签与三种主题，统一两个登录页的布局。Codex 最近观测只显示一次窗口摘要，不逐行展示响应头。
- 单账户、筛选、全部及失败重试均包含已停用且支持查询的凭证。查询不会主动启用凭证或发起推理；停用凭证仍禁止唤醒。令牌续期按原文件更新，保留宿主停用标志和优先级。宿主未返回或未提供查询接口的凭证无法主动查询。

### v0.11.0 · 2026-12-12

- Nexus Console 与 Nexus Management 0.2.0 统一登录、主题和操作布局，均可独立使用。
- 按宿主声明发现额度能力，支持单账户、筛选结果、全部和仅重试失败项。最多并发 4 个账户，同一账户合并在途任务。手动刷新绕过短时缓存，失败保留上次结果并标记过期，批量跳过已停用或无主动接口的账户。
- 同一账户可以每天多次唤醒，每个时间点有独立 ID、模型、时区和启停状态。详见下方配置和额度支持表。

控制台路径为 `/v0/resource/plugins/cpa-provider-nexus/console`。勾选「在此设备上记住我」后，管理密钥通过验证再以 AES-GCM 和不可导出的 CryptoKey 存入 IndexedDB，不设置固定期限。同源、同存储分区、同管理 API 基址的两个插件可复用。未勾选只保留本标签会话，替换此前长期记录。退出、忘记凭据、确认管理密钥无效或清除站点数据后需重登；上游 401、429、网络或服务故障不清除。

仅在可信设备的 HTTPS 或 localhost 上长期记住。浏览器存储或加密受限时提示仅临时使用，浏览器也可能清理站点数据。无法防御同源恶意脚本或已被控制的浏览器。

### v0.10.4 - 2026-10-29

- 同步 9router v0.5.112（提交 `1fe586bb`）的 WorkBuddy/CodeBuddy 渠道请求头：
  CN/Intl 聊天及认证重试均生成新的 UUID，三个请求级 ID 保持一致，会话 ID 独立。
- 流式失败时有界读取并关闭上游错误流，保留业务码和渠道校验提示，不再只返回 HTTP 400。
- 将业务码 `6004` 或明确的频率限制信封映射为 429，交由 CPA 处理冷却；
  HTTP 200 中的 JSON 错误信封也不能作为成功回答。
- 不改模型别名、凭证身份、OAuth、额度查询或现有提示词转换；未自动部署。

### v0.10.3 - 2026-10-13

- Adds daily and manual Claude OAuth quota activation plans to the Nexus console,
  with per-credential model selection and timezone settings.
- Sends a native OAuth Messages request through the CPA host HTTP bridge,
  limited to one output token and the selected credential without fallback.
- Rejects disabled, mismatched and non-OAuth credentials; requires a completed
  message with valid usage before reporting success.

### v0.10.2 - 2026-10-04

- Adds full multi-platform binary distributions for CLIProxyAPI Plugins Store submission (issue #2):
  - Linux (`amd64`, `arm64`)
  - Darwin / macOS (`amd64`, `arm64`)
  - Windows (`amd64`)
- Packages each target dynamic library directly at the archive root (`<id>.<ext>`) with an unified `checksums.txt`.

### v0.10.1 - 2026-10-03

- Removes OAuth callback processing from unauthenticated `/v0/resource/plugins/`
  routes (issue #1). Only static console and icon assets remain public.
- Submit browser callbacks through the console using the authenticated
  `POST /v0/management/plugins/cpa-provider-nexus/oauth/callback` API.
  Existing resource callback URLs now return 404 and are rejected in login configuration.
  Use a loopback redirect with manual callback submission, or `aws-device` login.
- Existing credentials and model requests are unaffected.

### v0.10.0 - 2026-09-28

- Adds WorkBuddy / CodeBuddy CN and international browser authorization,
  region-specific models, streaming and non-streaming Chat Completions, and quota cards.
- Stores credentials as `type: "nexus", kind: "workbuddy", region: "cn" | "intl"`.
  Refreshes preserve the original auth file, stable statistics ID, and host-owned fields.
- Rejects invalid requests and malformed or incomplete non-streaming SSE responses;
  propagates host stream errors instead of recording them as successful requests.
- WorkBuddy uses the gateway compatibility transformations from the local 9router
  adapter: CN may replace agent system prompts, while Intl replaces system/developer
  messages with the required CodeBuddy identity. This changes instruction semantics;
  it is not transparent Responses or remote-compaction support.
- WorkBuddy models are a static catalog. Account-specific availability and live
  OAuth/inference still require validation with an authorized account.
- Docker builds target the selected platform and write artifacts under
  `dist/linux/<arch>/`. Match the plugin architecture to the CPA container.

### v0.9.5 - 2026-09-04

Quota activation usability update:

- Adds daily scheduled real-model quota activation for Codex and Antigravity,
  with account, model, timezone, enable/disable, and immediate-run controls.
- Presents the quota activation configuration as an in-place popup with its own
  scroll area, backdrop dismissal, and Escape-key dismissal.
- Keeps the scheduler configuration persisted in the Nexus plugin without
  requiring changes to CPA source code.

### v0.9.1 - 2026-09-01

Compatibility and observability update:

- Adds Cline request result tracking and free-tier status reporting.
- Adds Antigravity quota refresh and grouped quota display through CPA's
  management API.
- Aligns the Nexus credential cards, health status, and quota presentation with
  CPA's native auth-file card design.
- Keeps the embedded console synchronized with the current Nexus branding and
  provider model prefix.

### v0.9.0 - 2026-08-30

Breaking identity change:

- Renames the project and plugin from `kiro-provider` to
  `cpa-provider-nexus`.
- Changes the CPA provider identity and credential `type` from `kiro` to
  `nexus`.
- Changes registered model IDs from `kiro/<model>` to `nexus/<model>`.
- Stores the upstream credential source separately as `kind: "kiro"` or
  `kind: "cline"`.
- Moves management and resource routes to
  `/v0/management/plugins/cpa-provider-nexus/...` and
  `/v0/resource/plugins/cpa-provider-nexus/...`.
- Renames the embedded panel to Nexus Console and the Linux artifact to
  `cpa-provider-nexus-v0.9.0.so`.

Verification completed for this release:

- `go vet ./...`
- `go test ./...`
- Linux amd64 `c-shared` build in Docker.
- Live CPA deployment: refreshed credential persisted to the original file and
  the auth manager kept exactly one record for it.

## Release changelog

Early `0.x` versions were fast local integration builds rather than separately
published releases. The milestones below record verified capability groups;
they do not claim a one-to-one mapping between every local `.so` and a Git
commit.

| Version milestone | Date | Development result |
| --- | --- | --- |
| `v0.1.x-v0.3.x` | 2026-08-16 | Established the standalone Linux plugin ABI, Kiro credential import and refresh, model registration, OpenAI Chat Completions conversion, AWS Event Stream parsing, and multi-account execution. |
| `v0.4.x` | 2026-08-16 | Added dynamic model discovery, `profileArn` handling, quota reporting, management routes, and isolated CPA protocol fixtures. |
| `v0.5.0-v0.5.4` | 2026-08-16 to 2026-08-17 | Added first-time Kiro browser login, organization IAM Identity Center continuation, device authorization, region separation, persisted OAuth repair, and request compatibility fixes found during live CPA testing. |
| `v0.5.5` | 2026-08-17 | Added bounded history trimming so large Codex requests remain below Kiro's payload limit while preserving complete turns. |
| `v0.5.6` | 2026-08-17 | Preserved system/developer instructions during trimming and hardened orphaned tool-result removal. |
| `v0.6.0` | 2026-08-17 | Added plugin-owned OAuth Resource Routes and callback handling for compatible environments. Production `app.kiro.dev` still requires a loopback redirect URI, so remote Builder ID and organization login use `aws-device`. |
| `v0.6.1` | 2026-08-17 | Accepted organization-specific AWS device verification URLs without broadening the trusted-host boundary. |
| `v0.6.2` | 2026-08-26 | Added Codex-to-Kiro Claude history normalization and fixed fragmented `toolUseEvent` output producing duplicate malformed OpenAI tool calls. |
| `v0.7.0` | 2026-08-27 | Fixed object-valued tool arguments concatenating into invalid JSON, dropped `required` entries with no matching property, removed the assistant-content filler sentence that models echoed back as output, and degraded oversized requests by dropping large images and truncating large tool results instead of failing the turn. |
| `v0.7.7` | 2026-08-29 | Unified auth record identity on the host's file-based ID so plugin saves upsert instead of duplicating credentials, kept host record IDs out of stored credential JSON, and made the console close the relogin flow after success. |
| `v0.8.0` | 2026-08-30 | Added Cline OAuth, free-model execution, Cline credential cards, and the provider-selection login page. |
| `v0.9.0` | 2026-08-30 | Renamed the plugin to CPA Provider Nexus and changed the public provider identity and model prefix to `nexus`. |
| `v0.9.1` | 2026-09-01 | Added Antigravity quota refresh, aligned Nexus card status and quota presentation with CPA, and improved Cline request status tracking. |
| `v0.9.5` | 2026-09-04 | Added scheduled Codex and Antigravity quota activation with popup-based configuration. |

When Git history starts, use commits and tags as the source of truth for later
releases instead of extending this reconstructed pre-Git history.

## Features

- Kiro Desktop and AWS SSO OIDC refresh flows.
- Cline browser OAuth, token refresh, free-model discovery, and execution.
- First-time Kiro CLI-compatible browser PKCE login through `app.kiro.dev`,
  including the organization choice shown by Kiro's unified sign-in page.
- Optional AWS Builder ID and IAM Identity Center device-code login.
- Kiro IDE JSON, Enterprise `clientIdHash`, AWS SSO cache JSON, kiro-cli and
  Amazon Q SQLite import.
- Multi-account import through CPA-owned `AuthData` persistence.
- Reference mode (default) and independent copy mode.
- Namespaced `nexus/<model>` registrations.
- Per-account dynamic model discovery through Kiro `ListAvailableModels`, with
  static models retained only as an outage fallback.
- Automatic `profileArn` discovery through the AWS JSON
  `ListAvailableProfiles` operation for older OAuth credentials that contain
  valid tokens but no profile, with CPA auth persistence after discovery.
- Authenticated Kiro subscription and credit quota Management API.
- OpenAI Chat Completions input/output, including streaming, images, tools,
  tool results, and multi-turn history.
- AWS Binary Event Stream framing and CRC validation.
- CPA host HTTP bridge usage for every upstream request.
- HTTP status propagation for CPA refresh, cooldown, retry, and failover.

## Quick start

1. Build or download the Linux `.so` and place it under CPA's configured
   plugin directory.
2. Enable `plugins.enabled` and `plugins.configs.cpa-provider-nexus.enabled`.
3. Choose one login mode from the next section. Remote organization accounts
   should use `aws-device`.
4. Restart or recreate the CPA service and confirm that logs show
   `plugin registered plugin_id=cpa-provider-nexus`.
5. Open Nexus Console and select either **Kiro OAuth** or **Cline OAuth**.
6. Confirm that `nexus/...` models appear in `GET /v1/models`, then call them
   through the normal OpenAI Chat Completions endpoint.

The plugin, OAuth login, model proxy, automatic token refresh, and quota API do
not require CPA core changes or a customized `management.html`.

## Plugin configuration

Configure Nexus either from **Management Center → Plugins → Nexus → Edit
configuration** or directly in CPA's `config.yaml` under
`plugins.configs.cpa-provider-nexus`. The panel and YAML edit the same plugin-scoped
settings; rebuilding the `.so` is not required when only these values change.

### Organization account template

For a remote CPA server using AWS IAM Identity Center, start with this complete
configuration:

```yaml
plugins:
  enabled: true
  dir: /CLIProxyAPI/plugins
  configs:
    cpa-provider-nexus:
      enabled: true
      priority: 100
      import_mode: reference
      login_mode: aws-device
      browser_redirect_uri: http://localhost:3128
      sso_start_url: https://your-company.awsapps.com/start
      sso_region: eu-west-1
      api_region: us-east-1
      static_models: []
      quota_triggers:
        - {id: example-am, provider: codex, auth_index: example-account, model: example-model, time: "08:00", timezone: Asia/Shanghai, enabled: false}
        - {id: example-pm, provider: codex, auth_index: example-account, model: example-model, time: "18:00", timezone: Asia/Shanghai, enabled: false}
```

Replace:

- `sso_start_url` with the organization's AWS access portal URL.
- `sso_region` with the IAM Identity Center region used by that organization.
- `dir` with the plugin path visible inside the CPA process or container.

Keep `api_region: us-east-1` unless the Kiro runtime for the account is known to
use another region. `sso_region` controls login and token refresh;
`api_region` controls Kiro models, profiles, chat, and quota calls.

`login_mode: aws-device` names the OAuth flow, not the account type. A
non-default organization `sso_start_url` makes the resulting credential a
**Kiro Organization** credential. `browser_redirect_uri` is ignored by this
device flow, but keeping the safe localhost default prevents an invalid public
redirect if the login mode is changed later.

After saving, confirm that CPA logs contain:

```text
plugin registered plugin_id=cpa-provider-nexus
```

Then open **OAuth → Kiro OAuth**, follow the AWS verification link, complete
organization SSO, and leave the panel open until CPA reports success.

### Configuration reference

| Setting | Default | Purpose |
| --- | --- | --- |
| `enabled` | `true` | Enables this plugin configuration. |
| `priority` | host default | CPA provider priority. |
| `import_mode` | `reference` | Controls imported files: `reference` reloads the source; `copy` stores an independent copy. OAuth logins are stored by CPA. |
| `login_mode` | `kiro-browser` | Selects `kiro-browser` or `aws-device`. |
| `sso_start_url` | `https://view.awsapps.com/start` | Default means Builder ID; an organization `*.awsapps.com/start` URL means IAM Identity Center. |
| `sso_region` | `us-east-1` | AWS SSO OIDC registration, device authorization, and refresh region. |
| `api_region` | `us-east-1` | Kiro runtime, model discovery, profile, and quota region. |
| `browser_redirect_uri` | `http://localhost:3128` | Used only by browser authorization-code flows; Kiro rejects arbitrary public CPA domains. |
| `model_prefix` | `nexus/` | Prefix registered on discovered model IDs. Use another non-empty prefix only when needed. |
| `static_models` | `[]` | Additional fallback model IDs when dynamic discovery is unavailable. |

`runtime_base_url`, `model_discovery_url`, `usage_url`, refresh URLs, and token
URLs are test/private-gateway overrides. Leave them unset for production Kiro.

## Login modes

Choose the flow based on the account and where CPA runs:

| `login_mode` | Use case | Redirect behavior | Remote CPA |
| --- | --- | --- | --- |
| `aws-device` | AWS Builder ID or organization IAM Identity Center | Opens an AWS verification URL and CPA polls for completion | Recommended |
| `kiro-browser` | Kiro personal/social browser OAuth compatible with kiro-cli | Kiro redirects to `http://localhost:3128` | Requires a local callback listener, relay, or manual callback submission |

Kiro's production sign-in page rejects arbitrary public redirect hosts with
`Invalid redirect URI. Must be localhost or a subdomain of app.kiro.dev`.
Do not configure a CPA domain such as `https://cpa.example.com/...` as
`browser_redirect_uri`.

### Organization login on a remote CPA server

Use AWS device authorization. This is the simplest flow because it has no
browser callback:

```yaml
plugins:
  configs:
    cpa-provider-nexus:
      enabled: true
      login_mode: aws-device
      sso_start_url: https://example.awsapps.com/start
      sso_region: eu-west-1
      api_region: us-east-1
```

Open CPA's OAuth page, start **Kiro OAuth**, open the returned AWS verification
URL, complete organization SSO, and leave the panel open while CPA polls and
saves the credential. Although the setting is named `aws-device`, the account
is stored as **Kiro Organization** whenever `sso_start_url` is an organization
IAM Identity Center URL instead of the default Builder ID URL.

### Builder ID device login

Use the Builder ID start URL. `sso_region` defaults to `us-east-1` when omitted:

```yaml
plugins:
  configs:
    cpa-provider-nexus:
      login_mode: aws-device
      sso_start_url: https://view.awsapps.com/start
      sso_region: us-east-1
      api_region: us-east-1
```

### Personal/social browser login

Use the Kiro CLI-compatible loopback redirect:

```yaml
plugins:
  configs:
    cpa-provider-nexus:
      login_mode: kiro-browser
      browser_redirect_uri: http://localhost:3128
      api_region: us-east-1
```

When CPA is remote, `localhost` belongs to the browser machine, not the CPA
server. Complete this flow with one of the following:

1. Use a local Kiro CLI/browser listener or another loopback relay, then paste
   the complete localhost callback URL into a management panel that submits it to
   `POST /v0/management/plugins/cpa-provider-nexus/oauth/callback`.
2. Sign in with Kiro CLI or Quotio and import the resulting credential.

Never paste OAuth callback URLs into logs or issues; they may contain a
short-lived authorization code.

## Repository layout

```text
cmd/cpa-provider-nexus/      Native C ABI entry point
internal/provider/      CPA/Kiro orchestration, OAuth, credentials and quota
internal/pluginrpc/     Shared CPA host callbacks, envelopes, and stream helpers
internal/chat/          OpenAI Chat Completions to Kiro request conversion
internal/eventstream/   AWS Event Stream parser
internal/jsonx/         Shared JSON value helpers
internal/provider/testdata/  Synthetic credential fixtures
integration/            Network-isolated CPA integration suite
.github/workflows/      GitHub Actions CI
```

## Build

先构建并同步嵌入页面，再构建对应 Linux glibc 插件。下面从仓库根目录执行，ARM64 目标可换用 `--platform linux/arm64`。

```powershell
Set-Location internal/provider/console-ui
npm ci
npm test
npm run build
Copy-Item -LiteralPath dist/index.html -Destination ../console/index.html -Force
Set-Location ../../..
docker build --platform linux/amd64 --output type=local,dest=dist .
```

The artifact is written to:

```text
dist/linux/amd64/cpa-provider-nexus-v0.13.0.so
```

## Install

CPA searches both its plugin root and the matching `<GOOS>/<GOARCH>`
subdirectory. Copy the versioned library using either layout:

```bash
# Flat layout, such as the default /CLIProxyAPI/plugins mount:
cp dist/linux/amd64/cpa-provider-nexus-v0.13.0.so plugins/

# Or platform-specific layout:
mkdir -p plugins/linux/amd64
cp dist/linux/amd64/cpa-provider-nexus-v0.13.0.so plugins/linux/amd64/
```

Enable the plugin in `config.yaml`:

Use the complete template and field reference in
[Plugin configuration](#plugin-configuration). The organization example is
also suitable for Docker Compose when `dir` matches the container mount.

For Docker Compose, mount the repository's `plugins` directory at
`/CLIProxyAPI/plugins`, as supported by the standard CPA compose file.

## Import credentials

Reference mode is recommended when CPA and Kiro share an account. The plugin
reloads the external source before refresh, reducing conflicts when Kiro
rotates a refresh token.

```bash
./CLIProxyAPI --kiro-import /credentials --kiro-import-mode reference
```

Copy mode gives CPA an independent stored copy:

```bash
./CLIProxyAPI --kiro-import /credentials/token.json --kiro-import-mode copy
```

Supported sources:

- Kiro IDE token JSON.
- AWS SSO cache JSON.
- Enterprise token JSON plus sibling `<clientIdHash>.json` registration.
- kiro-cli or Amazon Q SQLite databases containing `auth_kv`.
- A directory containing one or more of these formats.
- A direct JSON object using camelCase or snake_case token fields.

When CPA runs in Docker, mount external credentials read-only:

```yaml
services:
  cli-proxy-api:
    volumes:
      - /host/kiro-credentials:/credentials:ro
```

Never put real credentials in the plugin source tree, image, build context,
logs, or test fixtures.

## Use

List models through the normal CPA endpoint:

```bash
curl http://127.0.0.1:8317/v1/models \
  -H "Authorization: Bearer $CPA_API_KEY"
```

Call a Kiro model through OpenAI Chat Completions:

```bash
curl http://127.0.0.1:8317/v1/chat/completions \
  -H "Authorization: Bearer $CPA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "nexus/claude-sonnet-4.5",
    "stream": true,
    "messages": [{"role": "user", "content": "Hello"}]
  }'
```

The plugin intentionally targets OpenAI Chat Completions, including streaming,
for clients such as Codex.

The plugin dynamically calls Kiro `ListAvailableModels` for every account by
using the AWS JSON service endpoint at `https://q.{region}.amazonaws.com/`.
Before model execution, discovery, or quota lookup, a credential without a
`profileArn` is upgraded in place using `ListAvailableProfiles`; existing OAuth
logins therefore do not need to be repeated.
The bundled static list is used only when discovery fails. Set
`model_discovery_url` only to override the service endpoint for a private
gateway or integration fixture. `runtime_base_url`, `desktop_refresh_url`, and
`oidc_refresh_url` have the same override purpose.

## Quota management

| 来源 | 主动刷新方式 |
| --- | --- |
| 标准 CPA 插件、声明式 `quota_probe` | 根据 `/v0/management/quota/providers` 和凭证能力标记，优先按 `auth_index` 调用 `POST /v0/management/quota/fetch`。解析订阅、摘要、分组窗口及服务端时间偏移。 |
| Codex、Antigravity | 通过 CPA 管理桥查询用量与重置信息、订阅及额度分组。Antigravity 需要项目 ID。 |
| Claude、Kimi、xAI / Grok | OAuth 用量与套餐、Coding 用量、账单窗口。xAI 只查账单，不发付费模型探测。 |
| Nexus | Kiro 信用额度、Cline 余额及最近推理观测、WorkBuddy 套餐。按宿主凭证索引与真实子类型分派，不靠文件名。 |
| 无查询接口 | 有被动信号时展示最近观测，无数据时明确标明。不会猜测第三方私有接口。 |

仅在标准接口缺失且存在专用适配器时回退，不因鉴权失败或限流换接口。普通刷新不触发模型唤醒。Nexus 专用请求使用 `POST /v0/management/plugins/cpa-provider-nexus/quotaRequest`，请求 `{"auth_index":"示例索引"}` 时只查询该凭证，需要 `host.auth.get_runtime` 和 `host.auth.get`。空请求或 `{}` 保留全量行为。旧 `GET .../quota` 在部分宿主上由通用插件路由接管，应优先使用 POST。

### 唤醒与回滚

`quota_triggers` 沿用单计划数组。示例均已禁用，请使用实际 OAuth 凭证索引和账户支持的模型。仅 Codex、Antigravity、Claude 支持唤醒。启用后按时区的本地日期每天执行，错过的启动前计划不补发；夏令时不存在的时间跳过，重复小时只执行一次。同账户串行，手动执行遇忙拒绝。立即执行会产生真实请求，需要确认。

保存及手动执行前检查 CPA 模型目录。后台检查索引、提供方、停用状态和模型格式；有 `allowed_models` 时还须命中该列表。后台调度尚未使用新版宿主的 `host.auth.models` 回调，未附授权清单时无法提前判断刚下架的模型。保存前比较旧配置、写入后回读；跨设备没有宿主原子版本锁，避免同时编辑。

升级前备份当前插件与配置。回退前保留最新 `quota_triggers`，核对 ID、启停状态和模型；旧控制台不支持同账户多条计划的完整编辑，先处理新增计划再切换。切勿同时加载两个版本或自动恢复旧的已暂停计划。

### Legacy Kiro endpoint

The plugin exposes an authenticated Management API endpoint. It calls Kiro's
HTTP GET `getUsageLimits` endpoint with `origin=AI_EDITOR` and
`resourceType=AGENTIC_REQUEST` and the account's discovered `profileArn`:

```text
GET /v0/management/plugins/cpa-provider-nexus/quota
```

It calls Kiro `GetUsageLimits` for every enabled Kiro credential and returns
sanitized subscription, credit usage, overage, charge, and reset information.
Tokens, refresh credentials, profile ARNs, and upstream user IDs are never
included. Set `usage_url` only to override the default Kiro service endpoint.

Plugin metadata uses the embedded Nexus logo served from
`/v0/resource/plugins/cpa-provider-nexus/icon.svg`.

### Optional Kiro quota panel

The official CPA `management.html` can load the plugin and start Kiro OAuth,
but it does not render the plugin-specific quota endpoint. To see Kiro balance,
credits, reset time, and overage status in **Quota Management**, a customized
`management.html` is required.

The customization is limited to the Kiro quota adapter, types, translations,
icon, and tests. It does not modify the OAuth page or CPA core. Build it from
the sibling `Cli-Proxy-API-Management-Center` source tree.

```bash
cd ../Cli-Proxy-API-Management-Center
bun install --frozen-lockfile
bun run verify
```

The single-file build is `dist/index.html`. Deploy it as CPA's
`static/management.html` (or the file selected by `MANAGEMENT_STATIC_PATH`).
Prevent CPA's automatic updater from replacing the custom build:

```yaml
remote-management:
  disable-auto-update-panel: true
```

For Docker Compose, mount the file into the same static path used by the CPA
container:

```yaml
services:
  cli-proxy-api:
    environment:
      MANAGEMENT_STATIC_PATH: /CLIProxyAPI/static/management.html
    volumes:
      - ./management.html:/CLIProxyAPI/static/management.html:ro
```

Copy `dist/index.html` to the host as `management.html`, then recreate only the
CPA service. The plugin quota endpoint remains usable even when the official
panel is restored; only the Kiro quota cards disappear.

## Token lifetime, refresh, and re-login

An access token expiring after several hours does **not** mean that the saved
credential must be deleted. OAuth login stores the access token together with
its refresh token and, for AWS SSO accounts, the OIDC client ID and secret.

The plugin refreshes automatically:

- CPA schedules a refresh ten minutes before the recorded access-token expiry.
- Chat, streaming chat, model discovery, profile discovery, and quota lookup
  refresh before use when the token is missing or close to expiry.
- A Kiro API response of `401` or `403` triggers one refresh and one retry.
- Rotated access and refresh tokens are persisted back to the same CPA auth
  entry, so its file name and auth ID remain stable.

Normal eight-hour access-token expiry therefore needs no manual action and no
new OAuth login.

Re-login is required only when refresh can no longer succeed, for example when
the refresh token was revoked, organization access was removed, or the AWS OIDC
client registration is no longer valid. In that case:

1. Leave the old credential in place.
2. Start **Kiro OAuth** again and complete authorization.
3. Verify a model call and quota lookup with the new credential.
4. Disable or delete the old failed credential afterward.

Deleting the old credential before re-login is unnecessary and removes the
easy rollback path. The current CPA OAuth flow creates a new auth entry for a
new AWS client registration; it does not overwrite an unrelated expired entry.

## Credential behavior

Each imported account becomes a separate `provider=nexus` CPA auth. CPA owns
selection, session affinity, retry, cooldown, and failover. The plugin maps:

- `401`/`403`: refresh and retry once, then propagate the status.
- `402`/`429`: propagate for CPA cooldown and account switching.
- network failures and `5xx`: retryable upstream failures.
- malformed client payloads: non-retryable `400`.
- corrupt or truncated Event Stream data: stream failure.

The plugin never logs authorization headers or credential payloads.

## Tests

All fixtures use fake values and tests perform no real network requests:

```bash
docker run --rm -v "$PWD:/src" -w /src golang:1.26-bookworm \
  sh -c '/usr/local/go/bin/gofmt -w cmd/cpa-provider-nexus/*.go internal/*/*.go && /usr/local/go/bin/go vet ./... && /usr/local/go/bin/go test -v ./...'
```

An online smoke test is optional and must use a read-only credential mount.

The repository also includes a network-isolated CPA integration fixture. Once
the `kiro-mock` and `cpa-provider-nexus-test` containers are running on the
`cpa-provider-nexus-test` Docker network, run:

```bash
docker restart kiro-mock cpa-provider-nexus-test
docker run --rm --network cpa-provider-nexus-test \
  -v "$PWD/integration:/tests:ro" \
  python:3.12-slim python /tests/run_integration.py
```

This verifies dynamic model discovery, the authenticated quota Management API,
OpenAI Chat Completions streaming and non-streaming output, tool calls,
credential refresh, and multi-account failover for 402, 403, 429, and 5xx
responses. All fixture credentials and responses are synthetic.

For a focused OAuth route-boundary check, run `integration/run_oauth_boundary.py`
against an isolated CPA configured with `integration/oauth-config.yaml` and the
built plugin. Set `CPA_BASE_URL`, `CPA_MANAGEMENT_KEY`, and `CPA_API_KEY` to the
fixture values. This checks public callback rejection with a valid login state,
static asset access, and callback submission with missing, incorrect, API-only,
and valid Management keys. It does not contact the OAuth upstream.

## Release checklist

1. Update `pluginVersion`, the Docker output filename, and README artifact
   references together.
2. Run `gofmt`, `go vet ./...`, and `go test ./...` in the pinned Go image.
3. Build the Linux amd64 `.so` and run the isolated CPA integration suite.
4. Confirm that test fixtures contain synthetic values only.
5. Push a `v<version>` tag. CI creates or updates the GitHub Release and uploads
   `cpa-provider-nexus_<version>_linux_amd64.zip` plus `checksums.txt`. The ZIP
   contains `cpa-provider-nexus.so` at its root as required by the CPA Plugin Store.
6. To repair assets for an existing tag, manually run the CI workflow with
   `release_tag` set to that tag, such as `v0.7.0`.
7. Do not commit `dist/`, credentials, OAuth callbacks, or local CPA
   configuration.

## License

This plugin is licensed under AGPL-3.0-or-later. See `LICENSE` and `NOTICE`.
