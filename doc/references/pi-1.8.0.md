# Pi 1.8.0 文案审计与验证

本机 Pi 1.8.0 是本次兼容基线。通知设置、主题、登录与模型选择、会话及状态提示的本次词包改动已落在工作树。下面列出可复跑的扫描、实际测试和剩余覆盖缺口。

## 来源与复跑

从仓库根运行，两个路径分别指向 Pi 安装目录和用于解析 JavaScript 的 Acorn 模块。可用其他本机 Acorn 模块绝对路径替换第二个参数。

```bash
pi_root=/opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent
acorn_root=/opt/homebrew/lib/node_modules/mcporter/node_modules/acorn
node scripts/audit-pi-ui.mjs "$pi_root" "$acorn_root" c91a4939d491ee26c0090fb30f555e91a4d9e139 > .artifacts/pi-1.8.0-before.json
node scripts/audit-pi-ui.mjs "$pi_root" "$acorn_root" > .artifacts/pi-1.8.0-after.json
```

- 正向比较扫描 Pi `dist` 内 **360** 个 JavaScript 文件的原文、解码后的字符串和模板片段，对每个语言包分别列出没有命中的键。
- 反向比较列出 interactive、入口、认证和摘要相关模块内没有整条命中简中 exact、语义模板或内置命令基线的字符串候选，并给出来源行号和可以覆盖其中片段的 exact 键。候选数从 **1980** 降到 **1902**，第四轮修完 `/hotkeys`、扩展对话框提示与 `/session` 字段后又降到 **1894**；两条快捷键动作仍位于完整 Markdown 模板和跨行片段中，扫描脚本把这类局部覆盖记为 `partial`。候选含内部标识符、协议字段、样式值、模板片段、既有局部译文和启动前文案。候选数仅用于定位与复审。
- 重点复核 `components/settings-selector.js`、`settings-submenu.js`、`thinking-selector.js`、`oauth-selector.js`、`login-dialog.js`、`session-selector.js`、`tree-selector.js`、`status-indicator.js` 与 `interactive-mode.js` 的消费者。设置键提示还来自本机 Pi 随附的 `@earendil-works/pi-tui/dist/components/settings-list.js`。处理分类见下表。
- `Zoom` 在六个词包比简中多一键，当前 Pi 交互代码仍有该字面量。对齐脚本的 `legacy-extra=1` 即此键。

## 各语言差异

下表记录当前工作树相对 HEAD（`c91a4939`）的差异（第四轮收尾实测）。「旧键移除」包含直接删除及迁移到新措辞。「语义键新增」是同一份英文模板所引用的 bundle 键（累计 94 条，另移除 2 条）。英文 core-hacks exact 仍为空。语义键另外移除 `pi.tui.error`、`pi.tui.warning`，这两个键原有译文仅在 en、zh-CN、zh-TW。

| 语言 | 扫描前无静态匹配 | 旧键移除 | exact 新增 | 语义键新增 | 扫描后无静态匹配 |
|---|---:|---:|---:|---:|---:|
| de | 98 | 60 | 21 | 94 | 38 |
| en | 0 | 0 | 0 | 94 | 0 |
| es | 98 | 60 | 21 | 94 | 38 |
| fr | 98 | 60 | 21 | 94 | 38 |
| ja | 98 | 60 | 21 | 94 | 38 |
| ko | 98 | 60 | 21 | 94 | 38 |
| pt-BR | 98 | 60 | 21 | 94 | 38 |
| zh-CN | 97 | 59 | 21 | 94 | 38 |
| zh-TW | 97 | 59 | 21 | 94 | 38 |

### 仅删除的旧键（每包 19 条，另有 1 条仅出现在六包）

以下共同清单适用于八个非英语词包。各包例外随键列出。

- `" /llama is available in interactive mode"`
- `" ✓ command in models.json"`
- `" ✓ custom API key"`
- `" ✓ key in models.json"`
- `" ✓ logged in"`
- `" ✓ runtime API key"`
- `"Cache Read:"`
- `"Cache Write:"`
- `"Configure llama.cpp with /login llama.cpp"`
- `"Enter/Space to change · Esc to cancel"`
- `"Install telemetry"`
- `"Play sounds"`（de、es、fr、ja、ko、pt-BR）
- `"Reasoning depth for thinking-capable models"`
- `"Resource Configuration"`
- `"Select reasoning depth for thinking-capable models"`
- `"Send an anonymous version/update ping after changelog-detected updates"`
- `"Tool Results:"`
- `"Type to filter resources"`
- `"Type to search · Enter/Space to change · Esc to cancel"`
- `"ctrl+p path on"`

### 迁移到当前措辞的旧键（每包 40 条）

右侧含当前 exact 键、语义模板、既有热键表片段或相关设置。会话、分支与设置提示中的运行时参数留在占位符内。

