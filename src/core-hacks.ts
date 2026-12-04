import { AsyncLocalStorage } from "node:async_hooks";
import type { I18nApi } from "./types";
import { CombinedAutocompleteProvider, Loader, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { appendFileSync, existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { getProbeSnapshot, probeHit, probeHook, resetProbe, setProbeEnabled } from "./probe";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveRuntimeCommandDescription } from "./ui-localize/localize";
import { getActiveUiCache } from "./ui-localize/cache";
import { formatCacheMissNotice, parseCacheMissNotice, stripAnsi } from "./cache-miss-notice";

const g = globalThis as any;
const STATE_KEY = "__pi_i18n_core_hacks__";
const I18N_PTR_KEY = "__pi_i18n_current_api__";

// Tracks whether built-in slash command descriptions were localized by patching core (primary)
// or by patching autocomplete UI output (fallback).
type SlashDescMode = "primary" | "fallback" | "none";
const SLASH_DESC_MODE_KEY = "__pi_i18n_slash_desc_mode__";
const SLASH_DESC_REASON_KEY = "__pi_i18n_slash_desc_reason__";

// NOTE: This module intentionally uses monkeypatching against pi-core internals.
// It is best-effort, version-fragile, and guarded by try/catch.
// Goals:
// - improve zh-TW coverage without pi-core changes
// - never touch model output (only core status/error/warn messages)
// - fail closed (do nothing if internals moved)

type HackState = {
	installed: boolean;
	selectorRestores?: Set<() => void>;
	original?: {
		showStatus?: any;
		showWarning?: any;
		showError?: any;
		showSelector?: any;
		// Original built-in slash command descriptions (by name)
		slashDescs?: Record<string, string | undefined>;
		// Object whose `fg` method was patched by patchThemeFg (instance/prototype)
		themeFgTarget?: any;
	};
};

function getState(): HackState {
	if (!g[STATE_KEY]) g[STATE_KEY] = { installed: false } as HackState;
	return g[STATE_KEY] as HackState;
}

function setCurrentI18n(api: I18nApi): void {
	g[I18N_PTR_KEY] = api;
}

function getCurrentI18n(): I18nApi | null {
	return (g[I18N_PTR_KEY] as I18nApi | undefined) ?? null;
}

function setSlashDescMode(mode: SlashDescMode, reason?: string): void {
	g[SLASH_DESC_MODE_KEY] = mode;
	g[SLASH_DESC_REASON_KEY] = reason;
}

export function getSlashDescMode(): { mode: SlashDescMode; reason?: string } {
	return {
		mode: (g[SLASH_DESC_MODE_KEY] as SlashDescMode | undefined) ?? "none",
		reason: (g[SLASH_DESC_REASON_KEY] as string | undefined) ?? undefined,
	};
}

export function shouldWarnCoreMisalignment(i18n: I18nApi): boolean {
	// Warn when we *wanted* localization (non-English locale selected) but had to fall back.
	const l = String(i18n.getLocale() || "").toLowerCase();
	const lang = (l.split("-")[0] ?? l).trim();
	if (!lang || lang === "en") return false;
	return getSlashDescMode().mode === "fallback";
}

export function setCoreProbeEnabled(enabled: boolean): void {
	setProbeEnabled(enabled);
}

export function resetCoreProbe(): void {
	resetProbe();
}

export function getCoreProbeDebug(): { enabled: boolean; summary: any; points: any[] } {
	return getProbeSnapshot();
}

type CoreDistResolution = {
	distDir: string | null;
	reason?: string;
};

const CORE_DIST_KEY = "__pi_i18n_core_dist_dir__";
const CORE_DIST_REASON_KEY = "__pi_i18n_core_dist_reason__";

let _coreDist: CoreDistResolution | null = null;

function setCoreDist(distDir: string | null, reason?: string): void {
	g[CORE_DIST_KEY] = distDir;
	g[CORE_DIST_REASON_KEY] = reason;
	_coreDist = { distDir, reason };
}

export function getCoreDistDebug(): CoreDistResolution {
	return {
		distDir: (g[CORE_DIST_KEY] as string | null | undefined) ?? _coreDist?.distDir ?? null,
		reason: (g[CORE_DIST_REASON_KEY] as string | undefined) ?? _coreDist?.reason,
	};
}

function findPiCodingAgentDistDir(): string | null {
	if (_coreDist) return _coreDist.distDir;

	const looksLikeDist = (distDir: string) => existsSync(join(distDir, "core", "slash-commands.js"));

	const probeFromFile = (filePath: string): string | null => {
		try {
			if (!filePath) return null;
			// argv often contains symlinks (e.g. /usr/bin/pi -> .../dist/cli.js). Resolve so we can find dist.
			let fp = filePath;
			try {
				fp = realpathSync(filePath);
			} catch {
				// ignore
			}
			const d = dirname(fp);
			for (let up = 0; up <= 6; up++) {
				const root = resolve(d, ...Array(up).fill(".."));
				const distDir = join(root, "dist");
				if (looksLikeDist(distDir)) return distDir;
				if (looksLikeDist(root)) return root;
			}
		} catch {
			// ignore
		}
		return null;
	};

	// 1) argv anchors
	for (const a of process.argv ?? []) {
		if (typeof a !== "string") continue;
		const hit = probeFromFile(a);
		if (hit) {
			setCoreDist(hit);
			return hit;
		}
	}

	// 2) Global npm install location (Windows)
	try {
		const appData = process.env.APPDATA;
		if (appData) {
			const distDir = join(appData, "npm", "node_modules", "@earendil-works", "pi-coding-agent", "dist");
			if (looksLikeDist(distDir)) {
				setCoreDist(distDir);
				return distDir;
			}
		}
	} catch {
		// ignore
	}

	// 3) Common fallback based on homedir
	try {
		const distDir = join(homedir(), "AppData", "Roaming", "npm", "node_modules", "@earendil-works", "pi-coding-agent", "dist");
		if (looksLikeDist(distDir)) {
			setCoreDist(distDir);
			return distDir;
		}
	} catch {
		// ignore
	}

	// 4) Global npm install location (Linux/macOS)
	try {
		const candidates: string[] = [];
		// Debian/Ubuntu global npm prefix (common in containers/WSL when installed via apt/npm as root)
		candidates.push(join("/usr", "lib", "node_modules", "@earendil-works", "pi-coding-agent", "dist"));
		candidates.push(join("/usr", "local", "lib", "node_modules", "@earendil-works", "pi-coding-agent", "dist"));
		// npm --prefix ~/.local
		candidates.push(join(homedir(), ".local", "lib", "node_modules", "@earendil-works", "pi-coding-agent", "dist"));
		for (const distDir of candidates) {
			if (looksLikeDist(distDir)) {
				setCoreDist(distDir);
				return distDir;
			}
		}
	} catch {
		// ignore
	}

	setCoreDist(null, "pi-coding-agent dist dir not found");
	return null;
}


/**
 * Pi 1.1.0+ ships a bundled entry (`dist/bundle/cli.js`): the classes that
 * interactive TUI patching needs live inside `dist/bundle/chunks/*.js`, and the
 * loose files under `dist/modes/...` are dead copies that never run. Resolving
 * modules through the old dist-relative paths therefore patches objects the
 * running session never uses. This loader discovers the runtime chunk once and
 * resolves named exports from it.
 */
const RUNTIME_CHUNK_MARKERS: Record<string, string> = {
	"modes/interactive/interactive-mode.js": "InteractiveMode",
	"modes/interactive/components/login-dialog.js": "LoginDialogComponent",
	"modes/interactive/components/settings-selector.js": "SettingsSelectorComponent",
	"modes/interactive/theme/theme.js": "theme",
};

let runtimeChunkPromise: Promise<any | undefined> | undefined;

function loadPiRuntimeChunk(distDir: string): Promise<any | undefined> {
	if (!runtimeChunkPromise) {
		runtimeChunkPromise = (async () => {
			const chunksDir = join(distDir, "bundle", "chunks");
			if (!existsSync(chunksDir)) return undefined;
			// The bundle keeps class names (`InteractiveMode=class`), so the marker
			// is stable even if the hashed chunk file name changes per release.
			for (const file of readdirSync(chunksDir).sort()) {
				if (!file.endsWith(".js")) continue;
				const abs = join(chunksDir, file);
				try {
					if (!readFileSync(abs, "utf8").includes("InteractiveMode=class")) continue;
					return await import(pathToFileURL(abs).href);
				} catch {
					// Try the next candidate chunk.
				}
			}
			return undefined;
		})().catch(() => undefined);
	}
	return runtimeChunkPromise;
}

// ---------------------------------------------------------------------------
// theme.fg resolution
//
// `theme` is exported from its own bundle chunk (Pi 1.6/1.7), not the chunk
// that holds InteractiveMode. Locate it by its named export and verify the
// interactive chunk imports `theme` from that same file before patching —
// otherwise we would patch a dead copy that the running TUI never reads.
// In dist layout Node's ESM module cache gives us the running instance for
// the same resolved file URL.
// ---------------------------------------------------------------------------
const THEME_EXPORT_PATH = "modes/interactive/theme/theme.js";
const THEME_GLOBAL_SYMBOLS = [
	"@earendil-works/pi-coding-agent:theme",
	"@mariozechner/pi-coding-agent:theme",
] as const;

function isThemeLike(value: any): boolean {
	try {
		return !!value && ["fg", "bg", "bold", "italic"].every((name) => typeof value[name] === "function");
	} catch {
		return false; // uninitialized `theme` Proxy throws on property access
	}
}

function getBackingThemeInstance(): any {
	for (const symbol of THEME_GLOBAL_SYMBOLS) {
		try {
			const instance = (globalThis as any)[Symbol.for(symbol)];
			if (isThemeLike(instance)) return instance;
		} catch {
			// ignore
		}
	}
	return null;
}

type ThemeRuntime = { theme: any; ThemeClass: any; file?: string };

let themeRuntimePromise: Promise<ThemeRuntime | undefined> | undefined;

async function loadThemeRuntime(distDir: string): Promise<ThemeRuntime | undefined> {
	if (!themeRuntimePromise) {
		themeRuntimePromise = (async () => {
			const chunksDir = join(distDir, "bundle", "chunks");
			if (!existsSync(chunksDir)) return undefined; // pre-bundle Pi: dist path is live
			const exportName = RUNTIME_CHUNK_MARKERS[THEME_EXPORT_PATH] ?? "theme";
			for (const file of readdirSync(chunksDir).sort()) {
				if (!file.endsWith(".js")) continue;
				const abs = join(chunksDir, file);
				try {
					const text = readFileSync(abs, "utf8");
					const exports = /export\s*\{([^}]*)\}\s*;?\s*$/.exec(text)?.[1];
					if (!exports?.split(",").some((name) => name.trim() === exportName)) continue;
					const mod = await import(pathToFileURL(abs).href);
					const ThemeClass = mod?.Theme;
					if (!ThemeClass?.prototype?.fg && !isThemeLike(mod?.[exportName])) continue;
					return { theme: mod?.[exportName], ThemeClass, file };
				} catch {
					// Try the next candidate chunk.
				}
			}
			return undefined;
		})().catch(() => undefined);
	}
	return themeRuntimePromise;
}

function interactiveChunkImportsThemeFile(distDir: string, file: string): boolean {
	try {
		const chunksDir = join(distDir, "bundle", "chunks");
		const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const pattern = new RegExp(`import\\{[^}]*\\btheme\\b[^}]*\\}from"\\.\\/${escaped}"`);
		for (const name of readdirSync(chunksDir)) {
			if (!name.endsWith(".js")) continue;
			const text = readFileSync(join(chunksDir, name), "utf8");
			if (text.includes("InteractiveMode=class") && pattern.test(text)) return true;
		}
	} catch {
		// ignore
	}
	return false;
}

async function resolveRuntimeTheme(): Promise<ThemeRuntime | undefined> {
	const distDir = findPiCodingAgentDistDir();
	if (!distDir) return undefined;
	const chunksDir = join(distDir, "bundle", "chunks");
	if (existsSync(chunksDir)) {
		const found = await loadThemeRuntime(distDir);
		if (!found || !found.file || !interactiveChunkImportsThemeFile(distDir, found.file)) {
			probeHook("theme.fg", "unsafe", "mismatch: runtime theme chunk not verified");
			return undefined;
		}
		return found;
	}
	const mod = await importFromPiCodingAgentDist(THEME_EXPORT_PATH);
	return { theme: mod?.theme, ThemeClass: mod?.Theme };
}

/**
 * Classes the bundle exposes from the same chunk as InteractiveMode. Their
 * render() output is the last untranslated layer for prompts the core opens
 * itself (e.g. /bug's report editor), so we patch them the same way as the
 * selector components.
 */
const EXTENSION_COMPONENT_CLASSES = [
	"ExtensionEditorComponent",
	"ExtensionSelectorComponent",
	"ExtensionInputComponent",
] as const;

async function getRuntimeExtensionComponentClasses(): Promise<any[]> {
	const distDir = findPiCodingAgentDistDir();
	if (!distDir) return [];
	const chunk = await loadPiRuntimeChunk(distDir);
	if (!chunk) return [];
	const out: any[] = [];
	for (const name of EXTENSION_COMPONENT_CLASSES) {
		const cls = chunk[name];
		if (cls?.prototype) out.push(cls);
	}
	return out;
}

/**
 * Resolve a module from the *running* Pi build. Returns `{ runtime: true, mod }`
 * with a wrapper module when the bundle chunk provides the named export, or
 * `{ runtime: false }` when the target has no bundle export (callers decide
 * whether the legacy dist path is meaningful or should degrade gracefully).
 */
async function importFromPiRuntime(relPathFromDist: string): Promise<{ runtime: boolean; mod: any } | undefined> {
	const distDir = findPiCodingAgentDistDir();
	if (!distDir) return undefined;
	const chunksDir = join(distDir, "bundle", "chunks");
	if (!existsSync(chunksDir)) return undefined; // pre-bundle Pi (≤0.85-ish): legacy path is live
	const exportName = RUNTIME_CHUNK_MARKERS[relPathFromDist];
	if (!exportName) return { runtime: true, mod: undefined }; // bundle layout but no named export (e.g. slash-commands)
	const chunk = await loadPiRuntimeChunk(distDir);
	const value = chunk?.[exportName];
	if (!value) return { runtime: true, mod: undefined };
	return { runtime: true, mod: { [exportName]: value } };
}

async function importFromPiCodingAgentDist(relPathFromDist: string): Promise<any> {
	const distDir = findPiCodingAgentDistDir();
	if (!distDir) throw new Error(getCoreDistDebug().reason ?? "pi-coding-agent dist dir not found");
	const abs = join(distDir, relPathFromDist);
	if (!existsSync(abs)) throw new Error(`core file not found: ${abs}`);
	return await import(pathToFileURL(abs).href);
}
function patchMethod(proto: any, name: string, make: (orig: any) => any, probeId?: string): void {
	const cur = proto?.[name];
	if (typeof cur !== "function") {
		if (probeId) probeHook(probeId, "notFound", `${name} missing`);
		return;
	}
	if ((cur as any).__pi_i18n_patched__) {
		if (probeId) probeHook(probeId, "matched", "already patched");
		return;
	}
	const patched = make(cur);
	(patched as any).__pi_i18n_patched__ = true;
	(patched as any).__pi_i18n_original__ = cur;
	proto[name] = patched;
	if (probeId) probeHook(probeId, "matched");
}

function isZhTw(locale: string): boolean {
	const l = String(locale || "").toLowerCase();
	return l === "zh-tw" || l.startsWith("zh-tw-") || l.startsWith("zh-hant");
}

function isZhCn(locale: string): boolean {
	const l = String(locale || "").toLowerCase();
	return l === "zh-cn" || l.startsWith("zh-cn-") || l.startsWith("zh-hans");
}

/**
 * 非 en（包括 en-US/en-GB 等变体）的任意本地化 locale。
 * pi-di18n：slash 描述本地化应对所有非 en locale 生效，
 * 不再像 pi-i18n 那样写死只对 zh-TW 启用。
 */
function isLocalizedLocale(locale: string): boolean {
	const l = String(locale || "").toLowerCase().trim();
	if (!l) return false;
	const lang = (l.split("-")[0] ?? l).trim();
	return lang !== "en";
}

// ---------------------------------------------------------------------------
// theme.fg: translate key names at the source
//
// keyHint() feeds `theme.fg("dim", keyText(id))`, so translating that single
// argument removes an entire class of key-binding text mismatches: renamed
// bindings and user remaps produce different ids, but each segment still
// resolves through `key.<segment>`. Mixed sentences stay untouched and are
// left to the existing exact/substring pass.
// ---------------------------------------------------------------------------
const KEY_NAME_SEGMENT_RE = /^(?:[a-z0-9]+|alt|option|ctrl|shift|super|escape|esc|enter|tab|up|down|left|right|home|end|pageup|pagedown|delete|backspace|insert|f(?:[1-9]|1[0-2]))$/;
const THEME_FG_PROBE_TEXT = "tab";

// Only key hints carry key names through `color === "dim"` (keyHint/rawKeyHint
// in keybinding-hints.js). toolOutput / muted / thinkingText are dynamic
// content paths (tool and bash output lines, visible thinking text) that may
// legitimately equal a bare key name; translating those would touch model
// output, which is forbidden. Narrow the patch to dim accordingly.
// Residual risk: `theme.fg("dim", entry.name)` in title rendering may translate
// a title that happens to be a bare key name. Accepted as low-risk display-only.
const THEME_FG_KEYNAME_COLOR = "dim";

function localizeKeyName(text: string, api: I18nApi): string {
	const parts = text.split(/([+/])/);
	// A valid key name alternates segment/separator and starts/ends with a segment.
	if (parts.length % 2 === 0) return text;
	for (let i = 0; i < parts.length; i += 2) {
		if (!KEY_NAME_SEGMENT_RE.test(parts[i]!)) return text;
	}
	let changed = false;
	const translated = parts.map((part, index) => {
		if (index % 2 === 1) return part;
		const key = `pi.key.${part}`;
		const value = api.t(key);
		// t() returns the full key itself when the bundle has no translation.
		// A translation identical to the source (en baseline, or a locale that
		// deliberately maps a key to itself) also counts as untranslated, so a
		// future `tab -> Tab` entry cannot cause unexpected rewrites elsewhere.
		if (typeof value !== "string" || !value || value === key || value === `key.${part}` || value === part) return part;
		changed = true;
		return value;
	});
	return changed ? translated.join("") : text;
}

/**
 * Resolve the object that actually serves `theme.fg`.
 *
 * Pi exports `theme` as a Proxy with a `get`-only trap: writing `theme.fg`
 * only touches the proxy target and is invisible to callers, while every read
 * goes through `globalThis[THEME_KEY]`. So patch the backing instance when it
 * exists, otherwise the Theme prototype (survives init/theme switches), and
 * only fall back to patching the object itself for plain test doubles.
 */
function patchThemeFgTarget(themeObj: any, ThemeClass?: any): any {
	const instance = getBackingThemeInstance();
	if (instance) {
		return Object.prototype.hasOwnProperty.call(instance, "fg") ? instance : Object.getPrototypeOf(instance);
	}
	if (ThemeClass?.prototype?.fg) return ThemeClass.prototype;
	return themeObj;
}

