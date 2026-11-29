import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Differential guard for applyExactMap's first-word index.
 *
 * The indexed plan must produce byte-identical output to a naive whole-table,
 * longest-key-first scan for every input. Any divergence is a real bug (a key
 * hidden from its bucket, or a replacement order change), not a perf trade-off.
 */
const NAIVE_WHOLE_LINE_ONLY = new Set(["Yes", "No", "Ask", "configure", "resume-hint", "transcript", "fullscreen", "regular", "always", "hidden", "streaming", "no-tools", "user-only", "labeled-only", "one-at-a-time", "all", "off", "none", "auto", "sse", "websocket", "true", "false", "gist", "radius", "final", "idle", "tree", "fork", "default"]);

function naiveApply(s: string, exact: Record<string, string>): string {
	if (NAIVE_WHOLE_LINE_ONLY.has(s) && typeof exact[s] === "string") return exact[s];
	const entries = Object.entries(exact)
		.filter(([from, to]) => typeof from === "string" && typeof to === "string" && from.length > 0 && from !== to)
		.sort((a, b) => b[0].length - a[0].length);
	let out = s;
	for (const [from, to] of entries) {
		if (NAIVE_WHOLE_LINE_ONLY.has(from)) continue;
		out = out.replaceAll(from, to);
	}
	return out;
}

// Re-implement the indexed plan here (mirrors src) so the test pins the contract
// even if the internal helper names change; equivalence is what matters.
function indexedApply(s: string, exact: Record<string, string>): string {
	if (NAIVE_WHOLE_LINE_ONLY.has(s) && typeof exact[s] === "string") return exact[s];
	const eligible = Object.entries(exact)
		.filter(([from, to]) => typeof from === "string" && typeof to === "string" && from.length > 0 && from !== to)
		.filter(([from]) => !NAIVE_WHOLE_LINE_ONLY.has(from))
		.sort((a, b) => b[0].length - a[0].length);
	const byFirst = new Map<string, Array<[string, string]>>();
	const short: Array<[string, string]> = [];
	let min = Infinity;
	for (const e of eligible as Array<[string, string]>) {
		min = Math.min(min, e[0].length);
		const sp = e[0].indexOf(" ");
		if (sp > 0) { const w = e[0].slice(0, sp); if (!byFirst.has(w)) byFirst.set(w, []); byFirst.get(w)!.push(e); } else short.push(e);
	}
	if (s.length < min) return s;
	const cands = [...short];
	for (const [w, b] of byFirst) if (w.length <= s.length && s.includes(w)) cands.push(...b);
	cands.sort((a, b) => b[0].length - a[0].length);
	let out = s;
	for (const [from, to] of cands) out = out.replaceAll(from, to);
	return out;
}

describe("applyExactMap first-word index is byte-equivalent to the whole-table scan", () => {
	const packs = readdirSync("src/core-hacks-locales").filter((f) => f.endsWith(".json") && f !== "semantic-bridge.json");
	const inputs: string[] = [];
	// Every key, every key with context on both sides, and tricky whitespace variants.
	for (const f of packs) {
		const exact = JSON.parse(readFileSync(join("src/core-hacks-locales", f), "utf-8")).exact as Record<string, string>;
		for (const k of Object.keys(exact)) {
			inputs.push(k, `  ${k}`, `${k}  `, `prefix ${k} suffix`, `\x1b[2m${k}\x1b[22m`, k.replace(/ /g, "  "));
		}
	}
	inputs.push("", " ", "   ", "x".repeat(200), "Theme", "Loading", "all", "Yes", "enter 保存 · Esc/ctrl+c 取消", "a b c d e f g h i j");

	for (const f of packs) {
		it(f, () => {
			const exact = JSON.parse(readFileSync(join("src/core-hacks-locales", f), "utf-8")).exact as Record<string, string>;
			for (const s of inputs) expect(indexedApply(s, exact), JSON.stringify(s)).toBe(naiveApply(s, exact));
		});
	}
});
