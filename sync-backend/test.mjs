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
