// Legacy tabs set a one-shot session flag on first installation, then ignore
// the next controller change. Only navigate a stale tab, never a live import
// on a client that already handles the update protocol.
self.addEventListener("activate",event=>{
  event.waitUntil((async()=>{
    const tabs=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    await Promise.all(tabs.map(async tab=>{
      const url=new URL(tab.url);
      const root=new URL(self.registration.scope);
      if(url.origin!==root.origin||![root.pathname,root.pathname+"index.html"].includes(url.pathname))return;
      if(/dictation|review/.test(url.hash))return;
      const channel=new MessageChannel();
      const current=await new Promise(resolve=>{
        const timer=setTimeout(()=>resolve(false),1200);
        channel.port1.onmessage=()=>{clearTimeout(timer);resolve(true)};
        tab.postMessage({kind:"lab-update-check"},[channel.port2]);
      });
      channel.port1.close();
      if(!current){
        if(url.searchParams.get("v")==="13")url.hash="vocabulary";
        url.searchParams.set("labRev","13");
        // Do not request a navigation until the worker has finished activating.
        const navigate=()=>tab.navigate(url.href).catch(()=>{});
        setTimeout(navigate,200);
      }
    }));
  })());
});
// Fetch the current app shell when online. Workbox still supplies the last
// installed shell without a connection. Never intercept document assets.
self.addEventListener("fetch",event=>{
  const req=event.request,url=new URL(req.url),root=new URL(self.registration.scope);
  if(req.mode!=="navigate"||url.origin!==root.origin||
    ![root.pathname,root.pathname+"index.html"].includes(url.pathname))return;
  event.stopImmediatePropagation();
  event.respondWith((async()=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),4500);
    try{
      const fresh=await fetch(req,{cache:"no-store",signal:controller.signal});
      if(fresh.ok&&fresh.headers.get("content-type")?.includes("text/html"))return fresh;
    }catch{}finally{clearTimeout(timer)}
    const saved=await caches.match(new URL("index.html",root).href,{ignoreSearch:true});
    return saved||fetch(req);
  })());
});
// Cache one lossless container once. The media element still receives the
// exact original MP3 and Safari can request an arbitrary byte range.
let voiceBank;
async function readBank(){
  const name=(await caches.keys()).find(k=>k.includes("precache")&&k.endsWith(self.registration.scope));
  if(!name)throw Error("Cache unavailable");
  const url=new URL("audio/voices-11.bin",self.registration.scope);
  const res=await (await caches.open(name)).match(url.href,{ignoreSearch:true});
  if(!res||!res.ok)throw Error("Voice bank unavailable");
  const file=await res.blob();
  const size=new DataView(await file.slice(0,4).arrayBuffer()).getUint32(0,true);
  const index=JSON.parse(await file.slice(4,4+size).text());
  return {file,index,base:4+size};
}
self.addEventListener("fetch", event => {
  const req=event.request;
  const url=new URL(req.url);
  const match=/\/audio\/v11\/([\w-]+\.mp3)$/.exec(url.pathname);
  if(!match||req.method!=="GET"||url.origin!==self.location.origin)return;
  event.stopImmediatePropagation();
  event.respondWith((async()=>{
    try{
      const {file,index,base}=await (voiceBank??=readBank());
      const part=index[match[1]];
      if(!part)return fetch(req);
      const [offset,length]=part;
      const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.get("range")||"");
      const start=range?Number(range[1]):0;
      const end=range?.[2]?Math.min(Number(range[2]),length-1):length-1;
      if(start>end)return new Response(null,{status:416,headers:{"Content-Range":"bytes */"+length}});
      const headers={"Accept-Ranges":"bytes","Content-Type":"audio/mpeg","Content-Length":String(end-start+1)};
      if(range)headers["Content-Range"]="bytes "+start+"-"+end+"/"+length;
      return new Response(file.slice(base+offset+start,base+offset+end+1),{status:range?206:200,headers});
    }catch{voiceBank=undefined;return fetch(req)}
  })());
});
