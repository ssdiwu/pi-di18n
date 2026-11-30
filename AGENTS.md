# pi-di18n 工程协作约定

## 工作依据

- 默认中文，称呼 507。先读 `README.md`、`PROGRESS.md`、`doc/README.md`；按当前范围读取，不重复灌入全部历史。
- `doc/架构/` 是当前机制的唯一正文，`doc/规格/` 是词包键集契约的唯一正文，`PROGRESS.md` 是当前执行状态与接续位置的唯一正文，`doc/references/` 只保存来源与证据。不得把建议写成已确认，或把测试通过写成真实交付。
- `doc/决策档案/` 是难逆转决策的刻碑，修订以「后记」追加；`doc/经验笔记.md` 收可改做法与避坑经验。本机原始现场放 `.artifacts/`（Git 忽略）。
- Pi 版本兼容、词包文案与 locale 契约以实际安装版本、词包内容和验证结果为准；core-hacks 是对 Pi 内部实现的 best-effort patch，不是稳定公开 API，每次 Pi 升级都从实际包版本和产物重新探测，匹配失败安全降级。

## 所有权与实施

- 同一工作树只有一个写者；并行修改用独立工作树，整合后重验。派工明确目标、基准、文件范围、接口、验收与禁止事项。
- 行为、数据、权限、公开接口或正式需求变更必须由未参与修改者独审最终改动与证据；实现者自查不等于独审。纯文字格式且不改含义可自查。
- 三条本地化线各管一类受众（A 线 TUI 给人、B 线思考语言给 LLM、C 线摘要给人），不得互相混用管道；locale 真相源只有 `/lang` 与 `I18nRegistry`，子模块不得另建环境变量检测或平行缓存。
- 只翻译用户可见 UI 与 LLM-facing description 散文；不读取与语言选择无关的会话内容，不硬编码密钥或用户私有路径。
- 翻译管道不得改变语义完整性：占位符、快捷键、枚举值循环切换与子菜单预选依赖的原始值必须保持原文（值渲染时翻译、渲染后还原）；上游组件已有排版逻辑时不得提前限宽或改写排版假设。
- 磁盘状态文件中，`think.json` 的 `enabled` 是全局默认，会话内 `/lang think on|off` 只改本会话内存；任何缓存落盘都不得把会话运行时开关序列化进磁盘全局默认。
- 调试先建立目标 Pi 版本的最小失败信号；同类失败连续两次无新信息且范围未缩小时停止重复，重读实际产物与现行架构文档。

## 验证

- 自动测试：`npm test`；打包：`npm pack --dry-run`；词典对齐：`node scripts/verify-core-hacks-locales.mjs --check`；真实 TUI 冒烟：`python3 scripts/tui-smoke.py`（底层是 `scripts/tui_probe.py`，自写真机探针请复用它：`PiTui(pi="/opt/homebrew/bin/pi")` 或 `PiTui(pi="1.6")` 跑仓库内 1.6，已封装 pty 启动 / 入口 / 隔离目录三个坑）。
- 涉及 core-hacks、slash 命令或 TUI patch 时，另在真实 Pi 会话执行 `/lang debug`、`/lang probe` 和目标语言切换；未做真实 TUI 验证时明确说明。
- 自动测试、词典对齐、TUI 冒烟与真实会话行为是不同证据，不互相代替；证据落 `doc/references/`，本机原始现场落 `.artifacts/`。
- 本节是硬清单：自写的探针脚本不能替代清单项；每完成一个阶段对照本节逐项勾一遍，发布前再对账一次（`npm pack` 清单、标准冒烟、两版真机缺一不可）。
- Pi 升级后先跑全套验证再改锚点；不通过调宽断言或换数据掩盖失败。

## 文档与 Git

- 机制、词包契约、locale 契约、兼容事件、patch 策略或用户行为变化时，同步两版 README、`doc/架构/`、`doc/规格/`、`PROGRESS.md` 与必要 ADR；`README.md` / `README-zh.md` 顶部互链并保留 `README-ja.md` / `README-ko.md` 入口，英文贡献导航在 `doc/README.md`。
- 两份变更日志都在本 GitHub 仓库维护：`CHANGELOG.md` 是英文发布记录，`CHANGELOG-zh.md` 是中文日常记录；两份只写用户可感知事实，不写验证日志、内部过程或纯文档整理。
- 日常用中文把已完成的用户可感知变化写入 `CHANGELOG-zh.md`；准备发布（release）时按版本把同一版本的用户可感知条目同步进英文 `CHANGELOG.md`，两份都保留该版本记录，并核对版本、日期与 issue 链接。
- `README.md` 是英文默认版（npm 默认展示），`README-zh.md` 是同包附带的中文版；两份 README 与两份 changelog 都随 npm 包发布。发布前用 `npm pack --dry-run --ignore-scripts --json` 核对清单包含 `README.md`、`README-zh.md`、`CHANGELOG.md`、`CHANGELOG-zh.md`。
- 未经用户明确要求，不执行 commit、push、tag 或 npm publish；不得强推受保护分支。
- 状态声明与它声明的事实同批落盘：`PROGRESS.md` 当前状态、CHANGELOG 的「已发布 / 待发布」、待办列表，必须与所述事实在同一个 commit（或紧随其后的下一个 commit）内更新；commit 前逐句自检「这份 diff 里的状态描述此刻是否为真」。已完成的待办立即删，不保留过期待办；发布态文本（如「已发布 + tag」）与 tag 同一发布单元，不提前提交。
