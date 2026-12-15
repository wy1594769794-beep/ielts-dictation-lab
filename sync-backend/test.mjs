import assert from "node:assert/strict";
import worker from "./worker/index.js";

const objects = new Map();
const BUCKET = {
  async put(key, body) { objects.set(key, body); },
  async get(key) { const body = objects.get(key); return body === undefined ? null : { json: async () => JSON.parse(body) }; },
  async head(key) { return objects.has(key) ? { key } : null; },
  async delete(key) { objects.delete(key); },
  async list({ prefix, startAfter, limit }) {
    const all = [...objects.keys()].filter(key => key.startsWith(prefix) && (!startAfter || key > startAfter)).sort();
    return { objects: all.slice(0, limit).map(key => ({ key })), truncated: all.length > limit };
  },
};
const origin = "https://ielts-dictation-lab.glitteringbream2.chatgpt.site";
async function call(path, method = "GET", body, token) {
  const response = await worker.fetch(new Request(`https://sync.example${path}`, {
    method, headers: { Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), { BUCKET });
  return { status: response.status, cors: response.headers.get("Access-Control-Allow-Origin"), data: await response.json() };
}

const started = await call("/pair/start", "POST", {});
assert.equal(started.status, 201);
assert.equal(started.cors, origin);
assert.match(started.data.code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
const joined = await call("/pair/join", "POST", { code: started.data.code.toLowerCase() });
assert.equal(joined.status, 200);
assert.equal(joined.data.groupId, started.data.groupId);
assert.equal((await call("/pair/join", "POST", { code: started.data.code })).status, 404);

const item = { id: "attempt:e1", recordId: "e1", ownerKey: started.data.groupId,
  entity: "attempt", payload: { id: "e1", ownerKey: started.data.groupId, serverCreatedAt: null } };
assert.deepEqual((await call("/sync", "POST", { items: [item] }, started.data.token)).data.accepted, [item.id]);
const firstPull = await call("/sync", "GET", undefined, joined.data.token);
assert.equal(firstPull.data.items.length, 1);
assert.ok(firstPull.data.items[0].payload.serverCreatedAt);
assert.equal((await call(`/sync?after=${encodeURIComponent(firstPull.data.nextCursor)}`, "GET", undefined, joined.data.token)).data.items.length, 0);
await call("/sync", "POST", { items: [item] }, started.data.token);
assert.equal((await call("/sync", "GET", undefined, joined.data.token)).data.items.length, 1);
const edited = { ...item, payload: { ...item.payload, answer: "changed" } };
await call("/sync", "POST", { items: [edited] }, started.data.token);
assert.equal((await call("/sync", "GET", undefined, joined.data.token)).data.items.length, 2);
assert.equal((await call("/sync", "POST", { items: [{ ...item, ownerKey: "other" }] }, joined.data.token)).status, 400);
assert.equal((await call("/pair/invite", "POST", {}, joined.data.token)).status, 201);
console.log("Pair, one-time code, cross-device sync, cursor, idempotency, and ownership passed.");

const thirdInvite = await call("/pair/invite","POST",{},joined.data.token);
const third = await call("/pair/join","POST",{code:thirdInvite.data.code});
assert.equal(third.data.groupId, started.data.groupId);
const many = Array.from({length:100}, (_,i) => ({
  ...item, id:"attempt:bulk"+i, recordId:"bulk"+i, payload:{...item.payload,id:"bulk"+i}
}));
for (const device of [third,started]) {
  const batch = await call("/sync","POST",{items:many},device.data.token);
  assert.equal(batch.data.accepted.length,100);
}
const prefix = "groups/"+third.data.groupId+"/events/";
assert.equal([...objects.keys()].filter(key=>key.startsWith(prefix)).length,3);
for(let i=0;i<65;i++) {
  objects.set(prefix+"2025-01-01T00:00:00.000Z/"+i+".json",JSON.stringify({entity:"setting",payload:{id:"legacy"+i}}));
}
for(const device of [started,joined,third]) {
  let cursor = "", total = 0;
  for(let page=0;page<4;page++) {
    const result = await call("/sync?v=2&after="+encodeURIComponent(cursor),"GET",undefined,device.data.token);
    total += result.data.items.length;
    assert.notEqual(result.data.nextCursor,cursor);
    cursor=result.data.nextCursor;
    if(!result.data.hasMore)break;
  }
  assert.equal(total,167);
}
console.log("Three memberships, old pages, batch retries and full recovery passed.");
