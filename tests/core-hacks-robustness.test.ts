import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { stripAnsi } from "../src/cache-miss-notice.ts";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { I18nRegistry } from "../src/registry.ts";
import { getCoreProbeDebug, installCoreHacks, resetCoreProbe, translateUiLineForTest, uninstallCoreHacks } from "../src/core-hacks.ts";

// 让 findPiCodingAgentDistDir 解析到项目 node_modules 里的 pi-coding-agent dist，
// 使 installCoreHacks 能 patch 真实 InteractiveMode.prototype（测试环境 argv 不含 pi 入口）。
const PI_DIST = join(process.cwd(), "node_modules/@earendil-works/pi-coding-agent/dist");

let InteractiveMode: any;
let SessionSelectorComponent: any;
let TreeSelectorComponent: any;
let getMarkdownTheme: any;
let registry: I18nRegistry;

function makeRegistry(locale: string) {
	const registry = new I18nRegistry({ locale, fallbackLocale: "en" });
	for (const lang of new Set(["en", locale])) {
		registry.registerBundle(JSON.parse(readFileSync(join(process.cwd(), "locales", `${lang}.json`), "utf8")));
	}
	return registry;
}

function makeMode(locale: string) {
	registry.setLocale(locale);
	const mode = Object.create(InteractiveMode.prototype);
	const noop = () => {};
	mode.chatContainer = { children: [], addChild(child: any) { this.children.push(child); } };
	mode.ui = { requestRender: noop, setFocus: noop, terminal: { rows: 40 } };
	mode.outputPad = 0;
	mode.editorContainer = { clear: noop, addChild: noop };
	mode.editor = { getText: () => "", setText: noop };
	mode.extensionDialogs = [];
	mode.programStatus = { setBlocked: noop };
	mode.keybindings = { matches: () => false };
	Object.defineProperty(mode, "settingsManager", { value: { getExternalEditorCommand: () => undefined, getCacheWarmingMode: () => "auto" } });
	return mode;
}

beforeAll(async () => {
	process.argv.push(join(PI_DIST, "core/slash-commands.js"));
	registry = makeRegistry("en");
	for (const lang of ["zh-CN", "zh-TW", "de", "es", "fr", "ja", "ko", "pt-BR"]) {
		registry.registerBundle(JSON.parse(readFileSync(join(process.cwd(), "locales", `${lang}.json`), "utf8")));
	}
	await installCoreHacks(registry);
	const mod: any = await import("./bundled-interactive.ts");
	({ InteractiveMode, SessionSelectorComponent, TreeSelectorComponent } = mod);
	const chunks = join(PI_DIST, "bundle", "chunks");
	const themeFile = readdirSync(chunks).find((name) => name.endsWith(".js") &&
		readFileSync(join(chunks, name), "utf8").includes("function initTheme("));
	if (!themeFile) throw new Error("Pi bundled theme factory missing");
	const themeModule = await import(pathToFileURL(join(chunks, themeFile)).href);
	themeModule.initTheme("dark");
	getMarkdownTheme = themeModule.getMarkdownTheme;
});

afterAll(async () => {
	await uninstallCoreHacks();
});