| 移除的键 | 当前文案或入口 |
|---|---|
| `"Branched to new session"` | `"Forked to new session"` |
| `"Nothing to compact (no messages yet)"` | `"Nothing to compact (session too small)"` |
| `"No OAuth providers logged in. Use /login first."` | `"No providers logged in. Use /login first."` |
| `"Show transcript notices for significant prompt-cache misses"` | `"pi.tui.settings.notices and four notice controls"` |
| `"Maximum reasoning (~32k tokens)"` | `"Maximum reasoning"` |
| `"Select color theme"` | `"Select a theme, or choose automatic to follow terminal appearance."` |
| `"Horizontal padding for user messages, assistant messages, and thinking"` | `"Horizontal padding for messages, tool output, and command output"` |
| `"Summarizing branch... (escape to cancel)"` | `"Summarizing branch... ({key} to cancel)"` |
| `"Paste image from clipboard"` | `"Paste files on macOS, images, or text from clipboard"` |
| `"Use a subscription"` | `"Sign in with an account"` |
| `"Use an API key"` | `"Sign in with an API key"` |
| `" • unconfigured"` | `" • not configured"` |
| `"Resumed session in current cwd"` | `"Resumed session in {path}"` |
| `"Session-only. Ctrl+S to save to settings."` | 原提示移除，保存操作完成后显示 `"Model selection saved to settings"` |
| `"  Enter to select · Esc to go back"` | `"{selectKey} to select · {backKey} to go back"` |
| `"Cache miss notices"` | `"pi.tui.settings.notices and four notice controls"` |
| `"Enter to select · Esc to go back"` | `"{selectKey} to select · {backKey} to go back"` |
| `"Alt+Enter queues follow-up messages until agent stops. 'one-at-a-time': deliver one, wait for response. 'all': deliver all at once."` | `"pi.tui.settings.followUp.description"` |
| `"Option+Enter queues follow-up messages until agent stops. 'one-at-a-time': deliver one, wait for response. 'all': deliver all at once."` | `"pi.tui.settings.followUp.description"` |
| `"Show the terminal cursor while still positioning it for IME support"` | `"Use the terminal cursor instead of Pi's drawn cursor"` |
| `"Move cursor / browse history (Up when empty)"` | `"Move cursor / browse history"` |
| `"New line (Ctrl+Enter on Windows Terminal)"` | `"New line"`，Windows 上仍拼接 `" (Ctrl+Enter on Windows Terminal)"` |
| `"Cancel autocomplete / abort streaming"` | 两条独立表项 `"Cancel autocomplete"` 和 `"Abort streaming or running bash command"`（`interactive-mode.js:6024–6025`） |
| `"No sessions in current folder. Press Tab to view all."` | `"pi.tui.sessions.empty"` |
| `"No named sessions in current folder. Press ${toggleKey} to show all, or Tab to view all."` | `"pi.tui.sessions.emptyNamed"` |
| `"Show transcript notices for cache costs and provider recovery diagnostics"` | `"pi.tui.settings.notices and four notice controls"` |
| `"  Type to filter · Enter to select · Esc to go back"` | `"pi.tui.hint.filterSelectBack"` |
| `"Summarizing branch... (${keyText(\\\"app.interrupt\\\")} to cancel)"` | `"pi.tui.status.summarizingBranch"` |
| `"Automatically copy selected text in fullscreen mode; disable to copy selections with Ctrl+X"` | `"pi.tui.settings.fullscreenCopy.description"` |
| `"Type to filter · Enter to select · Esc to go back"` | `"pi.tui.hint.filterSelectBack"` |
| `"Enter to select"` | `"current settings/thinking hint templates"` |
| `"Esc to go back"` | `"current settings/thinking hint templates"` |
| `"Esc to cancel"` | `"current settings/thinking hint templates"` |
| `"Ctrl+S to set as default"` | `"current settings/thinking hint templates"` |
| `"Escape/Ctrl+C to cancel"` | `"current settings/thinking hint templates"` |
| `"Enter to select · Ctrl+S to set as default · Escape/Ctrl+C to cancel"` | `"pi.tui.hint.selectDefaultCancel"` |
| `"  Enter to select · Ctrl+S to set as default · Escape/Ctrl+C to cancel"` | `"pi.tui.hint.selectDefaultCancel"` |
| `"Shift+Tab cycles in-session"` | `"pi.tui.settings.defaultThinking.description"` |
| `"Shift+Tab 在会话内循环切换."` | `"current settings/thinking hint templates"` |
| `"Shift+Tab cycles thinking levels in-session"` | `"pi.tui.hint.cycleThinking"` |

### 已核对的静态未命中键

这些键仍有运行时消费者。来源包括 `keyHint`、平台或自定义键位、`formatAuthSelectorProviderStatus`、统计和状态拼接。部分简单提示跨 ANSI 色段，由既有提示片段和按键翻译共同承担。

