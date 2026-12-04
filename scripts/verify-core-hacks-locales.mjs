#!/usr/bin/env node
// 核对八种非英语词包的键、占位符和东亚语言译文；--check 在发现错误时非零退出。
// 用法：node scripts/verify-core-hacks-locales.mjs [--check]
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const packDir = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "core-hacks-locales");
const checkOnly = process.argv.includes("--check");

const files = readdirSync(packDir).filter((f) => f.endsWith(".json") && f !== "semantic-bridge.json");
const packs = new Map();
for (const f of files) {
	const pack = JSON.parse(readFileSync(join(packDir, f), "utf8"));
	packs.set(pack.locale, pack.exact);
}

const en = packs.get("en") ?? {};
if (Object.keys(en).length !== 0) {
	console.error(`en.json exact must stay empty (English source displays as-is), got ${Object.keys(en).length} entries`);
	process.exit(1);
}

const zhCN = packs.get("zh-CN");
if (!zhCN) {
	console.error("zh-CN.json missing");
	process.exit(1);
}
const zhKeys = new Set(Object.keys(zhCN));

// Product names, commands and units are intentionally left in Latin script.
const retainedTerms = /\b(?:Kimi Code|GitHub (?:CLI|Gist)|gh auth login|Hugging Face|(?:[0-9]+)?k tokens)\b/gi;
const placeholder = /\$?\{[^{}]+\}/g;
const eastAsian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const gluedSuffix = new RegExp(`${eastAsian.source}([a-z]{3,})\\b`, "gu");

function checkTranslation(locale, source, value) {
	const placeholders = (text) => (text.match(placeholder) ?? []).sort().join("\n");
	if (placeholders(source) !== placeholders(value)) return "placeholder mismatch";
	if (!/^(?:zh-|ja$|ko$)/.test(locale) || !eastAsian.test(value)) return null;

	const withoutTerms = (text) => text.replace(placeholder, "\n").replace(retainedTerms, "\n");
	const english = withoutTerms(source);
	const localized = withoutTerms(value);
	const pairs = (text) => {
		const phrases = text.toLowerCase().match(/[a-z]+(?: [a-z]+)+/g) ?? [];
		return phrases.flatMap((phrase) => {
			const words = phrase.split(" ");
			return words.slice(1).map((word, index) => `${words[index]} ${word}`);
		});
	};
	const sourcePairs = new Set(pairs(english));
	const leftoverPair = pairs(localized).find((pair) => sourcePairs.has(pair));
	if (leftoverPair) return `untranslated English phrase: ${leftoverPair}`;

	const words = english.toLowerCase().match(/[a-z]+/g) ?? [];
	for (const [, suffix] of localized.matchAll(gluedSuffix)) {
		if (words.some((word) => word.length >= suffix.length + 2 && word.endsWith(suffix))) {
			return `untranslated English word ending: ${suffix}`;
		}
	}
	return null;
}

let failures = 0;
for (const [locale, exact] of packs) {
	if (locale === "en") continue;
	const missing = [...zhKeys].filter((k) => !(k in exact));
	const extra = Object.keys(exact).filter((k) => !zhKeys.has(k));
	const empty = Object.keys(exact).filter((k) => typeof exact[k] !== "string" || exact[k] === "");
	const self = Object.keys(exact).filter((k) => exact[k] === k && !zhCN[k]?.startsWith(k) && !/^(sse|websocket|gist)$/i.test(k));
	// 提示行等「键含尾随空格」的条目允许值与键不同的部分已由 exact 覆盖；此处只报告纯原样值。
	const invalid = Object.entries(exact).flatMap(([key, value]) => {
		if (typeof value !== "string" || value === "") return [];
		const reason = checkTranslation(locale, key, value);
		return reason ? [{ key, reason }] : [];
	});
	const status = missing.length === 0 && empty.length === 0 && invalid.length === 0 ? "OK" : "FAIL";
	console.log(
		`${locale}: ${Object.keys(exact).length} entries, missing-vs-zh-CN=${missing.length}, legacy-extra=${extra.length}, empty=${empty.length}, invalid=${invalid.length}, self-translated=${self.length} -> ${status}`,
	);
	if (invalid.length) {
		failures++;
		for (const { key, reason } of invalid) console.error(`  ${JSON.stringify(key)}: ${reason}`);
	}
	if (missing.length) {
		failures++;
		if (!checkOnly) console.log("  missing sample:", JSON.stringify(missing.slice(0, 5)));
	}
	if (empty.length) {
		failures++;
		if (!checkOnly) console.log("  empty sample:", JSON.stringify(empty.slice(0, 5)));
	}
}

if (checkOnly && failures > 0) process.exit(1);
