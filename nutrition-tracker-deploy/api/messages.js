// Vercel Serverless Function — Anthropic API 中介(保護金鑰)
// 需要環境變數:ANTHROPIC_API_KEY;建議再設 APP_SYNC_CODE(見 _guard.js)
import { codeOk, DENIED, kvEnv, redis } from "./_guard.js";
export const config = {
  maxDuration: 60, // 上網搜尋可能較久
  api: { bodyParser: { sizeLimit: "10mb" } }, // 照片 base64 較大,放寬上限
};
// 只放行 App 會用到的內容,網址被別人知道也不能拿來做別的事。換模型時這裡要一起改
const MODELS = (process.env.ALLOWED_MODELS || "claude-sonnet-4-5,claude-haiku-4-5").split(",").map((x) => x.trim());
const MAX_TOKENS = 2000;
const DAILY_MAX = Number(process.env.AI_DAILY_MAX) || 150;

export function cleanBody(raw) {
  let b = raw;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { return null; } }
  if (!b || !Array.isArray(b.messages) || !b.messages.length || b.messages.length > 4) return null;
  if (!MODELS.includes(b.model)) return null;
  const out = { model: b.model, max_tokens: Math.min(Math.max(Number(b.max_tokens) || 1000, 1), MAX_TOKENS), messages: b.messages };
  const tools = (Array.isArray(b.tools) ? b.tools : []).filter((t) => t && /^web_search_\d+$/.test(t.type)).slice(0, 1);
  if (tools.length) out.tools = tools;
  return out;
}
async function overDaily() {
  const { base, token } = kvEnv();
  if (!base || !token) return false;
  const key = encodeURIComponent("ai-day:" + new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10));
  try {
    const n = Number(await redis(`incr/${key}`, { method: "POST" }));
    if (n === 1) await redis(`expire/${key}/172800`, { method: "POST" });
    return n > DAILY_MAX;
  } catch { return false; } // 計數失敗不影響使用
}

// 同步碼可能有中文,前端會先編碼再放進標頭
function syncCode(req) { try { return decodeURIComponent(String(req.headers["x-sync-code"] || "")); } catch { return ""; } }

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "method not allowed" });
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(500).json({ error: "ANTHROPIC_API_KEY not set" });
  if (!codeOk(syncCode(req))) return res.status(401).json(DENIED);
  const body = cleanBody(req.body);
  if (!body) return res.status(400).json({ error: "不接受這個請求內容" });
  if (await overDaily()) return res.status(429).json({ error: `今天的 AI 已經用了 ${DAILY_MAX} 次,明天再用` });
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(body),
    });
    const text = await r.text();
    res.setHeader("content-type", "application/json");
    return res.status(r.status).send(text);
  } catch (e) {
    return res.status(500).json({ error: String(e) });
  }
}