- `"Saved decision: trusted"`
- `"Saved decision: untrusted"`
- `"enter select"`
- `"ctrl+s save"`
- `"Name: All"`
- `"● All"`
- `"ctrl+←/→ branch"`
- `"subscription configured"`
- `"API key configured"`
- `"Current session: trusted"`
- `"Current session: untrusted"`
- `"↑↓ navigate"`
- `"enter save"`
- `"Tool output: expanded"`
- `"Tool output: collapsed"`
- `"↑/↓ move"`
- `"←/→ page"`
- `"shift+l label"`
- `"shift+t label time"`
- `"filters ctrl+d/t/u/l/a"`
- `"cycle ctrl+o/shift+ctrl+o"`
- `"ctrl+p path (on)"`
- `"ctrl+p path (off)"`
- `"option+←/→ branch"`
- `"alt+←/→ branch"`
- `"escape cancel"`
- `"tab scope"`
- `"Ctrl+S save"`
- `"ctrl+x copy"`
- `"ctrl+d delete"`
- `"ctrl+n named"`
- `"ctrl+r rename"`
- `"ctrl+s sort"`
- `"escape/ctrl+c cancel"`
- `"ctrl+p path off"`
- `"enter submit"`
- `"shift+enter/ctrl+j newline"`
- `"ctrl+g external editor"`

### 新增文案清单

八种非英语语言使用相同的 21 条新增 exact 键。

- `" · default"`
- `"Abort streaming or running bash command"`
- `"Cancel autocomplete"`
- `"Change mode"`
- `"Dark theme"`
- `"Light theme"`
- `"Save and go back"`
- `"Sign in with Radius"`
- `"Switch to one theme for light and dark"`
- `"Theme to use in automatic mode when the terminal is dark"`
- `"Theme to use in automatic mode when the terminal is light"`
- `"stored key did not resolve"`
- `"Cache Warming"`
- `"Mode:"`
- `"Status:"`
- `"Cache miss penalty:"`
- `"Refresh cost:"`
- `"Import session"`
- `" navigate"`
- `" select"`
- `"Import cancelled"`

九种语言使用相同的 94 条新增语义键，英文提供源句。

