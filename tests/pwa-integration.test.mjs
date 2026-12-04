import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { GROUP_SIZE, normalizeWordEntry, sliceIntoGroups } from "../src/core/models.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("builtin-words.json matches all 775 raw words in exact order with rich Chinese meanings", () => {
  const rawTxt = fs
    .readFileSync(path.join(ROOT, "data/initial-words.txt"), "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const builtin = JSON.parse(fs.readFileSync(path.join(ROOT, "data/builtin-words.json"), "utf8"));

  assert.equal(rawTxt.length, 775);
  assert.equal(builtin.length, 775);

  const cnRegex = /[\u4e00-\u9fff]/;
  let uncommonWordCount = 0;

  builtin.forEach((entry, idx) => {
    assert.equal(entry.order, idx + 1, `Order mismatch at index ${idx}`);
    assert.equal(entry.word, rawTxt[idx], `Word mismatch at order ${idx + 1}`);
    assert.ok(Array.isArray(entry.meanings) && entry.meanings.length > 0, `Empty meanings for ${entry.word}`);

    for (const m of entry.meanings) {
      assert.ok(cnRegex.test(m.text), `Meaning lacks Chinese characters for ${entry.word}: ${m.text}`);
    }

    assert.ok(!entry.uk.includes("[") && !entry.uk.includes("/"), `Unclean UK IPA on ${entry.word}: ${entry.uk}`);
    assert.ok(!entry.us.includes("[") && !entry.us.includes("/"), `Unclean US IPA on ${entry.word}: ${entry.us}`);

    if (entry.meanings.some((m) => m.uncommon)) {
      uncommonWordCount++;
    }

    const norm = normalizeWordEntry(entry, "builtin-default", idx + 1);
    assert.ok(!norm.audioQuery.includes("..."), `Ellipsis remained in audioQuery for ${entry.word}`);
    assert.ok(!/\boneself\b/i.test(norm.audioQuery), `oneself remained in audioQuery for ${entry.word}`);
  });

  assert.ok(uncommonWordCount >= 60, `Expected >= 60 words with uncommon sense tags, got ${uncommonWordCount}`);

  const groups = sliceIntoGroups(builtin, GROUP_SIZE);
  assert.equal(groups.length, 13);
  assert.equal(groups[0].total, 60);
  assert.equal(groups[11].total, 60);
  assert.equal(groups[12].total, 55);
});

test("offline-dict.json covers >20,000 entries including all 775 initial words & phrases", () => {
  const dict = JSON.parse(fs.readFileSync(path.join(ROOT, "data/offline-dict.json"), "utf8"));
  const keys = Object.keys(dict);
  assert.ok(keys.length >= 20000, `Expected >=20000 offline dict entries, got ${keys.length}`);

  const rawTxt = fs
    .readFileSync(path.join(ROOT, "data/initial-words.txt"), "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const w of rawTxt) {
    const hit = dict[w.toLowerCase()];
    assert.ok(hit && Array.isArray(hit.t) && hit.t.length > 0, `Offline dict missing ${w}`);
  }
});

test("PWA shell, Service Worker precache paths, and GitHub Pages subpath compatibility", () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(!indexHtml.includes("style-lab-bar"), "Temporary theme selector bar must be removed from production index.html");
  assert.ok(!/(?:href|src)="\/[^/]/.test(indexHtml), "index.html must use relative ./ paths for GitHub Pages subpath support");

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.webmanifest"), "utf8"));
  assert.equal(manifest.display, "standalone");
  assert.ok(manifest.start_url.startsWith("./"));
  for (const icon of manifest.icons) {
    assert.ok(icon.src.startsWith("./"));
    assert.ok(fs.existsSync(path.join(ROOT, icon.src)), `Missing manifest icon ${icon.src}`);
  }

  const swCode = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  new vm.Script(swCode); // syntax check

  const match = swCode.match(/PRECACHE_URLS\s*=\s*\[([\s\S]*?)\]/);
  assert.ok(match, "PRECACHE_URLS array not found in sw.js");
  const urls = [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(urls.length >= 10);

  for (const relUrl of urls) {
    assert.ok(relUrl.startsWith("./"), `Precache URL ${relUrl} must be relative`);
    if (relUrl !== "./") {
      assert.ok(fs.existsSync(path.join(ROOT, relUrl)), `Precache file missing on disk: ${relUrl}`);
    }
  }

  assert.ok(fs.existsSync(path.join(ROOT, ".nojekyll")));
  assert.ok(fs.existsSync(path.join(ROOT, ".github/workflows/deploy-pages.yml")));
});
