// Safari sends range requests for native media. Serve the requested slice
// from Workbox's complete precached file even when the device is offline.
self.addEventListener("fetch", event => {
  const req = event.request;
  const url = new URL(req.url);
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get("range") || "");
  if (!range || req.method !== "GET" || url.origin !== self.location.origin ||
      !/\/audio\/(us|uk|au|v11)\/[\w-]+\.(mp3|wav)$/.test(url.pathname)) return;
  event.stopImmediatePropagation();
  event.respondWith((async () => {
    const name = (await caches.keys()).find(key => key.includes("precache") && key.endsWith(self.registration.scope));
    if (!name) return fetch(req);
    const response = await (await caches.open(name)).match(req.url, {ignoreSearch:true});
    if (!response || response.status !== 200) return fetch(req);
    const file = await response.blob();
    const start = Number(range[1]);
    const end = range[2] ? Math.min(Number(range[2]),file.size-1) : file.size-1;
    if (start > end) return new Response(null,{status:416,headers:{"Content-Range":"bytes */"+file.size}});
    return new Response(file.slice(start,end+1),{status:206,headers:{
      "Accept-Ranges":"bytes", "Content-Range":"bytes "+start+"-"+end+"/"+file.size,
      "Content-Length":String(end-start+1), "Content-Type":url.pathname.endsWith(".mp3")?"audio/mpeg":"audio/wav"
    }});
  })());
});
