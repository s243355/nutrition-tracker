// 共用保護：同步碼檢查、讀寫雲端資料。檔名開頭有底線，Vercel 不會把它當成網址。
import { createHash, timingSafeEqual } from "node:crypto";

const getEnv = (...names) => names.map((n) => process.env[n]).find(Boolean) || "";
export const kvEnv = () => ({
  base: getEnv("KV_REST_API_URL", "STORAGE_KV_REST_API_URL"),
  token: getEnv("KV_REST_API_TOKEN", "STORAGE_KV_REST_API_TOKEN"),
});

// Vercel 設了 APP_SYNC_CODE（就是 App 裡填的同步碼）之後，只有這組同步碼能用 AI、讀寫資料。
// 還沒設時照舊可用，但 AI 仍有每日次數與模型限制（見 messages.js）。
export function codeOk(code) {
  const want = (process.env.APP_SYNC_CODE || "").trim();
  if (!want) return true;
  const h = (v) => createHash("sha256").update(String(v || "").trim()).digest();
  return timingSafeEqual(h(code), h(want));
}
export const DENIED = { error: "同步碼不正確，請到 App 的「跨裝置同步」填入正確的同步碼" };

export async function redis(path, init) {
  const { base, token } = kvEnv();
  const r = await fetch(`${base}/${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...((init && init.headers) || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error("雲端資料庫回傳 " + r.status);
  return j.result;
}