| 语义键 | 英文模板 |
|---|---|
| `pi.tui.settings.notices` | `"Notices"` |
| `pi.tui.settings.notices.description` | `"Notices about cache misses, cache warming, compaction costs and dropped reasoning"` |
| `pi.tui.settings.cacheMisses` | `"Cache misses"` |
| `pi.tui.settings.cacheMisses.description` | `"Show a notice when a response re-bills a significant part of the prompt cache"` |
| `pi.tui.settings.cacheWarmingNotice.description` | `"Show the cost of cache warming requests"` |
| `pi.tui.settings.compactionCosts` | `"Compaction costs"` |
| `pi.tui.settings.compactionCosts.description` | `"Show the cost of compactions and branch summaries"` |
| `pi.tui.settings.reasoningDrops` | `"Reasoning drops"` |
| `pi.tui.settings.reasoningDrops.description` | `"Show a notice when a provider drops reasoning items from a request"` |
| `pi.tui.settings.anthropicExtraUsage` | `"Anthropic extra usage"` |
| `pi.tui.settings.anthropicExtraUsage.description` | `"Warn when Anthropic subscription auth may use paid extra usage"` |
| `pi.tui.status.working` | `"Working"` |
| `pi.tui.status.starting` | `"Startup is still in progress"` |
| `pi.tui.startup.docs` | `"Pi can explain its own features and look up its docs. Ask it how to use or extend Pi."` |
| `pi.tui.session.createFailed` | `"Failed to create session"` |
| `pi.tui.session.forkFailed` | `"Failed to fork session"` |
| `pi.tui.session.resumeFailed` | `"Failed to resume session"` |
| `pi.tui.session.cloneEmpty` | `"Nothing to clone yet"` |
| `pi.tui.session.cloned` | `"Cloned to new session"` |
| `pi.tui.session.resumeIn` | `"Resumed session in {path}"` |
| `pi.tui.session.forkedIn` | `"Forked into new session {session} in {path}"` |
| `pi.tui.session.treeBusy` | `"Wait for the current compaction or tree navigation to finish before navigating the session tree."` |
| `pi.tui.session.currentPoint` | `"Already at this point"` |
| `pi.tui.session.branchCancelled` | `"Branch summarization cancelled"` |
| `pi.tui.session.compactionMissing` | `"Completed compaction is missing from the session context"` |
| `pi.tui.session.compactionBilled` | `"Compaction: {amount} tokens billed"` |
| `pi.tui.session.compactionBilledCost` | `"Compaction: {amount} tokens billed {cost}"` |
| `pi.tui.session.branchBilled` | `"Branch summary: {amount} tokens billed"` |
| `pi.tui.session.branchBilledCost` | `"Branch summary: {amount} tokens billed {cost}"` |
| `pi.tui.model.refreshTimeout` | `"Model refresh timed out; showing cached models."` |
| `pi.tui.model.refreshComplete` | `"Model catalogs refreshed."` |
| `pi.tui.model.refreshError` | `"Could not refresh model catalogs: {error}"` |
| `pi.tui.model.refreshing` | `"Refreshing model catalogs…"` |
| `pi.tui.model.refreshProviderError` | `"Could not refresh {providers}; showing cached models."` |
| `pi.tui.model.oneAvailable` | `"Only one model available"` |
| `pi.tui.model.oneInScope` | `"Only one model in scope"` |
| `pi.tui.auth.noMethods` | `"No login methods available."` |
| `pi.tui.auth.noProviders` | `"No login providers available."` |
| `pi.tui.auth.noAccountProviders` | `"No account providers available."` |
| `pi.tui.auth.cancelled` | `"Login cancelled"` |
| `pi.tui.auth.readFailed` | `"Could not read stored credentials: {error}"` |
| `pi.tui.auth.noStored` | `"No stored credentials to remove. /logout only removes credentials saved by /login; environment variables and models.json config are unchanged."` |
| `pi.tui.auth.waiting` | `"Waiting for authentication..."` |
| `pi.tui.auth.codeCopied` | `"Code copied to clipboard"` |
| `pi.tui.auth.copyCode` | `"Copy code manually"` |
| `pi.tui.hint.filterSelectBack` | `"Type to filter · {selectKey} to select · {backKey} to go back"` |
| `pi.tui.hint.selectDefaultCancel` | `"{selectKey} to select · {saveKey} to set as default · {cancelKey} to cancel"` |
| `pi.tui.hint.cycleThinking` | `"{key} cycles thinking levels in-session"` |
| `pi.tui.settings.defaultThinking.description` | `"Override the default thinking level for specific models. {key} cycles in-session."` |
| `pi.tui.settings.fullscreenCopy.description` | `"Automatically copy selected text in fullscreen mode; disable to copy selections with {key}"` |
| `pi.tui.settings.followUp.description` | `"{key} queues follow-up messages until agent stops. 'one-at-a-time': deliver one, wait for response. 'all': deliver all at once."` |
| `pi.tui.theme.system` | `"Theme created from your terminal's colors"` |
| `pi.tui.theme.automatic` | `"Use separate themes for light and dark terminal appearance"` |
| `pi.tui.theme.choose` | `"Select a theme, or choose automatic to follow terminal appearance."` |
| `pi.tui.theme.choosePair` | `"Choose themes for terminal light and dark appearance."` |
| `pi.tui.theme.chooseLight` | `"Select the theme to use for light terminal appearance"` |
| `pi.tui.theme.chooseDark` | `"Select the theme to use for dark terminal appearance"` |
| `pi.tui.dialog.apply` | `"Apply"` |
| `pi.tui.model.searchRefreshTimeout` | `"Model refresh timed out; searching cached models."` |
| `pi.tui.model.searchRefreshFailed` | `"Could not refresh {providers}; searching cached models."` |
| `pi.tui.session.treeCopyEmpty` | `"Selected entry has no text to copy"` |
| `pi.tui.session.treeCopied` | `"Copied selected message to clipboard"` |
| `pi.tui.session.copyEmpty` | `"No agent messages to copy yet."` |
| `pi.tui.session.notAllowedDelete` | `"Cannot delete the currently active session"` |
| `pi.tui.session.trashed` | `"Session moved to trash"` |
| `pi.tui.session.noNamed` | `"No named sessions found. Press {key} to show all."` |
| `pi.tui.session.deleteFailed` | `"Failed to delete: {error}"` |
| `pi.tui.session.loadFailed` | `"Failed to load sessions: {error}"` |
| `pi.tui.warning.reloadResponse` | `"Wait for the current response to finish before reloading."` |
| `pi.tui.warning.reloadCompaction` | `"Wait for compaction to finish before reloading."` |
| `pi.tui.warning.closeOverlays` | `"Close active overlays before changing TUI mode"` |
| `pi.tui.error.reload` | `"Reload failed: {error}"` |
| `pi.tui.error.paste` | `"Failed to paste from clipboard: {error}"` |
| `pi.tui.error.clipboardPath` | `"Clipboard file path contains control characters"` |
| `pi.tui.status.retryFailed` | `"Retry failed after {count} attempts: {error}"` |
| `pi.tui.startup.restart` | ``"Restart with `{command}` to continue this session."`` |
| `pi.tui.status.summarizingBranch` | `"Summarizing branch... ({key} to cancel)"` |
| `pi.tui.notice.thinkingSingle` | `"Anthropic dropped {count} thinking block (details in session)"` |
| `pi.tui.notice.thinkingSingleReasons` | `"Anthropic dropped {count} thinking block: {reasons} (details in session)"` |
| `pi.tui.notice.thinkingPlural` | `"Anthropic dropped {count} thinking blocks (details in session)"` |
| `pi.tui.notice.thinkingPluralReasons` | `"Anthropic dropped {count} thinking blocks: {reasons} (details in session)"` |
| `pi.tui.notice.reasoningSingle` | `"OpenAI dropped {count} reasoning item (details in session)"` |
| `pi.tui.notice.reasoningSingleReasons` | `"OpenAI dropped {count} reasoning item: {reasons} (details in session)"` |
| `pi.tui.notice.reasoningPlural` | `"OpenAI dropped {count} reasoning items (details in session)"` |
| `pi.tui.notice.reasoningPluralReasons` | `"OpenAI dropped {count} reasoning items: {reasons} (details in session)"` |
| `pi.tui.startup.helpShort` | `"Press {keyName} to show full startup help."` |
| `pi.tui.model.unknownThinking` | `"Unknown thinking level \"{level}\". Available levels: {levels}."` |
| `pi.tui.warning.untrustedProject` | `"This project is not trusted. Project {dir} resources and packages are ignored. Use /trust to save a trust decision, then restart pi."` |
| `pi.tui.hint.settingsChangeCancel` | `"{changeKey} to change · {cancelKey} to cancel"` |
| `pi.tui.hint.settingsSearchChangeCancel` | `"Type to search · {changeKey} to change · {cancelKey} to cancel"` |
| `pi.tui.import.confirm` | `Replace current session with {path}?` |
| `pi.tui.import.failed` | `Failed to import session: {message}` |
| `pi.tui.import.succeeded` | `Session imported from: {path}` |
| `pi.tui.session.toolCounts` | `{calls} calls, {results} results` |