describe("patchedShowError / patchedShowWarning 健壮性（Spacer 崩溃回归）", () => {
	it("已对 InteractiveMode.prototype.showError 打补丁", () => {
		expect(InteractiveMode?.prototype?.showError?.__pi_i18n_patched__).toBe(true);
	});

	it("原生 showError 抛 ReferenceError（Spacer 瞬态）时降级，不冒泡成 uncaughtException", () => {
		const fake = Object.create(InteractiveMode.prototype);
		fake.chatContainer = { addChild() { throw new ReferenceError("Spacer is not defined"); }, children: [] };
		fake.ui = { requestRender() {} };
		expect(() => fake.showError("boom")).not.toThrow();
		// 降级必须被 probe 记成 unsafe，否则 /lang probe 看不到（AGENTS.md 验证手段）
		const pt = getCoreProbeDebug().points.find((p: any) => p.id === "interactive.showError");
		expect(pt?.state).toBe("unsafe");
		expect(pt?.reason).toContain("Spacer");
	});

	it("原生 showWarning 抛错时降级，不冒泡", () => {
		const fake = Object.create(InteractiveMode.prototype);
		fake.chatContainer = { addChild() { throw new Error("theme not initialized"); }, children: [] };
		fake.ui = { requestRender() {} };
		expect(() => fake.showWarning("boom")).not.toThrow();
		const pt = getCoreProbeDebug().points.find((p: any) => p.id === "interactive.showWarning");
		expect(pt?.state).toBe("unsafe");
		expect(pt?.reason).toContain("theme");
	});

	it("chatContainer 缺失时也不抛（防御 undefined 访问被 catch 兜住）", () => {
		const fake = Object.create(InteractiveMode.prototype);
		fake.chatContainer = undefined;
		fake.ui = { requestRender() {} };
		expect(() => fake.showError("boom")).not.toThrow();
	});
});

