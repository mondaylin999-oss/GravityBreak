/*
 * GRAVITY BREAK — service worker (Fix Pass 14): offline support.
 *
 * The game has zero external assets (all art, sound and music are
 * generated in code), so precaching the app shell plus every JS module
 * makes the installed game fully playable with no network connection.
 *
 * Strategy, deliberately conservative:
 *  - install: precache the whole app shell into a versioned cache.
 *  - activate: delete every older cache, then claim clients.
 *  - fetch: GET requests only, same-origin only, network-first with a
 *    cache fallback: online players always get the newest deploy (and
 *    the cache is refreshed from it), offline players get the cache.
 *    Anything cross-origin is left to the network untouched.
 *
 * History: v1 shipped cache-first with a cache name that never changed,
 * which pinned every returning player to the first build they ever
 * cached — new deploys never reached them. v2 switches to network-first
 * and the version bump purges the stale v1 caches on activate.
 *
 * The precache list is derived from index.html (its stylesheet, manifest,
 * icon and module script) plus the full transitive ES-module closure of
 * js/main.js — tests/sw.test.mjs recomputes that closure and fails if a
 * module is ever added without being listed here.
 */

const CACHE_NAME = "gravity-break-v2";

const PRECACHE = [
  "./",
  "index.html",
  "style.css",
  "manifest.webmanifest",
  "icons/icon.svg",
  "js/audio/audio.js",
  "js/assist.js",
  "js/comfort.js",
  "js/config.js",
  "js/engine/collision.js",
  "js/engine/math.js",
  "js/engine/quality.js",
  "js/engine/rng.js",
  "js/engine/tilemap.js",
  "js/entities/player.js",
  "js/game/bosses.js",
  "js/game/enemies.js",
  "js/game/hazards.js",
  "js/game/pools.js",
  "js/game/scene.js",
  "js/input/input.js",
  "js/input/touchButtons.js",
  "js/input/touchStick.js",
  "js/levels/endless.js",
  "js/levels/format.js",
  "js/levels/levelManager.js",
  "js/levels/trials.js",
  "js/levels/validator.js",
  "js/levels/world1.js",
  "js/levels/world2.js",
  "js/levels/world3.js",
  "js/levels/world4.js",
  "js/levels/world5.js",
  "js/levels/world6.js",
  "js/main.js",
  "js/meta.js",
  "js/modes.js",
  "js/render/canvas.js",
  "js/render/font.js",
  "js/render/renderer.js",
  "js/render/sprites.js",
  "js/render/theme.js",
  "js/render/worldmap.js",
  "js/save.js",
  "js/ui/dom.js",
  "js/ui/screens.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // cross-origin: network only, never cached
  event.respondWith(
    fetch(request)
      .then((response) => {
        // Refresh the cache from the live response so the offline copy
        // tracks the newest deploy instead of freezing the first one.
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        // Offline and not cached: navigations still get the app shell.
        if (request.mode === "navigate") return caches.match("index.html");
        throw new Error("offline and not cached");
      })
  );
});