## 思考语言与摘要

- 以本机 1.8.0 导出 7 个内置工具、21 条参数说明。变化为 `bash:command`、`grep:glob`、`find:pattern`，英文源和 12 种译文均已更新；再次导出与提交候选的英文文件逐字相同。
- `tests/think-pipeline.test.ts` 验证 Anthropic `input_schema` 及中途新增的工具定义描述翻译，同时校验用户文本原样保留。此次用 1.8.0 开发依赖运行。真实 Anthropic API 请求未发送。
- 1.8.0 的分支摘要准备阶段会把导航选中的 user 或 custom 条目加入 `preparation.entriesToSummarize`。本扩展沿现有入口序列化该数组，摘要模板和事件接线可继续使用。压缩/分支摘要计费提示走 1.8.0 延迟渲染的 `ThemedText`，语义翻译保留令牌数与费用。自动测试覆盖摘要请求、媒体、失败、旧会话及 provider payload，实际远程摘要与计费未验证。

## 验证原始输出

### `npm test`

上一轮的 39 文件、260 用例包含 `.artifacts/demo-dump.test.ts` 和 `.artifacts/bench-tuiline.test.ts`，两者各有 1 个用例且均受 Git 忽略。本工作树中正式基线为 **37 文件、258 用例**。排除整个 `.artifacts/` 后，在现有测试文件中补了 10 个回归用例。

```text
 Test Files  37 passed (37)
      Tests  268 passed (268)
   Start at  02:31:31
   Duration  20.59s (transform 1.76s, setup 0ms, import 9.52s, tests 29.04s, environment 2ms)
```

收窄 ` cancel` 的首次回归暴露了既有中间 ANSI 保存提示的精确回落，随后把片段限制在该提示上下文并重验原断言。

安装命令为 `npm install --ignore-scripts --no-audit --no-fund --save-dev --save-exact @earendil-works/pi-ai@1.8.0 @earendil-works/pi-coding-agent@1.8.0 @earendil-works/pi-tui@1.8.0 --cache "$PWD/.artifacts/npm-cache"`。首个离线安装因空的隔离缓存返回 `ENOTCACHED`，联网安装成功。安装进行中的测试出现缺少依赖，安装结束后的测试定位到繁中断言与原文不同，修正为已核实的「和」后重验。三项实际安装版本均为 1.8.0。

### `node scripts/verify-core-hacks-locales.mjs --check`

```text
de: 360 entries, missing-vs-zh-CN=0, legacy-extra=1, empty=0, self-translated=3 -> OK
es: 360 entries, missing-vs-zh-CN=0, legacy-extra=1, empty=0, self-translated=8 -> OK
fr: 360 entries, missing-vs-zh-CN=0, legacy-extra=1, empty=0, self-translated=9 -> OK
ja: 360 entries, missing-vs-zh-CN=0, legacy-extra=1, empty=0, self-translated=0 -> OK
ko: 360 entries, missing-vs-zh-CN=0, legacy-extra=1, empty=0, self-translated=0 -> OK
pt-BR: 360 entries, missing-vs-zh-CN=0, legacy-extra=1, empty=0, self-translated=8 -> OK
zh-TW: 359 entries, missing-vs-zh-CN=0, legacy-extra=0, empty=0, self-translated=0 -> OK
```

### `python3 scripts/tui-smoke.py`

在独立 HOME、agent、工作目录和临时目录里经 `--pi` 包装器运行本机 Pi 1.8.0，包装器传入 `--offline`，使用占位 API key，未执行模型请求。