function patchThemeFgOn(themeObj: any, ThemeClass?: any): boolean {
	let before: any;
	try {
		before = themeObj?.fg("dim", THEME_FG_PROBE_TEXT);
	} catch {
		before = undefined; // theme not initialized yet; provenance check still applies
	}
	if (!isThemeLike(themeObj) && !ThemeClass?.prototype?.fg) {
		probeHook("theme.fg", "unsafe", "mismatch: theme object has no patchable fg");
		return false;
	}

	const target = patchThemeFgTarget(themeObj, ThemeClass);
	patchMethod(
		target,
		"fg",
		(orig) =>
			function patchedThemeFg(this: any, color: any, text: any) {
				let next = text;
				const api = getCurrentI18n();
				if (
					color === THEME_FG_KEYNAME_COLOR &&
					typeof text === "string" &&
					api &&
					isLocalizedLocale(api.getLocale())
				) {
					try {
						next = localizeKeyName(text, api);
					} catch (e) {
						probeHook("theme.fg", "unsafe", String(e));
					}
				}
				if (next !== text) probeHit("theme.fg", true);
				return orig.call(this, color, next);
			},
		"theme.fg",
	);

	// Identity check: the object the UI reads (`theme.fg`) must expose our patch.
	// A dead dist copy in a bundle installation fails here; fail soft by undoing.
	let current: any;
	try {
		current = themeObj?.fg;
	} catch {
		current = undefined; // uninitialized proxy: rely on chunk/URL provenance
	}
	let after: any;
	try {
		after = themeObj?.fg("dim", THEME_FG_PROBE_TEXT);
	} catch {
		after = undefined;
	}
	if (before !== undefined && typeof after !== typeof before) current = undefined;
	if (current !== undefined && !(current as any).__pi_i18n_patched__) {
		const patched = target?.fg;
		if (typeof patched === "function" && (patched as any).__pi_i18n_original__) {
			target.fg = (patched as any).__pi_i18n_original__;
		}
		probeHook("theme.fg", "unsafe", "mismatch: patched fg is not the theme.fg the UI reads");
		return false;
	}

	const state = getState();
	state.original = { ...(state.original ?? {}), themeFgTarget: target };
	probeHook("theme.fg", "matched");
	return true;
}

async function patchThemeFg(): Promise<boolean> {
	const runtime = await resolveRuntimeTheme();
	if (!runtime?.theme) {
		probeHook("theme.fg", "notFound", "runtime theme not resolved");
		return false;
	}
	return patchThemeFgOn(runtime.theme, runtime.ThemeClass);
}

// Unit-test seam: patch a supplied theme-like object with a fixed API pointer.
export function patchThemeFgForTest(themeObj: any, i18n: I18nApi): boolean {
	setCurrentI18n(i18n);
	return patchThemeFgOn(themeObj);
}

type CoreHackLocalePackV1 = {
	version: 1;
	locale: string;
	exact: Record<string, string>;
};

const CORE_HACK_PACK_CACHE_KEY = "__pi_i18n_core_hack_packs__";
const CORE_HACK_PACK_LOADED_KEY = "__pi_i18n_core_hack_packs_loaded__";

function canonicalizeLocaleTag(input: string): string {
	const raw = String(input ?? "").trim().replace(/_/g, "-");
	const base = raw.split(".")[0] ?? raw; // handle zh_TW.UTF-8
	const parts = base.split("-").filter(Boolean);
	if (parts.length === 0) return "en";
	const out: string[] = [];
	out.push((parts[0] ?? "en").toLowerCase());
	for (const p of parts.slice(1)) {
		if (p.length === 2) out.push(p.toUpperCase());
		else if (p.length === 4) out.push(p[0]!.toUpperCase() + p.slice(1).toLowerCase()); // Latn
		else out.push(p.toLowerCase());
	}
	return out.join("-");
}

function getCoreHackPackCache(): Record<string, CoreHackLocalePackV1> {
	if (!g[CORE_HACK_PACK_CACHE_KEY]) g[CORE_HACK_PACK_CACHE_KEY] = {} as Record<string, CoreHackLocalePackV1>;
	return g[CORE_HACK_PACK_CACHE_KEY] as Record<string, CoreHackLocalePackV1>;
}

function loadCoreHackPacksOnce(): void {
	if (g[CORE_HACK_PACK_LOADED_KEY]) return;
	g[CORE_HACK_PACK_LOADED_KEY] = true;
	try {
		const baseDir = dirname(fileURLToPath(import.meta.url));
		const packDir = join(baseDir, "core-hacks-locales");
		if (!existsSync(packDir)) return;
		const files = readdirSync(packDir).filter((f) => f.toLowerCase().endsWith(".json") && f !== "semantic-bridge.json").sort();
		const cache = getCoreHackPackCache();
		for (const f of files) {
			try {
				const raw = readFileSync(join(packDir, f), "utf-8");
				const obj = JSON.parse(raw) as Partial<CoreHackLocalePackV1>;
				if (obj.version !== 1) continue;
				if (!obj.locale || typeof obj.locale !== "string") continue;
				if (!obj.exact || typeof obj.exact !== "object") continue;
				const key = canonicalizeLocaleTag(obj.locale);
				cache[key] = { version: 1, locale: key, exact: obj.exact as Record<string, string> };
			} catch {
				// ignore invalid pack
			}
		}
	} catch {
		// ignore
	}
}

function getCoreHackPack(locale: string): CoreHackLocalePackV1 | null {
	loadCoreHackPacksOnce();
	const l = canonicalizeLocaleTag(locale);
	const cache = getCoreHackPackCache();
	return cache[l] ?? cache[l.split("-")[0] ?? ""] ?? null;
}

type SemanticBridgeTemplateV1 = {
	key: string;
	pattern: string;
	params: Record<string, string>;
};

type SemanticBridgeV1 = {
	version: 1;
	templates: SemanticBridgeTemplateV1[];
};

type CompiledSemanticTemplate = {
	key: string;
	patternLength: number;
	regex: RegExp;
	placeholders: string[];
	params: Record<string, string>;
};

const SEMANTIC_BRIDGE_PLACEHOLDER_RE = /\{([a-zA-Z0-9_]+)\}/g;
const SEMANTIC_PARAM_KEY = "KEY";
const SEMANTIC_KEY_SEGMENT_SOURCE = "[A-Za-z0-9]+";
const SEMANTIC_KEY_SEGMENT_RE = new RegExp(`^${SEMANTIC_KEY_SEGMENT_SOURCE}$`);
const SEMANTIC_KEY_CAPTURE_SOURCE = `${SEMANTIC_KEY_SEGMENT_SOURCE}(?:[+/]${SEMANTIC_KEY_SEGMENT_SOURCE})*`;

let compiledSemanticBridge: CompiledSemanticTemplate[] | undefined;
let semanticBridgeCompileCount = 0;

