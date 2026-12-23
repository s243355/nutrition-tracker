// node api-test.mjs：不連外網，檢查同步碼、AI 限制、健康資料不會被蓋掉
import assert from "node:assert/strict";
const calls = []; let kv = new Map(), broken = false;
globalThis.fetch = async (u, o = {}) => {
  calls.push(String(u)); const R = (j, s = 200) => new Response(JSON.stringify(j), { status: s });
  if (String(u).startsWith("https://api.anthropic.com")) return R({ content: [{ type: "text", text: "ok" }], got: JSON.parse(o.body) });
  if (broken) return R({ error: "down" }, 500);
  const [, cmd, k] = new URL(u).pathname.split("/"), key = decodeURIComponent(k);
  if (cmd === "get") return R({ result: kv.get(key) ?? null }); if (cmd === "set") { kv.set(key, o.body); return R({ result: "OK" }); }
  if (cmd === "incr") { kv.set(key, String(Number(kv.get(key) || 0) + 1)); return R({ result: Number(kv.get(key)) }); } return R({ result: 1 });
};
Object.assign(process.env, { ANTHROPIC_API_KEY: "k", KV_REST_API_URL: "https://kv.test", KV_REST_API_TOKEN: "t", AI_DAILY_MAX: "3" });
const M = (await import("./api/messages.js")).default, H = (await import("./api/health.js")).default, K = (await import("./api/kv.js")).default;
const run = async (h, req) => { const r = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, setHeader() {} }; await h({ method: "POST", headers: {}, query: {}, ...req }, r); return r; };
const msg = { model: "claude-haiku-4-5", max_tokens: 99999, messages: [{ role: "user", content: "x" }], tools: [{ type: "web_search_20250305", name: "web_search" }, { type: "computer_1" }], system: "x" };
let r = await run(M, { body: msg }); assert.equal(r.code, 200); const got = JSON.parse(r.body).got; assert.equal(got.max_tokens, 2000); assert.equal(got.tools.length, 1); assert.equal(got.system, undefined);
assert.equal((await run(M, { body: { ...msg, model: "claude-opus-5-6" } })).code, 400); assert.equal((await run(M, { body: "壞掉" })).code, 400);
process.env.APP_SYNC_CODE = "我的碼123"; const h = { "x-sync-code": encodeURIComponent("我的碼123") };
assert.equal((await run(M, { body: msg })).code, 401); assert.equal((await run(M, { body: msg, headers: { "x-sync-code": "%" } })).code, 401); assert.equal((await run(M, { body: msg, headers: h })).code, 200); assert.equal((await run(M, { body: msg, headers: h })).code, 200); assert.equal((await run(M, { body: msg, headers: h })).code, 429);
assert.equal((await run(K, { method: "GET", query: { u: "別人", key: "entries" } })).code, 401); assert.equal((await run(K, { method: "PUT", query: { u: "我的碼123", key: "entries" }, body: "[1]" })).code, 200); assert.equal((await run(K, { method: "GET", query: { u: "我的碼123", key: "entries" } })).body, "[1]");
const w = { u: "我的碼123", kind: "workout", kcal: "300", id: "a", date: "2026-12-01" }, key = "u:我的碼123:health"; assert.equal((await run(H, { body: w })).code, 200); const was = kv.get(key); broken = true; assert.equal((await run(H, { body: { ...w, id: "b" } })).code, 500); assert.equal(kv.get(key), was, "讀不到時不能蓋掉紀錄"); broken = false; await run(H, { body: { ...w, id: "b" } }); assert.equal(JSON.parse(kv.get(key))["2026-12-01"].workouts.length, 2); assert.equal((await run(H, { body: { ...w, u: "x" } })).code, 401);
console.log("api tests ok");