```text
PASS  Auto-compact（英文标签应消失）
PASS  自动压缩（中文标签应出现）
PASS  编辑器内距（中文标签应出现）
屏幕捕获：/Users/diwu/Workspace/Codes/Githubs/pi-extensions/pi-di18n/.artifacts/pi18-smoke/tmp/pi-di18n-tui-smoke-screen.log（5783 bytes）

全部通过。
```

复用 `scripts/tui_probe.py` 的伪终端再运行 `/lang en`、`/lang zh-CN`、`/lang debug`、`/lang probe`、`/settings`、`/login`、`/thinking`、`/logout`、`/resume`、`/quit`。记录位于本机 `.artifacts/pi18-smoke/probe-screen.txt`。

```text
locale=zh-CN fallback=en
slashDescMode=primary
coreDist=/opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent/dist
probe.enabled=true total=12 matched=12 notFound=0 hit=4 translated=4
→ 通知                配置
缓存未命中、缓存预热、压缩费用和推理丢弃的通知
→ 压缩费用    开
Shift+Tab 在会话内切换思考等级
Enter 选择 · Ctrl+S 设为默认 · Esc/Ctrl+C 取消
当前文件夹中没有会话。按 tab 查看全部。
```

隔离 agent 的 `settings.json` 写入 `"notices": { "compactionCosts": true }`。启动说明、Radius 登录选项和无凭据退出登录提示也在中文屏幕出现。退出前没有创建或恢复真实会话。另以只包含未设置环境变量引用的 Anthropic 测试凭据启动隔离会话，在 `/login` 的 API 密钥提供商列表实际看到了新状态。

```text
PASS  /login: Anthropic • 已保存的密钥无法解析
```

### 其他检查

- `npm pack --dry-run --ignore-scripts --json` 共 83 条，核实两份 README、两份 CHANGELOG 和语义桥均在包中。
- `npx tsc --noEmit` 跳过。仓库根没有 `tsconfig.json`。
- `git diff --check` 通过。

### 审查修复后的扫描、导出与打包

```text
node scripts/audit-pi-ui.mjs（参数见来源与复跑）
Pi 1.8.0, 360 JS files, uncovered: 1980 -> 1902 -> 1902
未静态命中的 exact 键：八个非英语词包均为 38，英语为 0

node scripts/export-think-baseline.mjs
[OK] exported 7 tools, 21 params
导出 JSON 与 src/think-locales/en.json 逐字相同

npm pack --dry-run --ignore-scripts --json
pi-di18n-0.2.6.tgz 83
README.md
README-zh.md
README-ja.md
README-ko.md
CHANGELOG.md
CHANGELOG-zh.md
src/core-hacks-locales/semantic-bridge.json
```

### 审查修复后的终端验证

标准冒烟复跑使用独立简中 HOME。曾与语言切换探针共用 HOME，读到了探针保存的英文设置，分离 HOME 并固定简中后通过。

```text
PASS  Auto-compact（英文标签应消失）
PASS  自动压缩（中文标签应出现）
PASS  编辑器内距（中文标签应出现）
屏幕捕获：.artifacts/pi18-review-env/smoke-tmp/pi-di18n-tui-smoke-screen.log（5771 bytes）

全部通过。
```

#### 定向探针

复用 `scripts/tui_probe.py` 以隔离的 HOME、agent 目录和占位 API key 运行本机 Pi 1.8.0。`/import` 选择确认后读取错误输出。探针断言独立标题行及两条快捷键动作，不采信自动补全里的命令说明。

```text
locale=zh-CN fallback=en
coreDist=/opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent/dist
probe.enabled=true total=12 matched=12 notFound=0 hit=5 translated=4

[zh-CN]
/name 警告：用法：/name <name>
/import 错误：Failed to import session: File not found: /nonexistent.jsonl
/hotkeys 键盘快捷键
/hotkeys │ 取消自动补全
/hotkeys │ 中止流式传输或正在运行的 bash 命令

[zh-TW]
/name 警告：使用方式：/name <name>
/import 錯誤：匯入工作階段失敗：File not found: /nonexistent.jsonl
/hotkeys 鍵盤快捷鍵
/hotkeys │ 取消自動完成
/hotkeys │ 中止串流或正在執行的 bash 指令

[en]
/name Warning: Usage: /name <name>
/import Error: Failed to import session: File not found: /nonexistent.jsonl
/hotkeys Keyboard Shortcuts
/hotkeys │ Cancel autocomplete
/hotkeys │ Abort streaming or running bash command
```

新增回归还覆盖德语错误、警告及标题、二次构建的 ANSI、ANSI 插色的 `名称：全部`、恰为 `Error: foo` 的会话名、树预览和扩展文本。旧 `/llama` 测试的模拟组件使用原兼容入口所对应的 `LlamaView` 名称，既有断言保留。

### 第三轮复验（2026-12-04）

