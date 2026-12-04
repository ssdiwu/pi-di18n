# Changelog

This project follows the basic format of [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). For tagged releases, use the version from the Git tag. The tagged release is maintained by the release owner in this English `CHANGELOG.md`; daily user-perceivable changes are recorded in the Chinese `CHANGELOG-zh.md` in this repository. Both files contain user-perceivable facts only and ship in the npm package.

For new releases, use headings in the format `## [x.y.z] - YYYY-MM-DD`. When an entry can be linked unambiguously to a GitHub issue, append `(#xx)`. Historical entries keep their original heading format.

## [0.3.1] - 2026-12-04

### Fixed

- Both READMEs now state the real default of the think localization switch: the feature is on by default (since 0.2.2), and `/lang think off` disables it for the current session only.

## [0.3.0] - 2026-12-04

### Added
- German, Spanish, French, Japanese, Korean, Brazilian Portuguese, Simplified Chinese, and Traditional Chinese gain translations for Pi 1.8.0 notification settings, theme selection, login status, model refresh, sessions, branch summaries, and diagnostics copy.

### Changed
- Raised the compatibility baseline to Pi 1.8.0; the eight non-English UI packs drop outdated wording for settings, login, thinking level, and keybinding hints.
- Updated the Shell command and `grep`/`find` glob argument descriptions across the 12 thinking languages.

### Fixed
- Pi 1.8.0's error and warning prefixes, the `/hotkeys` heading, and two standalone cancel actions now show localized copy.
- Kept `/resume` session titles and opening lines, `/tree` previews, and extension dialog copy, editable text, options, notification bodies, and status text verbatim.
- Localized `/name` naming and lookup results, `/session` titles and session field names, and the built-in `/import` confirmation heading, questions, and failure notices.
- Localized `/hotkeys` sections and table headers, extension selection and confirmation key hints, `/session` cache-billing and warming fields, and `/import` cancel and success notices.
- Traditional Chinese UI now shows complete translations for the bug-report cancel notice, the empty named-session state, and the model-details loading hint.
- With `/lang hacks` off, `/name`, `/session`, and selectors use Pi's original text; turning it back on restores translation.

## [0.2.6] - 2026-11-29

### Security
- Fixed a UI line that happens to equal an Object.prototype member name ("constructor", "toString", "valueOf"...) rendering native function source into the terminal, and "__proto__" crashing the translation pass. Present since 0.2.3.

### Fixed
- Messages that extensions render through `registerMessageRenderer` no longer enter the translation pipeline, and the renderer-failure fallback keeps its error message verbatim.

### Changed
- UI line translation is about 8x faster: exact-pack replacements are indexed by first word instead of re-sorting and scanning every entry per line.

## [0.2.5] - 2026-11-29

### Added
- Semantic bridge for templated TUI lines: status, warning, error and hint lines are matched against English templates and translated through the locale bundle, so new copy no longer has to be copied into every exact pack. Thirteen templates cover the compaction/running status family, exit codes, truncated-output notes, the startup-help hint, the session-list empty states and the settings submenu select/back hint.
- Key names in keybinding hints are now localized at the source: `Esc`, `↑↓←→`, `PageUp` etc. are translated segment by segment, so hints stay correct after a keybinding is renamed or remapped by the user.