describe("Pi 1.8.0 lazy text and selector payloads", () => {
	it.each([
		["zh-CN", "错误：", "警告：", "键盘快捷键"],
		["zh-TW", "錯誤：", "警告：", "鍵盤快捷鍵"],
		["de", "Fehler: ", "Warnung: ", "Tastenkürzel"],
		["en", "Error: ", "Warning: ", "Keyboard Shortcuts"],
	])("localizes %s ThemedText on render and rebuild, preserving its ANSI", (locale, error, warning, title) => {
		const mode = makeMode(locale);
		const message = "TypeError: x \x1b[4mfile\x1b[24m";
		for (const [method, expectedPrefix] of [["showWarning", warning], ["showError", error]]) {
			expect(() => mode[method!](message)).not.toThrow();
			const node = mode.chatContainer.children.at(-1);
			expect(node.constructor.name).toBe("ThemedText");
			expect(node.text).toBe("");
			// The upstream builder's ANSI and content after the prefix must be intact.
			const raw = node.build.__pi_i18n_original__.call(node);
			const expected = raw.replace(/(?:Error|Warning): /, expectedPrefix!);
			for (let i = 0; i < 2; i++) {
				node.render(120);
				expect(node.text).toBe(expected);
				expect(node.text).toContain(message);
				node.invalidate();
			}
		}

		mode.getEditorKeyDisplay = () => "Enter";
		mode.getAppKeyDisplay = () => "Esc";
		mode.getMarkdownThemeWithSettings = getMarkdownTheme;
		mode.runtimeHost = { session: { extensionRunner: { getShortcuts: () => new Map([
			["ctrl+x", { description: "Abort streaming or running bash command" }],
			["ctrl+y", { description: "raw Markdown\n**Other**\n| Key | Action |" }],
		]) } } };
		mode.keybindings = { getEffectiveConfig: () => ({}) };
		expect(() => mode.handleHotkeysCommand()).not.toThrow();
		const heading = mode.chatContainer.children.filter((node: any) => node.constructor.name === "ThemedText").at(-1);
		expect(heading.text).toBe("");
		const raw = heading.build.__pi_i18n_original__.call(heading);
		heading.render(120);
		expect(heading.text).toBe(raw.replace("Keyboard Shortcuts", title!));
		const markdown = mode.chatContainer.children.find((node: any) => node.constructor.name === "Markdown");
		expect(markdown.text).toContain("| `Ctrl+X` | Abort streaming or running bash command |");
		expect(markdown.text).toContain("| `Ctrl+Y` | raw Markdown\n**Other**\n| Key | Action | |");
		const pack = JSON.parse(readFileSync(join(process.cwd(), "src/core-hacks-locales", `${locale}.json`), "utf8")).exact;
		for (const key of ["**Navigation**", "**Editing**", "**Other**", "**Extensions**", "| Key | Action |"]) {
			expect.soft(markdown.text.split("\n")).toContain(pack[key] ?? key);
		}
	});

	it.each(["zh-CN", "zh-TW"])("preserves %s code, paths and log fragments", (locale) => {
		const api = makeRegistry(locale);
		for (const s of ["Allow", "UndoManager", "TypeError: x", "git commit -m 'submit fix'",
			"TrustStore", "ThemeLoader", "CostCenter", "LoadingSpinner", "/path/ApiUser: token", "/path/User: token",
			"/path/Error: token", "config/Theme.ts", "logs/Cost.csv",
			"git log · default-config", "feature enabled elsewhere", "user says cancel now"]) {
			expect(translateUiLineForTest(api, s), s).toBe(s);
		}
	});

	it.each(["Error: foo", "note: Error: bar", "Warning: foo", "note: Warning: bar", "note: User: bar"])(
		"preserves the ordinary text line %j in all supported locales", (source) => {
			for (const lang of ["zh-CN", "zh-TW", "de", "es", "fr", "ja", "ko", "pt-BR", "en"]) {
				expect(translateUiLineForTest(makeRegistry(lang), source), lang).toBe(source);
			}
		},
	);

	it.each(["Input", "Editor"])("keeps extension %s title and typed input intact while localizing hints", async (kind) => {
		const mode = makeMode("zh-CN");
		const title = "Error: custom extension input title";
		const pending = mode[`showExtension${kind}`](title, "Undo");
		const component = mode.extensionDialogs.at(-1).component;
		if (kind === "Editor") component.editor.setText("");
		for (const char of "Error: user typed") component.handleInput(char);
		const screen = stripAnsi(component.render(120).join("\n"));
		expect.soft(screen).toContain(title);
		expect.soft(screen).toContain("Error: user typed");
		expect(screen).toContain("提交");
		expect(screen).toContain("取消");
		component.onSubmitCallback(kind === "Input" ? component.input.getValue() : component.editor.getText());
		await expect(pending).resolves.toBe("Error: user typed");
	});

	it("localizes Pi editor headings while preserving editor text and the same heading from an extension", async () => {
		const mode = makeMode("zh-CN");
		const title = "Custom summarization instructions";
		const prefill = "Error: Theme Loading";
		const draw = (editor: any) => stripAnsi(editor.render(120).join("\n"));
		const noop = () => {};
		const selector = new TreeSelectorComponent([], "1", 40, async () => {
			const choice = await mode.showExtensionSelector("Summarize branch?", ["No summary", "Summarize with custom prompt"]);
			expect(choice).toBe("Summarize with custom prompt");
			await mode.showExtensionEditor(title, prefill);
			await mode.createExtensionUIContext().editor(title, prefill);
		}, noop, noop);
		mode.showSelector(() => ({ component: selector }));
		const nativeEditor = selector.treeList.onSelect("1");
		mode.extensionDialogs.at(-1).component.onSelectCallback("Summarize with custom prompt");
		await Promise.resolve();
		await Promise.resolve();
		const native = mode.extensionDialogs.at(-1).component;
		expect(draw(native)).toContain("自定义摘要指示");
		expect(draw(native)).toContain(prefill);
		native.onCancelCallback();
		await Promise.resolve();

		const extension = mode.extensionDialogs.at(-1).component;
		expect(draw(extension)).toContain(title);
		expect(draw(extension)).toContain(prefill);
		extension.onCancelCallback();
		await nativeEditor;

		mode.runtimeHost = { session: { settingsManager: mode.settingsManager } };
		mode.editorContainer = {
			children: [],
			addChild(child: any) { this.children.push(child); },
			clear() { this.children.length = 0; },
		};
		const bug = mode.handleBugCommand(prefill);
		const reportEditor = mode.editorContainer.children[0];
		expect(draw(reportEditor)).toContain("报告缺陷");
		expect(draw(reportEditor)).toContain("出了什么问题？（可选）");
		expect(draw(reportEditor)).toContain(prefill);
		reportEditor.onCancelCallback();
		await bug;
	});

	it.each([["info", ""], ["warning", "警告："], ["error", "错误："]])(
		"preserves the extension notification payload for %s", (kind, prefix) => {
			const mode = makeMode("zh-CN");
			const payload = "Error: custom extension payload";
			mode.showExtensionNotify(payload, kind);
			const child = mode.chatContainer.children.at(-1);
			expect(stripAnsi(child.render(120).join("\n")).trim()).toBe(prefix + payload);
		},
	);

	it("preserves extension confirmation text even when it matches native UI copy", async () => {
		const mode = makeMode("zh-CN");
		const title = "Import session";
		const message = "Error: No agent messages to copy yet.";
		const pending = mode.showExtensionConfirm(title, message);
		const selector = mode.extensionDialogs.at(-1).component;
		const screen = stripAnsi(selector.render(120).join("\n"));
		expect(screen).toContain(title);
		expect(screen).toContain(message);
		selector.onCancelCallback();
		await expect(pending).resolves.toBe(false);
	});

	it.each(["de", "es", "fr", "ja", "ko", "pt-BR", "zh-CN", "zh-TW"])(
		"renders %s import diagnostics without changing the error details", (locale) => {
			const mode = makeMode(locale);
			const registry = makeRegistry(locale);
			const pack = JSON.parse(readFileSync(join(process.cwd(), "src/core-hacks-locales", `${locale}.json`), "utf8")).exact;
			const message = "File not found: /fixture/Warnings and Session Info.jsonl";
			const expected = registry.t("pi.tui.import.failed", { message });
			expect(expected).not.toBe(`Failed to import session: ${message}`);
			expect(expected).toContain(message);
			mode.showError(`Failed to import session: ${message}`);
			const prefix = pack["Error:"];
			const separator = prefix.endsWith("：") ? "" : " ";
			const node = mode.chatContainer.children.at(-1);
			expect(stripAnsi(node.render(120).join("\n")).trim()).toBe(prefix + separator + expected);
		},
	);

	it.each([
		["zh-CN", "导航", "选择", "取消"],
		["zh-TW", "導覽", "選擇", "取消"],
	])("localizes only %s extension selector and confirm key hints", async (locale, navigate, select, cancel) => {
		const mode = makeMode(locale);
		for (const open of [
			() => mode.showExtensionSelector("Please select", ["navigate", "select"]),
			() => mode.showExtensionConfirm("Please select", "Use navigate or select"),
		]) {
			const pending = open();
			const dialog = mode.extensionDialogs.at(-1).component;
			const screen = stripAnsi(dialog.render(120).join("\n"));
			expect.soft(screen).toMatch(new RegExp(`↑↓ ${navigate}  enter ${select}  \\S+ ${cancel}`));
			expect(screen).toContain("Please select");
			if (screen.includes("Use ")) expect(screen).toContain("Use navigate or select");
			else expect(screen).toMatch(/→ navigate\s+select/);
			dialog.onCancelCallback();
			await pending;
		}
		expect(translateUiLineForTest(registry, "Please select an option")).toBe("Please select an option");
	});

	it.each(["de", "es", "fr", "ja", "ko", "pt-BR", "zh-CN", "zh-TW"])(
		"renders %s /import cancellation and success with the exact path", async (locale) => {
			const mode = makeMode(locale);
			const path = "/fixture/Session Info/Theme Loading.jsonl";
			const pack = JSON.parse(readFileSync(join(process.cwd(), "src/core-hacks-locales", `${locale}.json`), "utf8")).exact;
			const cancelled = pack["Import cancelled"];
			const success = registry.t("pi.tui.import.succeeded", { path });
			expect.soft(cancelled).toBeTruthy();
			expect.soft(success).toContain(path);
			expect.soft(success).not.toBe(`Session imported from: ${path}`);
			mode.clearStatusIndicator = () => {};
			const paths: string[] = [];
			mode.runtimeHost = { async importFromJsonl(value: string) { paths.push(value); return { cancelled: false }; } };
			for (const confirm of [false, true]) {
				const pending = mode.handleImportCommand(`/import "${path}"`);
				const dialog = mode.extensionDialogs.at(-1).component;
				if (confirm) dialog.handleInput("\r");
				else dialog.onCancelCallback();
				await pending;
				const node = mode.chatContainer.children.at(-1);
				expect.soft(stripAnsi(node.render(120).join("\n")).trim()).toBe(confirm ? success : cancelled);
			}
			expect(paths).toEqual([path]);
		},
	);

	it("allows German import chrome to expand and passes the original path on Yes", async () => {
		const mode = makeMode("de");
		const path = "/fixture/Session Info.jsonl";
		const imported: string[] = [];
		mode.clearStatusIndicator = () => {};
		mode.runtimeHost = { async importFromJsonl(input: string) { imported.push(input); return { cancelled: true }; } };
		const pending = mode.handleImportCommand(`/import "${path}"`);
		const selector = mode.extensionDialogs.at(-1).component;
		const screen = stripAnsi(selector.render(120).join("\n"));
		expect(screen).toContain("Sitzung importieren");
		expect(screen).toContain(`Aktuelle Sitzung durch ${path} ersetzen?`);
		expect(screen).toContain("Nein");

		const extension = mode.showExtensionConfirm("Import session", `Replace current session with ${path}?`);
		const extensionSelector = mode.extensionDialogs.at(-1).component;
		const extensionScreen = stripAnsi(extensionSelector.render(120).join("\n"));
		expect(extensionScreen).toContain("Import session");
		expect(extensionScreen).toContain(`Replace current session with ${path}?`);
		extensionSelector.onCancelCallback();
		await expect(extension).resolves.toBe(false);

		selector.handleInput("\r");
		await pending;
		expect(imported).toEqual([path]);
	});

	it.each(["zh-CN", "zh-TW"])("renders %s /name and /session on build and rebuild with user data intact", (locale) => {
		const mode = makeMode(locale);
		const pack = JSON.parse(readFileSync(join(process.cwd(), "src/core-hacks-locales", `${locale}.json`), "utf8")).exact;
		let name = "";
		const userName = "Error: User: Session Info";
		const stats = {
			sessionFile: "/fixture/Session Info/Warning: bar.jsonl", sessionId: "User: abc",
			totalMessages: 2, userMessages: 1, assistantMessages: 1, toolCalls: 0, toolResults: 0,
			tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0 }, cost: 0,
		};
		mode.runtimeHost = { session: {
			sessionManager: { getSessionName: () => name, getEntries: () => [] },
			setSessionName: (value: string) => { name = value; }, getSessionStats: () => stats,
		} };
		for (const [run, expected] of [
			[() => mode.handleNameCommand(`/name ${userName}`), [pack["Session name set:"] + userName]],
			[() => mode.handleNameCommand("/name"), [pack["Session name:"] + userName]],
			[() => mode.handleSessionCommand(), [pack["Session Info"], pack["Name:"] + " " + userName,
				pack["File:"] + " " + stats.sessionFile, pack["ID:"] + " " + stats.sessionId, pack["User:"] + " 1"]],
		] as const) {
			run();
			const node = mode.chatContainer.children.at(-1);
			expect(node.constructor.name).toBe("ThemedText");
			expect(node.text).toBe("");
			node.render(120);
			const first = node.text;
			expect(first).toMatch(/\x1b\[[0-9;]+m/);
			expect.soft(stripAnsi(first).split("\n")).toEqual(expect.arrayContaining(expected));
			node.invalidate();
			node.render(120);
			expect(node.text).toBe(first);
		}
	});

	it("localizes /session cache statistics and tool counts with real Pi formatting", () => {
		const mode = makeMode("zh-CN");
		const usage = (input: number, cacheRead: number) => ({
			input, cacheRead, cacheWrite: 0, output: 0,
			cost: { input: 0.03, cacheRead: 0, cacheWrite: 0, output: 0, total: 0.03 },
		});
		const entries = [usage(10, 2100), usage(2100, 10)].map((value, index) => ({
			type: "message", message: { role: "assistant", provider: "anthropic", model: "model", usage: value, timestamp: index },
		}));
		mode.runtimeHost = { session: {
			sessionManager: { getSessionName: () => "", getEntries: () => entries },
			getSessionStats: () => ({
				sessionId: "fixture", toolCalls: 4, toolResults: 3, cost: 0.06,
				tokens: { input: 2110, cacheRead: 2110, cacheWrite: 0, output: 0, total: 4220 },
			}),
			cacheWarmingStatus: { state: "refreshing", decision: {
				economicsAvailable: true, continuationProbability: 0.5, expectedSavings: 0.002, missCost: 0.02, warmCost: 0.01, action: "refresh",
			} },
		} };
		mode.handleSessionCommand();
		const node = mode.chatContainer.children.at(-1);
		node.render(120);
		expect(stripAnsi(node.text).split("\n")).toEqual(expect.arrayContaining([
			"工具： 4 次调用，3 条结果", "缓存预热", "模式： auto",
			expect.stringMatching(/^状态： /), "缓存未命中代价： $0.020", "刷新成本： $0.010",
			expect.stringMatching(/^缓存重计费： \$0\.03/),
		]));
	});

	it("uninstalls and reinstalls command and selector localization once in the same process", async () => {
		const render = (node: any) => stripAnsi(node.render(120).join("\n")).trim();
		const mode = makeMode("zh-CN");
		mode.runtimeHost = { session: {
			sessionManager: { getSessionName: () => "Demo", getEntries: () => [] },
			getSessionStats: () => ({
				sessionId: "fixture", toolCalls: 0, toolResults: 0,
				tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0 }, cost: 0,
			}),
		} };
		const nameMethod = InteractiveMode.prototype.handleNameCommand.__pi_i18n_original__;
		const sessionMethod = InteractiveMode.prototype.handleSessionCommand.__pi_i18n_original__;
		const noop = () => {};
		const expectPhase = async (enabled: boolean) => {
			mode.handleNameCommand("/name");
			const name = mode.chatContainer.children.at(-1);
			mode.handleSessionCommand();
			const session = mode.chatContainer.children.at(-1);
			expect.soft(render(name)).toBe(enabled ? "会话名称：Demo" : "Session name: Demo");
			expect.soft(render(session).split("\n")[0]?.trim()).toBe(enabled ? "会话信息" : "Session Info");

			const selector = new SessionSelectorComponent(async () => [], async () => [], noop, noop, noop, noop);
			mode.showSelector(() => ({ component: selector }));
			expect.soft(render(selector)).toContain(enabled ? "名称：全部" : "Name: All");

			const pending = mode.showExtensionSelector("Please select", ["select"]);
			const dialog = mode.extensionDialogs.at(-1).component;
			expect.soft(render(dialog)).toContain(enabled ? "enter 选择" : "enter select");
			for (const renderMethod of [selector.header.render, dialog.render]) {
				expect.soft(Boolean(renderMethod.__pi_i18n_patched__)).toBe(enabled);
				expect.soft(renderMethod.__pi_i18n_original__?.__pi_i18n_patched__).toBeUndefined();
			}
			dialog.onCancelCallback();
			await pending;
			return name;
		};
		const previous = await expectPhase(true);
		try {
			await uninstallCoreHacks();
			expect.soft(InteractiveMode.prototype.handleNameCommand).toBe(nameMethod);
			expect.soft(InteractiveMode.prototype.handleSessionCommand).toBe(sessionMethod);
			previous.invalidate();
			expect.soft(render(previous)).toBe("Session name: Demo");
			await expectPhase(false);
			resetCoreProbe();
		} finally {
			await installCoreHacks(registry);
		}
		const hooks = getCoreProbeDebug().points;
		for (const id of ["interactive.handleNameCommand", "interactive.handleSessionCommand", "semantic-bridge"]) {
			expect(hooks.find((point) => point.id === id)?.hooked).toBeGreaterThan(0);
		}
		await expectPhase(true);
		expect(InteractiveMode.prototype.handleNameCommand.__pi_i18n_original__).toBe(nameMethod);
		expect(InteractiveMode.prototype.handleSessionCommand.__pi_i18n_original__).toBe(sessionMethod);
	});

	it("keeps session names and first messages verbatim in /resume", () => {
		const mode = makeMode("zh-CN");
		const noop = () => {};
		const selector = new SessionSelectorComponent(async () => [], async () => [], noop, noop, noop, noop);
		mode.showSelector(() => ({ component: selector }));
		const meta = { modified: new Date(), messageCount: 3, cwd: "/fixture" };
		selector.sessionList.setSessions([
			{ ...meta, path: "/fixture/1.jsonl", name: "Error: foo", firstMessage: "unused" },
			{ ...meta, path: "/fixture/2.jsonl", firstMessage: "Warning: Theme Loading UndoManager" },
		], false);
		const screen = stripAnsi(selector.render(120).join("\n"));
		expect(screen).toContain("Error: foo");
		expect(screen).toContain("Warning: Theme Loading UndoManager");
		expect(screen).toContain("名称：全部");
		expect(screen).not.toContain("名称：All");
	});

	it("keeps /tree previews verbatim", () => {
		const mode = makeMode("zh-CN");
		const noop = () => {};
		const content = "Warning: Error: Theme Loading · default Undo";
		const tree = [{ entry: { type: "message", id: "1", message: {
			role: "user", content: [{ type: "text", text: content }],
		} }, children: [] }];
		const selector = new TreeSelectorComponent(tree, "1", 40, noop, noop, noop);
		mode.showSelector(() => ({ component: selector }));
		expect(stripAnsi(selector.render(120).join("\n"))).toContain(content);
	});

	it("keeps extension status, custom content and selector values verbatim", async () => {
		const mode = makeMode("zh-CN");
		const payload = "Error: foo";
		let status;
		mode.footerDataProvider = { setExtensionStatus(_key: string, value: string) { status = value; } };
		mode.setExtensionStatus("fixture", payload);
		expect(status).toBe(payload);

		const component = { render: () => [payload, "Undo", "Loading model"] };
		await mode.showExtensionCustom((_t: any, _theme: any, _kb: any, close: any) => {
			setTimeout(close, 0);
			return component;
		});
		expect(component.render()).toEqual([payload, "Undo", "Loading model"]);

		const pending = mode.showExtensionSelector(payload, ["Warning: foo", "Undo"]);
		const selector = mode.extensionDialogs.at(-1).component;
		const screen = stripAnsi(selector.render(120).join("\n"));
		expect(screen).toContain(payload);
		expect(screen).toContain("Warning: foo");
		expect(screen).toContain("Undo");
		selector.onSelectCallback("Warning: foo");
		await expect(pending).resolves.toBe("Warning: foo");
	});

	it("ships both independent shortcut rows in all eight translated exact packs", () => {
		for (const locale of ["de", "es", "fr", "ja", "ko", "pt-BR", "zh-CN", "zh-TW"]) {
			const pack = JSON.parse(readFileSync(join(process.cwd(), "src/core-hacks-locales", `${locale}.json`), "utf8"));
			for (const row of ["Cancel autocomplete", "Abort streaming or running bash command"]) {
				expect(pack.exact[row], locale).toEqual(expect.any(String));
				expect(pack.exact[row], locale).not.toBe(row);
			}
		}
	});
});
