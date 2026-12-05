import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

/*
 * Offline support (Fix Pass 14): the service worker is a plain script
 * that Node cannot run end-to-end, so — like the Pass 7 web-release
 * guards in ui.test.mjs — its contract is pinned at source level, and
 * the precache list is checked against the real module graph: the
 * closure is recomputed from index.html's module script, so adding a
 * module without precaching it fails this suite instead of silently
 * breaking the offline boot.
 */

const ROOT = new URL("../", import.meta.url);
const read = (rel) => readFileSync(new URL(rel, ROOT), "utf8");

function precacheList() {
  const sw = read("sw.js");
  const block = sw.match(/const PRECACHE = \[([\s\S]*?)\];/);
  assert.ok(block, "sw.js declares a PRECACHE list");
  return [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

/* Transitive ES-module closure of every module script in index.html. */
function moduleClosure() {
  const html = read("index.html");
  const entries = [...html.matchAll(/<script[^>]*type="module"[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(entries.length >= 1, "index.html loads at least one module script");
  const seen = new Set();
  const queue = [...entries];
  const importRe = /(?:from\s+|import\s+)["']([^"']+)["']/g;
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const src = read(file);
    let m;
    while ((m = importRe.exec(src))) {
      const spec = m[1];
      if (!spec.startsWith(".")) continue; // no bare/external imports in this game
      const parts = file.split("/").slice(0, -1);
      for (const seg of spec.split("/")) {
        if (seg === "..") parts.pop();
        else if (seg !== ".") parts.push(seg);
      }
      queue.push(parts.join("/"));
    }
  }
  return seen;
}

test("every file in the sw.js precache list exists in the repo", () => {
  const list = precacheList();
  assert.ok(list.length >= 5, "precache covers at least the app shell");
  for (const entry of list) {
    const rel = entry === "./" ? "index.html" : entry;
    assert.ok(existsSync(new URL(rel, ROOT)), `precached file exists: ${entry}`);
  }
});

test("precache covers the full module closure and the shell files index.html references", () => {
  const list = new Set(precacheList());
  for (const file of moduleClosure()) {
    assert.ok(list.has(file), `module is precached (offline boot needs it): ${file}`);
  }
  // Shell files are derived from index.html's own link tags, not hardcoded.
  const html = read("index.html");
  const shell = [...html.matchAll(/<link[^>]*href="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((href) => !href.startsWith("data:") && !href.startsWith("http"));
  assert.ok(shell.length >= 3, "index.html links stylesheet, manifest and icon");
  for (const href of shell) {
    assert.ok(list.has(href), `shell file is precached: ${href}`);
  }
  assert.ok(list.has("index.html"), "the document itself is precached");
  assert.ok(list.has("./"), "the root URL is precached (start_url '.' resolves to it)");
});

test("service worker is versioned, cleans old caches and stays conservative", () => {
  const sw = read("sw.js");
  assert.match(sw, /const CACHE_NAME = "gravity-break-v\d+";/, "cache name is versioned");
  assert.match(sw, /addEventListener\("activate"/, "activate handler exists");
  assert.match(sw, /caches\.delete\(key\)/, "activate deletes non-current caches");
  assert.match(sw, /cache\.addAll\(PRECACHE\)/, "install precaches the shell");
  assert.match(sw, /request\.method !== "GET"/, "only GET requests are intercepted");
  assert.match(sw, /url\.origin !== self\.location\.origin/, "cross-origin requests are left to the network");
  assert.match(sw, /fetch\(request\)/, "fetch handler tries the network");
  assert.match(sw, /caches\.match\(request/, "fetch handler falls back to the cache offline");
  assert.ok(
    sw.indexOf("fetch(request)") < sw.indexOf("caches.match(request"),
    "fetch handler is network-first (network is attempted before the cache fallback)"
  );
  assert.match(sw, /cache\.put\(request/, "successful responses refresh the cache");
});

test("service worker registration in main.js is feature-guarded and failure-silent", () => {
  const main = read("js/main.js");
  assert.match(main, /"serviceWorker" in navigator/, "registration checks serviceWorker support");
  assert.match(main, /window\.location\.protocol/, "registration checks the protocol (file:// can never register)");
  assert.match(
    main,
    /navigator\.serviceWorker\.register\("sw\.js"\)\.catch\(\(\) => \{\}\)/,
    "registration failures are swallowed so startup can never break"
  );
});