修改前在本机 Pi 1.8.0 的简中界面重现：输入框标题为 `错误：custom extension input title`，键入后屏幕显示 `> 错误： user typed`，扩展通知显示 `错误：custom extension payload`。同一轮还复现了命名确认、命名后查询与会话信息标题使用英文。新增断言在第二轮代码上得到 14 条行为失败。对已经受保护的 `/resume` 首句与 `/tree` 预览临时恢复整行翻译，两条断言均检测出 `Theme Loading` 被改写。恢复实现后全量通过。

| 验证 | 结果 |
|---|---|
| `npm test` | 37 文件、288 用例通过 |
| `node scripts/verify-core-hacks-locales.mjs --check` | 各包 `missing-vs-zh-CN=0`、`empty=0` |
| `node scripts/audit-pi-ui.mjs`（Pi 与 Acorn 路径见文件开头） | Pi 1.8.0，360 个 JavaScript 文件，1901 条未分类候选，三条导入文案均被识别 |
| `node scripts/export-think-baseline.mjs` | 7 个工具、21 个参数，导出与 `src/think-locales/en.json` 逐字相同 |
| `python3 scripts/tui-smoke.py` | 3/3 通过 |
| `npm pack --dry-run --ignore-scripts --json` | 83 项，包含四份 README、两份 CHANGELOG 和语义桥模板 |
| `git diff --check` | 通过 |

探针使用本机 `/opt/homebrew/bin/pi`、隔离目录、占位模型密钥和 `PI_OFFLINE=1`。简中 20/20、繁中 17/17、英文 17/17。通过键盘操作了无参及命名后的 `/name`、`/name demo`、`/session`、`/import /nonexistent.jsonl` 与 `/hotkeys`。简中当时的 `/lang debug` 在运行目标命令前显示 11/11。部分探针到首次渲染才登记，第四轮读数见下节。第三轮另执行了 `/lang probe`。五种其余非英语译文以词包检查和自动渲染为证。

| 观察动作 | 简中 | 繁中 | 英文 |
|---|---|---|---|
| `/name demo` | 会话名称已设置：demo | 工作階段名稱已設定：demo | Session name set: demo |
| 命名后 `/name` | 会话名称：demo | 工作階段名稱：demo | Session name: demo |
| `/session` | 会话信息 | 工作階段資訊 | Session Info |
| `/import` 确认 | 导入会话 / 将当前会话替换为 /nonexistent.jsonl？ | 匯入工作階段 / 將目前工作階段替換為 /nonexistent.jsonl？ | Import session / Replace current session with /nonexistent.jsonl? |
| 确认后错误 | 错误：导入会话失败： | 錯誤：匯入工作階段失敗： | Error: Failed to import session: |

三种语言的导入错误均保留 `File not found: /nonexistent.jsonl`。扩展输入框在三种语言中都显示标题 `Error: custom extension input title` 与键入行 `> Error: user typed`。扩展编辑器保留 `Error: user typed`，通知原样显示 `Error: custom extension payload`。扩展确认框使用与内置导入框相同的英文标题与问题时，屏幕仍显示原文。德语自动测试另外验证了较长的确认标题与选项完整显示，并把原始路径交给导入方法。额外的终端探针验证了内置 `/bug` 标题和扩展自定的 `Custom summarization instructions`，两处均保留编辑区原文。分支摘要编辑器的标题与随后扩展回调的显示边界由自动测试复验。

原始证据保存在本机 `.artifacts/round3/`，含修改前后的真实终端输出、红灯测试、临时恢复整行翻译的测试和检查输出。缺文件场景覆盖了确认与诊断，实际导入成功路径及窄终端留待整体验收。

### 第四轮复验（2026-12-04）

四组回归用 Pi 1.8.0 的真实组件或终端复验。初始回归测试中，快捷键章节及表头、对话框底部动作、导入通知和同进程卸载检查重现了已报告的问题。真机另外发现选中简中「开」或繁中「開」会因英文后缀判定而再次执行关闭。现以选择器返回的选项匹配动作，并在同一进程重走开 → 关 → 开。补丁安装时登记 `/name`、`/session`、`/hotkeys` 和语义桥探针，命令首次使用只增加命中计数。