### Fixed
- Fixed TUI lines wrapped in `theme.fg()` ANSI styling failing the semantic bridge and falling back to a half-translated sentence.
- Fixed indented hint lines (such as the session selector's "No sessions in current folder") failing whole-line translation for the same reason.
- Removed the ` to change` and `Enter/Space to change` exact fragments, which Pi 1.7 no longer renders and which corrupted unrelated sentences.

## [0.2.4] - 2026-11-25

- Localizes command descriptions in Pi 1.6.0 autocomplete and Anthropic tool definitions added during a session.

## 0.2.3 - 2026-11-14

Settings value localization, description token cleanup, and a fix for the poisoned global think default. Documentation restructured (plan-first layout with architecture/spec/references separation).

### Fixed
- Fixed settings rows reverting to English after changing a value (e.g. TUI mode showing `fullscreen` again): the stored value now stays verbatim while rendering translates it, so cycling through values (Enter/Space) and submenu pre-selection keep working; previously the value was translated in place once, which also broke the first cycle (it jumped back to the first option).
- Fixed localized settings values being clipped when wider than the source token: value rendering no longer applies the keep-original-width guard, since the upstream component truncates values to the free width itself.
- Replaced the English enum tokens inside translated setting descriptions (`'one-at-a-time'`, `'all'`, `'auto'`) with the localized terms in all eight maintained language packs, matching the localized value rows.
- Fixed the global think default being poisoned on disk: any cache write serialized the session's runtime toggle into `think.json`, so a `/lang think off` in one session (or a legacy pre-0.2.2 session) permanently disabled every future session, and the session-scoped `/lang think on` could never repair it. Cache writes now persist the disk-level default, never the session toggle. Existing damaged files need a one-time manual fix: set `"enabled": true` in `~/.pi/agent/state/pi-di18n/think.json`.

## 0.2.2 - 2026-11-13

Pi 1.5.x compatibility pass. The extension now localizes the whole Pi 1.5.2 TUI
(core UI, selectors, slash commands, hotkeys table, settings) and ships
complete dictionaries for nine maintained locales.

### Fixed
- Fixed full TUI localization silently no-oping on Pi 1.5.x: slash command descriptions now use a primary patch (the bundle keeps `BUILTIN_SLASH_COMMANDS` internal, so the provider built by `setupAutocompleteProvider` is patched in place) instead of falling back to the autocomplete-output layer.
- Fixed `I18nRegistry.t("pi.slash.<name>.description")` not resolving for bundles that ship only the namespaced key: registered messages are now also stored under their prefix-stripped name.
- Fixed long sentences (editor descriptions, prompt disclaimers) never matching a dictionary entry because pi-tui wraps them across screen lines: component source text is now translated before rendering.
- Fixed extension prompt components (`ExtensionEditorComponent`, `ExtensionSelectorComponent`, `ExtensionInputComponent`), which core commands such as `/bug` open outside `showSelector`, staying in English.
- Fixed `/lang think on|off` overwriting the global switch for every other session: the toggle is now session-scoped, and the global default in `think.json` is read once per session. The default is now **on**; a missing, damaged, or field-less `think.json` no longer silently disables it.
- Fixed bash tool override dropping the user's configured `shellPath`: the localized rebuild now forwards the effective setting from `pi.getSettings()` on every execution instead of silently ignoring it ([#6](https://github.com/ssdiwu/pi-di18n/issues/6)).
- Fixed zh-TW ignoring the shipped dictionary: the runtime now applies the legacy rules first (they carry the regex rules for dynamic text such as "73 calls, 73 results", which a key→value pack cannot express) and the exact pack afterwards, so both the dynamic and the newly added static strings are localized.
- Fixed roughly 30 dictionary entries whose value equalled their key (`Theme`→`Theme`, `auto`→`auto`, …) in `ja`, `ko`, `de`, `fr`, `es`, and `pt-BR`. The exact-map filter drops such entries, so those UI strings fell back to English.

### Added
- Localized the Pi 1.5.x additions: the `/thinking` and `/bug` slash commands (replacing the removed `/llama`), selector hint lines (`Enter to select · Esc to go back`, `Enter/Space to change`, `Type to filter`), the `/hotkeys` table rows, the settings rows added since 1.1 (cache warming, session share destination, Mermaid diagrams, quiet startup, …) and their enum values.
- Added `tests/pi-15x-compat.test.ts` pinning the Pi 1.5.x compatibility behaviour, and a contract test for the core-hacks dictionary packs.

### Changed
- Removed the `/llama` slash description from every locale bundle: the command no longer exists in Pi 1.5.x.
- Consolidated the duplicated `slash.*` / `pi.slash.*` description keys in all locale bundles into the namespaced form.
- Aligned `ja`, `ko`, `de`, `fr`, `es`, and `pt-BR` core-hacks dictionaries with the zh-CN key set (148 entries backfilled per language, native UI terminology), and shipped a new `src/core-hacks-locales/zh-TW.json` exact pack (378 entries) built from zh-CN with Taiwan terminology for provider, session, settings, streaming, and idle; `en` stays empty by design.
- Updated the compatibility baseline in the README from 0.83.x to 1.5.x; earlier baselines remain supported.

### Added (from #7)
- Retain both legacy (Pi ≤0.83) and 1.1.0 settings anchors in zh-CN, while other maintained packs keep their legacy anchors pending newer-copy backfill.
- Calibrated zh-CN anchors against Pi 1.1.0 runtime behavior: confirmed dynamic keybinding hint lines (`↑/↓ move`, `ctrl+d delete`, `filters …`) still resolve to the zh-CN anchors, updated reworded or re-keyed copy (`option+←/→ branch`, `ctrl+x copy`, `Ctrl+S save`, `✓ New session started`, `Nothing to compact (session too small)`, ` ✓ configured` / ` • not configured` login-state rows), while preserving the legacy anchors needed by supported older hosts.

### Fixed (from #7)
- Restored supported legacy zh-CN UI anchors alongside newer Pi wording, and reinstated old-settings regression checks instead of exempting zh-CN.
- Routed the slash fallback notice through the active locale bundle rather than always showing Simplified Chinese.
- Restored runtime autocomplete-description cache hits for third-party commands while retaining Pi source tags, including scoped npm packages and git refs.
- Added `scripts/tui-smoke.py` (pty-based real-TUI smoke test) as the TUI-layer regression gate; probe `matched` states alone are no longer treated as proof of localization.
- Localized the Pi 1.1.0 settings additions (model default thinking level, TUI mode, fullscreen exit output / scrollbar / copy-on-select / wheel scrolling labels and descriptions) and translated the slash-fallback warning into Chinese.


## 0.2.1 - 2026-07-30

### Added
- Localized Pi 0.83 tool-output expansion status notices (`Tool output: expanded` and `Tool output: collapsed`) across maintained TUI locales.

### Fixed
- Restored Pi 0.81–0.82 summary semantics in localized `/compact` and `/tree` flows: header-only/provider-env authentication, usage accounting, bounded transient retries, and isolated no-cache routing session IDs.
- Localized Pi 0.82/0.83 unavailable scoped-model rows and OpenRouter/Kimi login prompts, with fail-soft login-dialog rendering.
- Refreshed the prefilled `read` tool-description baseline for Pi's `bmp` image support.

### Changed
- Upgraded the development compatibility baseline to `@earendil-works/pi-coding-agent` 0.83.x.

## 0.2.0 - 2026-07-21

### Added
- Localized the Pi 0.81 built-in `/llama` extension command description (`pi.slash.llama.description`, `slash.llama.description`) and the `/llama` custom model-management UI rendered through `showExtensionCustom`.
- Localized the Pi 0.80.8+ `/model` background catalog-refresh status messages (`Refreshing model catalogs…`, `Model catalogs refreshed.`, refresh timeout/failure notices) while preserving dynamic provider ids and catalog counts. Patched `ModelSelectorComponent.updateList` so dynamically-added refresh-status Text nodes are re-localized on every render.
- Added `slash.llama.description` legacy-format key so `I18nRegistry.t("pi.slash.llama.description")` resolves correctly, and preserved the autocomplete source tag (`[t]`/`[u]`) when translating extension command descriptions.

### Changed
- Synced the `/reload` slash description baseline to Pi 0.81 (`Reload keybindings, extensions, skills, prompts, themes, and context files`) across `en`, `zh-CN`, and `zh-TW`.
- Patched `InteractiveMode.showExtensionCustom` so custom extension UI components (e.g. `/llama`) get their rendered lines localized line-by-line; render failures stay fail-soft and never reject the host's custom-UI Promise.
- Upgraded the development baseline to `@earendil-works/pi-coding-agent` 0.81.0 and migrated compaction imports to `@earendil-works/pi-ai/compat`.

### Added
- Added `disabledBuiltinToolOverrides` so another extension can own selected `read`, `bash`, `edit`, or `write` tool names without disabling the rest of pi-di18n.

### Tests
- Isolated extension registration from real user state and covered selective built-in tool override exclusions.

## 0.1.8 - 2026-07-16

### Changed
- **Human-readable tool-result projection**: `i18n_get_locale` now provides localized collapsed and expanded text projections; the collapsed form uses the actual keybinding hint, and the expanded form shows the resolution source, fallback (fallback locale), and built-in UI language pack instead of displaying structured `details` directly.
- **Pi 0.80 `/session` localization**: completed translation of tool, cache-detail, token, and cache-rebilling labels so Chinese UI is no longer mixed with English statistics text.

## 0.1.7 - 2026-07-13

### Tests
- Added a regression proving the upstream cache-miss notice still runs and remains visible when locale/template formatting throws.

## 0.1.6 - 2026-07-13

### Fixed
- Hardened dynamic cache-miss notice localization so snapshot, template, ANSI mutation, and renderer failures never prevent the upstream notice method from running or escape into the main session.

### Tests
- Added exact zh-CN/zh-TW idle and model-switch assertions, ANSI preservation coverage, and upstream-call fail-soft regressions.

## 0.1.5 - 2026-07-13

### Fixed
- Prevented oversized image and audio payloads from crossing the compaction retention boundary; complete tool turns are moved into the summary and unsafe boundaries cancel instead of falling back.
- Localized runtime cache-miss notices for model switches and idle gaps while preserving token, minute, and cost values; TUI rendering failures remain fail-soft.

### Tests
- Added real pi 0.79 split-turn compaction reconstruction coverage and cache-miss notice parser/patch regression coverage.

## 0.1.4 - 2026-07-13

### Fixed
- Prevented failed compaction summaries from falling back to the current session model for a second request; added provider/model diagnostics, error classification, and pi 0.79 `Cache miss notices` / `Output padding` localization coverage.

## 0.1.3 - 2026-06-25

### Fixed
- Stopped the false "slash command localization is running in fallback mode" warning that appeared intermittently on same-locale reloads (e.g. `/lang` picking the current language again, `/reload`, or extension hot reload). Re-installing core-hacks in the same locale is idempotent and now correctly reports `primary` instead of miscounting already-localized commands as unchanged.

## 0.1.2 - 2026-06-19

### Fixed
- Hardened the `showError` / `showWarning` core-hack patches so a transient upstream failure (e.g. `Spacer is not defined` after a pi upgrade) degrades to a stderr fallback instead of escalating to an `uncaughtException` that kills the pi process. The degradation is recorded under the `interactive.showError` / `interactive.showWarning` probe points with state `unsafe`, so `/lang probe` can surface it.
- Filled the remaining `zh-CN` selector gaps in `core-hacks`, especially the model, settings, tree, login, logout, trust, and resume selectors reported in real TUI screenshots.
- Added ANSI-aware row normalization so colored selector lines such as `Scope: all | scoped`, `tab scope (all/scoped)`, `Model Name`, and `Resume Session` localize correctly in real pi sessions.
- Localized `zh-CN` settings rows for `Default project trust`, `Warnings`, and related descriptions/values without corrupting English source strings like `configured`.
- Localized runtime error and usage notices for `/export`, `/import`, `/copy`, and `/share`, including the upstream `Error:` prefix rendered by interactive mode.
- Tightened short-value translations (`Ask`, `configure`, `Always trust`, `Never trust`) to whole-line-only matching so generic substrings no longer leak into unrelated UI text.

## 0.1.1 - 2026-06-18

### Fixed
- Clarified startup status notice so users can see whether `/lang think` is enabled.
- Refreshed the language/think status notice immediately after `/lang think on` and `/lang think off`.
- Localized the startup status wording for `zh-TW` more naturally.
- Isolated test state from real user state so test runs no longer overwrite `~/.pi/agent/state/pi-di18n/think.json`.

### Changed
- Added a shared state-path helper so `think` cache, UI cache, config, and compaction config use the same overridable state root.

## 0.1.0 - 2026-06-18

### Added
- Released `pi-di18n` as a pi localization extension covering full TUI localization, `/lang think` tool-description localization, and compaction summary localization.
- Added built-in slash-command description localization for pi 0.79, including `zh-CN`.
- Added runtime localization for extension, prompt-template, and skill command descriptions.
- Added baseline translations for 12 `/lang think` target languages.

### Fixed
- Restored slash descriptions to their original English text when core hacks are turned off.
- Switched slash description localization from `zh-TW`-only gating to all non-`en` locales.
