const CACHE = "review-hub-v6";
const ASSETS = [
  "./index.html",
  "./styles.css",
  "./app.js",
  "./data.js",
  "./manifest.webmanifest",
  "./icon.svg",
  "./assets/computer-org/binary-to-hex.png",
  "./assets/computer-org/datapath-duplicate.png",
  "./assets/computer-org/datapath.jpg",
  "./assets/computer-org/full-adder-equations.png",
  "./assets/computer-org/full-adder-table.png",
  "./assets/computer-org/full-adder.png",
  "./assets/computer-org/microoperation-table-duplicate.png",
  "./assets/computer-org/microoperation-table.jpg",
  "./assets/computer-org/mips-r-format.png",
  "./assets/computer-org/regfile-read.png",
  "./assets/computer-org/regfile-write.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        return response;
      });
    }),
  );
});