| 观察动作 | 简中 | 繁中 | 英文 |
|---|---|---|---|
| `/hotkeys` | 导航／编辑／其他／扩展；按键／操作 | 導覽／編輯／其他／擴充功能；按鍵／動作 | Navigation／Editing／Other／Extensions；Key／Action |
| 两条内置快捷键动作 | 取消自动补全；中止流式传输或正在运行的 bash 命令 | 取消自動完成；中止串流或正在執行的 bash 指令 | Cancel autocomplete；Abort streaming or running bash command |
| 扩展选择、确认和 `/import` 的底部提示 | ↑↓ 导航 · enter 选择 · Esc/ctrl+c 取消 | ↑↓ 導覽 · enter 選擇 · Esc/ctrl+c 取消 | ↑↓ navigate · enter select · escape/ctrl+c cancel |
| 取消导入 / 缺文件 | 已取消导入 / 错误：导入会话失败： | 已取消匯入 / 錯誤：匯入工作階段失敗： | Import cancelled / Error: Failed to import session: |
| `/bug` 取消 | 已取消缺陷报告 | 已取消錯誤回報 | Bug report cancelled |
| `/session` 工具统计与缓存重计费 | 1 次调用，0 条结果 / 缓存重计费： $0.030 | 1 次呼叫，0 筆結果 / 快取重新計費： $0.030 | 1 calls, 0 results / Cache Re-billed: $0.030 |
| 关补丁后的 `/name` 与 `/session` | Session name: demo / Session Info | Session name: demo / Session Info | Session name: demo / Session Info |
| 重新开启后的 `/name` 与 `/session` | 会话名称：demo / 会话信息 | 工作階段名稱：demo / 工作階段資訊 | Session name: demo / Session Info |

真实终端使用隔离的工作目录、会话存储、占位凭据和 `PI_OFFLINE=1`。扩展快捷键、扩展标题及选项中的英文保持原样。有效导入后的三种语言通知保留夹具路径，其中包含 `Session Info`。失败诊断保留 `File not found: /nonexistent.jsonl`。缓存重计费由导入的两条用量记录触发。缓存预热标题、模式、状态、未命中代价和刷新成本通过注入离线决策数据后交给真实 `/session` 渲染，金额为 `$0.020` 和 `$0.010`。模式、状态说明与用量详情沿用 Pi 的值格式。关补丁时恢复会话与扩展选择器显示英文，重启补丁后重新使用当前语言。自动测试另外核对选择器渲染函数只有一层包装。

`/lang debug` 在打开目标界面前后均显示 `total=15 matched=15 notFound=0`，且执行了 `/lang probe`。新增八个 exact 键和两个语义模板后，本轮工作树相对 HEAD 的新增量为每个非英语词包 21 个 exact 键、各 bundle 94 个 `pi.tui.*` 键。繁中模型详情、日本语与韩语的 `/share` 设置三处旧混译一并校正。负例回放用临时词包分别引入英文词组、黏连残词和占位符错误，校验退出 1。

| 验证命令 | 输出 |
|---|---|
| `npm test` | `Test Files 37 passed (37)`，`Tests 303 passed (303)` |
| `node scripts/verify-core-hacks-locales.mjs --check` | 八包 `missing-vs-zh-CN=0, empty=0, invalid=0`，六包各 369 键，简繁各 368 键 |
| `node scripts/audit-pi-ui.mjs "$pi_root" "$acorn_root"` | `version=1.8.0, files=360`，1894 条待分类候选，八个非英语词包各 38 条未静态命中 |
| `node scripts/export-think-baseline.mjs` | `[OK] exported 7 tools, 21 params`，导出与 `src/think-locales/en.json` 逐字相同 |
| `python3 scripts/tui-smoke.py` | 3/3，通过英文标签消失、中文自动压缩和编辑器内距出现检查 |
| 定向终端探针（复用 `scripts/tui_probe.py`） | 简中、繁中、英文各 50/50 条断言通过 |
| `npm pack --dry-run --ignore-scripts --json` | `pi-di18n-0.2.6.tgz`，83 项，包含四份 README、两份 CHANGELOG 和语义桥 |
| `git diff --check` | 退出 0 |

本机屏幕捕获、探针脚本、自动检查输出与负例保存在 `.artifacts/round4/`。

## 待验证及覆盖缺口

- 0.2.5 遗留的 11 条语义模板在 de、es、fr、ja、ko、pt-BR 缺 bundle 译文：`status.running/compacting/autoCompacting/overflowCompacting`、`exitCode`、`hint.startupHelp/saveCancel/selectBack`、`outputTruncated`、`sessions.empty/emptyNamed`（统一前缀 `pi.tui.`）。将 HEAD 的语义桥键与六份 bundle 对照确认了缺项。六语在此处仍依赖现有 exact 兜底，动态措辞的覆盖取决于是否命中，第四轮保留为已知缺口。
- 人工逐屏检查八种译文、窄终端和多色渲染仍待做。启动紧凑栏的 `interrupt`、`clear/exit`、`commands`、`bash` 和 `more` 仍有英文（`interactive-mode.js:864–868`）。
- Pi 的首次设置、加载扩展前的信任/路径提示、终端丢失消息与 `To resume this session:` 退出提示需要上游启动或退出路径的验证和接入。退出提示由 Pi 停止 TUI 并销毁扩展运行时后直接写 stdout；此次没有词包消费者。
- 需要实际触发 OAuth 登录、远程模型刷新、分支摘要、上下文压缩和已有会话退出恢复提示，检查这些路径在 1.8.0 终端上的完整文案。
- 与运行时补丁有关的旧宿主解析路径仍在代码中。后续可单独评估其调用方与删除收益，保留旧版本运行证据后再决定是否清理。
- 实施后独立审查由上层任务安排。
