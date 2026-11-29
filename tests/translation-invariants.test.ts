import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { I18nRegistry } from "../src/registry";
import { translateUiLineForTest } from "../src/core-hacks";

/**
 * Property tests for the TUI line translation pipeline.
 *
 * Each property is an invariant distilled from a real defect found while
 * shipping 0.2.5 (ANSI wrapping, leading indentation, greedy KEY capture) or
 * from the en-fallback identity precondition. Unlike the regression cases in
 * semantic-bridge.test.ts, these generate thousands of inputs biased toward
 * the hard boundary (exact keys, key variants, ANSI, padding) so the next
 * upstream rendering change that breaks the invariant fails here before it
 * reaches a real terminal.
 */

const LOCALES = join(process.cwd(), "locales");
function registry(locale: string): I18nApiLike {
	const r = new I18nRegistry({ locale, fallbackLocale: "en" });
	for (const f of ["en", locale]) r.registerBundle(JSON.parse(readFileSync(join(LOCALES, `${f}.json`), "utf-8")));
	return r as unknown as I18nApiLike;
}
type I18nApiLike = Parameters<typeof translateUiLineForTest>[0];

// --- generators -------------------------------------------------------------
const noAnsi = fc.string({ maxLength: 60 }).filter((s) => !/\x1b/.test(s));
const nonBlank = noAnsi.filter((s) => s.trim() === s && s.length > 0);
const padding = fc.constantFrom("", " ", "  ", "\t", " \u00a0");
const ansiOpen = fc.constantFrom("\x1b[2m", "\x1b[38;5;102m", "\x1b[1m", "\x1b[3m");
const ansiClose = fc.constantFrom("\x1b[22m", "\x1b[39m", "\x1b[0m", "\x1b[23m");

/** Every English key across all exact packs, plus padding/ANSI/context variants. */
function exactKeyVariants(): fc.Arbitrary<string> {
	const keys: string[] = [];
	for (const f of readdirSync("src/core-hacks-locales")) {
		if (!f.endsWith(".json") || f === "semantic-bridge.json") continue;
		keys.push(...Object.keys(JSON.parse(readFileSync(join("src/core-hacks-locales", f), "utf-8")).exact));
	}
	const bridge = JSON.parse(readFileSync("src/core-hacks-locales/semantic-bridge.json", "utf-8")) as { templates: Array<{ pattern: string }> };
	for (const t of bridge.templates) keys.push(t.pattern.replace(/\{[a-zA-Z0-9_]+\}/g, "escape"));
	return fc.constantFrom(...keys).chain((k) =>
		fc.tuple(padding, fc.constant(k), padding, fc.boolean()).map(([a, key, c, wrap]) => {
			const body = a + key + c;
			return wrap ? `\x1b[2m${body}\x1b[22m` : body;
		}),
	);
}
const lineArb = fc.oneof(noAnsi, exactKeyVariants(), fc.tuple(padding, nonBlank, padding).map(([a, b, c]) => a + b + c));

const RUNS = 2000;

describe("translation pipeline invariants (property-based)", () => {
	const zh = registry("zh-CN");
	const tw = registry("zh-TW");
	const en = registry("en");

	it("en is the identity: any line translates to itself", () => {
		fc.assert(fc.property(lineArb, (s) => translateUiLineForTest(en, s) === s), { numRuns: RUNS });
	});

	for (const [name, api] of [["zh-CN", zh], ["zh-TW", tw]] as const) {
		it(`${name}: leading and trailing whitespace are preserved verbatim`, () => {
			fc.assert(
				fc.property(fc.tuple(padding, nonBlank, padding), ([a, b, c]) => {
					const out = translateUiLineForTest(api, a + b + c);
					return out.match(/^\s*/)![0] === a && out.match(/\s*$/)![0] === c;
				}),
				{ numRuns: RUNS },
			);
		});

		it(`${name}: a single ANSI wrapper around the line is preserved verbatim`, () => {
			fc.assert(
				fc.property(fc.tuple(ansiOpen, fc.tuple(padding, nonBlank, padding).map(([a, b, c]) => a + b + c), ansiClose), ([open, body, close]) => {
					const out = translateUiLineForTest(api, open + body + close);
					return out.startsWith(open) && out.endsWith(close);
				}),
				{ numRuns: RUNS },
			);
		});

		it(`${name}: translation never invents or drops a line break`, () => {
			fc.assert(
				fc.property(noAnsi, (s) => {
					const out = translateUiLineForTest(api, s);
					return (out.match(/\n/g)?.length ?? 0) === (s.match(/\n/g)?.length ?? 0);
				}),
				{ numRuns: RUNS },
			);
		});
	}

	it("KEY placeholders only ever capture valid key-name segments", () => {
		const bridge = JSON.parse(readFileSync("src/core-hacks-locales/semantic-bridge.json", "utf-8")) as {
			templates: Array<{ pattern: string; params: Record<string, string> }>;
		};
		const segment = "(?:[a-z0-9]+|alt|option|ctrl|shift|super|escape|esc|enter|tab|up|down|left|right|home|end|pageup|pagedown|delete|backspace|insert|f(?:[1-9]|1[0-2]))";
		const validKey = new RegExp(`^${segment}(?:[+/]${segment})*$`);
		const escapeRe = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		for (const t of bridge.templates) {
			const keyParams = Object.entries(t.params).filter(([, v]) => v === "KEY").map(([k]) => k);
			if (keyParams.length === 0) continue;
			// Rebuild the compiled regex the same way the bridge does (literal text escaped).
			let source = "^";
			let last = 0;
			for (const m of t.pattern.matchAll(/\{([a-zA-Z0-9_]+)\}/g)) {
				source += escapeRe(t.pattern.slice(last, m.index));
				source += keyParams.includes(m[1]) ? `(?<${m[1]}>${segment}(?:[+/]${segment})*)` : `(?<${m[1]}>.+)`;
				last = m.index + m[0].length;
			}
			source += escapeRe(t.pattern.slice(last)) + "$";
			const re = new RegExp(source);
			const gen = fc.tuple(...keyParams.map(() => fc.tuple(fc.constantFrom("ctrl", "alt", "shift", "escape", "enter", "tab", "a", "f5"), fc.constantFrom("+", "/"), fc.constantFrom("c", "left", "x", "up", "7")))) as fc.Arbitrary<Array<[string, string, string]>>;
			fc.assert(
				fc.property(gen, (parts) => {
					let line = t.pattern;
					parts.forEach(([m, sep, k], i) => { line = line.replace(`{${keyParams[i]}}`, `${m}${sep}${k}`); });
					for (const m of t.pattern.matchAll(/\{([a-zA-Z0-9_]+)\}/g)) line = line.replace(`{${m[1]}}`, "fill");
					const match = re.exec(line);
					expect(match, line).not.toBeNull();
					for (const name of keyParams) expect(match!.groups![name], line).toMatch(validKey);
				}),
				{ numRuns: 300 },
			);
		}
	});
});

describe("prototype-key lookups (deterministic regression for the 0.2.3-era bug)", () => {
	it("lines named after Object.prototype members neither leak native source nor crash", () => {
		const tw = registry("zh-TW");
		const cn = registry("zh-CN");
		for (const s of ["__proto__", "constructor", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable"]) {
			for (const api of [tw, cn]) {
				const out = translateUiLineForTest(api, s);
				expect(out, s).not.toMatch(/native code/);
				expect(out, s).toBe(s); // none of these are translation keys; must pass through verbatim
			}
		}
	});
});