function escapeRegexLiteral(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileSemanticTemplate(template: SemanticBridgeTemplateV1): CompiledSemanticTemplate | null {
	if (!template || typeof template.key !== "string" || !template.key.startsWith("pi.")) return null;
	if (typeof template.pattern !== "string" || !template.pattern) return null;
	if (!template.params || typeof template.params !== "object" || Array.isArray(template.params)) return null;

	const placeholders: string[] = [];
	const seen = new Set<string>();
	let source = "^";
	let lastIndex = 0;
	for (const match of template.pattern.matchAll(SEMANTIC_BRIDGE_PLACEHOLDER_RE)) {
		const name = match[1]!;
		const target = template.params[name];
		if (seen.has(name) || typeof target !== "string" || !/^[a-zA-Z0-9_]+$/.test(target)) return null;
		seen.add(name);
		placeholders.push(name);
		const index = match.index ?? 0;
		source += escapeRegexLiteral(template.pattern.slice(lastIndex, index));
		const captureSource = target === SEMANTIC_PARAM_KEY ? SEMANTIC_KEY_CAPTURE_SOURCE : ".+";
		source += `(?<${name}>${captureSource})`;
		lastIndex = index + match[0].length;
	}
	source += `${escapeRegexLiteral(template.pattern.slice(lastIndex))}$`;

	try {
		return { key: template.key, patternLength: template.pattern.length, regex: new RegExp(source), placeholders, params: { ...template.params } };
	} catch {
		return null;
	}
}

function getSemanticBridgeTemplates(): CompiledSemanticTemplate[] {
	if (compiledSemanticBridge) return compiledSemanticBridge;
	semanticBridgeCompileCount++;
	const compiled: CompiledSemanticTemplate[] = [];
	try {
		const baseDir = dirname(fileURLToPath(import.meta.url));
		const raw = readFileSync(join(baseDir, "core-hacks-locales", "semantic-bridge.json"), "utf-8");
		const bridge = JSON.parse(raw) as Partial<SemanticBridgeV1>;
		if (bridge.version === 1 && Array.isArray(bridge.templates)) {
			for (const template of bridge.templates) {
				const result = compileSemanticTemplate(template);
				if (result) compiled.push(result);
			}
		}
	} catch {
		// Missing or invalid bridge data disables only this optional layer.
	}
	compiled.sort((a, b) => b.patternLength - a.patternLength);
	compiledSemanticBridge = compiled;
	return compiledSemanticBridge;
}

/** Test seam: proves the imported template table is compiled once, not per line. */
export function getSemanticBridgeCompileDebugForTest(): { templates: number; compiled: number; compileCount: number } {
	const templates = getSemanticBridgeTemplates();
	return { templates: templates.length, compiled: templates.length, compileCount: semanticBridgeCompileCount };
}

function localizeSemanticKeyName(text: string, i18n: I18nApi): string {
	const parts = text.split(/([+/])/);
	if (parts.length % 2 === 0) return text;
	for (let i = 0; i < parts.length; i += 2) {
		if (!SEMANTIC_KEY_SEGMENT_RE.test(parts[i]!)) return text;
	}
	let changed = false;
	const translated = parts.map((part, index) => {
		if (index % 2 === 1) return part;
		const segment = part.toLowerCase();
		const key = `pi.key.${segment}`;
		const value = i18n.t(key);
		if (typeof value !== "string" || !value || value === key || value === `key.${segment}` || value === segment || value === part) return part;
		changed = true;
		return value;
	});
	return changed ? translated.join("") : text;
}

function translateSemanticBridge(i18n: I18nApi, msg: string): string | null {
	if (typeof i18n?.t !== "function") return null;
	const raw = String(msg ?? "");
	const prefix = raw.match(/^(?:\x1b\[[0-9;]*[a-zA-Z])+/)?.[0] ?? "";
	const suffix = raw.match(/(?:\x1b\[[0-9;]*[a-zA-Z])+$/)?.[0] ?? "";
	const body = raw.slice(prefix.length, suffix.length ? raw.length - suffix.length : raw.length);
	// P0 supports one ANSI wrapper around the whole line. If styling also occurs
	// inside the text (for example keyHint colors the key separately), keep the
	// old exact fallback instead of flattening and rebuilding nested spans.
	if (stripAnsiForMatch(body) !== body) return null;
	// Upstream renders several hint lines with leading padding (e.g. session-selector
	// emits `  No sessions in current folder. ...`). Match on the trimmed body and
	// restore the padding afterwards, otherwise the `^...$` anchor misses them.
	const source = stripAnsiForMatch(raw);
	const leadingWs = source.match(/^\s+/)?.[0] ?? "";
	const trailingWs = source.match(/\s+$/)?.[0] ?? "";
	const core = source.slice(leadingWs.length, source.length - trailingWs.length);
	for (const template of getSemanticBridgeTemplates()) {
		const match = template.regex.exec(core);
		if (!match) continue;
		const params: Record<string, string | number> = {};
		for (const placeholder of template.placeholders) {
			const captured = match.groups?.[placeholder];
			if (captured === undefined) continue;
			const target = template.params[placeholder]!;
			if (target === SEMANTIC_PARAM_KEY) params[placeholder] = localizeSemanticKeyName(captured, i18n);
			else params[target] = captured;
		}
		try {
			const translated = i18n.t(template.key, params);
			const separator = template.key.indexOf(".");
			const namespace = separator > 0 ? template.key.slice(0, separator) : "";
			const key = separator > 0 ? template.key.slice(separator + 1) : template.key;
			const missingKey = `${namespace}.${key}`;
			// An en fallback reconstructs the stripped source verbatim. Treat that
			// like a miss so maintained locales keep their existing exact-pack
			// coverage and ANSI-wrapped English lines retain their styling.
			// NOTE: this identity relies on `key.*` in the en baseline mapping each
			// segment to itself ("escape" → "escape"). If en ever maps a key name to
			// a different display form, en lines would be re-emitted with ANSI stripped
			// here; `keeps the en baseline verbatim` in semantic-bridge.test.ts guards it.
			if (typeof translated !== "string" || translated === missingKey || translated === core) return null;
			const rendered = `${prefix}${leadingWs}${translated}${trailingWs}${suffix}`;
			probeHit("semantic-bridge", true);
			return rendered;
		} catch (e) {
			probeHook("semantic-bridge", "unsafe", String(e));
			return null;
		}
	}
	return null;
}


const ZH_TW_PARITY_SAMPLES: string[] = [
	"Forked to new session",
	"Resumed session",
	"Resume cancelled",
	"Nothing to compact (no messages yet)",
	"Compaction cancelled",
	"Auto-compaction cancelled",
	"No entries in session",
	"No queued messages to restore",
	"Current model does not support thinking",
	"No models available",
	"Model unavailable",
	"Sign in with OpenRouter",
	"Sign in with Kimi Code",
	"Sign in with an API key",
	"Complete sign-in in your browser, or paste the authorization code / redirect URL here:",
	"Queued message for after compaction",
	"Reloaded keybindings, extensions, skills, prompts, themes",
	"Wait for the current response to finish before reloading.",
	"Wait for compaction to finish before reloading.",
	"Suspend to background is not supported on Windows",
	"GitHub CLI is not logged in. Run 'gh auth login' first.",
	"No OAuth providers logged in. Use /login first.",
	"(cancelled)",
	"Resource Configuration",
	"Model Configuration",
	"Session-only. Ctrl+S to save to settings.",
	"(unsaved)",
	"Rename Session",
	"Auto-compact",
	"Hide thinking",
	"Quiet startup",
];

const PI_OWNED_LABELS = new Set([
	"Error:", "Warning:", "User:", "Import session",
	" navigate", " select",
	"Cache Warming", "Mode:", "Status:", "Cache miss penalty:", "Refresh cost:",
]);

const EXACT_WHOLE_LINE_ONLY_KEYS = new Set([
	"All",
	"Undo",
	"Trust",
	" submit",
	" cancel",
	" enabled",
	" · default",
	"Yes",
	"No",
	"Ask",
	"configure",
	"Always trust",
	"Never trust",
	// Enumeration values shown as a settings row's current value. They are
	// short generic words that would corrupt longer sentences if replaced as
	// substrings, so they only translate when the whole line matches.
	"resume-hint",
	"transcript",
	"fullscreen",
	"regular",
	"always",
	"hidden",
	"streaming",
	"no-tools",
	"user-only",
	"labeled-only",
	"one-at-a-time",
	"all",
	"off",
	"none",
	"auto",
	"sse",
	"websocket",
	"true",
	"false",
	"gist",
	"radius",
	"final",
	"idle",
	"tree",
	"fork",
	"default",
]);

/**
 * Per-pack preprocessed replacement plan, keyed by the (immutable, loaded-once)
 * pack object so sorting/filtering/indexing runs once per locale instead of once per line.
 *
 * Two buckets, both length-desc so longer keys win exactly as the full scan did:
 * - `byFirstWord`: keys that contain whitespace, indexed by their first whitespace-
 *   delimited token. A line can only match such a key if it contains that token.
 * - `shortKeys`: keys without whitespace (e.g. "Theme", "Loading"). Scanned as before.
 * `minKeyLength` short-circuits lines too short to hold any key.
 */
type ExactPlan = { byFirstWord: Map<string, Array<[string, string]>>; shortKeys: Array<[string, string]>; minKeyLength: number };
const exactPlanCache = new WeakMap<object, ExactPlan>();

function buildExactPlan(exact: Record<string, string>): ExactPlan {
	const eligible = Object.entries(exact)
		.filter(([from, to]) => typeof from === "string" && typeof to === "string" && from.length > 0 && from !== to)
		.filter(([from]) => !EXACT_WHOLE_LINE_ONLY_KEYS.has(from) && !PI_OWNED_LABELS.has(from))
		.sort((a, b) => b[0].length - a[0].length);
	const byFirstWord = new Map<string, Array<[string, string]>>();
	const shortKeys: Array<[string, string]> = [];
	let minKeyLength = Infinity;
	for (const entry of eligible as Array<[string, string]>) {
		const [from] = entry;
		if (from.length < minKeyLength) minKeyLength = from.length;
		const space = from.indexOf(" ");
		if (space > 0) {
			const firstWord = from.slice(0, space);
			let bucket = byFirstWord.get(firstWord);
			if (!bucket) byFirstWord.set(firstWord, (bucket = []));
			bucket.push(entry);
		} else {
			shortKeys.push(entry);
		}
	}
	return { byFirstWord, shortKeys, minKeyLength };
}

function getExactPlan(exact: Record<string, string>): ExactPlan {
	let plan = exactPlanCache.get(exact);
	if (!plan) exactPlanCache.set(exact, (plan = buildExactPlan(exact)));
	return plan;
}

// These labels also occur in compound identifiers and log prefixes.
const EXACT_WORD_BOUNDARY_KEYS = new Set(["Theme", "Cost", "Loading", "Name: All", "○ All", "● All"]);
const LABEL_BOUNDARY = "[^\\p{L}\\p{N}_./\\\\-]";
const SGR_PATTERN = "\\x1b\\[[0-9;]*m";
const exactWordPatterns = new Map<string, RegExp>();

function replaceExactWord(line: string, from: string, to: string): string {
	if (!line.includes(from)) return line;
	let pattern = exactWordPatterns.get(from);
	if (!pattern) {
		const end = `(?=$|${LABEL_BOUNDARY}|\\.(?![\\p{L}\\p{N}]))`;
		pattern = new RegExp(`(^|${SGR_PATTERN}|${LABEL_BOUNDARY})${escapeRegexLiteral(from)}${end}`, "gu");
		exactWordPatterns.set(from, pattern);
	}
	return line.replace(pattern, (_match, before) => before + to);
}

function applyExactMap(s: string, exact?: Record<string, string>): string {
	if (!exact) return s;

	// Guard against partial/mixed translations: short generic tokens like "Yes"/"No"
	// should not be replaced as substrings inside longer sentences.
	if (EXACT_WHOLE_LINE_ONLY_KEYS.has(s) && typeof exact[s] === "string") {
		return exact[s] as string;
	}

	const plan = getExactPlan(exact);
	if (s.length < plan.minKeyLength) return s;

	// Candidate keys = every whitespace-free key + only the buckets whose first
	// word actually occurs in this line. Buckets are length-sorted, and we then
	// re-sort the merged candidates by length so replacement order is identical
	// to the previous whole-table scan (longest key first).
	const candidates: Array<[string, string]> = [...plan.shortKeys];
	for (const [word, bucket] of plan.byFirstWord) {
		if (word.length <= s.length && s.includes(word)) candidates.push(...bucket);
	}
	if (candidates.length > 1) candidates.sort((a, b) => b[0].length - a[0].length);

	let out = s;
	for (const [from, to] of candidates) {
		out = EXACT_WORD_BOUNDARY_KEYS.has(from) ? replaceExactWord(out, from, to) : out.replaceAll(from, to);
	}
	// Scoped model counters and key hints produced by Pi can have a color
	// reset between the key and its description.
	out = out.replace(/(\b\d+\/\d+)(?:(?:\x1b\[[0-9;]*m)+)? enabled\b/g, (match) =>
		exact[" enabled"] ? match.replace(" enabled", exact[" enabled"]) : match);
	out = out.replace(/(^|[ \t·])([\w+/-]+(?:\x1b\[[0-9;]*m)+)( submit| cancel)(?=\x1b\[|[ \t·]|$)/g,
		(match, before, key, hint) => exact[hint] ? before + key + exact[hint] : match);
	// The semantic bridge intentionally leaves differently colored key spans to
	// exact fallback. Keep the cancel fragment within this known save hint.
	out = out.replace(/(保存\s*·\s*[\w+/-]+ to) cancel\b/g, (match, hint) =>
		exact[" cancel"] ? hint + exact[" cancel"] : match);
	return out;
}

function tCoreFromPack(i18n: I18nApi, msg: string): string {
	const s = String(msg ?? "");
	const semantic = translateSemanticBridge(i18n, s);
	if (semantic !== null) return semantic;
	const pack = getCoreHackPack(i18n.getLocale());
	if (!pack) return s;
	const translated = applyExactMap(s, pack.exact);
	return isZhCn(i18n.getLocale()) ? postprocessZhCnUiLine(translated) : translated;
}

function tCore(i18n: I18nApi, msg: string): string {
	// zh-TW has a shipped exact-pack. The legacy table also carries regex rules
	// for dynamic text ("73 calls, 73 results") that a key->value pack cannot
	// express, so the pack runs first and the legacy pass handles what is left.
	if (isZhTw(i18n.getLocale())) {
		const semantic = translateSemanticBridge(i18n, msg);
		if (semantic !== null) return semantic;
		const pack = getCoreHackPack(i18n.getLocale());
		if (!pack) return tCoreLegacyZhTw(i18n, msg);
		const legacy = tCoreLegacyZhTw(i18n, String(msg ?? ""));
		return applyExactMap(legacy, pack.exact);
	}
	return tCoreFromPack(i18n, msg);
}

export function verifyZhTwCoreHackParity(): {
	ok: boolean;
	checked: number;
	mismatches: { input: string; legacy: string; current: string }[];
	reason?: string;
} {
	try {
		const fake = { getLocale: () => "zh-TW" } as any as I18nApi;
		const mismatches: { input: string; legacy: string; current: string }[] = [];
		let checked = 0;
		for (const input of ZH_TW_PARITY_SAMPLES) {
			const legacy = tCoreLegacyZhTw(fake, input);
			if (legacy === input) continue; // skip non-translating samples
			checked++;
			const current = tCore(fake, input);
			if (legacy !== current) mismatches.push({ input, legacy, current });
		}
		if (checked === 0) return { ok: false, checked, mismatches, reason: "no translating samples" };
		return { ok: mismatches.length === 0, checked, mismatches };
	} catch (e) {
		return { ok: false, checked: 0, mismatches: [], reason: String(e) };
	}
}

function tCoreLegacyZhTw(i18n: I18nApi, msg: string): string {
	if (!isZhTw(i18n.getLocale())) return msg;

	const s = String(msg ?? "");

	// High-confidence exact matches
	const exact: Record<string, string> = {
		// existing core status
		"Forked to new session": "已分岔到新工作階段",
		"Branched to new session": "已分岔到新工作階段",
		"Resumed session": "已恢復工作階段",
		"Resume cancelled": "已取消恢復",
		"Resumed session in current cwd": "已在目前資料夾恢復工作階段",
		"Navigated to selected point": "已前往選取的位置",
		"Navigation cancelled": "已取消導覽",
		"Branch summarization cancelled": "已取消分支摘要",
		"Nothing to compact (no messages yet)": "沒有可壓縮內容（尚無訊息）",
		"Compaction cancelled": "已取消壓縮",
		"Auto-compaction cancelled": "已取消自動壓縮",
		"No entries in session": "此工作階段沒有任何項目",
		"No messages to fork from": "沒有可用於分岔的訊息",
		"No queued messages to restore": "沒有可恢復的佇列訊息",
		"Current model does not support thinking": "目前模型不支援思考模式",
		"No models available": "沒有可用的模型",
		"Model unavailable": "模型不可用",
		"[unavailable]": "[不可用]",
		" unavailable": " 不可用",
		" enabled": " 已啟用",
		"ctrl+s save": "ctrl+s 儲存",
		"No models match pattern ": "沒有模型符合模式 ",
		"Select authentication method for ": "選擇認證方式：",
		"Sign in with an account": "使用帳戶登入",
		"Sign in with an API key": "使用 API 金鑰登入",
		"Sign in with OpenRouter": "使用 OpenRouter 登入",
		"Sign in with Kimi Code": "使用 Kimi Code 登入",
		"Complete sign-in in your browser. If the browser is on another machine, paste the final redirect URL here.": "請在瀏覽器中完成登入。如果瀏覽器位於另一台裝置，請在此貼上最終重新導向 URL。",
		"Complete sign-in in your browser, or paste the authorization code / redirect URL here:": "請在瀏覽器中完成登入，或在此貼上授權碼 / 重新導向 URL：",
		"Tool output: expanded": "工具輸出：已展開",
		"Tool output: collapsed": "工具輸出：已摺疊",
		"Queued message for after compaction": "已將訊息加入佇列（壓縮後送出）",
		"Reloaded keybindings, extensions, skills, prompts, themes": "已重新載入：鍵位、擴充、技能、提示、主題",
		"Wait for the current response to finish before reloading.": "請等待目前回覆完成後再重新載入。",
		"Wait for compaction to finish before reloading.": "請等待壓縮完成後再重新載入。",
		"Suspend to background is not supported on Windows": "Windows 不支援背景掛起",
		"GitHub CLI is not logged in. Run 'gh auth login' first.": "GitHub CLI 尚未登入，請先執行 'gh auth login'。",
		"No OAuth providers logged in. Use /login first.": "沒有已登入的 OAuth 供應商，請先使用 /login。",

		// selector/settings/core UI
		"(cancelled)": "（已取消）",
		"Branch summary (": "分支摘要（",
		"branch summary": "分支摘要",
		"[branch summary]: ": "[分支摘要]：",
		"Summarize branch?": "要摘要分支嗎？",
		"No summary": "不摘要",
		"Summarize": "摘要",
		"Summarize with custom prompt": "使用自訂提示摘要",
		"Custom summarization instructions": "自訂摘要指示",
		"Summarizing branch... (escape to cancel)": "正在摘要分支...（escape 可取消）",
		" to expand)": "可展開）",
		"Resource Configuration": "資源設定",
		"Type to filter resources": "輸入以篩選資源",
		"  No resources found": "  找不到資源",
		"pi has joined Earendil": "pi 已加入 Earendil",
		"Read the blog post:": "閱讀部落格文章：",
		"  No matching models": "  找不到符合的模型",
		" ✓ logged in": " ✓ 已登入",
		"Model Configuration": "模型設定",
		"Session-only. Ctrl+S to save to settings.": "僅限本次。Ctrl+S 儲存設定。",
		"(unsaved)": "（未儲存）",
		"Ctrl+S save": "Ctrl+S 儲存",
		"re:<pattern> regex · \"phrase\" exact": "re:<pattern> 正規表示式 · \"phrase\" 精確比對",
		"Rename Session": "重新命名工作階段",
		"  Enter to select · Esc to go back": "  Enter 選取 · Esc 返回",
		"Auto-compact": "自動壓縮",
		"Automatically compact context when it gets too large": "上下文過大時自動壓縮",
		"Steering mode": "引導模式",
		"Enter while streaming queues steering messages. 'one-at-a-time': deliver one, wait for response. 'all': deliver all at once.": "串流期間按 Enter 會將引導訊息排入佇列。'one-at-a-time'：逐則送出並等待回應；'all'：一次送出全部。",
		"Follow-up mode": "後續訊息模式",
		"Alt+Enter queues follow-up messages until agent stops. 'one-at-a-time': deliver one, wait for response. 'all': deliver all at once.": "Alt+Enter 會在代理停止前持續排入後續訊息。'one-at-a-time'：逐則送出並等待回應；'all'：一次送出全部。",
		"Transport": "傳輸方式",
		"Preferred transport for providers that support multiple transports": "對支援多種傳輸的供應商，優先使用此傳輸方式",
		"Hide thinking": "隱藏思考",
		"Hide thinking blocks in assistant responses": "在助理回應中隱藏思考區塊",
		"Cache miss notices": "快取未命中通知",
		"Show transcript notices for significant prompt-cache misses": "顯示重大提示快取未命中的記錄通知",
		"Collapse changelog": "摺疊更新日誌",
		"Show condensed changelog after updates": "更新後顯示精簡版更新日誌",
		"Quiet startup": "安靜啟動",
		"Disable verbose printing at startup": "停用啟動時的詳細輸出",
		"Install telemetry": "安裝遙測",
		"Send an anonymous version/update ping after changelog-detected updates": "在偵測到更新後傳送匿名版本/更新 ping",
		"Double-escape action": "雙擊 Esc 動作",
		"Action when pressing Escape twice with empty editor": "編輯器為空時連按兩次 Esc 的動作",
		"Tree filter mode": "樹狀篩選模式",
		"Default filter when opening /tree": "開啟 /tree 時的預設篩選",
		"Thinking level": "思考等級",
		"Reasoning depth for thinking-capable models": "支援思考模型的推理深度",
		"Theme": "主題",
		"Color theme for the interface": "介面色彩主題",
		"Show images": "顯示圖片",
		"Render images inline in terminal": "在終端機內嵌顯示圖片",
		"Show images inline in terminal": "在終端機內嵌顯示圖片",
		"Auto-resize images": "自動調整圖片大小",
		"Resize large images to 2000x2000 max for better model compatibility": "將大圖調整為最多 2000x2000，以提升模型相容性",
		"Block images": "封鎖圖片",
		"Prevent images from being sent to LLM providers": "避免將圖片傳送至 LLM 供應商",
		"Skill commands": "技能命令",
		"Register skills as /skill:name commands": "將技能註冊為 /skill:name 命令",
		"Show hardware cursor": "顯示硬體游標",
		"Show the terminal cursor while still positioning it for IME support": "顯示終端機游標，同時保留 IME 定位支援",
		"Editor padding": "編輯器內距",
		"Horizontal padding for input editor (0-3)": "輸入編輯器的水平內距（0-3）",
		"Output padding": "輸出內距",
		"Horizontal padding for user messages, assistant messages, and thinking": "使用者訊息、助理訊息與思考的水平內距",
		"Autocomplete max items": "自動完成最大項目數",
		"Max visible items in autocomplete dropdown (3-20)": "自動完成下拉清單可見項目上限（3-20）",
		"Clear on shrink": "縮小時清除空白列",
		"Clear empty rows when content shrinks (may cause flicker)": "內容縮小時清除空白列（可能閃爍）",
		"Yes": "是",
		"No": "否",
		"Show text placeholder instead": "改為顯示文字佔位",
		"  No entries found": "  找不到項目",
		"user: ": "使用者：",
		"assistant: ": "助理：",
		"(aborted)": "（已中止）",
		"(no content)": "（無內容）",
		"[title: ": "[標題：",
		"  Session Tree": "  工作階段樹",
		"  No user messages found": "  找不到使用者訊息",
		"Branch from Message": "從訊息建立分支",
		"Select a message to create a new branch from that point": "選擇一則訊息，從該點建立新分支",
		"Working...": "處理中...",
		"Thinking...": "思考中...",
		"What's New": "新功能",
		"to delete to end": "刪除到行尾",
		"Pi can explain its own features and look up its docs. Ask it how to use or extend Pi.": "Pi 可以說明自身功能並查閱文件。你可以詢問如何使用或擴充 Pi。",
		"... (widget truncated)": "...（小工具內容已截斷）",
		"A bash command is already running. Press Esc to cancel it first.": "已有 bash 命令執行中。請先按 Esc 取消。",
		"No editor configured. Set $VISUAL or $EDITOR environment variable.": "尚未設定編輯器。請設定 $VISUAL 或 $EDITOR 環境變數。",
		"Changelog: ": "更新日誌：",
		"Package updates are available. Run ": "有可用套件更新。請執行 ",
		"Model selection saved to settings": "模型選擇已儲存到設定",
		"Already at this point": "已在此節點",
		"Reloading keybindings, extensions, skills, prompts, themes...": "重新載入鍵位、擴充、技能、提示與主題中...",
		"Usage: /import <path.jsonl>": "使用方式：/import <path.jsonl>",
		"Import cancelled": "已取消匯入",
		"GitHub CLI (gh) is not installed. Install it from https://cli.github.com/": "尚未安裝 GitHub CLI（gh）。請至 https://cli.github.com/ 安裝。",
		"Share cancelled": "已取消分享",
		"Failed to parse gist ID from gh output": "無法從 gh 輸出解析 gist ID",
		"No agent messages to copy yet.": "尚無可複製的助理訊息。",
		"Copied last agent message to clipboard": "已將上一則助理訊息複製到剪貼簿",
		"Usage: /name <name>": "使用方式：/name <name>",
		"Keyboard Shortcuts": "鍵盤快捷鍵",
		"Navigation": "導覽",
		"Editing": "編輯",
		"Other": "其他",
		"Extensions": "擴充功能",
		"Key": "按鍵",
		"Action": "動作",
		"Select provider to login:": "選擇要登入的供應商：",
		"Compacting Context": "正在壓縮上下文",
		"Operation aborted": "操作已中止",
		"Scope: all | scoped": "範圍：全部 | 已篩選",
		"  No settings available": "  沒有可用設定",
		"  No matching settings": "  找不到符合的設定",


		// i18n extension strings
		"Show i18n debug info (core-hacks + slash menu)": "顯示 i18n 偵錯資訊（core-hacks + slash 選單）",
		"Toggle best-effort core UI localization hacks": "切換最佳努力的核心 UI 在地化 hacks",
		"core hacks enabled": "core hacks 已啟用",
		"core hacks disabled": "core hacks 已停用",
		"Get current UI locale from pi-di18n": "取得 pi-di18n 目前 UI 語系",

		// govern extension strings
		"Unknown type. Use MARKDOWN|CSHARP|RAZOR|TAILWIND": "未知類型。請使用 MARKDOWN|CSHARP|RAZOR|TAILWIND",
		"doctor markdown skipped: ${plan.skipped.slice(0, 6).map((s) => ": "doctor markdown 略過：${plan.skipped.slice(0, 6).map((s) => ",
		").join(\", \")}": ").join(\", \")}",
		"fix candidate: ${op.path} • MUST ${op.mustBefore.length} -> ${op.mustAfter.length}": "修復候選：${op.path} • MUST ${op.mustBefore.length} -> ${op.mustAfter.length}",
		"next: /gov fix markdown --scope authority --dry-run": "下一步：/gov fix markdown --scope authority --dry-run",
		"usage: /gov rollback <planId>": "用法：/gov rollback <planId>",
		"rollback failed: unknown plan ${planId}": "回滾失敗：未知方案 ${planId}",
		"rollback ${planId}: restored ${restored}/${idx.ops.length}${skipped ? ": "回滾 ${planId}：已還原 ${restored}/${idx.ops.length}${skipped ? ",
		"fix markdown --scope include requires --include \"path1.md,path2.md\"": "fix markdown --scope include requires --include \"path1.md,path2.md\"",
		"/gov fix markdown apply requires --yes": "/gov fix markdown apply 需要 --yes",
		"fix markdown apply blocked: repo not clean (use --allow-dirty to override)": "fix markdown 套用被阻擋：repo 非乾淨（可用 --allow-dirty 覆寫）",
		"fix markdown: no deterministic edits (MUST ${plan.totalMustBefore} -> ${plan.totalMustAfter})": "fix markdown：沒有可確定性套用的編輯（MUST ${plan.totalMustBefore} -> ${plan.totalMustAfter}）",
		"fix markdown plan ${plan.planId}: ${plan.ops.length} file(s) • MUST ${plan.totalMustBefore} -> ${plan.totalMustAfter}": "fix markdown 計畫 ${plan.planId}：${plan.ops.length} 個檔案 • MUST ${plan.totalMustBefore} -> ${plan.totalMustAfter}",
		"- ${op.path}: MUST ${op.mustBefore.length} -> ${op.mustAfter.length}": "- ${op.path}：MUST ${op.mustBefore.length} -> ${op.mustAfter.length}",
		"dry-run only. run: /gov fix markdown --apply --yes": "僅 dry-run。請執行：/gov fix markdown --apply --yes",
		"fix markdown applied ${applied}/${plan.ops.length} file(s)${blocked > 0 ? ": "fix markdown 已套用 ${applied}/${plan.ops.length} 個檔案${blocked > 0 ? ",
		"backup: ${backupRoot}": "備份：${backupRoot}",
		"Unknown strategy. Use strict|balanced": "未知策略。請使用 strict|balanced",
		"classify unknown (${strategy}) dry-run: ${selected.length} candidate(s)": "classify unknown (${strategy}) dry-run：${selected.length} 個候選",
		"run /gov classify unknown --strategy ": "執行 /gov classify unknown --strategy ",
		" --apply --yes to persist governed state": " --apply --yes 以持久化 governed 狀態",
		"/gov classify unknown apply requires --yes": "/gov classify unknown apply 需要 --yes",
		"enforce global enabled": "全域 enforce 已啟用",
		"Govern guided recovery": "Govern 引導式復原",
		"Run guided recovery now (markdown-first, then full-type)?": "現在執行引導式復原嗎（先 markdown，再 full-type）？",
		"stage 1/2: markdown-only enforcement enabled": "第 1/2 階段：已啟用僅 markdown enforcement",
		"Apply markdown fixes": "套用 markdown 修正",
		"Apply deterministic markdown fixes now?": "現在套用可確定的 markdown 修正嗎？",
		"Proceed to full-type recovery": "繼續 full-type 復原",
		"Enable CSHARP/RAZOR/TAILWIND and continue recovery?": "啟用 CSHARP/RAZOR/TAILWIND 並繼續復原嗎？",
		"stage 2/2: full-type enforcement enabled": "第 2/2 階段：已啟用 full-type enforcement",
		"stage 1/2: markdown-only": "第 1/2 階段：僅 markdown",
		"stage 2/2: full-type enforcement": "第 2/2 階段：full-type enforcement",
		"classify unknown (strict): applying ${selected.length} candidate(s)": "classify unknown（strict）：正在套用 ${selected.length} 個候選",
		"one-pass guided recovery complete": "一次通過的引導式復原完成",
		"Classify unknown (dry-run)": "Classify unknown（dry-run）",
		"Run strict unknown classification dry-run now?": "現在執行 strict unknown classification dry-run 嗎？",
		"classify unknown (strict) dry-run: ${selected.length} candidate(s)": "classify unknown（strict）dry-run：${selected.length} 個候選",
		"Apply unknown classification": "套用 unknown classification",
		"Persist strict unknown classification now?": "現在持久化 strict unknown classification 嗎？",
		"guided recovery complete": "引導式復原完成",


		// oneliner
		"oneliner: cycle footer preset (full/compact/ultra)": "oneliner：循環切換 footer 預設（full/compact/ultra）",

		// template anchors (for coverage + fallback)
		"Running... (${keyText(\"tui.select.cancel\")} to cancel)": "執行中…（${keyText(\"tui.select.cancel\")} 可取消）",
		"(exit ${this.exitCode})": "（結束碼 ${this.exitCode}）",
		"Output truncated. Full output: ${this.fullOutputPath}": "輸出已截斷。完整輸出：${this.fullOutputPath}",
		"path ${pathState}": "路徑 ${pathState}",
		"${keyText(\"tui.select.confirm\")} to save · ${keyText(\"tui.select.cancel\")} to cancel": "${keyText(\"tui.select.confirm\")} 儲存 · ${keyText(\"tui.select.cancel\")} 取消",
		" (${keyText(\"app.tools.expand\")} to expand)": "（${keyText(\"app.tools.expand\")} 以展開）",
		"[bash]: ${normalize(bashMsg.command ?? \"\")}": "[bash]：${normalize(bashMsg.command ?? \"\")}",
		"  ↑/↓: move. ←/→: page. ^←/^→ or Alt+←/Alt+→: fold/branch. ${keyText(\"app.tree.editLabel\")}: label. ^D/^T/^U/^L/^A: filters (^O/⇧^O cycle). ${keyText(\"app.tree.toggleLabelTimestamp\")}: label time": "  ↑/↓：移動。←/→：換頁。^←/^→ 或 Alt+←/Alt+→：摺疊/分支。${keyText(\"app.tree.editLabel\")}：標籤。^D/^T/^U/^L/^A：篩選（^O/⇧^O 循環）。${keyText(\"app.tree.toggleLabelTimestamp\")}：標籤時間",
		"Press ${keyText(\"app.tools.expand\")} to show full startup help and loaded resources.": "按 ${keyText(\"app.tools.expand\")} 顯示完整啟動說明與已載入資源。",
		"Migrated credentials to auth.json: ${migratedProviders.join(\", \")}": "已將憑證遷移到 auth.json：${migratedProviders.join(\", \")}",
		"models.json error: ${modelsJsonError}": "models.json 錯誤：${modelsJsonError}",
		"  \"${name}\" collision:": "  \"${name}\" 衝突：",
		"${this.defaultWorkingMessage} (${keyText(\"app.interrupt\")} to interrupt)": "${this.defaultWorkingMessage}（${keyText(\"app.interrupt\")} 可中斷）",
		"@mariozechner/pi-coding-agent": "@mariozechner/pi-coding-agent",
		"↳ ${dequeueHint} to edit all queued messages": "↳ ${dequeueHint} 以編輯所有佇列訊息",
		"Summarizing branch... (${keyText(\"app.interrupt\")} to cancel)": "正在摘要分支...（${keyText(\"app.interrupt\")} 可取消）",
		"nap ${Math.ceil(left / 60000)}m": "小睡 ${Math.ceil(left / 60000)} 分",
		"cool ${Math.ceil(left / 60000)}m": "冷卻 ${Math.ceil(left / 60000)} 分",
		"${t(\"bootstrap.done\", { count: selected.length })} • projected ${statusTextForScore(projected, t)}": "${t(\"bootstrap.done\", { count: selected.length })} • 預估 ${statusTextForScore(projected, t)}",
		"drift warning (anti-drift contract):n${summary}": "漂移警告（反漂移契約）：n${summary}",
		"Govern advisory:n${warnings.slice(0, 3).map((w) => ": "治理建議：n${warnings.slice(0, 3).map((w) => ",
		").join(\"n\")}": ").join(\"n\")}",
		" (${lines} lines)": "（${lines} 行）",
		"lang:${locale}": "語言：${locale}",

		// dynamic template anchors (interactive-mode)
		"  Model Name: ${selected.model.name}": "  模型名稱：${selected.model.name}",
		"Shortcut handler error: ${err instanceof Error ? err.message : String(err)}": "快捷鍵處理錯誤：${err instanceof Error ? err.message : String(err)}",
		"Retry failed after ${event.attempt} attempts: ${event.finalError || \"Unknown error\"}": "重試在 ${event.attempt} 次後失敗：${event.finalError || \"未知錯誤\"}",
		"Session compacted ${times}": "工作階段已壓縮 ${times}",
		"Restored ${restored} queued message${restored > 1 ? \"s\" : \"\"} to editor": "已還原 ${restored} 則佇列訊息到編輯器",
		"Thinking level: ${newLevel}": "思考等級：${newLevel}",
		"Switched to ${result.model.name || result.model.id}${thinkingStr}": "已切換至 ${result.model.name || result.model.id}${thinkingStr}",
		"Thinking blocks: ${this.hideThinkingBlock ? \"hidden\" : \"visible\"}": "思考區塊：${this.hideThinkingBlock ? \"已隱藏\" : \"可見\"}",
		"New version ${newVersion} is available. ": "有可用新版本 ${newVersion}。",
		"${APP_NAME} update": "${APP_NAME} 更新",
		"Steering: ${message}": "引導：${message}",
		"Follow-up: ${message}": "後續：${message}",
		"Failed to send queued message${queuedMessages.length > 1 ? \"s\" : \"\"}: ${error instanceof Error ? error.message : String(error)}": "送出佇列訊息失敗：${error instanceof Error ? error.message : String(error)}",
		"Model: ${model.id}": "模型：${model.id}",
		"Logged out of ${providerName}": "已登出 ${providerName}",
		"Logout failed: ${error instanceof Error ? error.message : String(error)}": "登出失敗：${error instanceof Error ? error.message : String(error)}",
		"Logged in to ${providerName}. Selected ${selectedModel.id}. Credentials saved to ${getAuthPath()}": "已登入 ${providerName}。已選擇 ${selectedModel.id}。憑證已儲存到 ${getAuthPath()}",
		"Logged in to ${providerName}. Credentials saved to ${getAuthPath()}": "已登入 ${providerName}。憑證已儲存到 ${getAuthPath()}",
		"Failed to login to ${providerName}: ${errorMsg}": "登入 ${providerName} 失敗：${errorMsg}",
		"Reload failed: ${error instanceof Error ? error.message : String(error)}": "重新載入失敗：${error instanceof Error ? error.message : String(error)}",
		"Session exported to: ${filePath}": "工作階段已匯出至：${filePath}",
		"Failed to export session: ${error instanceof Error ? error.message : \"Unknown error\"}": "匯出工作階段失敗：${error instanceof Error ? error.message : \"未知錯誤\"}",
		"Session imported from: ${inputPath}": "工作階段已從此匯入：${inputPath}",
		"Failed to create gist: ${errorMsg}": "建立 gist 失敗：${errorMsg}",
		"Share URL: ${previewUrl}nGist: ${gistUrl}": "分享網址：${previewUrl}nGist：${gistUrl}",
		"Failed to create gist: ${error instanceof Error ? error.message : \"Unknown error\"}": "建立 gist 失敗：${error instanceof Error ? error.message : \"未知錯誤\"}",
		"Session name: ${currentName}": "工作階段名稱：${currentName}",
		"Session name set: ${name}": "工作階段名稱已設定：${name}",
		"Bash command failed: ${error instanceof Error ? error.message : \"Unknown error\"}": "Bash 命令失敗：${error instanceof Error ? error.message : \"未知錯誤\"}",
	};
	// Own-string lookup only: `exact["constructor"]` / `exact["__proto__"]` would
	// otherwise return Object.prototype members (a function / object) and either
	// leak native source into the UI or crash the replaceAll below. Found by the
	// property tests in translation-invariants.test.ts; present since 0.2.3.
	const hit = exact[s];
	if (typeof hit === "string") return hit;

	let out = s;

	// High-confidence patterns
	out = out.replace(/^Running\.\.\. \((.+) to cancel\)$/i, (_m, key) => `執行中…（${key} 可取消）`);
	out = out.replace(/^Compacting context\.\.\. \((.+) to cancel\)$/i, (_m, key) => `正在壓縮上下文...（${key} 可取消）`);
	out = out.replace(/^Auto-compacting\.\.\. \((.+) to cancel\)$/i, (_m, key) => `自動壓縮中...（${key} 可取消）`);
	out = out.replace(/^Context overflow detected, Auto-compacting\.\.\. \((.+) to cancel\)$/i, (_m, key) => `偵測到上下文溢位，自動壓縮中...（${key} 可取消）`);
	out = out.replace(/^\(exit (.+)\)$/i, (_m, code) => `（結束碼 ${code}）`);
	out = out.replace(/^Output truncated\. Full output: (.+)$/i, (_m, p) => `輸出已截斷。完整輸出：${p}`);
	out = out.replace(/^Compacted from (.+) tokens \($/i, (_m, n) => `已從 ${n} tokens 壓縮（`);
	out = out.replace(/^Login to (.+)$/i, (_m, p) => `登入 ${p}`);
	out = out.replace(/^\s*Model Name: (.+)$/i, (_m, name) => `  模型名稱：${name}`);
	out = out.replace(/^\s*Scope:\s*all\s*\|\s*scoped\s*$/i, () => "範圍：全部 | 已篩選");
	out = out.replace(/^\s*tab\s+scope\s*\(all\/filtered\)\s*$/i, () => "tab 範圍（全部/已篩選）");
	out = out.replace(/^\s*Type to search:$/i, () => "輸入以搜尋：");
	out = out.replace(/^\s*Select provider to login:\s*$/i, () => "選擇要登入的供應商：");
	out = out.replace(/^\s*Compacting Context\s*$/i, () => "正在壓縮上下文");
	out = out.replace(/^\s*Operation aborted\s*$/i, () => "操作已中止");
	out = out.replace(/^path (.+)$/i, (_m, st) => `路徑 ${st}`);
	out = out.replace(/^(.+) to save · (.+) to cancel$/i, (_m, k1, k2) => `${k1} 儲存 · ${k2} 取消`);
	out = out.replace(/^ \((.+) to expand\)$/i, (_m, key) => `（${key} 以展開）`);
	out = out.replace(/^\[bash\]: (.+)$/i, (_m, cmd) => `[bash]：${cmd}`);
	out = out.replace(/^\[compaction: (.+)\]$/i, (_m, s1) => `[壓縮：${s1}]`);
	out = out.replace(/^\[model: (.+)\]$/i, (_m, m) => `[模型：${m}]`);
	out = out.replace(/^\[thinking: (.+)\]$/i, (_m, lvl) => `[思考：${lvl}]`);
	out = out.replace(/^\[custom: (.+)\]$/i, (_m, t) => `[自訂：${t}]`);
	out = out.replace(/^\[label: (.+)\]$/i, (_m, l) => `[標籤：${l}]`);
	out = out.replace(/^Press (.+) to show full startup help and loaded resources\.$/i, (_m, key) => `按 ${key} 顯示完整啟動說明與已載入資源。`);
	out = out.replace(/^Migrated credentials to auth\.json: (.+)$/i, (_m, p) => `已將憑證遷移到 auth.json：${p}`);
	out = out.replace(/^models\.json error: (.+)$/i, (_m, e) => `models.json 錯誤：${e}`);
	out = out.replace(/^\s*"(.+)" collision:$/i, (_m, name) => `  "${name}" 衝突：`);
	out = out.replace(/^Shortcut handler error: (.+)$/i, (_m, e) => `快捷鍵處理錯誤：${e}`);
	out = out.replace(/^(.+) \((.+) to interrupt\)$/i, (_m, label, key) => `${tCore(i18n, label)}（${key} 可中斷）`);
	out = out.replace(/^Retry failed after (\d+) attempts: (.+)$/i, (_m, n, err) => `重試在 ${n} 次後失敗：${err}`);
	out = out.replace(/^Session compacted (.+)$/i, (_m, n) => `工作階段已壓縮 ${n}`);
	out = out.replace(/^Restored (\d+) queued messages? to editor$/i, (_m, n) => `已還原 ${n} 則佇列訊息到編輯器`);
	out = out.replace(/^Thinking level: (.+)$/i, (_m, lvl) => `思考等級：${lvl}`);
	out = out.replace(/^Model: (.+)$/i, (_m, m) => `模型：${m}`);
	out = out.replace(/^Thinking blocks: (hidden|visible)$/i, (_m, state) => `思考區塊：${state === "hidden" ? "已隱藏" : "可見"}`);
	out = out.replace(/^Switched to (.+)$/i, (_m, rest) => `已切換至 ${rest}`);
	out = out.replace(/^New version (.+) is available\.\s*$/i, (_m, v) => `有可用新版本 ${v}。`);
	out = out.replace(/^(.+) update$/i, (_m, name) => `${name} 更新`);
	out = out.replace(/^Steering: (.+)$/i, (_m, m) => `引導：${m}`);
	out = out.replace(/^Follow-up: (.+)$/i, (_m, m) => `後續：${m}`);
	out = out.replace(/^↳ (.+) to edit all queued messages$/i, (_m, k) => `↳ ${k} 以編輯所有佇列訊息`);
	out = out.replace(/^Failed to send queued messages?: (.+)$/i, (_m, e) => `送出佇列訊息失敗：${e}`);
	out = out.replace(/^Summarizing branch\.\.\. \((.+) to cancel\)$/i, (_m, k) => `正在摘要分支...（${k} 可取消）`);
	out = out.replace(/^Logged out of (.+)$/i, (_m, p) => `已登出 ${p}`);
	out = out.replace(/^Logout failed: (.+)$/i, (_m, e) => `登出失敗：${e}`);
	out = out.replace(/^Logged in to (.+)\. Selected (.+)\. Credentials saved to (.+)$/i, (_m, p, m, path) => `已登入 ${p}。已選擇 ${m}。憑證已儲存到 ${path}`);
	out = out.replace(/^Logged in to (.+)\. Credentials saved to (.+)$/i, (_m, p, path) => `已登入 ${p}。憑證已儲存到 ${path}`);
	out = out.replace(/^Failed to login to (.+): (.+)$/i, (_m, p, e) => `登入 ${p} 失敗：${e}`);
	out = out.replace(/^Reload failed: (.+)$/i, (_m, e) => `重新載入失敗：${e}`);
	out = out.replace(/^Session exported to: (.+)$/i, (_m, p) => `工作階段已匯出至：${p}`);
	out = out.replace(/^Failed to export session: (.+)$/i, (_m, e) => `匯出工作階段失敗：${e}`);
	out = out.replace(/^Session imported from: (.+)$/i, (_m, p) => `工作階段已從此匯入：${p}`);
	out = out.replace(/^Failed to create gist: (.+)$/i, (_m, e) => `建立 gist 失敗：${e}`);
	out = out.replace(/^Share URL: (.+)\nGist: (.+)$/i, (_m, u, g) => `分享網址：${u}\nGist：${g}`);
	out = out.replace(/^\s*Session name: (.+)$/i, (_m, n) => `工作階段名稱：${n}`);
	out = out.replace(/^\s*Session name set: (.+)$/i, (_m, n) => `工作階段名稱已設定：${n}`);
	out = out.replace(/Session name:\s*/gi, "工作階段名稱：");
	out = out.replace(/Session name set:\s*/gi, "工作階段名稱已設定：");
	out = out.replace(/^Bash command failed: (.+)$/i, (_m, e) => `Bash 命令失敗：${e}`);
	out = out.replace(/^core hacks failed: (.+)$/i, (_m, r) => `core hacks 失敗：${r}`);
	out = out.replace(/^core hacks disable failed: (.+)$/i, (_m, r) => `停用 core hacks 失敗：${r}`);
	out = out.replace(/^ \((\d+) lines\)$/i, (_m, n) => `（${n} 行）`);
	out = out.replace(/^lang:(.+)$/i, (_m, l) => `語言：${l}`);
	out = out.replace(/^rollback failed: unknown plan (.+)$/i, (_m, id) => `回滾失敗：未知方案 ${id}`);
	out = out.replace(/^classify unknown \((.+)\) dry-run: (\d+) candidate\(s\)$/i, (_m, s1, n) => `classify unknown（${s1}）dry-run：${n} 個候選`);
	out = out.replace(/^fix markdown plan (.+): (\d+) file\(s\) • MUST (\d+) -> (\d+)$/i, (_m, id, files, b, a) => `fix markdown 計畫 ${id}：${files} 個檔案 • MUST ${b} -> ${a}`);
	out = out.replace(/^fix markdown applied (\d+)\/(\d+) file\(s\)(.*)$/i, (_m, x, y, rest) => `fix markdown 已套用 ${x}/${y} 個檔案${rest}`);
	out = out.replace(/^classify unknown \(strict\): applying (\d+) candidate\(s\)$/i, (_m, n) => `classify unknown（strict）：正在套用 ${n} 個候選`);

	// session report + compaction status (multiline-safe)
	out = out.replace(/\bSession Info\b/g, "工作階段資訊");
	out = out.replace(/\bMessages\b/g, "訊息");
	out = replaceExactWord(out, "Cost", "成本");
	out = out.replace(/\bName:\s/g, "名稱：");
	out = out.replace(/\bFile:\s/g, "檔案：");
	out = out.replace(/\bID:\s/g, "ID：");
	out = out.replace(/\bAssistant:\s/g, "助理：");
	out = out.replace(/\bTool Calls:\s/g, "工具呼叫：");
	out = out.replace(/\bTool Results:\s/g, "工具結果：");
	out = out.replace(/\bTools:\s/g, "工具：");
	out = out.replace(/\bTokens\b/g, "令牌");
	out = out.replace(/\bInput:\s/g, "輸入：");
	out = out.replace(/\bOutput:\s/g, "輸出：");
	out = out.replace(/\bCache Read:\s/g, "快取讀取：");
	out = out.replace(/\bCache Write:\s/g, "快取寫入：");
	out = out.replace(/\bCached:\s/g, "已快取：");
	out = out.replace(/\bUncached:\s/g, "未快取：");
	out = out.replace(/\bCache Re-billed:\s/g, "快取重新計費：");
	out = out.replace(/(\d[\d,]*)\s+calls,\s*(\d[\d,]*)\s+results/g, "$1 次呼叫，$2 個結果");
	out = out.replace(/(\d[\d,]*)\s+written to cache/g, "$1 已寫入快取");
	out = out.replace(/(\d[\d,]*)\s+tokens,\s*(\d+)\s+miss(?:es)?/g, "$1 令牌，$2 次未命中");
	out = out.replace(/\bTotal:\s/g, "總計：");
	out = out.replace(/Compacting context\.\.\. \(escape to cancel\)/gi, "正在壓縮上下文...（Esc 可取消）");

	// govern extension patterns
	out = out.replace(/^Govern advisory:\n?([\s\S]+)$/i, (_m, body) => `治理建議：\n${body}`);
	out = out.replace(/^enforce global: (on|off)\n([\s\S]+)$/i, (_m, state, rows) => `全域 enforce：${state === "on" ? "開" : "關"}\n${rows}`);
	out = out.replace(/^enforce global (enabled|disabled)$/i, (_m, mode) => `全域 enforce ${mode === "enabled" ? "已啟用" : "已停用"}`);
	out = out.replace(/^enforce (.+) (enabled|disabled)$/i, (_m, ty, mode) => `enforce ${ty} ${mode === "enabled" ? "已啟用" : "已停用"}`);

	return out;
}

function tUiLine(i18n: I18nApi, line: string): string {
	const input = String(line ?? "");
	const translated = translateUiText(i18n, input);
	if (translated === input) return translated;

	// Keep translated UI lines within the original rendered width so localization
	// cannot overflow a line that the upstream component already sized and truncated.
	// This is especially important for narrow terminals and wide translations.
	if (!translated.includes("\n")) {
		const inputWidth = visibleWidth(input);
		if (inputWidth >= 0 && visibleWidth(translated) > inputWidth) {
			return truncateToWidth(translated, inputWidth, "…");
		}
	}
	return translated;
}

function translateUiText(i18n: I18nApi, line: string): string {
	const input = String(line ?? "");
	return tSelector(i18n, tCore(i18n, input));
}

export { translateUiText as translateUiLineForTest };

export function translateUiLineWithWidthForTest(i18n: I18nApi, line: string): string {
	return tUiLine(i18n, line);
}

export function tSlashDescForTest(i18n: I18nApi, item: any): string | undefined {
	return tSlashDesc(i18n, item);
}

function stripAnsiForMatch(input: string): string {
	return String(input ?? "")
		.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "")
		.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
}

function postprocessZhCnUiLine(line: string): string {
	let s = String(line ?? "");
	const plain = stripAnsiForMatch(s).trim();
	const selectedPrefix = plain.startsWith("→ ") ? "→ " : "";
	const rowPrefix = selectedPrefix || "  ";
	const plainBody = plain.replace(/^→\s*/, "");

	if (/^(?:Scope:|范围：)\s*all\s*\|\s*scoped$/i.test(plain)) return "范围：全部 | 已筛选";
	if (/^tab\s+scope(?:\s*\((?:all\/scoped|all\/filtered)\)|（全部\/已筛.*）?)$/i.test(plain)) return "tab 范围（全/筛）";
	{
		const m = plainBody.match(/^选择认证方式：(.+):$/i);
		if (m) return `${rowPrefix}选择 ${m[1]} 的认证方式：`;
	}
	{
		const m = plainBody.match(/^Model\s+(?:Name|名称)[:：]\s*(.+)$/i);
		if (m) return `${rowPrefix}模型：${m[1]}`;
	}
	const boolLabels = new Set([
		"自动压缩",
		"自动调整图片大小",
		"屏蔽图片",
		"技能命令",
		"显示硬件光标",
		"收缩时清除",
		"终端进度",
		"隐藏思考",
		"折叠更新日志",
		"安静启动",
		"安装遥测",
		"缓存未命中提示",
	]);
	const settingsRowLabels = new Set([
		"自动压缩",
		"自动调整图片大小",
		"屏蔽图片",
		"技能命令",
		"显示硬件光标",
		"编辑器内距",
		"输出内距",
		"自动完成最大项目数",
		"收缩时清除",
		"终端进度",
		"引导模式",
		"后续消息模式",
		"传输方式",
		"HTTP 空闲超时",
		"隐藏思考",
		"折叠更新日志",
		"安静启动",
		"安装遥测",
		"缓存未命中提示",
		"默认项目可信策略",
		"双击 Esc 动作",
		"树状筛选模式",
		"警告",
		"思考等级",
		"主题",
	]);
	for (const label of Array.from(settingsRowLabels).sort((a, b) => b.length - a.length)) {
		if (!plainBody.startsWith(label)) continue;
		const rawRest = plainBody.slice(label.length);
		if (/^\s*[：:]/.test(rawRest)) continue;
		// Semantic status lines such as 自动压缩中… share a setting label prefix
		// but are not setting rows. Real rows always separate label and value.
		if (!/^\s/.test(rawRest)) continue;
		const value = rawRest.trim();
		if (!value) continue;
		let out = value;
		if (/^(true|false)$/i.test(value) && boolLabels.has(label)) out = value.toLowerCase() === "true" ? "开" : "关";
		else if ((label === "引导模式" || label === "后续消息模式") && /^all$/i.test(value)) out = "全部";
		else if (label === "传输方式" && /^auto$/i.test(value)) out = "自动";
		else if (label === "默认项目可信策略" && /^Ask$/i.test(value)) out = "问";
		else if (label === "默认项目可信策略" && /^Always trust$/i.test(value)) out = "始终信任";
		else if (label === "默认项目可信策略" && /^Never trust$/i.test(value)) out = "永不信任";
		else if (label === "警告" && /^configure$/i.test(value)) out = "配置";
		else if (label === "双击 Esc 动作" && /^tree$/i.test(value)) out = "会话树";
		else if (label === "树状筛选模式" && /^default$/i.test(value)) out = "默认";
		else if (label === "思考等级" && /^high$/i.test(value)) out = "高";
		else if (label === "主题" && /^light\/dark$/i.test(value)) out = "明/暗";
		return `${rowPrefix}${label} ${out}`;
	}
	if (/^↑↓\s+navigate\s+enter\s+select\s+escape\/ctrl\+c\s+cancel$/i.test(plainBody)) {
		return `${rowPrefix}↑↓ 导航  enter 选择  escape/ctrl+c 取消`;
	}
	if (/^↑↓\s+navigate\s+enter\s+save\s+escape\/ctrl\+c\s+cancel$/i.test(plainBody)) {
		return `${rowPrefix}↑↓ 导航  enter 保存  escape/ctrl+c 取消`;
	}
	if (/^tab scope\b.*(?:re:<pattern> regex .*exact|re:<模式> 正则 .*精确)$/i.test(plainBody)) {
		return `${rowPrefix}tab 范围 · re:<模式> 正则 · "短语" 精确`;
	}
	{
		const m = plainBody.match(/^Resume Session \((?:Current Folder|Current Fold|Curren|All)\)?\s+(.+)$/i);
		if (m) {
			let rest = m[1] ?? "";
			rest = rest.replace(/\bLoading\b/g, "加载中");
			rest = rest.replace(/名称：\s*All\b/g, "名称： 全部");
			rest = rest.replace(/\|\s*○\s*All\b/g, "| ○ 全部");
			return `恢复会话（当前文件夹） ${rest}`;
		}
	}
	if (/^ctrl\+s sort · ctrl\+n named · ctrl\+d delete · ctrl\+p path \(off\) · ctrl\+r rename$/i.test(plainBody)) {
		return `${rowPrefix}ctrl+s 排序 · ctrl+n 命名 · ctrl+d 删除 · ctrl+p 路径（关） · ctrl+r 重命名`;
	}

	s = s.replace(/^[\t ]*Scope:\s*all\s*\|\s*scoped\s*$/i, () => "范围：全部 | 已筛选");
	s = s.replace(/^[\t ]*tab\s+scope\s*\[[0-9;]*m?\s*\((?:all\/scoped|all\/filtered)\)\s*$/i, () => "tab 范围（全/筛）");
	s = s.replace(/^[\t ]*tab\s+scope\s*\((?:all\/scoped|all\/filtered)\)\s*$/i, () => "tab 范围（全/筛）");
	s = s.replace(/^[\t ]*Model\s+Name[:：]\s*(.+)$/i, (_m, name) => `模型：${name}`);
	s = s.replace(/^[\t ]*Model\s+名称[:：]\s*(.+)$/i, (_m, name) => `模型：${name}`);

	s = s.replaceAll("Only showing models with configured API keys (see README for details)", "仅显示已配置 API 密钥的模型（详见 README）");
	s = s.replaceAll("Only showing models from configured providers. Use /login to add providers.", "仅显示来自已配置提供方的模型。使用 /login 添加提供方。");
	s = s.replaceAll("Resume Session (Current Folder)", "恢复会话（当前文件夹）");
	s = s.replaceAll("Resume Session (All)", "恢复会话（全部）");
	s = s.replace(/Resume Session \((?:Current Fold|Curren)\b/g, "恢复会话（当前文件夹）");
	s = s.replace(/Resume Session \(All\b/g, "恢复会话（全部）");
	s = s.replaceAll("No sessions in current folder. Press Tab to view all.", "当前文件夹中没有会话。按 Tab 查看全部。");
	s = s.replaceAll("No sessions found", "未找到会话");
	s = replaceExactWord(s, "Loading", "加载中");

	s = s.replace(/\| ○ All\b/g, "| ○ 全部");

	// Pi 0.80 /session cache breakdown. Keep the numeric context in each pattern
	// so ordinary core UI such as changelog prose is never rewritten.
	s = s.replace(/(\d[\d,]*)\s+calls,\s*(\d[\d,]*)\s+results/g, "$1 次调用，$2 个结果");
	s = s.replace(/(\d[\d,]*)\s+written to cache/g, "$1 已写入缓存");
	s = s.replace(/(\d[\d,]*)\s+tokens,\s*(\d+)\s+miss(?:es)?/g, "$1 令牌，$2 次未命中");

	// Pi 0.80.8+ /model background catalog-refresh status (model-selector.js).
	// Template lines keep the dynamic provider id / catalog count intact.
	s = s.replaceAll("Refreshing model catalogs…", "正在刷新模型目录…");
	s = s.replaceAll("Model catalogs refreshed.", "模型目录已刷新。");
	s = s.replaceAll("Model refresh timed out; showing cached models.", "模型刷新超时；显示缓存的模型。");
	s = s.replace(/Could not refresh ([^;]+?); showing cached models\./g, (_m, what) => `无法刷新 ${what}；显示缓存的模型。`);
	// "N model catalogs" appears inside the dynamic refresh-failure capture; localize the unit.
	s = s.replace(/(\d+)\s+model catalogs/g, "$1 个模型目录");

	s = s.replace(/导出会话失败：\s+/g, "导出会话失败：");
	s = s.replaceAll("Scope: ", "范围：");
	s = s.replaceAll(" (all/scoped)", "（全部/已筛选）");
	s = s.replaceAll(" (all/filtered)", "（全部/已筛选）");

	s = s.replaceAll("Default project trust", "默认项目可信策略");
	s = s.replaceAll("Fallback behavior when no extension or saved trust decision decides project trust", "当没有扩展或已保存的信任决策决定项目可信状态时的兜底行为");
	s = s.replaceAll("Warnings", "警告");
	s = s.replaceAll("Enable or disable individual warnings", "启用或禁用单项警告");
	s = s.replaceAll("Image width", "图片宽度");
	s = s.replaceAll("Preferred inline image width in terminal cells", "终端单元格中的首选内联图片宽度");
	s = s.replaceAll("Prevent images from being sent to LLM providers", "阻止将图片发送给 LLM 提供方");

	s = s.replace(/^默认项目可信策略\s+Ask$/i, "默认项目可信策略 问");
	s = s.replace(/^默认项目可信策略\s+Always trust$/i, "默认项目可信策略 始终信任");
	s = s.replace(/^默认项目可信策略\s+Never trust$/i, "默认项目可信策略 永不信任");
	s = s.replace(/^警告\s+configure$/i, "警告 配置");
	s = s.replace(/^双击 Esc 动作\s+tree$/i, "双击 Esc 动作 会话树");
	s = s.replace(/^树状筛选模式\s+default$/i, "树状筛选模式 默认");
	s = s.replace(/^思考等级\s+high$/i, "思考等级 高");
	s = s.replace(/^主题\s+light\/dark$/i, "主题 明/暗");

	return s;
}

function tSelectorLegacyZhTw(i18n: I18nApi, line: string): string {
	if (!isZhTw(i18n.getLocale())) return line;
	let s = String(line ?? "");

	// Session selector
	s = s.replaceAll("Resume Session (Current Folder)", "恢復工作階段（目前資料夾）");
	s = s.replaceAll("Resume Session (All)", "恢復工作階段（全部）");
	s = s.replaceAll("Current Folder", "目前資料夾");
	s = s.replace(/^(\s*)All(\s*)$/, "$1全部$2");
	s = s.replaceAll("Sort: ", "排序：");
	s = s.replaceAll("Session Info", "工作階段資訊");
	s = s.replaceAll("Name: ", "名稱：");
	s = s.replaceAll("File: ", "檔案：");
	s = s.replaceAll("ID: ", "ID：");
	s = s.replaceAll("Messages", "訊息");
	s = s.replaceAll("Assistant: ", "助理：");
	s = s.replaceAll("Tool Calls: ", "工具呼叫：");
	s = s.replaceAll("Tool Results: ", "工具結果：");
	s = s.replaceAll("Input: ", "輸入：");
	s = s.replaceAll("Output: ", "輸出：");
	s = s.replaceAll("Cache Read: ", "快取讀取：");
	s = s.replaceAll("Total: ", "總計：");
	s = replaceExactWord(s, "Cost", "成本");
	s = s.replaceAll("Threaded", "樹狀");
	s = s.replaceAll("Recent", "最近");
	s = s.replaceAll("Fuzzy", "模糊");
	s = replaceExactWord(s, "Loading", "載入中");
	s = s.replaceAll("Delete session? ", "刪除工作階段？ ");
	s = s.replaceAll("regex", "正規表示式");
	s = s.replaceAll("exact", "精確");

	// keyHint descriptions in selectors
	s = s.replaceAll(" confirm", " 確認");
	s = s.replace(/((?:escape|esc|ctrl[+]c)(?:\/ctrl[+]c)?) cancel\b/gi, "$1 取消");
	s = s.replaceAll(" scope", " 範圍");
	s = s.replaceAll(" sort", " 排序");
	s = s.replaceAll(" named", " 命名");
	s = s.replaceAll("Cycle through the deleted text after pasting", "貼上後循環切換刪除歷史");
	s = s.replace(/\bdelete\b/g, "刪除");
	s = s.replace(/\brename\b/g, "重新命名");
	s = s.replaceAll("path (on)", "路徑（開）");
	s = s.replaceAll("path (off)", "路徑（關）");

	// Model selector
	s = s.replaceAll("Only showing models with configured API keys (see README for details)", "僅顯示已設定 API 金鑰的模型（詳見 README）");
	s = s.replaceAll("Scope: ", "範圍：");
	s = s.replaceAll(" (all/scoped)", "（全部/已篩選）");
	s = s.replaceAll("[unavailable]", "[不可用]");
	s = s.replaceAll("Model unavailable", "模型不可用");
	s = s.replace(/(\d+\/\d+) enabled/g, "$1 已啟用");
	s = s.replace(/(\d+) unavailable/g, "$1 不可用");
	s = s.replaceAll("ctrl+s save", "ctrl+s 儲存");
	s = s.replace(/^Select authentication method for (.+):$/i, (_m, provider) => `選擇 ${provider} 的認證方式：`);

	// Settings/model menus (ANSI-safe substring replacements)
	s = s.replaceAll("Resource Configuration", "資源設定");
	s = s.replaceAll("Model Configuration", "模型設定");
	s = s.replaceAll("Session-only. Ctrl+S to save to settings.", "僅限本次。Ctrl+S 儲存設定。");
	s = s.replaceAll("Type to search · Enter/Space to change · Esc to cancel", "輸入以搜尋 · Enter/Space 變更 · Esc 取消");
	s = s.replaceAll("Type to search · Enter/Space to change · Esc to 取消", "輸入以搜尋 · Enter/Space 變更 · Esc 取消");
	s = s.replaceAll("Enter/Space to change · Esc to cancel", "Enter/Space 變更 · Esc 取消");
	s = s.replaceAll("No settings available", "沒有可用設定");
	s = s.replaceAll("No matching settings", "找不到符合的設定");
	s = s.replaceAll("Auto-compact", "自動壓縮");
	s = s.replaceAll("Automatically compact context when it gets too large", "上下文過大時自動壓縮");
	s = s.replaceAll("Steering mode", "引導模式");
	s = s.replaceAll("Follow-up mode", "後續訊息模式");
	s = s.replaceAll("Transport", "傳輸方式");
	s = s.replaceAll("Hide thinking", "隱藏思考");
	s = s.replaceAll("Hide thinking blocks in assistant responses", "在助理回應中隱藏思考區塊");
	s = s.replaceAll("Collapse changelog", "摺疊更新日誌");
	s = s.replaceAll("Quiet startup", "安靜啟動");
	s = s.replaceAll("Install telemetry", "安裝遙測");
	s = s.replaceAll("Double-escape action", "雙擊 Esc 動作");
	s = s.replaceAll("Tree filter mode", "樹狀篩選模式");
	s = s.replaceAll("Thinking level", "思考等級");
	s = replaceExactWord(s, "Theme", "主題");
	s = s.replaceAll("Show images", "顯示圖片");
	s = s.replaceAll("Render images inline in terminal", "在終端機內嵌顯示圖片");
	s = s.replaceAll("Auto-resize images", "自動調整圖片大小");
	s = s.replaceAll("Block images", "封鎖圖片");
	s = s.replaceAll("Skill commands", "技能命令");
	s = s.replaceAll("Show hardware cursor", "顯示硬體游標");
	s = s.replaceAll("Editor padding", "編輯器內距");
	s = s.replaceAll("Autocomplete max items", "自動完成最大項目數");
	s = s.replaceAll("Clear on shrink", "縮小時清除空白列");
	s = s.replaceAll("Thinking Level", "思考等級");
	s = s.replaceAll("Select reasoning depth for thinking-capable models", "選擇支援思考模型的推理深度");
	s = s.replaceAll("Select color theme", "選擇色彩主題");
	s = s.replaceAll("Enter to select · Esc to go back", "Enter 選取 · Esc 返回");
	s = s.replaceAll("No reasoning", "不使用推理");
	s = s.replaceAll("Very brief reasoning (~1k tokens)", "極簡推理（約 1k tokens）");
	s = s.replaceAll("Light reasoning (~2k tokens)", "輕量推理（約 2k tokens）");
	s = s.replaceAll("Moderate reasoning (~8k tokens)", "中度推理（約 8k tokens）");
	s = s.replaceAll("Deep reasoning (~16k tokens)", "深度推理（約 16k tokens）");
	s = s.replaceAll("Maximum reasoning (~32k tokens)", "最大推理（約 32k tokens）");

	// Keyboard shortcuts / help tables
	s = s.replaceAll("Keyboard Shortcuts", "鍵盤快捷鍵");
	s = s.replaceAll("Navigation", "導覽");
	s = s.replaceAll("Editing", "編輯");
	s = s.replaceAll("Other", "其他");
	s = s.replaceAll("Extensions", "擴充功能");
	s = s.replaceAll("Key", "按鍵");
	s = s.replaceAll("Action", "動作");
	s = s.replaceAll("Move cursor / browse history (Up when empty)", "移動游標／瀏覽歷史（輸入框為空時可用上鍵）");
	s = s.replaceAll("Move by word", "按詞移動");
	s = s.replaceAll("Start of line", "移至行首");
	s = s.replaceAll("End of line", "移至行尾");
	s = s.replaceAll("Jump forward to character", "向前跳至字元");
	s = s.replaceAll("Jump backward to character", "向後跳至字元");
	s = s.replaceAll("Scroll by page", "按頁捲動");
	s = s.replaceAll("Send message", "送出訊息");
	s = s.replaceAll("New line (Ctrl+Enter on Windows Terminal)", "換行（Windows Terminal 使用 Ctrl+Enter）");
	s = s.replaceAll("Delete word backwards", "向後刪除單字");
	s = s.replaceAll("Delete word forwards", "向前刪除單字");
	s = s.replaceAll("Delete to start of line", "刪至行首");
	s = s.replaceAll("Delete to end of line", "刪至行尾");
	s = s.replaceAll("Paste the most-recently-deleted text", "貼上最近刪除的文字");
	s = s.replace(/^(\s*)Undo(\s*)$/, "$1復原$2");
	s = s.replaceAll("Path completion / accept autocomplete", "路徑補全／接受自動完成");
	s = s.replaceAll("Cancel autocomplete / abort streaming", "取消自動完成／中止串流");
	s = s.replaceAll("Clear editor (first) / exit (second)", "第一次清空編輯器／第二次離開");
	s = s.replaceAll("Exit (when editor is empty)", "離開（編輯器為空時）");
	s = s.replaceAll("Suspend to background", "暫停到背景");
	s = s.replaceAll("Cycle thinking level", "循環思考等級");
	s = s.replaceAll("Cycle models", "循環模型");
	s = s.replaceAll("Open model selector", "開啟模型選擇器");
	s = s.replaceAll("Toggle tool output expansion", "切換工具輸出展開");
	s = s.replaceAll("Toggle thinking block visibility", "切換思考區塊顯示");
	s = s.replaceAll("Edit message in external editor", "在外部編輯器編輯訊息");
	s = s.replaceAll("Queue follow-up message", "排入後續訊息");
	s = s.replaceAll("Restore queued messages", "還原佇列訊息");
	s = s.replaceAll("Paste image from clipboard", "從剪貼簿貼上圖片");
	s = s.replaceAll("Slash commands", "斜線命令");
	s = s.replaceAll("Run bash command", "執行 bash 命令");
	s = s.replaceAll("Run bash command (excluded from context)", "執行 bash 命令（不納入上下文）");
	s = s.replaceAll("Toggle Fathom runtime coupling on/off", "切換 Fathom 執行期耦合 開/關");
	s = s.replaceAll("Refresh the active Fathom packet", "刷新目前 Fathom 封包");

	// Session tree / provider / compaction
	s = s.replaceAll("Session Tree", "工作階段樹");
	s = s.replaceAll("Type to search:", "輸入以搜尋：");
	s = s.replaceAll("Select provider to login:", "選擇要登入的供應商：");
	s = s.replaceAll("Branch from Message", "從訊息建立分支");
	s = s.replaceAll("Select a message to create a new branch from that point", "選擇一則訊息，從該點建立新分支");
	s = s.replaceAll("↑/↓: move. ←/→: page. ^←/^→ or Alt+←/Alt+→: fold/branch. shift+l: label. ^D/^T/^U/^L/^A: filters (^O/⇧^O cycle). shift+t: label time", "↑/↓：移動。←/→：換頁。^←/^→ 或 Alt+←/Alt+→：摺疊/分支。shift+l：標籤。^D/^T/^U/^L/^A：篩選（^O/⇧^O 循環）。shift+t：標籤時間");
	s = s.replaceAll("Compacting Context", "正在壓縮上下文");
	s = s.replaceAll("Compacting context... (escape to cancel)", "正在壓縮上下文...（Esc 可取消）");
	s = s.replaceAll("Compacted from", "已從");
	s = s.replaceAll("tokens (", "tokens（");
	s = s.replaceAll(" to expand)", " 可展開）");

	// Scoped models selector footer/hints
	s = s.replaceAll("Enter toggle", "Enter 切換");
	s = s.replaceAll("^A all", "^A 全部");
	s = s.replaceAll("^X clear", "^X 清除");
	s = s.replaceAll("^P provider", "^P 供應商");
	s = s.replaceAll("Alt+↑↓ reorder", "Alt+↑↓ 重排");
	s = s.replaceAll("^S save", "^S 儲存");
	s = s.replaceAll("all enabled", "全部啟用");
	s = s.replace(/(\b\d+\/\d+) enabled\b/g, "$1 已啟用");

	// Regex failsafe for mixed/partially translated lines
	s = s.replace(/Type to search\s*·\s*Enter\/Space to change\s*·\s*Esc to\s*(?:cancel|取消)/i, "輸入以搜尋 · Enter/Space 變更 · Esc 取消");
	s = s.replace(/\bSession-only\. Ctrl\+S to save to settings\./i, "僅限本次。Ctrl+S 儲存設定。");
	s = s.replace(/\bSelect provider to login:\s*$/i, "選擇要登入的供應商：");
	s = s.replace(/\bCompacting context\.\.\.\s*\(escape to cancel\)/i, "正在壓縮上下文...（Esc 可取消）");
	s = s.replace(/\bCompacting context\.\.\.\s*\(([^)]+) to cancel\)/i, (_m, key) => `正在壓縮上下文...（${key} 可取消）`);
	s = s.replace(/\bAuto-compacting\.\.\.\s*\(([^)]+) to cancel\)/i, (_m, key) => `自動壓縮中...（${key} 可取消）`);
	s = s.replace(/\bContext overflow detected,\s*Auto-compacting\.\.\.\s*\(([^)]+) to cancel\)/i, (_m, key) => `偵測到上下文溢位，自動壓縮中...（${key} 可取消）`);
	s = s.replace(/\bCompacting Context\b/i, "正在壓縮上下文");
	s = s.replace(/\bCompacted from\s+([\d,]+)\s+tokens\s*\(([^)]*)\)/i, (_m, n, exp) => `已從 ${n} tokens（${exp}）`);


	return s;
}


function tSelector(i18n: I18nApi, line: string): string {
	if (isZhTw(i18n.getLocale())) {
		const twPack = getCoreHackPack(i18n.getLocale());
		if (!twPack) return tSelectorLegacyZhTw(i18n, line);
		const legacy = tSelectorLegacyZhTw(i18n, String(line ?? ""));
		return applyExactMap(legacy, twPack.exact);
	}
	const pack = getCoreHackPack(i18n.getLocale());
	if (!pack) return isZhCn(i18n.getLocale()) ? postprocessZhCnUiLine(String(line ?? "")) : line;
	const translated = applyExactMap(String(line ?? ""), pack.exact);
	return isZhCn(i18n.getLocale()) ? postprocessZhCnUiLine(translated) : translated;
}

function patchSelectorMethod(proto: any, name: string, make: (orig: any) => any): void {
	if (!proto) return;
	const previous = proto[name];
	const own = Object.getOwnPropertyDescriptor(proto, name);
	patchMethod(proto, name, make);
	const patched = proto[name];
	if (patched === previous) return;
	const state = getState();
	(state.selectorRestores ??= new Set()).add(() => {
		if (proto[name] !== patched) return;
		if (own) Object.defineProperty(proto, name, own);
		else delete proto[name];
	});
}

function patchSessionSelector(selector: any): void {
	patchSelectorMethod(selector?.constructor?.prototype, "enterRenameMode", (orig) =>
		function patchedEnterRenameMode(this: any, ...args: any[]) {
			const result = orig.apply(this, args);
			const api = getCurrentI18n();
			const panel = this.children?.find((child: any) => child.children?.includes(this.renameInput));
			if (api && panel) localizeTextTree(panel, api);
			return result;
		},
	);
	const header = selector?.header;
	if (header?.constructor?.prototype?.render) {
		patchSelectorMethod(header.constructor.prototype, "render", (orig) => function patchedRender(width: number) {
			const api = getCurrentI18n();
			const lines = orig.call(this, width);
			if (!api || !Array.isArray(lines)) return lines;
			const exact = getCoreHackPack(api.getLocale())?.exact;
			const nameLabel = exact?.["Name: All"];
			if (nameLabel && lines.length > 0) {
				lines[0] = lines[0].replace(/Name: ((?:\x1b\[[0-9;]*m)+)All\b/, (_match, ansi) => {
					const split = nameLabel.search(/[:：]/);
					return split < 0 ? _match : nameLabel.slice(0, split + 1) + ansi + nameLabel.slice(split + 1);
				});
			}
			return lines.map((l: string) => tUiLine(api, l));
		});
	}

	const list = selector?.sessionList;
	if (list?.constructor?.prototype?.render) {
		patchSelectorMethod(list.constructor.prototype, "render", (orig) => function patchedRender(width: number) {
			const api = getCurrentI18n();
			const lines = orig.call(this, width);
			if (!api || !Array.isArray(lines)) return lines;
			if (Array.isArray(this.filteredSessions)) {
				// Search input precedes the rows. Only the empty-state line is Pi copy.
				if (this.filteredSessions.length === 0 && lines.length > 0) {
					const last = lines.length - 1;
					lines[last] = tUiLine(api, lines[last]);
				}
				return lines;
			}
			return lines.map((l: string) => tUiLine(api, l));
		});
	}
}

const ZH_TW_BUILTIN_SLASH_DESC_BY_NAME: Record<string, string> = {
	"settings": "開啟設定選單",
	"model": "選擇模型（開啟選擇器）",
	"scoped-models": "啟用/停用模型（用於 Ctrl+P 循環切換）",
	"export": "匯出工作階段（預設 HTML，或指定 .html/.jsonl 路徑）",
	"import": "從 JSONL 檔案匯入並恢復工作階段",
	"share": "以 GitHub secret gist 分享工作階段",
	"copy": "複製上一則助理訊息到剪貼簿",
	"name": "設定工作階段顯示名稱",
	"session": "顯示工作階段資訊與統計",
	"changelog": "顯示更新紀錄",
	"hotkeys": "顯示所有鍵盤快捷鍵",
	"fork": "從先前訊息建立新分岔",
	"clone": "在目前位置複製目前工作階段",
	"tree": "瀏覽工作階段樹（切換分支）",
	"login": "使用 OAuth 供應商登入",
	"logout": "登出 OAuth 供應商",
	"new": "開始新工作階段",
	"compact": "手動壓縮工作階段上下文",
	"resume": "恢復其他工作階段",
	"reload": "重新載入鍵位、擴充、技能、提示與主題",
	"quit": "結束 pi",
};

function localizeBuiltinSlashDesc(i18n: I18nApi, name: string, currentDesc?: string): string | undefined {
	// Prefer bundle-key translation for *all* locales.
	const key = `pi.slash.${name}.description`;
	const translated = i18n.t(key);
	if (translated !== key) return `${sourceTag(currentDesc)}${translated}`;

	// Fallback: legacy hardcoded map (zh-TW only). Kept for older bundles.
	if (isZhTw(i18n.getLocale()) && ZH_TW_BUILTIN_SLASH_DESC_BY_NAME[name]) return `${sourceTag(currentDesc)}${ZH_TW_BUILTIN_SLASH_DESC_BY_NAME[name]}`;
	return currentDesc;
}

async function patchCoreBuiltinSlashCommandDescriptions(i18n: I18nApi): Promise<{ ok: boolean; reason?: string; changed?: number; via?: string }> {
	try {
		const runtime = await importFromPiRuntime("core/slash-commands.js");
		// Bundle layout keeps BUILTIN_SLASH_COMMANDS internal; the autocomplete-output
		// fallback (setSlashDescMode("fallback")) covers slash descriptions instead.
		const mod: any = runtime && runtime.runtime ? undefined : await importFromPiCodingAgentDist("core/slash-commands.js");
		let list: any[] | undefined = mod?.BUILTIN_SLASH_COMMANDS;

		// Bundle path (pi ≥ 1.1): BUILTIN_SLASH_COMMANDS is a module-internal array,
		// but createBaseAutocompleteProvider maps it into every fresh
		// CombinedAutocompleteProvider. Patching the provider's construction lets us
		// translate each provider's command copies in place — the same objects the
		// core reads, so this is a primary patch, not an output-layer rewrite.
		if (!Array.isArray(list)) {
			const imRuntime = await importFromPiRuntime("modes/interactive/interactive-mode.js");
			const imMod: any = imRuntime?.runtime ? imRuntime.mod : await importFromPiCodingAgentDist("modes/interactive/interactive-mode.js").catch(() => undefined);
			const InteractiveMode = imMod?.InteractiveMode;
			if (InteractiveMode?.prototype?.createBaseAutocompleteProvider) {
				patchMethod(InteractiveMode.prototype, "createBaseAutocompleteProvider", (original) => function (this: any, ...args: any[]) {
					const provider = original.apply(this, args);
					const api = getCurrentI18n() ?? i18n;
					try {
						for (const cmd of provider.commands) {
							if (typeof cmd.description === "string") cmd.description = localizeBuiltinSlashDesc(api, cmd.name, cmd.description);
						}
					} catch (error) {
						probeHook("autocomplete.createBase", "unsafe", String(error));
					}
					return provider;
				});
				return { ok: true, changed: 1, via: "bundle" };
			}
			return { ok: false, reason: "BUILTIN_SLASH_COMMANDS not found" };
		}

		const state = getState();
		const original = state.original ?? (state.original = {});
		if (!original.slashDescs) {
			const slashDescs = original.slashDescs ?? (original.slashDescs = {});
			for (const cmd of list) {
				if (cmd && typeof cmd.name === "string") slashDescs[cmd.name] = cmd.description;
			}
		}

		let changed = 0;
		for (const cmd of list) {
			if (!cmd || typeof cmd.name !== "string") continue;
			const orig = state.original.slashDescs?.[cmd.name];

			const base = orig ?? cmd.description;
			const next = localizeBuiltinSlashDesc(i18n, cmd.name, base);
			// `changed` counts commands we *successfully localized* (translation differs
			// from the English original `base`), not commands whose value physically
			// changed on this call. On an idempotent re-install (same locale, cmd
			// already localized by a prior pass) the value is unchanged yet
			// localization still succeeded — that is primary, not fallback.
			if (typeof next === "string" && next !== base) {
				cmd.description = next;
				changed++;
			}
		}

		return { ok: true, changed };
	} catch (e) {
		return { ok: false, reason: String(e) };
	}
}

function sourceTag(desc: string | undefined): string {
	return desc?.match(/^\[(?:[upt]|[upt]:(?:npm|git):[^\]\r\n]+)\][ \t]*/)?.[0] ?? "";
}

function tSlashDesc(i18n: I18nApi, item: any): string | undefined {
	const desc = item?.description as string | undefined;
	if (!desc) return desc;
	// Pi source tags can contain scoped npm names, digits, and git refs.
	// Match only source-tag forms, so semantic prefixes such as [warning] stay intact.
	const tag = sourceTag(desc);

	// Prefer key-based translation by command name.
	// Command names are stable identifiers; descriptions can change across versions.
	const rawName = typeof item?.name === "string" ? item.name : typeof item?.value === "string" ? (item.value as string) : typeof item?.label === "string" ? (item.label as string) : "";
	const name = rawName.replace(/^\//, "").split(/\s+/)[0] ?? "";
	if (name && !name.includes(" ")) {
		const key = `pi.slash.${name}.description`;
		const translated = i18n.t(key);
		if (translated !== key) {
			// Preserve the autocomplete source tag (e.g. "[t]", "[u]") that
			// InteractiveMode.prefixAutocompleteDescription prepends; the bundle
			// value is the bare localized description without the tag.
			return tag ? `${tag}${translated}` : translated;
		}
	}

	// Runtime cache for extension/prompt/skill command descriptions.
	if (name) {
		const bare = tag ? desc.slice(tag.length) : desc;
		const runtime = resolveRuntimeCommandDescription(i18n.getLocale(), name, bare, getActiveUiCache());
		if (runtime) return `${tag}${runtime}`;
	}

	// Fallback: legacy string replacement (zh-TW only). Kept for older bundles.
	let s = String(desc);
	if (isZhTw(i18n.getLocale())) {
		s = s.replaceAll("Open settings menu", "開啟設定選單");
		s = s.replaceAll("Select model (opens selector UI)", "選擇模型（開啟選擇器）");
		s = s.replaceAll("Enable/disable models for Ctrl+P cycling", "啟用/停用模型（用於 Ctrl+P 循環切換）");
		s = s.replaceAll("Export session (HTML default, or specify path: .html/.jsonl)", "匯出工作階段（預設 HTML，或指定 .html/.jsonl 路徑）");
		s = s.replaceAll("Import and resume a session from a JSONL file", "從 JSONL 檔案匯入並恢復工作階段");
		s = s.replaceAll("Share session as a secret GitHub gist", "以 GitHub secret gist 分享工作階段");
		s = s.replaceAll("Copy last agent message to clipboard", "複製上一則助理訊息到剪貼簿");
		s = s.replaceAll("Set session display name", "設定工作階段顯示名稱");
		s = s.replaceAll("Show session info and stats", "顯示工作階段資訊與統計");
		s = s.replaceAll("Show changelog entries", "顯示更新紀錄");
		s = s.replaceAll("Show all keyboard shortcuts", "顯示所有鍵盤快捷鍵");
		s = s.replaceAll("Create a new fork from a previous message", "從先前訊息建立新分岔");
		s = s.replaceAll("Duplicate the current session at the current position", "在目前位置複製目前工作階段");
		s = s.replaceAll("Navigate session tree (switch branches)", "瀏覽工作階段樹（切換分支）");
		s = s.replaceAll("Login with OAuth provider", "使用 OAuth 供應商登入");
		s = s.replaceAll("Logout from OAuth provider", "登出 OAuth 供應商");
		s = s.replaceAll("Start a new session", "開始新工作階段");
		s = s.replaceAll("Manually compact the session context", "手動壓縮工作階段上下文");
		s = s.replaceAll("Resume a different session", "恢復其他工作階段");
		s = s.replaceAll("Reload keybindings, extensions, skills, prompts, and themes", "重新載入鍵位、擴充、技能、提示與主題");
		s = s.replaceAll("Quit pi", "結束 pi");
	}
	return tCore(i18n, s);
}

const NEVER_LOCALIZE_TEXT_TREE_COMPONENTS = new Set([
	// Transcript/message payload components (must remain verbatim)
	"AssistantMessageComponent",
	"UserMessageComponent",
	"ToolExecutionComponent",
	"BashExecutionComponent",
	"CustomMessageComponent",
	"SkillInvocationMessageComponent",
	"BranchSummaryMessageComponent",
	"CompactionSummaryMessageComponent",
	// Extension-authored custom entries render arbitrary components (often model or
	// user data) plus the renderer's own error message; neither is Pi UI copy.
	"CustomEntryComponent",
	// Their dedicated patches translate only Pi-owned chrome, outside payload rows.
	"SessionSelectorComponent",
	"ExtensionSelectorComponent",
	"ExtensionInputComponent",
	"ExtensionEditorComponent",
	"TreeList",
]);

function localizeTextTree(node: any, api: I18nApi): void {
	try {
		const ctorName = node?.constructor?.name;
		if (ctorName && NEVER_LOCALIZE_TEXT_TREE_COMPONENTS.has(ctorName)) return;

		if (node?.setText && typeof node?.getText === "function") {
			const cur = node.getText();
			const next = tUiLine(api, cur);
			if (next !== cur) node.setText(next);
		} else if (node?.setText && typeof node?.text === "string") {
			const cur = String(node.text ?? "");
			const next = tUiLine(api, cur);
			if (next !== cur) node.setText(next);
		}
		const children: any[] = node?.children ?? [];
		for (const c of children) localizeTextTree(c, api);
	} catch {
		// ignore
	}
}

/**
 * Translate the raw text of a component's child nodes before rendering.
 *
 * pi-tui wraps long strings into screen lines at render time, so a dictionary
 * entry for a full sentence would never match once the sentence is broken
 * across lines. Replacing the node's source text keeps the phrase intact and
 * lets the normal wrapping happen on the translated string.
 */
function localizeSourceTextNodes(node: any, api: I18nApi): void {
	try {
		const children: any[] = node?.children ?? [];
		for (const child of children) {
			if (!child || NEVER_LOCALIZE_TEXT_TREE_COMPONENTS.has(child.constructor?.name)) continue;
			if (typeof child.text === "string" && typeof child.setText === "function") {
				const cur = child.text;
				const next = tCore(api, cur);
				if (next !== cur) child.setText(next);
			}
			if (Array.isArray(child.children)) localizeSourceTextNodes(child, api);
		}
	} catch {
		// ignore
	}
}

// ThemedText starts empty and rebuilds on theme invalidation. Plain Text
// from older hosts still takes the same transformation immediately.
function localizeBuiltText(node: any, probeId: string, translate: (api: I18nApi, raw: string) => string): void {
	if (!getState().installed || typeof node?.setText !== "function") return;
	const localize = (raw: string) => {
		const api = getState().installed ? getCurrentI18n() : null;
		if (!api) return raw;
		try {
			const next = translate(api, raw);
			probeHit(probeId, next !== raw);
			return next;
		} catch (error) {
			probeHook(probeId, "unsafe", String(error));
			return raw;
		}
	};
	if (node.constructor?.name === "ThemedText" && typeof node.build === "function") {
		patchMethod(node, "build", (build) => function localizedBuild(this: any) {
			return localize(build.call(this));
		});
		node.invalidate();
	} else if (typeof node.text === "string") {
		const translated = localize(node.text);
		if (translated !== node.text) node.setText(translated);
	}
}

function patchDiagnosticText(orig: any, kind: "Error" | "Warning", probeId: string, extensionNotifications: WeakSet<object>) {
	return function patchedDiagnosticText(this: any, message: string) {
		const api = getCurrentI18n();
		const next = api && !extensionNotifications.has(this) ? tCore(api, message) : message;
		try {
			const before = this.chatContainer?.children?.length ?? 0;
			const result = orig.call(this, next);
			const children = this.chatContainer?.children;
			const node = children?.length > before ? children.at(-1) : undefined;
			const label = `${kind}:`;
			const prefix = new RegExp(`^((?:\\x1b\\[[0-9;]*m)*)${label} ?`);
			localizeBuiltText(node, probeId, (current, raw) => {
				const translated = getCoreHackPack(current.getLocale())?.exact[label] ?? label;
				// Only the upstream prefix is ours. Keep paths, nested ANSI
				// spans and any "Error:" in the message body intact.
				if (translated === label) return raw;
				const separator = translated.endsWith("：") ? "" : " ";
				return raw.replace(prefix, (_match, ansi) => ansi + translated + separator);
			});
			return result;
		} catch (error) {
			// Upstream rendering can fail before adding its text (e.g. Spacer).
			probeHook(probeId, "unsafe", String(error));
			try { console.error(next); } catch {}
		}
	};
}

const SESSION_NAME_PREFIX = new RegExp(`^((?:${SGR_PATTERN})*)(Session name(?: set)?:) `);
const SESSION_INFO_LABEL = new RegExp(`^((?: |(?:${SGR_PATTERN}))*)([A-Za-z][A-Za-z -]*:|[A-Za-z][A-Za-z -]*)(?=(?:${SGR_PATTERN})| |$)`);

function localizeSessionName(api: I18nApi, raw: string): string {
	const exact = getCoreHackPack(api.getLocale())?.exact;
	return raw.replace(SESSION_NAME_PREFIX, (match, ansi, label) => {
		const translated = exact?.[label];
		return translated ? ansi + translated + (translated.endsWith("：") ? "" : " ") : match;
	});
}

function localizeSessionInfo(api: I18nApi, raw: string): string {
	const exact = getCoreHackPack(api.getLocale())?.exact;
	if (!exact) return raw;
	return raw.split("\n").map((line) => {
		const match = SESSION_INFO_LABEL.exec(line);
		if (!match) return line;
		const [prefix, before, label] = match;
		const translated = exact[label!];
		if (typeof translated !== "string") return line;
		const value = line.slice(prefix.length);
		const count = label === "Tools:" ? translateSemanticBridge(api, value) : null;
		return before + translated + (count ?? value);
	}).join("\n");
}

function localizeHotkeysMarkdown(chatContainer: any, api: I18nApi): void {
	try {
		if (!chatContainer || !api) return;
		const pack = getCoreHackPack(api.getLocale());
		if (!pack) return;
		const children: any[] = chatContainer?.children ?? [];
		if (!Array.isArray(children) || children.length === 0) return;

		for (let i = children.length - 1; i >= 0; i--) {
			const n = children[i];
			const ctor = n?.constructor?.name;
			if (ctor !== "Markdown") continue;
			const cur = typeof n?.text === "string" ? (n.text as string) : "";
			if (!cur) continue;
			// Heuristic anchor: core /hotkeys Markdown contains this phrase.
			if (!cur.includes("Move cursor / browse history")) continue;

			const tableHeader = "| Key | Action |";
			let extensionHeading = -1;
			const next = cur.split("\n").map((line, index) => {
				// An extension's description can itself contain Markdown on later lines.
				if (extensionHeading >= 0 && !(index === extensionHeading + 1 && line === tableHeader)) return line;
				if (line === "**Extensions**") extensionHeading = index;
				if (/^\*\*.+\*\*$/.test(line) || line === tableHeader) return pack.exact[line] ?? line;
				return line.replace(/^(\| .* \| )([^|]+)( \|)$/, (_match, keys, action, end) => {
					const newLineSuffix = " (Ctrl+Enter on Windows Terminal)";
					const translated = action === `New line${newLineSuffix}` && pack.exact["New line"]
						? pack.exact["New line"] + newLineSuffix : pack.exact[action];
					return keys + (translated ?? action) + end;
				});
			}).join("\n");
			if (next !== cur && typeof n?.setText === "function") {
				n.setText(next);
			} else if (next !== cur) {
				n.text = next;
				try {
					n.invalidate?.();
				} catch {
					// ignore
				}
			}
			return;
		}
	} catch {
		// ignore
	}
}

function patchModelSelector(selector: any): void {
	// Patch helper methods that generate strings.
	if (selector?.constructor?.prototype?.getScopeText) {
		patchSelectorMethod(selector.constructor.prototype, "getScopeText", (orig) => function patchedGetScopeText() {
			const api = getCurrentI18n();
			return api ? tUiLine(api, orig.call(this)) : orig.call(this);
		});
	}
	if (selector?.constructor?.prototype?.getScopeHintText) {
		patchSelectorMethod(selector.constructor.prototype, "getScopeHintText", (orig) => function patchedGetScopeHintText() {
			const api = getCurrentI18n();
			return api ? tUiLine(api, orig.call(this)) : orig.call(this);
		});
	}

	// Update already-created Text nodes if present.
	try {
		if (selector.scopeText?.setText && selector.getScopeText) selector.scopeText.setText(selector.getScopeText());
		if (selector.scopeHintText?.setText && selector.getScopeHintText) selector.scopeHintText.setText(selector.getScopeHintText());
	} catch {
		// ignore
	}

	try {
		const api = getCurrentI18n();
		if (!api) return;
		// Pi 0.80.8+ /model dynamically adds refresh-status Text nodes in
		// updateList() after background refreshModels() completes. Re-localize
		// the list container on every update so "Model catalogs refreshed."
		// and failure notices follow the active locale.
		if (selector?.constructor?.prototype?.updateList) {
			patchSelectorMethod(selector.constructor.prototype, "updateList", (orig) => function patchedUpdateList() {
				const out = orig.call(this);
				const curApi = getCurrentI18n();
				if (curApi) localizeTextTree(this.listContainer, curApi);
				return out;
			});
		}
		localizeTextTree(selector, api);
		// Re-run the now-patched updateList once so the initial refresh-status
		// Text node (already rendered before patch) follows the locale too.
		try { selector.updateList?.(); } catch { /* ignore */ }
	} catch {
		// ignore
	}
}

function patchSettingsSelector(selector: any): void {
	try {
		const api = getCurrentI18n();
		if (!api) return;

		// Best: data-level patch of settings items (stable ids + labels/descriptions).
		const list = selector?.settingsList;
		if (Array.isArray(list?.items)) {
			for (const item of list.items) {
				if (typeof item?.label === "string") item.label = translateUiText(api, item.label);
				if (typeof item?.description === "string") item.description = translateUiText(api, item.description);

				if (typeof item?.submenu === "function" && !(item as any).__pi_i18n_submenu_patched__) {
					(item as any).__pi_i18n_submenu_patched__ = true;
					const origSubmenu = item.submenu;
					item.submenu = function patchedSubmenu(currentValue: any, done: any) {
						const sub = origSubmenu.call(this, currentValue, done);
						if (sub?.settingsList) patchSettingsSelector(sub);
						patchRenderableComponent(sub);
						localizeTextTree(sub, api);
						return sub;
					};
				}
			}
		}

		// Enum values ("fullscreen", "true", …) are whole-line-only keys, so the
		// render-line fallback never localizes a settings row's value. Patch
		// renderMainList to display the translated currentValue while keeping the
		// stored value verbatim: activateItem() cycles via values.indexOf(currentValue)
		// and submenus pre-select via value equality, so translating in place would
		// break cycling and re-open with the wrong selection.
		if (list?.constructor?.prototype?.renderMainList) {
			patchSelectorMethod(list.constructor.prototype, "renderMainList", (orig) => function patchedRenderMainList(width: number) {
				const curApi = getCurrentI18n();
				if (!curApi) return orig.call(this, width);
				const translated = new Map<any, string>();
				try {
					for (const item of this.items ?? []) {
						if (typeof item?.currentValue !== "string") continue;
						// No width guard here: values are not pre-sized lines — the
						// upstream render truncates them to the free width itself.
						// tUiLine's keep-original-width rule would clip translations
						// wider than the source token (all → 全…).
						const s = String(item.currentValue);
						const next = tSelector(curApi, tCore(curApi, s));
						if (next !== s) {
							translated.set(item, item.currentValue);
							item.currentValue = next;
						}
					}
					return orig.call(this, width);
				} finally {
					for (const [item, original] of translated) item.currentValue = original;
				}
			});
		}

		// Fallback: patch hint-row producer in SettingsList.
		if (list?.constructor?.prototype?.addHintLine) {
			patchSelectorMethod(list.constructor.prototype, "addHintLine", (orig) => function patchedAddHintLine(lines: string[], width: number) {
				orig.call(this, lines, width);
				const curApi = getCurrentI18n();
				if (!curApi || !Array.isArray(lines) || lines.length === 0) return;
				const idx = lines.length - 1;
				if (typeof lines[idx] === "string") lines[idx] = tUiLine(curApi, lines[idx]);
			});
		}

		localizeTextTree(selector, api);
	} catch {
		// ignore
	}
}

function patchScopedModelsSelector(selector: any): void {
	try {
		const api = getCurrentI18n();
		if (!api) return;

		if (selector?.constructor?.prototype?.getFooterText) {
			patchSelectorMethod(selector.constructor.prototype, "getFooterText", (orig) => function patchedGetFooterText() {
				const curApi = getCurrentI18n();
				const out = orig.call(this);
				return curApi ? tUiLine(curApi, out) : out;
			});
		}

		if (selector?.constructor?.prototype?.updateList) {
			patchSelectorMethod(selector.constructor.prototype, "updateList", (orig) => function patchedUpdateList() {
				const out = orig.call(this);
				const curApi = getCurrentI18n();
				if (curApi) localizeTextTree(this, curApi);
				return out;
			});
		}

		localizeTextTree(selector, api);
	} catch {
		// ignore
	}
}

/** Test seam: exposes the blacklist enforcement (same function installCoreHacks uses). */
export function patchRenderableComponentForTest(component: any): void {
	patchRenderableComponent(component);
}

function patchRenderableComponent(component: any): void {
	const proto = component?.constructor?.prototype;
	const ctorName = component?.constructor?.name ?? "component";
	if (!proto?.render) return;
	if (NEVER_LOCALIZE_TEXT_TREE_COMPONENTS.has(ctorName)) return;
	if (ctorName === "TreeSelectorComponent" && component.treeList && component.labelInputContainer) {
		const api = getCurrentI18n();
		if (!api) return;
		for (const child of component.children) {
			if (child.constructor?.name === "TreeHelp") patchRenderableComponent(child);
			if (child.constructor?.name === "Text") localizeTextTree(child, api);
		}
		return;
	}
	patchSelectorMethod(proto, "render", (orig) => function patchedRender(width: number) {
		const api = getCurrentI18n();
		if (api) {
			// Translate the un-wrapped source text first: a long phrase split
			// across wrapped lines would never match a dictionary entry.
			localizeSourceTextNodes(this, api);
		}
		const suffix = ctorName === "ThinkingSelectorComponent" && api
			? getCoreHackPack(api.getLocale())?.exact[" · default"] : undefined;
		const defaults = suffix ? (this.allItems ?? []).filter((item: any) => item.description?.endsWith(" · default")) : [];
		const original = defaults.map((item: any) => item.description);
		let lines;
		try {
			for (const item of defaults) item.description = item.description.replace(/ · default$/, suffix);
			lines = orig.call(this, width);
		} finally {
			defaults.forEach((item: any, index: number) => { item.description = original[index]; });
		}
		if (!api || !Array.isArray(lines)) return lines;
		return lines.map((l: any) => (typeof l === "string" ? tUiLine(api, l) : l));
	});
}

function patchLoginDialogPrototype(proto: any): void {
	patchMethod(
		proto,
		"render",
		(orig) =>
			function patchedLoginDialogRender(this: any, width: number) {
				let lines: any;
				try {
					lines = orig.call(this, width);
				} catch (error) {
					// Login state and OAuth polling must survive an upstream TUI renderer failure.
					probeHook("interactive.loginDialog.render", "unsafe", String(error));
					return [];
				}
				const api = getCurrentI18n();
				if (!api || !Array.isArray(lines)) return lines;
				try {
					const translated = lines.map((line: any) => (typeof line === "string" ? tUiLine(api, line) : line));
					probeHit("interactive.loginDialog.render", translated.some((line: any, index: number) => line !== lines[index]));
					return translated;
				} catch (error) {
					probeHook("interactive.loginDialog.render", "unsafe", String(error));
					return lines;
				}
			},
		"interactive.loginDialog.render",
	);
}

export function patchLoginDialogRenderForTest(proto: any, i18n: I18nApi): void {
	setCurrentI18n(i18n);
	patchLoginDialogPrototype(proto);
}

export function patchSettingsListForTest(list: any, i18n: I18nApi): void {
	setCurrentI18n(i18n);
	patchSettingsSelector({ settingsList: list });
}

// Localize a custom UI component (e.g. /llama LlamaView) returned by an
// extension's showExtensionCustom factory. Patches the instance's render so
// each rendered line passes through tUiLine; render failures degrade to the
// original lines and never reject the host's custom-UI Promise.
const LEGACY_LLAMA_STATIC_LABELS = new Set(["llama.cpp models", "Loading model", "Download model…"]);

function patchCustomComponentRender(component: any, api: I18nApi, staticLabelsOnly: boolean): void {
	if (!component) return;
	const ctorName = component?.constructor?.name;
	// Never localize transcript/message payload components, same guard as
	// patchRenderableComponent — custom UIs should not rewrite message text.
	if (ctorName && NEVER_LOCALIZE_TEXT_TREE_COMPONENTS.has(ctorName)) return;
	const renderFn = component.render;
	if (typeof renderFn !== "function") return;
	if ((renderFn as any).__pi_i18n_custom_render__) return;
	const patched = function patchedCustomRender(this: any, width: number) {
		let lines: any;
		try {
			lines = renderFn.call(this, width);
		} catch (e) {
			probeHook("interactive.showExtensionCustom", "unsafe", String(e));
			throw e; // surface to host render loop; localization never swallows render errors silently
		}
		const cur = getCurrentI18n() ?? api;
		if (!cur || !Array.isArray(lines)) return lines;
		try {
			return lines.map((l: any) => (typeof l === "string" && (!staticLabelsOnly || LEGACY_LLAMA_STATIC_LABELS.has(l)) ? tUiLine(cur, l) : l));
		} catch (e) {
			probeHook("interactive.showExtensionCustom", "unsafe", String(e));
			return lines;
		}
	};
	(patched as any).__pi_i18n_custom_render__ = true;
	(patched as any).__pi_i18n_original__ = renderFn;
	component.render = patched;
	// Localize any already-attached Text children (titles, hints).
	if (!staticLabelsOnly) localizeTextTree(component, api);
}

export async function installCoreHacks(i18n: I18nApi): Promise<{ ok: boolean; reason?: string }> {
	const state = getState();
	setCurrentI18n(i18n);

	// -------------------------------------------------------------------------
	// Slash command description localization
	// Primary: patch core's BUILTIN_SLASH_COMMANDS in-place
	// Fallback: autocomplete output patch (below) still localizes what the user sees
	// -------------------------------------------------------------------------
	try {
		const res = await patchCoreBuiltinSlashCommandDescriptions(i18n);
		// pi-di18n 修复：原 pi-i18n 写死 isZhTw() 守卫，导致 zh-CN 等所有非繁中 locale
		// 直接落入 none 分支，slash 描述本地化从未对这些 locale 生效。
		// 改为：只要是本地化 locale（非 en），就走 primary/fallback 判定。
		if (isLocalizedLocale(i18n.getLocale())) {
			if (res.ok) setSlashDescMode("primary");
			else setSlashDescMode("fallback", res.reason ?? "core patch made no changes");
		} else {
			setSlashDescMode("none");
		}
	} catch (e) {
		setSlashDescMode(isLocalizedLocale(i18n.getLocale()) ? "fallback" : "none", String(e));
	}

	// theme.fg translates key names at the source. It must run before the
	// render-result patches below (showSelector/handleEvent/localizeTextTree),
	// so those layers already see translated keys and cannot mis-rewrite them.
	let patchedAny = false;
	try {
		if (await patchThemeFg()) patchedAny = true;
	} catch (e) {
		probeHook("theme.fg", "unsafe", String(e));
	}

	const reasons: string[] = [];
	let hasStackedExtensionDialogs = false;

	// -------------------------------------------------------------------------
	// Patch InteractiveMode (status/warn/error + selector UIs)
	// -------------------------------------------------------------------------
	try {
		// Interactive mode only. If module path changes, we fail closed.
		const runtime = await importFromPiRuntime("modes/interactive/interactive-mode.js");
		const mod: any = runtime?.runtime ? runtime.mod : await importFromPiCodingAgentDist("modes/interactive/interactive-mode.js");
		const InteractiveMode = mod?.InteractiveMode;
		if (InteractiveMode?.prototype) {
			patchedAny = true;
			hasStackedExtensionDialogs = typeof InteractiveMode.prototype.pushExtensionDialog === "function";
			const extensionNotifications = new WeakSet<object>();
			const importingSessions = new WeakSet<object>();
			const treeSelection = new AsyncLocalStorage<{ mode: object; openSummaryEditor: boolean }>();

			patchMethod(InteractiveMode.prototype, "showStatus", (orig) =>
				function patchedShowStatus(this: any, message: string) {
					const api = getCurrentI18n();
					const next = api && !extensionNotifications.has(this) ? tCore(api, message) : message;
					probeHit("interactive.showStatus", next !== message);
					return orig.call(this, next);
				},
				"interactive.showStatus",
			);
			patchMethod(InteractiveMode.prototype, "showWarning",
				(orig) => patchDiagnosticText(orig, "Warning", "interactive.showWarning", extensionNotifications),
				"interactive.showWarning",
			);
			patchMethod(InteractiveMode.prototype, "addCacheMissNotice", (orig) =>
				function patchedAddCacheMissNotice(this: any, miss: any) {
					const api = getCurrentI18n();
					let before = -1;
					try {
						const children = this?.chatContainer?.children;
						if (Array.isArray(children)) before = children.length;
					} catch (e) {
						// Snapshot failure must not prevent the upstream method from running.
						probeHook("interactive.addCacheMissNotice", "unsafe", String(e));
					}
					let ret: any;
					try {
						ret = orig.call(this, miss);
					} catch (e) {
						// Cache miss notice is diagnostic UI only. A core TUI failure must not
						// abort the session or change the cache accounting result.
						probeHook("interactive.addCacheMissNotice", "unsafe", String(e));
						return;
					}
					if (!api || before < 0) return ret;
					try {
						const children = this?.chatContainer?.children;
						if (!Array.isArray(children)) return ret;
						for (let i = children.length - 1; i >= before; i--) {
							const child = children[i];
							if (typeof child?.setText !== "function") continue;
							const current = typeof child.getText === "function" ? child.getText() : child.text;
							if (typeof current !== "string") continue;
							if (typeof child.build === "function" && child.constructor?.name === "ThemedText") {
								const build = child.build;
								child.build = () => {
									const raw = build.call(child);
									if (!getState().installed) return raw;
									const parsed = parseCacheMissNotice(raw);
									if (!parsed) return raw;
									const translated = formatCacheMissNotice(getCurrentI18n()?.getLocale() ?? "en", parsed);
									probeHit("interactive.addCacheMissNotice", translated !== stripAnsi(raw));
									return raw.replace(stripAnsi(raw), translated);
								};
								break;
							}
							const parsed = parseCacheMissNotice(current);
							if (!parsed) continue;
							const translated = formatCacheMissNotice(api.getLocale(), parsed);
							const leading = current.match(/^(?:\u001b\[[0-?]*[ -/]*[@-~])+/)?.[0] ?? "";
							const trailing = current.match(/(?:\u001b\[[0-?]*[ -/]*[@-~])+$/)?.[0] ?? "";
							child.setText(`${leading}${translated}${trailing}`);
							probeHit("interactive.addCacheMissNotice", translated !== stripAnsi(current));
							break;
						}
					} catch (e) {
						// Keep the upstream English text when a Text component or renderer
						// rejects mutation. Never turn localization into a session failure.
						probeHook("interactive.addCacheMissNotice", "unsafe", String(e));
					}
					return ret;
				},
				"interactive.addCacheMissNotice",
			);
			// Pi builds these notice rows lazily to keep their theme colors current.
			for (const method of ["addCompactionCostNotice", "maybeShowThinkingDropNotice", "renderProjectTrustWarningIfNeeded"] as const) {
				patchMethod(InteractiveMode.prototype, method, (orig) =>
					function patchedThemedNotice(this: any, ...args: any[]) {
						const children = this.chatContainer?.children;
						const before = children?.length ?? 0;
						const result = orig.apply(this, args);
						const notice = children?.[children.length - 1];
						if (children?.length > before && notice?.constructor?.name === "ThemedText" && typeof notice.build === "function") {
							const build = notice.build;
							notice.build = function localizedNotice() {
								const raw = build.call(this);
								const api = getState().installed ? getCurrentI18n() : null;
								return api ? translateUiText(api, raw) : raw;
							};
						}
						return result;
					},
				);
			}
			patchMethod(InteractiveMode.prototype, "renderInitialMessages", (orig) =>
				function patchedRenderInitialMessages(this: any, ...args: any[]) {
					const header = this.builtInHeader;
					if (header?.constructor?.name === "BuiltInHeader" && typeof header.build === "function") {
						patchMethod(header, "build", (build) => function localizedHeader(this: any) {
							const raw: string = build.call(this);
							const api = getState().installed ? getCurrentI18n() : null;
							return api ? raw.split("\n").map((line) => translateUiText(api, line)).join("\n") : raw;
						});
						header.invalidate();
					}
					return orig.apply(this, args);
				},
			);
			patchMethod(InteractiveMode.prototype, "showError",
				(orig) => patchDiagnosticText(orig, "Error", "interactive.showError", extensionNotifications),
				"interactive.showError",
			);
			patchMethod(InteractiveMode.prototype, "setExtensionStatus", (orig) =>
				function patchedSetExtensionStatus(this: any, key: string, text?: string) {
					if (hasStackedExtensionDialogs) return orig.call(this, key, text);
					const api = getCurrentI18n();
					const next = api && typeof text === "string" ? tCore(api, text) : text;
					return orig.call(this, key, next);
				},
			);
			patchMethod(InteractiveMode.prototype, "showExtensionNotify", (orig) =>
				function patchedShowExtensionNotify(this: any, message: string, type?: string) {
					// Pi dispatches notifications synchronously through showStatus/showWarning/showError.
					extensionNotifications.add(this);
					try {
						return orig.call(this, message, type);
					} finally {
						extensionNotifications.delete(this);
					}
				},
			);
			const coreConfirm = Symbol("pi-di18n native confirmation");
			patchMethod(InteractiveMode.prototype, "showExtensionSelector", (orig) =>
				async function patchedShowExtensionSelector(this: any, title: string, options: any[], opts: any) {
					const selection = treeSelection.getStore();
					if (selection?.mode === this && title === "Summarize branch?") {
						const choice = await orig.call(this, title, options, opts);
						selection.openSummaryEditor = choice === "Summarize with custom prompt";
						return choice;
					}
					if (hasStackedExtensionDialogs && !opts?.[coreConfirm]) return orig.call(this, title, options, opts);
					const api = getCurrentI18n();
					if (!api) return orig.call(this, title, options, opts);
					const tTitle = hasStackedExtensionDialogs ? title : tUiLine(api, title);
					if (!Array.isArray(options) || options.some((o: any) => typeof o !== "string")) {
						return orig.call(this, tTitle, options, opts);
					}

					// Preserve a stable internal identity for every option while still showing
					// localized text in the selector. This avoids brittle reverse-mapping by
					// translated string equality and keeps command logic language-agnostic.
					const wrappedOptions = options.map((original: string) => {
						const translated = opts?.[coreConfirm]
							? getCoreHackPack(api.getLocale())?.exact[original] ?? original
							: tUiLine(api, original);
						return {
							original,
							translated,
							toString() {
								return translated;
							},
							valueOf() {
								return translated;
							},
						};
					});

					const chosen = await orig.call(this, tTitle, wrappedOptions, opts);
					if (chosen && typeof chosen === "object" && typeof (chosen as any).original === "string") {
						return (chosen as any).original;
					}
					if (typeof chosen === "string") {
						const match = wrappedOptions.find((p) => p.translated === chosen);
						return match?.original ?? chosen;
					}
					return chosen;
				},
			);
			patchMethod(InteractiveMode.prototype, "handleImportCommand", (orig) =>
				function patchedHandleImportCommand(this: any, text: string) {
					// Pi calls showExtensionConfirm synchronously, before its first await.
					// Clear the marker while the dialog is still pending.
					importingSessions.add(this);
					try {
						return orig.call(this, text);
					} finally {
						importingSessions.delete(this);
					}
				},
			);
			patchMethod(InteractiveMode.prototype, "showExtensionConfirm", (orig) =>
				function patchedShowExtensionConfirm(this: any, title: string, message: string, opts: any) {
					const api = getCurrentI18n();
					if (!api) return orig.call(this, title, message, opts);
					// Both callers get Pi's Yes/No labels. Only /import owns the prompt text.
					const nativeOpts = { ...opts, [coreConfirm]: true };
					if (importingSessions.has(this)) {
						title = getCoreHackPack(api.getLocale())?.exact[title] ?? title;
						message = translateSemanticBridge(api, message) ?? message;
					}
					return orig.call(this, title, message, nativeOpts);
				},
			);
			patchMethod(InteractiveMode.prototype, "showExtensionEditor", (orig) =>
				function patchedShowExtensionEditor(this: any, title: string, prefill: string | undefined) {
					const selection = treeSelection.getStore();
					if (selection?.mode === this && selection.openSummaryEditor && title === "Custom summarization instructions") {
						// Later session_tree extension callbacks can open their own prompts.
						selection.openSummaryEditor = false;
						const api = getCurrentI18n();
						if (api) title = tCore(api, title);
					}
					return orig.call(this, title, prefill);
				},
			);
			patchMethod(InteractiveMode.prototype, "handleBugCommand", (orig) =>
				function patchedHandleBugCommand(this: any, hint?: string) {
					// /bug opens its initial editor before awaiting input.
					const result = orig.call(this, hint);
					const api = getCurrentI18n();
					const dialog = this.editorContainer?.children?.at(-1);
					if (api && dialog?.constructor?.name === "ExtensionEditorComponent") {
						// Pi supplies the title and description before the editable buffer.
						localizeSourceTextNodes({ children: dialog.children.slice(2, 5) }, api);
					}
					return result;
				},
			);
			// Pi 0.81 /llama and other extension custom UIs render through
			// showExtensionCustom. Wrap the factory so the returned component's
			// render() output is localized line-by-line, and a render throw
			// degrades to the original lines instead of rejecting the Promise
			// or killing the custom UI loop.
			patchMethod(InteractiveMode.prototype, "showExtensionCustom", (orig) =>
				function patchedShowExtensionCustom(this: any, factory: any, options: any) {
					const api = getCurrentI18n();
					if (!api) return orig.call(this, factory, options);
					const wrappedFactory = (...args: any[]) => {
						const component = factory(...args);
						try {
							// Keep the legacy /llama renderer, with arbitrary extension
							// components in the stacked-dialog host owning their own text.
							if (!hasStackedExtensionDialogs || component?.constructor?.name === "LlamaView") {
								patchCustomComponentRender(component, api, hasStackedExtensionDialogs);
							}
						} catch {
							// ignore: best-effort localization
						}
						return component;
					};
					return orig.call(this, wrappedFactory, options);
				},
				"interactive.showExtensionCustom",
			);
			patchMethod(InteractiveMode.prototype, "handleEvent", (orig) =>
				function patchedHandleEvent(this: any, event: any) {
					const api = getCurrentI18n();
					if (api) {
						const prevDefaultThinking = this.defaultHiddenThinkingLabel;
						this.defaultWorkingMessage = tCore(api, "Working...");
						this.defaultHiddenThinkingLabel = tCore(api, "Thinking...");
						if (this.hiddenThinkingLabel === prevDefaultThinking || this.hiddenThinkingLabel === "Thinking...") {
							this.hiddenThinkingLabel = this.defaultHiddenThinkingLabel;
						}
					}
					const result = orig.call(this, event);
					try {
						const cur = getCurrentI18n();
						if (cur) {
							localizeTextTree(this.statusContainer, cur);
						}
					} catch {
						// ignore
					}
					return result;
				},
			);
			for (const [method, translate] of [
				["handleNameCommand", localizeSessionName],
				["handleSessionCommand", localizeSessionInfo],
			] as const) {
				const probeId = `interactive.${method}`;
				patchMethod(InteractiveMode.prototype, method, (orig) =>
					function patchedSessionText(this: any, ...args: any[]) {
						const start = this.chatContainer?.children?.length ?? 0;
						const result = orig.apply(this, args);
						for (const child of this.chatContainer?.children?.slice(start) ?? []) {
							localizeBuiltText(child, probeId, translate);
						}
						return result;
					},
					probeId,
				);
			}
			patchMethod(InteractiveMode.prototype, "handleHotkeysCommand", (orig) =>
				function patchedHandleHotkeysCommand(this: any, ...args: any[]) {
					const start = this.chatContainer?.children?.length ?? 0;
					const result = orig.apply(this, args);
					const api = getCurrentI18n();
					if (!api) return result;
					try {
						const children = this.chatContainer?.children?.slice(start) ?? [];
						for (const child of children) {
							if (child?.constructor?.name !== "ThemedText" && child?.constructor?.name !== "Text") continue;
							localizeBuiltText(child, "interactive.handleHotkeysCommand", (current, raw) => {
								if (stripAnsiForMatch(raw).trim() !== "Keyboard Shortcuts") return raw;
								return raw.replace("Keyboard Shortcuts", tCore(current, "Keyboard Shortcuts"));
							});
						}
						localizeHotkeysMarkdown({ children }, api);
					} catch (error) {
						probeHook("interactive.handleHotkeysCommand", "unsafe", String(error));
					}
					return result;
				},
				"interactive.handleHotkeysCommand",
			);


			// Patch selector pipeline so we can patch components after construction.
			patchMethod(InteractiveMode.prototype, "showSelector", (orig) =>
				function patchedShowSelector(this: any, create: any) {
					const wrapped = (done: any) => {
						const res = create(done);
						try {
							const comp = res?.component;
							const name = comp?.constructor?.name;
							if (name === "SessionSelectorComponent") patchSessionSelector(comp);
							else if (name === "ModelSelectorComponent") patchModelSelector(comp);
							else if (name === "SettingsSelectorComponent") patchSettingsSelector(comp);
							else if (name === "ScopedModelsSelectorComponent") patchScopedModelsSelector(comp);
							else if (name === "TreeSelectorComponent") {
								// The native summary editor opens after the selection callback awaits a choice.
								patchMethod(comp.treeList, "onSelect", (select) => (...args: any[]) =>
									treeSelection.run({ mode: this, openSummaryEditor: false },
										() => select.apply(comp.treeList, args)));
							}
							patchRenderableComponent(comp);
							probeHit("interactive.showSelector", true);
						} catch {
							// ignore
						}
						return res;
					};
					return orig.call(this, wrapped);
				},
				"interactive.showSelector",
			);
		} else {
			probeHook("interactive.showStatus", "notFound", "interactive-mode not available");
			probeHook("interactive.showSelector", "notFound", "interactive-mode not available");
			reasons.push("interactive-mode not available");
		}
	} catch (e) {
		probeHook("interactive.showStatus", "unsafe", String(e));
		probeHook("interactive.showSelector", "unsafe", String(e));
		reasons.push(`interactive-mode patch failed: ${String(e)}`);
	}

	// Pi places the keyboard hint third from last in each extension dialog,
	// followed by a spacer and the bottom border.
	try {
		const classes = await getRuntimeExtensionComponentClasses();
		for (const cls of classes) {
			patchMethod(cls.prototype, "render", (orig) =>
				function patchedExtensionRender(this: any, width: number) {
					const api = getCurrentI18n();
					const hint = this.children.at(-3);
					if (!api || hint?.constructor?.name !== "Text") return orig.call(this, width);

					const exact = getCoreHackPack(api.getLocale())?.exact;
					const original = hint.text;
					const actions = / (?:navigate|select|submit|newline|cancel|external editor)(?=\x1b| {2}|$)/g;
					const translated = original.replace(actions, (action: string) => exact?.[action] ?? action);
					if (translated === original) return orig.call(this, width);
					hint.setText(translated);
					try {
						return orig.call(this, width);
					} finally {
						hint.setText(original);
					}
				},
			);
			patchedAny = true;
		}
		if (classes.length === 0) {
			probeHook("extension.component.render", "notFound", "extension component classes not available");
		} else {
			probeHit("extension.component.render", true);
		}
	} catch (e) {
		probeHook("extension.component.render", "unsafe", String(e));
		reasons.push(`extension component patch failed: ${String(e)}`);
	}

	// Login dialogs are attached directly to the editor container rather than
	// flowing through showSelector, so patch their renderer independently.
	try {
		const loginRuntime = await importFromPiRuntime("modes/interactive/components/login-dialog.js");
		const loginMod: any = loginRuntime?.runtime ? loginRuntime.mod : await importFromPiCodingAgentDist("modes/interactive/components/login-dialog.js");
		const LoginDialogComponent = loginMod?.LoginDialogComponent;
		if (LoginDialogComponent?.prototype?.render) {
			patchedAny = true;
			patchLoginDialogPrototype(LoginDialogComponent.prototype);
		} else {
			probeHook("interactive.loginDialog.render", "notFound", "login-dialog not available");
			reasons.push("login-dialog not available");
		}
	} catch (error) {
		probeHook("interactive.loginDialog.render", "unsafe", String(error));
		reasons.push(`login-dialog patch failed: ${String(error)}`);
	}

	// -------------------------------------------------------------------------
	// Patch Loader updates (covers compaction loader labels and similar runtime messages)
	// -------------------------------------------------------------------------
	try {
		const loaderPrototype = Loader?.prototype as any;
		if (typeof loaderPrototype?.updateDisplay === "function") {
			patchedAny = true;
			patchMethod(loaderPrototype, "updateDisplay", (orig) =>
				function patchedUpdateDisplay(this: any) {
					const api = getCurrentI18n();
					if (!api || typeof this?.message !== "string") return orig.call(this);
					const prev = this.message;
					const next = tUiLine(api, prev);
					this.message = next;
					probeHit("loader.updateDisplay", next !== prev);
					try {
						return orig.call(this);
					} finally {
						this.message = prev;
					}
				},
				"loader.updateDisplay",
			);
		} else {
			probeHook("loader.updateDisplay", "notFound", "Loader not available");
			reasons.push("Loader not available");
		}
	} catch (e) {
		probeHook("loader.updateDisplay", "unsafe", String(e));
		reasons.push(`loader patch failed: ${String(e)}`);
	}

	// -------------------------------------------------------------------------
	// Patch autocomplete provider (slash command list) - independent of InteractiveMode
	// -------------------------------------------------------------------------
	try {
		// Use the pi-tui instance we imported statically (avoids brittle core resolution).
		if (CombinedAutocompleteProvider?.prototype) {
			patchedAny = true;
			patchMethod(CombinedAutocompleteProvider.prototype, "getSuggestions", (orig) =>
				async function patchedGetSuggestions(this: any, lines: string[], cursorLine: number, cursorCol: number, options: any) {
					const res = await orig.call(this, lines, cursorLine, cursorCol, options);
					if (!res || typeof res.prefix !== "string" || !res.prefix.startsWith("/")) return res;
					if (!Array.isArray(res.items)) return res;
					const api = getCurrentI18n();
					if (!api) return res;
					let translated = false;
					const items = res.items.map((it: any) => {
						const next = tSlashDesc(api, it);
						if (next !== it?.description) translated = true;
						return { ...it, description: next };
					});
					probeHit("autocomplete.getSuggestions", translated);
					return {
						...res,
						items,
					};
				},
				"autocomplete.getSuggestions",
			);
		} else {
			probeHook("autocomplete.getSuggestions", "notFound", "CombinedAutocompleteProvider not available");
			reasons.push("CombinedAutocompleteProvider not available");
		}
	} catch (e) {
		probeHook("autocomplete.getSuggestions", "unsafe", String(e));
		reasons.push(`autocomplete patch failed: ${String(e)}`);
	}

	// Register the bridge before any command lazily translates through it.
	const templates = getSemanticBridgeTemplates();
	probeHook("semantic-bridge", templates.length > 0 ? "matched" : "notFound",
		templates.length > 0 ? `${templates.length} templates` : "no valid templates");
	state.installed = patchedAny;
	return patchedAny ? { ok: true } : { ok: false, reason: reasons[0] ?? "no patches applied" };
}

export async function uninstallCoreHacks(): Promise<{ ok: boolean; reason?: string }> {
	const state = getState();
	if (!state.installed && !state.original?.slashDescs) return { ok: true };
	state.installed = false;

	let restoredAny = false;
	const reasons: string[] = [];

	const restore = (proto: any, name: string) => {
		const cur = proto?.[name];
		const orig = (cur as any)?.__pi_i18n_original__;
		if (typeof orig === "function") {
			proto[name] = orig;
			restoredAny = true;
		}
	};

	// Built-in slash command descriptions
	try {
		const originals = state.original?.slashDescs;
		if (originals) {
			const slashRuntime = await importFromPiRuntime("core/slash-commands.js");
			const mod: any = slashRuntime && slashRuntime.runtime ? undefined : await importFromPiCodingAgentDist("core/slash-commands.js");
			const list: any[] | undefined = mod?.BUILTIN_SLASH_COMMANDS;
			if (Array.isArray(list)) {
				for (const cmd of list) {
					if (!cmd || typeof cmd.name !== "string") continue;
					if (Object.prototype.hasOwnProperty.call(originals, cmd.name)) {
						cmd.description = originals[cmd.name];
						restoredAny = true;
					}
				}
			} else {
				reasons.push("BUILTIN_SLASH_COMMANDS not available");
			}
		}
	} catch (e) {
		reasons.push(`slash description restore failed: ${String(e)}`);
	}

	// InteractiveMode patches
	try {
		const runtime = await importFromPiRuntime("modes/interactive/interactive-mode.js");
		const mod: any = runtime?.runtime ? runtime.mod : await importFromPiCodingAgentDist("modes/interactive/interactive-mode.js");
		const InteractiveMode = mod?.InteractiveMode;
		if (InteractiveMode?.prototype) {
			restore(InteractiveMode.prototype, "createBaseAutocompleteProvider");
			restore(InteractiveMode.prototype, "showStatus");
			restore(InteractiveMode.prototype, "showWarning");
			restore(InteractiveMode.prototype, "showError");
			restore(InteractiveMode.prototype, "addCacheMissNotice");
			restore(InteractiveMode.prototype, "addCompactionCostNotice");
			restore(InteractiveMode.prototype, "maybeShowThinkingDropNotice");
			restore(InteractiveMode.prototype, "renderProjectTrustWarningIfNeeded");
			restore(InteractiveMode.prototype, "renderInitialMessages");
			restore(InteractiveMode.prototype, "setExtensionStatus");
			restore(InteractiveMode.prototype, "showExtensionNotify");
			restore(InteractiveMode.prototype, "showExtensionSelector");
			restore(InteractiveMode.prototype, "showExtensionConfirm");
			restore(InteractiveMode.prototype, "handleImportCommand");
			restore(InteractiveMode.prototype, "showExtensionEditor");
			restore(InteractiveMode.prototype, "handleBugCommand");
			restore(InteractiveMode.prototype, "showExtensionCustom");
			restore(InteractiveMode.prototype, "handleEvent");
			restore(InteractiveMode.prototype, "showSelector");
			restore(InteractiveMode.prototype, "handleHotkeysCommand");
			restore(InteractiveMode.prototype, "handleNameCommand");
			restore(InteractiveMode.prototype, "handleSessionCommand");
		} else {
			reasons.push("interactive-mode not available");
		}
	} catch (e) {
		reasons.push(`interactive-mode restore failed: ${String(e)}`);
	}

	// Selector prototypes are found lazily when a selector is first opened.
	for (const restoreSelector of state.selectorRestores ?? []) restoreSelector();
	state.selectorRestores?.clear();

	// Extension prompt component render patches
	try {
		const classes = await getRuntimeExtensionComponentClasses();
		for (const cls of classes) restore(cls.prototype, "render");
	} catch (e) {
		reasons.push(`extension component restore failed: ${String(e)}`);
	}

	// Login dialog patch
	try {
		const loginRuntime = await importFromPiRuntime("modes/interactive/components/login-dialog.js");
		const loginMod: any = loginRuntime?.runtime ? loginRuntime.mod : await importFromPiCodingAgentDist("modes/interactive/components/login-dialog.js");
		const LoginDialogComponent = loginMod?.LoginDialogComponent;
		if (LoginDialogComponent?.prototype) restore(LoginDialogComponent.prototype, "render");
	} catch (e) {
		reasons.push(`login-dialog restore failed: ${String(e)}`);
	}

	// Loader patch
	try {
		if (Loader?.prototype) {
			restore(Loader.prototype, "updateDisplay");
		}
	} catch (e) {
		reasons.push(`loader restore failed: ${String(e)}`);
	}

	// Autocomplete provider patch
	try {
		// Use the pi-tui instance we imported statically (avoids brittle core resolution).
		if (CombinedAutocompleteProvider?.prototype) {
			restore(CombinedAutocompleteProvider.prototype, "getSuggestions");
		}
	} catch (e) {
		reasons.push(`autocomplete restore failed: ${String(e)}`);
	}

	// theme.fg patch (backing instance or Theme prototype)
	try {
		const target = state.original?.themeFgTarget;
		if (target) restore(target, "fg");
	} catch (e) {
		reasons.push(`theme.fg restore failed: ${String(e)}`);
	}

	state.original = undefined;
	setSlashDescMode("none");

	return restoredAny ? { ok: true } : { ok: false, reason: reasons[0] ?? "no patches restored" };
}
