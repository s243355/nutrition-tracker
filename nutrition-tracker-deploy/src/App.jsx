import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Camera, Image as ImageIcon, Plus, Trash2, Loader2, Utensils,
  Activity, TrendingDown, Target, Scale, ChevronLeft, AlertTriangle,
  Flame, Check, Pencil, Home, BarChart3, User,
  Dumbbell, RefreshCw, Sparkles,
} from "lucide-react";
import {
  LineChart, Line, BarChart, Bar, XAxis, YAxis, ResponsiveContainer,
  ReferenceLine, Tooltip, CartesianGrid,
} from "recharts";

/* ------------------------------------------------------------------ */
/*  設計 tokens                                                        */
/* ------------------------------------------------------------------ */
const C = {
  ink: "#171717",
  sub: "#6B6B6B",
  faint: "#9A9A94",
  line: "#ECEBE7",
  card: "#F7F6F3",
  bg: "#FFFFFF",
  cal: "#E8590C",     // 熱量 / 能量
  protein: "#3B7A57", // 蛋白質
  carbs: "#C98A1B",   // 澱粉
  fat: "#B0555A",     // 脂肪
  good: "#3B7A57",
  warn: "#C0392B",
};
const FONT =
  '"PingFang TC","Noto Sans TC","Helvetica Neue",system-ui,sans-serif';
const KCAL_PER_KG = 7700;
const PLAN_DAYS = 90;
function planDaysOf(profile) {
  const end = profile.targetDate || addDays(profile.startDate, PLAN_DAYS);
  return Math.max(1, daysBetween(profile.startDate, end));
}

/* ------------------------------------------------------------------ */
/*  工具函式                                                           */
/* ------------------------------------------------------------------ */
const pad2 = (n) => String(n).padStart(2, "0");
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const uid = () => Math.random().toString(36).slice(2, 10);
const r0 = (n) => Math.round(n || 0);
const MEALS = ["早", "午", "晚", "點心"];
// 依「記錄當下的時間」分餐:05:00–10:30 早、10:30–15:00 午、15:00–21:00 晚、其餘 點心
function mealFromMinutes(m) {
  if (m >= 300 && m < 630) return "早";
  if (m >= 630 && m < 900) return "午";
  if (m >= 900 && m < 1260) return "晚";
  return "點心";
}
const nowHM = () => { const d = new Date(); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
function currentMeal() {
  const d = new Date();
  return mealFromMinutes(d.getHours() * 60 + d.getMinutes());
}

// 一律以「本地日期」解析,避免 new Date("YYYY-MM-DD") 被當成 UTC 造成跨時區差一天
function parseLocal(s) {
  const [y, m, d] = String(s).slice(0, 10).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
function daysBetween(a, b) {
  return Math.round((parseLocal(b) - parseLocal(a)) / 86400000);
}
function addDays(dateStr, n) {
  const d = parseLocal(dateStr);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function fmtDate(dateStr) {
  const d = parseLocal(dateStr);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

// Mifflin-St Jeor
function bmrOf({ sex, weight, height, age }) {
  const base = 10 * weight + 6.25 * height - 5 * age;
  return sex === "male" ? base + 5 : base - 161;
}
const ACTIVITY = [
  { key: 1.2, label: "久坐(幾乎不運動)" },
  { key: 1.375, label: "輕度(每週運動1-3天)" },
  { key: 1.55, label: "中度(每週3-5天)" },
  { key: 1.725, label: "高度(每週6-7天)" },
];
const bmiOf = (w, h) => w / Math.pow(h / 100, 2);

function fileToBase64(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result.split(",")[1]);
    r.onerror = () => rej(new Error("讀取失敗"));
    r.readAsDataURL(file);
  });
}
/* 上傳前先壓縮:手機照片常有 3–5MB,base64 後會超過伺服器上限(413)。
   縮到長邊 1024、JPEG 0.8,辨識品質足夠,體積約小 10 倍。 */
function compressImage(file, maxSide = 1024, quality = 0.8) {
  return new Promise((resolve) => {
    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const cv = document.createElement("canvas");
          cv.width = w; cv.height = h;
          cv.getContext("2d").drawImage(img, 0, 0, w, h);
          const dataUrl = cv.toDataURL("image/jpeg", quality);
          URL.revokeObjectURL(url);
          resolve({ base64: dataUrl.split(",")[1], mediaType: "image/jpeg" });
        } catch { URL.revokeObjectURL(url); resolve(null); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    } catch { resolve(null); }
  });
}
// 取得可上傳的影像資料:優先壓縮,失敗才用原檔
async function imagePayload(file) {
  const c = await compressImage(file);
  if (c && c.base64) return c;
  return { base64: await fileToBase64(file), mediaType: file.type || "image/jpeg" };
}
function looseJSON(text) {
  const clean = text.replace(/```json|```/g, "").trim();
  const s = clean.indexOf("{");
  const e = clean.lastIndexOf("}");
  return JSON.parse(clean.slice(s, e + 1));
}

/* ---- Claude API 呼叫 ---- */
const API_URL =
  (typeof window !== "undefined" && window.__API_ENDPOINT__ && window.__API_ENDPOINT__.trim()) ||
  "/api/messages";
const MODEL =
  (typeof window !== "undefined" && window.__MODEL__ && window.__MODEL__.trim()) ||
  "claude-sonnet-4-5";
const CHEAP_MODEL =
  (typeof window !== "undefined" && window.__CHEAP_MODEL__ && window.__CHEAP_MODEL__.trim()) ||
  "claude-haiku-4-5";
const thrifty = () => { try { return localStorage.getItem("nutri:thrifty") === "1"; } catch { return false; } };
const WEB_SEARCH = [{ type: "web_search_20250305", name: "web_search" }];

async function claudeBlocks(content, tools) {
  const primary = thrifty() ? CHEAP_MODEL : MODEL;
  try { return await callClaudeModel(primary, content, tools); }
  catch (e) {
    const msg = String((e && e.message) || "");
    // 模型代號無效時,自動換另一個模型再試一次
    if (/model/i.test(msg) && /(not_found|invalid|does not exist|404|400)/i.test(msg)) {
      const alt = primary === CHEAP_MODEL ? MODEL : CHEAP_MODEL;
      if (alt !== primary) return await callClaudeModel(alt, content, tools);
    }
    throw e;
  }
}
async function callClaudeModel(model, content, tools) {
  const body = { model, max_tokens: 2000, messages: [{ role: "user", content }] };
  if (tools) body.tools = tools;
  let resp;
  try {
    resp = await fetch(API_URL, { method: "POST", headers: { "Content-Type": "application/json", "x-sync-code": encodeURIComponent(getUid()) }, body: JSON.stringify(body) });
  } catch (e) { throw new Error("連線失敗:" + (e.message || "網路錯誤") + "(檢查 " + API_URL + ")"); }
  const raw = await resp.text();
  if (!resp.ok) {
    if (resp.status === 413) throw new Error("照片太大,伺服器拒收(413)。請重試,系統會自動壓縮;若仍失敗請改拍解析度較低的照片。");
    throw new Error(`AI 端點回傳 ${resp.status}:${raw.slice(0, 140)}`);
  }
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error("端點回應不是 JSON(可能 /api/messages 未部署):" + raw.slice(0, 100)); }
  if (data.error) throw new Error("API 錯誤:" + String(data.error.message || JSON.stringify(data.error)).slice(0, 160));
  const blocks = (data.content || []).filter((i) => i.type === "text").map((i) => i.text);
  if (!blocks.length) throw new Error("API 沒有回傳內容");
  return blocks;
}
function parseObj(blocks) {
  for (let i = blocks.length - 1; i >= 0; i--) { try { return looseJSON(blocks[i]); } catch {} }
  return looseJSON(blocks.join("\n"));
}
function parseArr(blocks) {
  for (let i = blocks.length - 1; i >= 0; i--) { try { return looseArr(blocks[i]); } catch {} }
  return looseArr(blocks.join("\n"));
}
const srcLabel = (s) => ({ label: "讀取營養標示", web: "網路查詢", estimate: "AI 估算", barcode: "條碼查詢", history: "上次紀錄" }[s] || "");

async function analyzeFood(base64, mediaType) {
  const content = [
    { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } },
    {
      type: "text",
      text:
        "你是營養分析助手,可用網路搜尋。判斷圖片並依序處理:" +
        "(1)若有營養標示表格,直接讀取熱量與蛋白質/碳水/脂肪,注意標示是每份或每100g,估算實際食用份量;" +
        "(2)若是包裝商品但無營養標示,辨識品名與品牌後上網搜尋該產品的營養資訊;" +
        "(3)若是無包裝食物,依外觀估算。" +
        "請「逐項拆解」畫面中的每樣食物(例如麵、肉、湯、配菜、醬料、飲料分開列),每項估出重量(公克)與該項的熱量與三大營養素;總量為各項加總。" +
        '只回傳 JSON:{"food_name":"整餐名稱","items":[{"name":"食材名","grams":數字,"calories":數字,"protein":數字,"carbs":數字,"fat":數字}],"calories":數字(總),"protein":數字,"carbs":數字,"fat":數字,"fiber":數字(膳食纖維g),"sodium":數字(鈉mg),"portion":"份量說明","source":"label|web|estimate","note":"補充"}。單位為公克與大卡(鈉為毫克),用繁體中文。',
    },
  ];
  let blocks;
  try { blocks = await claudeBlocks(content, thrifty() ? undefined : WEB_SEARCH); }
  catch { blocks = await claudeBlocks(content); } // 上網工具不可用時,退成純視覺估算
  return parseObj(blocks);
}
async function analyzeFoodByName(name) {
  const content = [{
    type: "text",
    text:
      `你是營養分析助手,可用網路搜尋。使用者輸入的食物或商品名稱:「${name}」。` +
      "請上網查詢該產品/食物一份的營養資訊(找不到明確產品時,依常見版本估算)。" +
      '只回傳 JSON:{"food_name":"品名","calories":數字,"protein":數字,"carbs":數字,"fat":數字,"fiber":數字(膳食纖維g),"sodium":數字(鈉mg),"portion":"份量說明","source":"web|estimate","note":"補充(如查到的來源或份量假設)"}。單位為公克與大卡(鈉為毫克),用繁體中文。',
  }];
  let blocks;
  try { blocks = await claudeBlocks(content, thrifty() ? undefined : WEB_SEARCH); }
  catch { blocks = await claudeBlocks(content); }
  return parseObj(blocks);
}
async function analyzeExercise(base64, mediaType, weight) {
  const blocks = await claudeBlocks([
    { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } },
    {
      type: "text",
      text:
        "這是運動 App(Apple 健康 / Strava / 健身器材等)的截圖或運動照片。" +
        "若畫面上有顯示消耗熱量,請「直接讀取畫面數字」,不要自行估算。" +
        "熱量優先取「動態大卡 / Active Calories」(運動額外消耗);若畫面只有「總大卡 / Total」,才用總量。" +
        `只有在畫面完全沒有熱量數字時,才依運動類型、時長與體重(約 ${weight} 公斤)估算。` +
        '只回傳 JSON:{"activity":"運動類型(繁體中文)","duration_min":數字,"calories_burned":數字(動態大卡優先),"source":"screen|estimate","confidence":"high|medium|low"}。',
    },
  ]);
  return parseObj(blocks);
}
async function analyzeBodyComp(base64, mediaType) {
  const blocks = await claudeBlocks([
    { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } },
    {
      type: "text",
      text:
        "這是體脂計 App 的截圖。擷取畫面上的數據,沒有的欄位填 null。注意「骨骼肌」與「肌肉量」是兩個不同欄位,請分別填入、不要混用。" +
        '只回傳 JSON:{"weight":數字,"body_fat":數字(體脂率%),"skeletal_muscle":數字(骨骼肌kg),"muscle_mass":數字(肌肉量kg),"bmi":數字,"visceral_fat":數字(內臟脂肪),"body_water":數字(體水分%),"bmr":數字(基礎代謝kcal)}。',
    },
  ]);
  return parseObj(blocks);
}
async function suggestMeal({ needProtein, calBudget, carbLeft, fatLeft }) {
  const blocks = await claudeBlocks([
    {
      type: "text",
      text:
        `使用者正在減重。今天還需補足蛋白質約 ${needProtein} 公克,熱量還剩約 ${calBudget} 大卡額度(澱粉還剩 ${carbLeft}g、脂肪還剩 ${fatLeft}g)。` +
        "請建議 3 個好補足的食物或簡單組合,以高蛋白、適中熱量、台灣方便取得為原則,盡量填滿蛋白質又不超過熱量額度。" +
        '只回傳 JSON 陣列:[{"name":"食物或組合","calories":數字,"protein":數字,"carbs":數字,"fat":數字,"note":"一句說明"}]。繁體中文。',
    },
  ]);
  return parseArr(blocks);
}
async function bodyCompAdvice({ current, previous, profile, plan }) {
  const blocks = await claudeBlocks([
    {
      type: "text",
      text:
        `使用者 90 天目標減 ${profile.targetLossKg} 公斤,每日建議攝取約 ${r0(plan.intakeTarget)} 大卡、蛋白質目標約 ${r0(plan.proteinTarget)} 公克。` +
        `最新身體數據:${JSON.stringify(current)}。` +
        (previous ? `上次數據:${JSON.stringify(previous)}。請比較體脂率與肌肉量的變化。` : "這是第一次紀錄。") +
        "給 2–3 條具體、可執行的建議,語氣正向務實,提醒別為求快犧牲肌肉。" +
        '只回傳 JSON 字串陣列,每項一句話:["建議1","建議2"]。繁體中文。',
    },
  ]);
  return parseArr(blocks);
}

/* ---- 連續達標天數 / 每週回顧 ---- */
function dailyMap(entries) {
  const m = {};
  entries.forEach((e) => {
    m[e.date] = m[e.date] || { eat: 0, burn: 0, foods: 0, protein: 0 };
    if (e.type === "food") { m[e.date].eat += e.calories; m[e.date].foods++; m[e.date].protein += e.protein; }
    else m[e.date].burn += e.burned;
  });
  return m;
}
function computeStreak(entries, profile, plan) {
  const m = dailyMap(entries);
  const hit = (d) => { const x = m[d]; return !!x && x.foods > 0 && plan.tdee - x.eat + x.burn >= plan.dailyDeficitNeeded; };
  let cur = 0, d = todayStr();
  if (!hit(d)) d = addDays(d, -1); // 今天還沒達標就先看昨天為止的連續紀錄
  while (hit(d)) { cur++; d = addDays(d, -1); }
  let best = 0, run = 0;
  for (let day = profile.startDate; new Date(day) <= new Date(todayStr()); day = addDays(day, 1)) {
    if (hit(day)) { run++; if (run > best) best = run; } else run = 0;
  }
  return { cur, best };
}
function weekStats(entries, weights, profile, plan) {
  const days = [];
  for (let i = 6; i >= 0; i--) days.push(addDays(todayStr(), -i));
  const m = dailyMap(entries);
  let eatSum = 0, defSum = 0, protSum = 0, burnSum = 0, loggedDays = 0, hitDays = 0;
  days.forEach((d) => {
    const x = m[d];
    if (x) burnSum += x.burn;
    if (x && x.foods > 0) {
      loggedDays++; eatSum += x.eat; protSum += x.protein;
      const def = plan.tdee - x.eat + x.burn; defSum += def;
      if (def >= plan.dailyDeficitNeeded) hitDays++;
    }
  });
  const sessCount = entries.filter((e) => e.type === "exercise" && days.includes(e.date)).length;
  const win = [...weights].filter((w) => days.includes(w.date)).sort((a, b) => new Date(a.date) - new Date(b.date));
  const wChange = win.length >= 2 ? win[win.length - 1].kg - win[0].kg : null;
  return {
    loggedDays, hitDays, sessCount, burnSum,
    avgEat: loggedDays ? eatSum / loggedDays : 0,
    avgDef: loggedDays ? defSum / loggedDays : 0,
    avgProt: loggedDays ? protSum / loggedDays : 0,
    wChange,
  };
}
async function weeklySummaryAI(stats, profile, plan) {
  const blocks = await claudeBlocks([{
    type: "text",
    text:
      `使用者目標減 ${profile.targetLossKg} 公斤。本週:有記錄 ${stats.loggedDays} 天、其中達標 ${stats.hitDays} 天;` +
      `平均每日攝取 ${r0(stats.avgEat)} 大卡、平均淨缺口 ${r0(stats.avgDef)} 大卡(每日目標 ${r0(plan.dailyDeficitNeeded)})、平均蛋白質 ${r0(stats.avgProt)} 公克;` +
      `運動 ${stats.sessCount} 次共消耗 ${r0(stats.burnSum)} 大卡;` +
      (stats.wChange != null ? `體重變化 ${stats.wChange.toFixed(1)} 公斤。` : "本週體重資料不足。") +
      "請用繁體中文寫 2–3 句本週總結,並給下週一個具體行動建議,語氣正向務實。只回傳純文字,不要 JSON 或標題。",
  }]);
  return blocks.join("\n").trim();
}
async function nextWeekPlanAI(stats, profile, plan, prog) {
  const blocks = await claudeBlocks([{
    type: "text",
    text:
      `使用者減重中。目標共減 ${profile.targetLossKg} 公斤,驗收日還剩 ${prog.remainingDays} 天。` +
      `起始 ${prog.startWeight}、目前 ${prog.currentWeight}、目標 ${prog.targetWeight} 公斤;已減 ${prog.lostSoFar.toFixed(1)}、還需再減 ${Math.max(0, prog.remainingKg).toFixed(1)} 公斤。` +
      `依目前平均速度預估總共可減約 ${prog.projectedLoss.toFixed(1)} 公斤(${prog.onTrack ? "達標或超前" : "落後於目標"})。` +
      `本週:記錄 ${stats.loggedDays} 天、達標 ${stats.hitDays} 天;平均每日攝取 ${r0(stats.avgEat)}、平均淨缺口 ${r0(stats.avgDef)}(每日目標 ${r0(plan.dailyDeficitNeeded)})、平均蛋白質 ${r0(stats.avgProt)} 公克;運動 ${stats.sessCount} 次共 ${r0(stats.burnSum)} 大卡;` +
      (stats.wChange != null ? `本週體重變化 ${stats.wChange.toFixed(1)} 公斤。` : "本週體重資料不足。") +
      "請綜合『整體是否落後/超前』與『本週執行狀況』,給下週 3–4 條具體、可執行的調整建議(可涵蓋熱量、運動量與頻率、蛋白質、記錄習慣),務實正向、避免過度激進。只回傳 JSON 字串陣列:[\"建議1\",\"建議2\",\"建議3\"]。繁體中文。",
  }]);
  return parseArr(blocks);
}

function WeeklyReview({ stats, profile, plan, progress }) {
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [tips, setTips] = useState([]);
  const [tipLoading, setTipLoading] = useState(false);
  async function gen() {
    setLoading(true);
    try { setText(await weeklySummaryAI(stats, profile, plan)); }
    catch { setText("本週 AI 回顧產生失敗,下面的數字仍可參考。"); }
    setLoading(false);
  }
  async function genNext() {
    setTipLoading(true);
    try { const arr = await nextWeekPlanAI(stats, profile, plan, progress); setTips((arr || []).slice(0, 4)); }
    catch { setTips(["下週建議產生失敗,請稍後再試。"]); }
    setTipLoading(false);
  }
  const cell = (label, val, color) => (
    <div style={{ flex: "1 1 30%", background: C.card, borderRadius: 12, padding: "12px 8px", textAlign: "center" }}>
      <div style={{ fontSize: 18, fontWeight: 700, color: color || C.ink, lineHeight: 1 }}>{val}</div>
      <div style={{ fontSize: 11.5, color: C.sub, marginTop: 5 }}>{label}</div>
    </div>
  );
  return (
    <div style={{ marginBottom: 24 }}>
      <SectionLabel>每週回顧(近 7 天)</SectionLabel>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
        {cell("達標天數", `${stats.hitDays}/${stats.loggedDays || 0}`, C.good)}
        {cell("平均攝取", `${r0(stats.avgEat)}`, C.cal)}
        {cell("平均缺口", `${r0(stats.avgDef)}`, C.protein)}
        {cell("平均蛋白", `${r0(stats.avgProt)}g`, C.protein)}
        {cell("運動次數", `${stats.sessCount}`, C.ink)}
        {cell("體重變化", stats.wChange != null ? `${stats.wChange > 0 ? "+" : ""}${stats.wChange.toFixed(1)}kg` : "—", stats.wChange != null && stats.wChange < 0 ? C.good : C.ink)}
      </div>
      {text && <div style={{ background: C.card, borderRadius: 12, padding: 14, fontSize: 13.5, color: C.ink, lineHeight: 1.6, marginBottom: 12, whiteSpace: "pre-wrap" }}>{text}</div>}
      {tips.length > 0 && (
        <div style={{ background: C.card, borderRadius: 12, padding: 14, marginBottom: 12 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: C.sub, marginBottom: 10 }}>下週建議</div>
          {tips.map((t, i) => (
            <div key={i} style={{ display: "flex", gap: 9, marginBottom: i < tips.length - 1 ? 10 : 0 }}>
              <span style={{ color: C.cal, flexShrink: 0, fontSize: 12, marginTop: 2 }}>●</span>
              <span style={{ fontSize: 13.5, color: C.ink, lineHeight: 1.55 }}>{t}</span>
            </div>
          ))}
        </div>
      )}
      <div style={{ display: "flex", gap: 10 }}>
        <Btn kind="ghost" onClick={gen}>{loading ? <Loader2 size={16} style={{ animation: "spin 1s linear infinite" }} /> : <Sparkles size={16} />} 本週總結</Btn>
        <Btn kind="primary" onClick={genNext}>{tipLoading ? <Loader2 size={16} style={{ animation: "spin 1s linear infinite" }} /> : <Sparkles size={16} />} 下週建議</Btn>
      </div>
    </div>
  );
}

/* ---- 運動建議:器材、菜單庫、AI 產生 ---- */
const EQUIP = [
  { key: "stair", label: "踏步機" },
  { key: "treadmill", label: "跑步機" },
  { key: "spin", label: "飛輪" },
  { key: "trainer", label: "訓練台" },
  { key: "home", label: "徒手肌力" },
];
// met = 代謝當量;kcal/分 = met × 3.5 × 體重 / 200,會隨體重自動放大
const WORKOUTS = [
  { equip: "stair", name: "踏步機 間歇", type: "間歇", met: 11, howto: "熱身5分 →(快踏1分 / 慢步1分)交替 → 緩和", min: 20, max: 35 },
  { equip: "stair", name: "踏步機 穩定爬升", type: "穩定", met: 8, howto: "中等節奏維持,能講短句的強度,低衝擊護膝", min: 30, max: 55 },
  { equip: "treadmill", name: "坡度快走間歇", type: "間歇", met: 8.5, howto: "坡度8–10%快走2分 / 平地緩走1分,交替", min: 20, max: 35 },
  { equip: "treadmill", name: "慢跑 Zone2", type: "穩定", met: 8, howto: "能對話的配速穩定跑", min: 25, max: 50 },
  { equip: "spin", name: "飛輪 衝刺間歇", type: "間歇", met: 11, howto: "站姿全力30秒 / 坐姿輕踩90秒,交替8–10組", min: 20, max: 30 },
  { equip: "spin", name: "飛輪 耐力", type: "穩定", met: 7, howto: "輕鬆維持踩踏,全程能聊天", min: 35, max: 60 },
  { equip: "trainer", name: "訓練台 Zone2 長騎", type: "長時間", met: 7, howto: "邊看影片邊穩定踩,燃脂又不累(你的主場)", min: 50, max: 90 },
  { equip: "trainer", name: "訓練台 閾值間歇", type: "間歇", met: 10, howto: "接近吃力5–8分 / 緩踩3分,重複3–4組", min: 30, max: 45 },
  { equip: "home", name: "徒手肌力循環", type: "肌力", met: 5, howto: "深蹲 / 弓步 / 伏地挺身 / 核心,循環;減脂護肌肉", min: 15, max: 25 },
];

function looseArr(text) {
  const c = text.replace(/```json|```/g, "").trim();
  return JSON.parse(c.slice(c.indexOf("["), c.lastIndexOf("]") + 1));
}
async function suggestWorkoutsAI({ equipment, needKcal, weight, targetLossKg }) {
  const resp = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-sync-code": encodeURIComponent(getUid()) },
    body: JSON.stringify({
      model: thrifty() ? CHEAP_MODEL : MODEL,
      max_tokens: 1000,
      messages: [{
        role: "user",
        content:
          `使用者正在減重,90天目標減 ${targetLossKg} 公斤。可用器材:${equipment.join("、")}。體重約 ${weight} 公斤。` +
          `今天還需透過運動消耗約 ${needKcal} 大卡,請據此給 3 種運動建議,消耗量加總接近目標。` +
          '只回傳 JSON 陣列不要其他文字:[{"name":"名稱","type":"間歇|穩定|長時間|肌力","duration_min":數字,"calories":數字,"howto":"一句話做法"}]。用繁體中文。',
      }],
    }),
  });
  const data = await resp.json();
  const text = data.content.filter((i) => i.type === "text").map((i) => i.text).join("\n");
  return looseArr(text);
}

/* ---- 持久化:localStorage 快取 + 雲端 KV 同步 ---- */
const KV_URL =
  (typeof window !== "undefined" && window.__KV_ENDPOINT__ && window.__KV_ENDPOINT__.trim()) ||
  "/api/kv";
function getUid() {
  try { return localStorage.getItem("nutri:uid") || ""; } catch { return ""; }
}
function setUid(v) {
  try { localStorage.setItem("nutri:uid", (v || "").trim()); } catch {}
}

/* 待傳佇列:雲端寫入失敗時暫存,恢復連線後補傳,避免資料只留在本機而遺失 */
const PENDING_KEY = "nutri:pending";
function loadPending() { try { return JSON.parse(localStorage.getItem(PENDING_KEY) || "{}"); } catch { return {}; } }
function savePending(p) { try { localStorage.setItem(PENDING_KEY, JSON.stringify(p)); } catch {} }
function emitSync() { try { window.dispatchEvent(new Event("nutri:sync")); } catch {} }
async function pushCloud(uid, k, t) {
  const r = await fetch(`${KV_URL}?u=${encodeURIComponent(uid)}&key=${encodeURIComponent(k)}`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: t,
  });
  if (!r.ok) throw new Error("kv put failed " + r.status);
}
let flushing = false;
async function flushPending() {
  const uid = getUid();
  if (!uid || flushing) return;
  flushing = true;
  try {
    const p = loadPending();
    for (const k of Object.keys(p)) {
      try { await pushCloud(uid, k, p[k]); delete p[k]; savePending(p); emitSync(); } catch { /* 留待下次 */ }
    }
  } finally { flushing = false; }
}
if (typeof window !== "undefined") {
  window.addEventListener("online", flushPending);
  setInterval(flushPending, 20000); // 每 20 秒嘗試補傳一次
}

const store = {
  async get(k) {
    const uid = getUid();
    if (uid) {
      try {
        const r = await fetch(`${KV_URL}?u=${encodeURIComponent(uid)}&key=${encodeURIComponent(k)}`);
        if (r.ok) {
          const t = await r.text();
          if (t) { try { localStorage.setItem(k, t); } catch {} return JSON.parse(t); }
        }
      } catch {}
    }
    try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; }
  },
  async set(k, v) {
    const uid = getUid();
    const t = JSON.stringify(v);
    try { localStorage.setItem(k, t); } catch {}
    if (!uid) return;
    try {
      await pushCloud(uid, k, t);
      emitSync();
      flushPending(); // 順便補傳先前失敗的
    } catch {
      const p = loadPending(); p[k] = t; savePending(p); emitSync(); // 失敗就排隊,稍後自動重試
    }
  },
};

/* ------------------------------------------------------------------ */
/*  小元件                                                             */
/* ------------------------------------------------------------------ */
function Ring({ value, max, size = 168, stroke = 14 }) {
  const rad = (size - stroke) / 2;
  const circ = 2 * Math.PI * rad;
  const pct = Math.max(0, Math.min(1, max ? value / max : 0));
  const over = value > max;
  const remain = r0(max - value);
  return (
    <div style={{ position: "relative", width: size, height: size }}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={rad} fill="none"
          stroke={C.line} strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={rad} fill="none"
          stroke={over ? C.warn : C.cal} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={circ} strokeDashoffset={circ * (1 - pct)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: "stroke-dashoffset .5s ease" }} />
      </svg>
      <div style={{
        position: "absolute", inset: 0, display: "flex", flexDirection: "column",
        alignItems: "center", justifyContent: "center",
      }}>
        <span style={{ fontSize: 34, fontWeight: 700, color: over ? C.warn : C.ink, lineHeight: 1 }}>
          {Math.abs(remain)}
        </span>
        <span style={{ fontSize: 12, color: C.sub, marginTop: 4 }}>
          {over ? "超出 kcal" : "剩餘 kcal"}
        </span>
      </div>
    </div>
  );
}

function MacroBar({ label, val, target, color }) {
  const pct = target ? Math.min(100, (val / target) * 100) : 0;
  return (
    <div style={{ flex: 1 }}>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5 }}>
        <span style={{ fontSize: 12, color: C.sub }}>{label}</span>
        <span style={{ fontSize: 12, color: C.ink, fontWeight: 600 }}>
          {r0(val)}<span style={{ color: C.faint, fontWeight: 400 }}>/{r0(target)}g</span>
        </span>
      </div>
      <div style={{ height: 6, background: C.line, borderRadius: 99 }}>
        <div style={{ height: 6, width: `${pct}%`, background: color, borderRadius: 99, transition: "width .4s" }} />
      </div>
    </div>
  );
}

/* 今天還剩 / 還要補 —— 一眼看清四個關鍵數字 */
function RemainingCard({ cal, protein, carbs, fat }) {
  const cells = [
    { label: "熱量", val: cal, unit: "kcal", color: C.cal, over: cal < 0, tag: cal < 0 ? "已超出" : "還可吃" },
    { label: "蛋白質", val: protein, unit: "g", color: C.protein, done: protein <= 0, tag: protein <= 0 ? "已達標" : "還要補" },
    { label: "澱粉", val: carbs, unit: "g", color: C.carbs, done: carbs <= 0, tag: carbs <= 0 ? "額度用完" : "還剩" },
    { label: "脂肪", val: fat, unit: "g", color: C.fat, done: fat <= 0, tag: fat <= 0 ? "額度用完" : "還剩" },
  ];
  return (
    <div style={{ background: C.card, borderRadius: 16, padding: "16px 4px 14px", marginBottom: 14 }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: C.sub, padding: "0 14px 12px" }}>今天還剩 / 還要補</div>
      <div style={{ display: "flex" }}>
        {cells.map((c, i) => (
          <div key={c.label} style={{ flex: 1, textAlign: "center", borderLeft: i ? `1px solid ${C.line}` : "none" }}>
            <div style={{ fontSize: 11.5, color: C.faint, marginBottom: 6 }}>{c.tag}</div>
            <div style={{ fontSize: 21, fontWeight: 700, lineHeight: 1, color: c.done ? C.good : c.over ? C.warn : c.color }}>
              {c.done ? "✓" : Math.abs(c.val)}
              {!c.done && <span style={{ fontSize: 10.5, color: C.faint, fontWeight: 400 }}> {c.unit}</span>}
            </div>
            <div style={{ fontSize: 12, color: C.sub, marginTop: 6 }}>{c.label}</div>
          </div>
        ))}
      </div>
      <div style={{ fontSize: 11, color: C.faint, textAlign: "center", marginTop: 12, padding: "0 14px" }}>
        蛋白質要「補到」目標;澱粉、脂肪是別超過的額度
      </div>
    </div>
  );
}

function Btn({ children, onClick, kind = "primary", style }) {
  const base = {
    border: "none", borderRadius: 12, padding: "13px 16px", fontSize: 15,
    fontWeight: 600, cursor: "pointer", fontFamily: FONT, width: "100%",
    display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
  };
  const kinds = {
    primary: { background: C.ink, color: "#fff" },
    accent: { background: C.cal, color: "#fff" },
    ghost: { background: C.card, color: C.ink, border: `1px solid ${C.line}` },
  };
  return <button onClick={onClick} style={{ ...base, ...kinds[kind], ...style }}>{children}</button>;
}

function Field({ label, children }) {
  return (
    <label style={{ display: "block", marginBottom: 14 }}>
      <span style={{ fontSize: 13, color: C.sub, display: "block", marginBottom: 6 }}>{label}</span>
      {children}
    </label>
  );
}
const inputStyle = {
  width: "100%", padding: "11px 12px", borderRadius: 10, border: `1px solid ${C.line}`,
  fontSize: 15, fontFamily: FONT, background: C.bg, color: C.ink, boxSizing: "border-box",
};

/* ------------------------------------------------------------------ */
/*  個人資料 / 目標設定                                                */
/* ------------------------------------------------------------------ */
const PROFILE_DEFAULTS = {
  sex: "male", age: 30, height: 170, startWeight: 75,
  activity: 1.375, startDate: todayStr(), targetLossKg: 10, dietDeficit: 500,
  targetDate: addDays(todayStr(), PLAN_DAYS), exerciseGoal: 0,
  equipment: ["stair", "treadmill", "spin", "trainer"],
  reminderOn: false, reminderTime: "20:00", thrifty: false,
};
function ProfileForm({ initial, onSave }) {
  const [f, setF] = useState(initial || { ...PROFILE_DEFAULTS });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const num = (k) => (e) => setF({ ...f, [k]: parseFloat(e.target.value) || 0 });

  const bmi = bmiOf(f.startWeight, f.height);
  const targetW = f.startWeight - f.targetLossKg;
  const targetBmi = bmiOf(targetW, f.height);
  const lowNow = bmi < 18.5;
  const lowTarget = targetBmi < 18.5;

  return (
    <div style={{ padding: "20px 18px 40px" }}>
      <h1 style={{ fontSize: 22, fontWeight: 700, color: C.ink, margin: "6px 0 4px" }}>設定你的目標</h1>
      <p style={{ fontSize: 13, color: C.sub, margin: "0 0 20px" }}>用來計算每日熱量預算與運動目標。</p>

      <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
        {["male", "female"].map((s) => (
          <button key={s} onClick={() => setF({ ...f, sex: s })}
            style={{
              flex: 1, padding: "11px", borderRadius: 10, fontSize: 15, fontFamily: FONT, cursor: "pointer",
              border: `1px solid ${f.sex === s ? C.ink : C.line}`,
              background: f.sex === s ? C.ink : C.bg, color: f.sex === s ? "#fff" : C.sub,
            }}>{s === "male" ? "男" : "女"}</button>
        ))}
      </div>

      <div style={{ display: "flex", gap: 12 }}>
        <div style={{ flex: 1 }}><Field label="年齡"><input type="number" style={inputStyle} value={f.age} onChange={num("age")} /></Field></div>
        <div style={{ flex: 1 }}><Field label="身高 cm"><input type="number" style={inputStyle} value={f.height} onChange={num("height")} /></Field></div>
      </div>
      <div style={{ display: "flex", gap: 12 }}>
        <div style={{ flex: 1 }}><Field label="目前體重 kg"><input type="number" style={inputStyle} value={f.startWeight} onChange={num("startWeight")} /></Field></div>
        <div style={{ flex: 1 }}><Field label="想減重 kg"><input type="number" style={inputStyle} value={f.targetLossKg} onChange={num("targetLossKg")} /></Field></div>
      </div>

      <Field label="活動量">
        <select style={inputStyle} value={f.activity} onChange={num("activity")}>
          {ACTIVITY.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
        </select>
      </Field>
      <Field label="開始日期">
        <input type="date" style={inputStyle} value={f.startDate} onChange={set("startDate")} />
        {(() => {
          const el = Math.max(0, daysBetween(f.startDate, todayStr()));
          const pd = Math.max(1, daysBetween(f.startDate, f.targetDate || addDays(f.startDate, PLAN_DAYS)));
          const dayNo = el + 1, left = Math.max(0, pd - el);
          return (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 6 }}>
              <span style={{ fontSize: 12, color: C.sub }}>= 目前第 {dayNo} 天 · 剩 {left} 天</span>
              {f.startDate !== todayStr() && (
                <button onClick={() => setF({ ...f, startDate: todayStr() })} style={{ background: "none", border: "none", color: C.cal, fontSize: 12, cursor: "pointer", fontFamily: FONT }}>設為今天</button>
              )}
            </div>
          );
        })()}
      </Field>
      <Field label="驗收日(目標達成日)">
        <input type="date" style={inputStyle} value={f.targetDate} min={f.startDate} onChange={set("targetDate")} />
        {(() => {
          const pd = Math.max(1, daysBetween(f.startDate, f.targetDate || addDays(f.startDate, PLAN_DAYS)));
          const per = Math.round((f.targetLossKg * KCAL_PER_KG) / pd);
          return <div style={{ fontSize: 12, color: C.sub, marginTop: 6 }}>共 {pd} 天 · 平均每天需約 {per} 大卡缺口</div>;
        })()}
      </Field>
      <Field label={`飲食缺口:每天少吃 ${f.dietDeficit} kcal(其餘靠運動補足)`}>
        <input type="range" min="300" max="750" step="50" value={f.dietDeficit}
          onChange={num("dietDeficit")} style={{ width: "100%", accentColor: C.cal }} />
      </Field>
      <Field label="每日運動目標 kcal(0 = 依計畫自動)">
        <input type="number" style={inputStyle} value={f.exerciseGoal} onChange={num("exerciseGoal")} placeholder="例:500" />
      </Field>

      {(lowNow || lowTarget) && (
        <div style={{
          display: "flex", gap: 10, padding: 12, background: "#FBEEEE", borderRadius: 12,
          margin: "6px 0 16px", border: `1px solid #F0D5D5`,
        }}>
          <AlertTriangle size={18} color={C.warn} style={{ flexShrink: 0, marginTop: 1 }} />
          <span style={{ fontSize: 12.5, color: "#7A2E2E", lineHeight: 1.5 }}>
            {lowNow
              ? "你目前的 BMI 已偏低。建議先諮詢醫師或營養師,再決定是否減重。"
              : `減掉 ${f.targetLossKg} 公斤後 BMI 約 ${targetBmi.toFixed(1)},會低於健康標準(18.5)。建議把目標調整得溫和一些,或拉長時間。`}
          </span>
        </div>
      )}

      <Btn onClick={() => onSave(f)} kind="accent" style={{ marginTop: 4 }}>
        <Check size={18} /> 儲存並開始
      </Btn>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  共用底部視窗                                                       */
/* ------------------------------------------------------------------ */
function Sheet({ title, onClose, children }) {
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.35)", zIndex: 50, display: "flex", alignItems: "flex-end" }}>
      <div style={{ background: C.bg, width: "100%", maxWidth: 480, margin: "0 auto", borderRadius: "20px 20px 0 0", padding: "18px 18px 28px", maxHeight: "88vh", overflowY: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", marginBottom: 16 }}>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", padding: 4 }}>
            <ChevronLeft size={22} color={C.sub} />
          </button>
          <span style={{ fontSize: 17, fontWeight: 700, color: C.ink, marginLeft: 4 }}>{title}</span>
        </div>
        {children}
      </div>
    </div>
  );
}
function Loading({ text }) {
  return (
    <div style={{ textAlign: "center", padding: "26px 0" }}>
      <Loader2 size={30} color={C.cal} style={{ animation: "spin 1s linear infinite" }} />
      <p style={{ fontSize: 14, color: C.sub, marginTop: 12 }}>{text}</p>
    </div>
  );
}
function MiniStat({ label, val }) {
  return (
    <div style={{ flex: 1, textAlign: "center" }}>
      <div style={{ fontSize: 18, fontWeight: 700, color: C.ink }}>{val}</div>
      <div style={{ fontSize: 11.5, color: C.sub, marginTop: 3 }}>{label}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  照剩餘幫我配餐                                                     */
/* ------------------------------------------------------------------ */
function MealSheet({ remaining, onAdd, onClose }) {
  const [items, setItems] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  async function load() {
    setLoading(true); setErr("");
    try {
      const arr = await suggestMeal(remaining);
      setItems(arr.slice(0, 3));
    } catch {
      setErr("配餐建議暫時失敗,請稍後再試。");
      setItems([]);
    }
    setLoading(false);
  }
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  return (
    <Sheet title="照剩餘幫我配餐" onClose={onClose}>
      <div style={{ fontSize: 13, color: C.sub, marginBottom: 16 }}>
        還要補 <b style={{ color: C.protein }}>{remaining.needProtein}g</b> 蛋白質 · 還剩 <b style={{ color: C.cal }}>{remaining.calBudget}</b> kcal 額度
      </div>
      {loading ? <Loading text="AI 配餐中…" /> : err ? (
        <p style={{ fontSize: 13, color: C.warn }}>{err}</p>
      ) : (
        <>
          {items.map((m, i) => (
            <div key={i} style={{ border: `1px solid ${C.line}`, borderRadius: 14, padding: 14, marginBottom: 10 }}>
              <div style={{ fontSize: 15, fontWeight: 700, color: C.ink }}>{m.name}</div>
              <div style={{ display: "flex", gap: 12, margin: "8px 0", fontSize: 13, color: C.sub, flexWrap: "wrap" }}>
                <span>{r0(m.calories)} kcal</span>
                <span style={{ color: C.protein }}>蛋白 {r0(m.protein)}g</span>
                <span>碳 {r0(m.carbs)}g</span>
                <span>脂 {r0(m.fat)}g</span>
              </div>
              {m.note && <div style={{ fontSize: 12.5, color: C.faint, marginBottom: 12, lineHeight: 1.5 }}>{m.note}</div>}
              <Btn kind="ghost" onClick={() => { onAdd({ id: uid(), date: todayStr(), type: "food", name: m.name, calories: r0(m.calories), protein: r0(m.protein), carbs: r0(m.carbs), fat: r0(m.fat) }); onClose(); }}>
                <Check size={16} /> 記錄這餐
              </Btn>
            </div>
          ))}
          <Btn kind="ghost" onClick={load} style={{ marginTop: 4 }}><RefreshCw size={16} /> 換一批</Btn>
        </>
      )}
    </Sheet>
  );
}

/* ------------------------------------------------------------------ */
/*  體脂 App 數據:拍照擷取 → 修正 → 即時建議                          */
/* ------------------------------------------------------------------ */
function fallbackTips(cur, prev) {
  const tips = [];
  if (prev && cur.body_fat != null && prev.body_fat != null) {
    const d = cur.body_fat - prev.body_fat;
    tips.push(d < 0 ? `體脂率下降 ${Math.abs(d).toFixed(1)}%,方向正確,維持這個節奏。` : `體脂率微升 ${d.toFixed(1)}%,檢視這幾天的熱量與睡眠。`);
  }
  if (prev && cur.muscle_mass != null && prev.muscle_mass != null) {
    const d = cur.muscle_mass - prev.muscle_mass;
    tips.push(d < 0 ? `肌肉量略降 ${Math.abs(d).toFixed(1)}kg,把蛋白質吃滿、每週安排一次肌力訓練。` : "肌肉量守住了,減脂同時保住肌肉做得很好。");
  }
  tips.push("每週固定同一時間、同條件量測,看長期趨勢比單日數字準。");
  return tips;
}
function BodyCompSheet({ profile, plan, previous, onSave, onClose }) {
  const [phase, setPhase] = useState("idle"); // idle | loading | edit | saving | advice
  const [preview, setPreview] = useState(null);
  const [d, setD] = useState({ weight: "", body_fat: "", skeletal_muscle: "", muscle_mass: "", bmi: "", visceral_fat: "", body_water: "", bmr: "" });
  const [advice, setAdvice] = useState([]);
  const camRef = useRef(null);
  const libRef = useRef(null);

  async function handleFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPreview(URL.createObjectURL(file));
    setPhase("loading");
    try {
      const im = await imagePayload(file);
      const res = await analyzeBodyComp(im.base64, im.mediaType);
      setD({
        weight: res.weight ?? "", body_fat: res.body_fat ?? "", skeletal_muscle: res.skeletal_muscle ?? "", muscle_mass: res.muscle_mass ?? "",
        bmi: res.bmi ?? "", visceral_fat: res.visceral_fat ?? "", body_water: res.body_water ?? "", bmr: res.bmr ?? "",
      });
    } catch { /* 進入手動修正 */ }
    setPhase("edit");
  }
  async function save() {
    const rec = {
      date: todayStr(),
      weight: +d.weight || null, body_fat: +d.body_fat || null, skeletal_muscle: +d.skeletal_muscle || null, muscle_mass: +d.muscle_mass || null,
      bmi: +d.bmi || null, visceral_fat: +d.visceral_fat || null, body_water: +d.body_water || null, bmr: +d.bmr || null,
    };
    setPhase("saving");
    let tips = [];
    try { tips = await bodyCompAdvice({ current: rec, previous, profile, plan }); } catch { tips = fallbackTips(rec, previous); }
    if (!tips || !tips.length) tips = fallbackTips(rec, previous);
    onSave(rec);
    setAdvice(tips.slice(0, 3));
    setPhase("advice");
  }
  const numField = (k, label, unit) => (
    <div style={{ flex: 1 }}>
      <Field label={unit ? `${label} ${unit}` : label}>
        <input type="number" style={inputStyle} value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} />
      </Field>
    </div>
  );

  return (
    <Sheet title="體脂 App 數據" onClose={onClose}>
      {preview && <img src={preview} alt="" style={{ width: "100%", height: 170, objectFit: "cover", borderRadius: 14, marginBottom: 14 }} />}
      <input ref={camRef} type="file" accept="image/*" capture="environment" onChange={handleFile} style={{ display: "none" }} />
      <input ref={libRef} type="file" accept="image/*" onChange={handleFile} style={{ display: "none" }} />

      {phase === "idle" && (
        <>
          <p style={{ fontSize: 13, color: C.sub, textAlign: "center", margin: "6px 0 18px" }}>拍體脂計 App 截圖,自動擷取數據,你再確認修正</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <Btn kind="accent" onClick={() => camRef.current.click()}><Camera size={18} /> 拍照</Btn>
            <Btn kind="ghost" onClick={() => libRef.current.click()}><ImageIcon size={18} /> 從相簿選</Btn>
            <button onClick={() => setPhase("edit")} style={{ background: "none", border: "none", color: C.sub, fontSize: 13, cursor: "pointer", marginTop: 4, fontFamily: FONT }}>手動輸入</button>
          </div>
        </>
      )}
      {phase === "loading" && <Loading text="擷取數據中…" />}
      {phase === "edit" && (
        <>
          <p style={{ fontSize: 12.5, color: C.faint, margin: "0 0 12px" }}>確認或修正下列數字後儲存,只有的欄位會被記錄。</p>
          <div style={{ display: "flex", gap: 10 }}>{numField("weight", "體重", "kg")}{numField("body_fat", "體脂率", "%")}</div>
          <div style={{ display: "flex", gap: 10 }}>{numField("skeletal_muscle", "骨骼肌", "kg")}{numField("muscle_mass", "肌肉量", "kg")}</div>
          <div style={{ display: "flex", gap: 10 }}>{numField("visceral_fat", "內臟脂肪", "")}{numField("bmi", "BMI", "")}</div>
          <div style={{ display: "flex", gap: 10 }}>{numField("body_water", "體水分", "%")}{numField("bmr", "BMR", "kcal")}</div>
          <Btn kind="accent" onClick={save} style={{ marginTop: 6 }}><Check size={18} /> 儲存並取得建議</Btn>
        </>
      )}
      {phase === "saving" && <Loading text="分析變化、產生建議…" />}
      {phase === "advice" && (
        <>
          <div style={{ background: C.card, borderRadius: 14, padding: 16, marginBottom: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: C.sub, marginBottom: 12 }}>即時建議</div>
            {advice.map((t, i) => (
              <div key={i} style={{ display: "flex", gap: 9, marginBottom: i < advice.length - 1 ? 11 : 0 }}>
                <span style={{ color: C.good, flexShrink: 0, fontSize: 12, marginTop: 2 }}>●</span>
                <span style={{ fontSize: 13.5, color: C.ink, lineHeight: 1.55 }}>{t}</span>
              </div>
            ))}
          </div>
          <Btn kind="primary" onClick={onClose}><Check size={18} /> 完成</Btn>
        </>
      )}
    </Sheet>
  );
}

/* 條碼掃描 + Open Food Facts 查詢 */
function BarcodeView({ onResult }) {
  const [manual, setManual] = useState("");
  const [phase, setPhase] = useState("idle"); // idle | scanning | loading | error
  const [err, setErr] = useState("");
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const stopRef = useRef(false);
  const supported = typeof window !== "undefined" && "BarcodeDetector" in window;

  function stopCam() {
    stopRef.current = true;
    try { streamRef.current && streamRef.current.getTracks().forEach((t) => t.stop()); } catch {}
    streamRef.current = null;
  }
  useEffect(() => () => stopCam(), []);

  async function lookup(code) {
    setPhase("loading"); setErr("");
    try {
      const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,product_name_zh,brands,serving_size,nutriments`);
      const j = await r.json();
      if (!j || j.status === 0 || !j.product) { setErr("查無此條碼,改用拍照或手動輸入。"); setPhase("error"); return; }
      const p = j.product, n = p.nutriments || {};
      const per = n["energy-kcal_serving"] != null;
      const pick = (k) => (per ? n[`${k}_serving`] : n[`${k}_100g`]);
      const fiberV = pick("fiber");
      const sodiumG = pick("sodium"); // OFF 以公克計
      stopCam();
      onResult({
        food_name: p.product_name_zh || p.product_name || (p.brands ? `${p.brands} 商品` : "商品"),
        calories: r0(per ? n["energy-kcal_serving"] : n["energy-kcal_100g"]),
        protein: r0(pick("proteins")), carbs: r0(pick("carbohydrates")), fat: r0(pick("fat")),
        fiber: fiberV != null ? r0(fiberV) : null,
        sodium: sodiumG != null ? r0(sodiumG * 1000) : null,
        portion: per ? (p.serving_size || "每份") : "每 100 克",
        source: "barcode", note: "資料來源:Open Food Facts",
      });
    } catch { setErr("查詢失敗,請稍後再試。"); setPhase("error"); }
  }

  async function startScan() {
    if (!supported) return;
    setErr(""); setPhase("scanning"); stopRef.current = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play(); }
      const det = new window.BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128"] });
      const loop = async () => {
        if (stopRef.current || !videoRef.current) return;
        try { const codes = await det.detect(videoRef.current); if (codes && codes.length) { stopRef.current = true; lookup(codes[0].rawValue); return; } } catch {}
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    } catch { setErr("無法開啟相機,請改用手動輸入條碼。"); setPhase("idle"); }
  }

  return (
    <div>
      {phase === "loading" ? <Loading text="查詢商品中…" /> : (
        <>
          {supported && (
            <div style={{ marginBottom: 14 }}>
              {phase === "scanning"
                ? <video ref={videoRef} playsInline muted style={{ width: "100%", height: 200, objectFit: "cover", borderRadius: 14, background: "#000" }} />
                : <Btn kind="accent" onClick={startScan}><Camera size={18} /> 開啟相機掃描</Btn>}
            </div>
          )}
          {err && <p style={{ fontSize: 13, color: C.warn, marginBottom: 10 }}>{err}</p>}
          <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "6px 0" }}>
            <div style={{ flex: 1, height: 1, background: C.line }} />
            <span style={{ fontSize: 12, color: C.faint }}>{supported ? "或手動輸入條碼號碼" : "輸入條碼號碼查詢"}</span>
            <div style={{ flex: 1, height: 1, background: C.line }} />
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input value={manual} onChange={(e) => setManual(e.target.value)} inputMode="numeric"
              onKeyDown={(e) => { if (e.key === "Enter" && manual.trim()) lookup(manual.trim()); }}
              placeholder="例:4710…" style={{ ...inputStyle, flex: 1 }} />
            <button onClick={() => manual.trim() && lookup(manual.trim())} style={{ background: C.ink, color: "#fff", border: "none", borderRadius: 10, padding: "0 18px", fontSize: 15, fontWeight: 600, cursor: "pointer", fontFamily: FONT }}>查詢</button>
          </div>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  拍照分析(食物 / 運動共用)                                        */
/* ------------------------------------------------------------------ */
function CaptureSheet({ mode, profile, entries, plan, onAdd, onClose }) {
  const isFood = mode === "food";
  const [status, setStatus] = useState("idle"); // idle | loading | result | error | manual
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [qty, setQty] = useState(1);
  const [batch, setBatch] = useState([]);
  const [batchNote, setBatchNote] = useState("");
  const camRef = useRef(null);
  const libRef = useRef(null);
  const miniStep = { width: 28, height: 28, borderRadius: 8, border: `1px solid ${C.line}`, background: C.bg, color: C.ink, fontSize: 16, fontWeight: 600, cursor: "pointer", fontFamily: FONT, lineHeight: 1 };
  const miniAdd = { background: C.ink, color: "#fff", border: "none", borderRadius: 9, padding: "7px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: FONT, flexShrink: 0 };

  async function runBatchItem(it) {
    setBatch((prev) => prev.map((x) => (x.id === it.id ? { ...x, status: "loading", error: "" } : x)));
    try {
      const im = await imagePayload(it.file);
      const b64 = im.base64, mt = im.mediaType;
      const data = isFood ? await analyzeFood(b64, mt) : await analyzeExercise(b64, mt, profile.startWeight);
      setBatch((prev) => prev.map((x) => (x.id === it.id ? { ...x, status: "done", data } : x)));
    } catch (e) {
      const msg = (e && e.message) || "分析失敗";
      setBatch((prev) => prev.map((x) => (x.id === it.id ? { ...x, status: "error", error: msg } : x)));
    }
  }

  async function handleLibrary(e) {
    const all = Array.from(e.target.files || []);
    if (!all.length) return;
    const files = all.slice(0, 5);
    setBatchNote(all.length > 5 ? "一次最多 5 張,已取前 5 張" : "");
    const items = files.map((f) => ({ id: uid(), preview: URL.createObjectURL(f), file: f, status: "loading", data: null, qty: 1, added: false }));
    setBatch(items); setPreview(null); setErr(""); setStatus("batch");
    items.forEach((it) => runBatchItem(it));
    e.target.value = "";
  }
  const setItemQty = (id, v) => setBatch((prev) => prev.map((x) => (x.id === id ? { ...x, qty: Math.max(1, v) } : x)));
  const removeBatch = (id) => setBatch((prev) => prev.filter((x) => x.id !== id));
  function addBatchItem(it) {
    if (it.status !== "done") return;
    const d = it.data;
    if (isFood) {
      const qn = it.qty || 1;
      onAdd({ id: uid(), date: todayStr(), type: "food", name: qn > 1 ? `${d.food_name || "食物"} ×${qn}` : (d.food_name || "食物"), calories: r0(d.calories * qn), protein: r0(d.protein * qn), carbs: r0(d.carbs * qn), fat: r0(d.fat * qn), fiber: d.fiber != null ? r0(d.fiber * qn) : null, sodium: d.sodium != null ? r0(d.sodium * qn) : null, items: Array.isArray(d.items) && d.items.length ? d.items.map((x) => ({ ...x })) : null });
    } else {
      onAdd({ id: uid(), date: todayStr(), type: "exercise", name: d.activity || "運動", burned: r0(d.calories_burned), duration: r0(d.duration_min) });
    }
    setBatch((prev) => prev.map((x) => (x.id === it.id ? { ...x, added: true } : x)));
  }
  const addAllBatch = () => { batch.forEach((it) => { if (it.status === "done" && !it.added) addBatchItem(it); }); onClose(); };

  // 吃過的東西:依名稱累計次數,最常吃排最前(同次數則最近的優先),保留最近一次的營養值
  const history = useMemo(() => {
    if (!isFood) return [];
    const map = new Map();
    (entries || []).forEach((e, idx) => {
      if (e.type !== "food") return;
      const key = (e.name || "").replace(/\s*×\d+$/, "").trim(); // 去掉「×2」再比對
      if (!key) return;
      const cur = map.get(key) || { food_name: key, count: 0, last: -1, portion: "上次紀錄", source: "history" };
      cur.count += 1;
      if (idx >= cur.last) { cur.last = idx; cur.calories = e.calories; cur.protein = e.protein; cur.carbs = e.carbs; cur.fat = e.fat; cur.fiber = e.fiber ?? null; cur.sodium = e.sodium ?? null; }
      map.set(key, cur);
    });
    return [...map.values()].sort((a, b) => b.count - a.count || b.last - a.last).slice(0, 20);
  }, [entries, isFood]);

  const [flash, setFlash] = useState(null);
  const [items, setItems] = useState(null); // 逐項拆解([{name,grams,calories,protein,carbs,fat}])
  const sumItems = (arr) => (arr || []).reduce((s, x) => ({
    calories: s.calories + (+x.calories || 0), protein: s.protein + (+x.protein || 0),
    carbs: s.carbs + (+x.carbs || 0), fat: s.fat + (+x.fat || 0),
  }), { calories: 0, protein: 0, carbs: 0, fat: 0 });
  const setItem = (i, patch) => setItems((prev) => prev.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const delItem = (i) => setItems((prev) => prev.filter((_, j) => j !== i));
  const addItem = () => setItems((prev) => [...(prev || []), { name: "新項目", grams: 100, calories: 0, protein: 0, carbs: 0, fat: 0 }]);
  // 依公克數等比例調整該項營養(使用者改重量時)
  function scaleItem(i, newG) {
    setItems((prev) => prev.map((x, j) => {
      if (j !== i) return x;
      const oldG = +x.grams || 0; const g = Math.max(0, +newG || 0);
      if (!oldG) return { ...x, grams: g };
      const k = g / oldG;
      return { ...x, grams: g, calories: r0(x.calories * k), protein: r0(x.protein * k), carbs: r0(x.carbs * k), fat: r0(x.fat * k) };
    }));
  }
  function addHistory(h, i) {
    onAdd({ id: uid(), date: todayStr(), type: "food", name: h.food_name || "食物", calories: r0(h.calories), protein: r0(h.protein), carbs: r0(h.carbs), fat: r0(h.fat), fiber: h.fiber ?? null, sodium: h.sodium ?? null });
    setFlash(i);
    setTimeout(() => setFlash((f) => (f === i ? null : f)), 900);
  }

  async function nameLookup() {
    const name = q.trim();
    if (!name) return;
    setPreview(null); setStatus("loading"); setErr("");
    try { const rr = await analyzeFoodByName(name); setResult(rr); setItems(Array.isArray(rr.items) && rr.items.length ? rr.items : null); setQty(1); setStatus("result"); }
    catch (e) { setErr((e && e.message) || "查詢失敗,可以改用手動輸入。"); setStatus("manual"); }
  }

  async function handleFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPreview(URL.createObjectURL(file));
    setStatus("loading");
    setErr("");
    try {
      const im = await imagePayload(file);
      const b64 = im.base64, mt = im.mediaType;
      const res = isFood
        ? await analyzeFood(b64, mt)
        : await analyzeExercise(b64, mt, profile.startWeight);
      setResult(res);
      setItems(isFood && Array.isArray(res.items) && res.items.length ? res.items : null);
      setQty(1);
      setStatus("result");
    } catch (e2) {
      setErr((e2 && e2.message) || "照片分析失敗,可以改用手動輸入。");
      setStatus("manual");
    }
  }

  function confirm() {
    if (isFood) {
      const q = qty || 1;
      const label = q > 1 ? `${result.food_name || "食物"} ×${q}` : (result.food_name || "食物");
      const t = items && items.length ? sumItems(items) : { calories: result.calories, protein: result.protein, carbs: result.carbs, fat: result.fat };
      onAdd({
        id: uid(), date: todayStr(), type: "food",
        name: label,
        calories: r0(t.calories * q), protein: r0(t.protein * q),
        carbs: r0(t.carbs * q), fat: r0(t.fat * q),
        fiber: result.fiber != null ? r0(result.fiber * q) : null,
        sodium: result.sodium != null ? r0(result.sodium * q) : null,
        items: items && items.length ? items.map((x) => ({ ...x })) : null,
      });
    } else {
      onAdd({
        id: uid(), date: todayStr(), type: "exercise",
        name: result.activity || "運動",
        burned: r0(result.calories_burned), duration: r0(result.duration_min),
      });
    }
    onClose();
  }

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.35)", zIndex: 50, display: "flex", alignItems: "flex-end" }}>
      <div style={{ background: C.bg, width: "100%", borderRadius: "20px 20px 0 0", padding: "18px 18px 28px", maxHeight: "88vh", overflowY: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", marginBottom: 16 }}>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", padding: 4 }}>
            <ChevronLeft size={22} color={C.sub} />
          </button>
          <span style={{ fontSize: 17, fontWeight: 700, color: C.ink, marginLeft: 4 }}>
            {isFood ? "拍照記錄飲食" : "拍照記錄運動"}
          </span>
        </div>

        <input ref={camRef} type="file" accept="image/*" capture="environment" onChange={handleFile} style={{ display: "none" }} />
        <input ref={libRef} type="file" accept="image/*" multiple={isFood} onChange={handleLibrary} style={{ display: "none" }} />

        {preview && (
          <img src={preview} alt="" style={{ width: "100%", height: 190, objectFit: "cover", borderRadius: 14, marginBottom: 16 }} />
        )}

        {status === "idle" && (
          <>
            <p style={{ fontSize: 13, color: C.sub, textAlign: "center", margin: "6px 0 18px" }}>
              {isFood ? "拍下餐點,AI 幫你估算熱量與三大營養素" : "拍運動App截圖或現場照,估算消耗熱量"}
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <Btn onClick={() => camRef.current.click()} kind="accent"><Camera size={18} /> 拍照</Btn>
              <Btn onClick={() => libRef.current.click()} kind="ghost"><ImageIcon size={18} /> {isFood ? "從相簿選(可多張)" : "從相簿選"}</Btn>
              {isFood && (
                <>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "6px 0 2px" }}>
                    <div style={{ flex: 1, height: 1, background: C.line }} />
                    <span style={{ fontSize: 12, color: C.faint }}>或輸入品名上網查</span>
                    <div style={{ flex: 1, height: 1, background: C.line }} />
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input value={q} onChange={(e) => setQ(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") nameLookup(); }}
                      placeholder="例:全家 茶葉蛋、大麥克" style={{ ...inputStyle, flex: 1 }} />
                    <button onClick={nameLookup} style={{ background: C.ink, color: "#fff", border: "none", borderRadius: 10, padding: "0 18px", fontSize: 15, fontWeight: 600, cursor: "pointer", fontFamily: FONT }}>查詢</button>
                  </div>
                  <Btn kind="ghost" onClick={() => setStatus("barcode")} style={{ marginTop: 2 }}><ImageIcon size={16} /> 掃條碼查營養</Btn>
                </>
              )}
              <button onClick={() => setStatus("manual")} style={{ background: "none", border: "none", color: C.sub, fontSize: 13, cursor: "pointer", marginTop: 6, fontFamily: FONT }}>
                手動輸入
              </button>
            </div>
            {isFood && history.length > 0 && (
              <div style={{ marginTop: 20 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: C.sub, marginBottom: 8 }}>吃過的(點一下直接記一份)</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 300, overflowY: "auto" }}>
                  {history.map((h, i) => {
                    const on = flash === i;
                    return (
                      <button key={i} onClick={() => addHistory(h, i)} style={{
                        display: "flex", alignItems: "center", justifyContent: "space-between",
                        background: on ? "#EAF3EE" : C.card, border: `1px solid ${on ? C.good : C.line}`, borderRadius: 12,
                        padding: "11px 14px", cursor: "pointer", fontFamily: FONT, textAlign: "left", transition: "background .15s",
                      }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 14, fontWeight: 600, color: C.ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{h.food_name}</div>
                          <div style={{ fontSize: 11.5, color: C.faint, marginTop: 2 }}>{h.count} 次 · P{r0(h.protein)} · C{r0(h.carbs)} · F{r0(h.fat)}</div>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                          <span style={{ fontSize: 14, fontWeight: 600, color: on ? C.good : C.cal }}>{on ? "已加入 ✓" : `${r0(h.calories)} kcal`}</span>
                          {!on && <Plus size={16} color={C.sub} />}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div style={{ fontSize: 11.5, color: C.faint, textAlign: "center", marginTop: 8 }}>點多樣就記多樣;要兩份就點兩下</div>
              </div>
            )}
          </>
        )}

        {status === "loading" && (
          <div style={{ textAlign: "center", padding: "24px 0" }}>
            <Loader2 size={30} color={C.cal} className="spin" style={{ animation: "spin 1s linear infinite" }} />
            <p style={{ fontSize: 14, color: C.sub, marginTop: 12 }}>{isFood ? "讀取標示 / 查詢 / 估算中…" : "AI 分析中…"}</p>
          </div>
        )}

        {status === "result" && result && isFood && (() => {
          const t = items && items.length ? sumItems(items) : result;
          return (
            <ResultCard title={result.food_name} sub={[result.portion, srcLabel(result.source)].filter(Boolean).join(" · ")} confidence={result.confidence}
              qty={qty} setQty={setQty}
              rows={[["熱量", `${r0(t.calories * qty)} kcal`], ["蛋白質", `${r0(t.protein * qty)} g`], ["澱粉", `${r0(t.carbs * qty)} g`], ["脂肪", `${r0(t.fat * qty)} g`]]}
              extra={
                <>
                  <div style={{ marginTop: 14, paddingTop: 14, borderTop: `1px solid ${C.line}` }}>
                    <div style={{ height: 8, background: C.line, borderRadius: 99, overflow: "hidden" }}>
                      <div style={{ height: 8, width: `${Math.max(0, Math.min(100, ((t.calories * qty) / (plan && plan.intakeTarget ? plan.intakeTarget / 3 : 800)) * 100))}%`, background: C.good, borderRadius: 99 }} />
                    </div>
                    <div style={{ fontSize: 11.5, color: C.faint, marginTop: 6 }}>與一餐參考量約 {r0(plan && plan.intakeTarget ? plan.intakeTarget / 3 : 800)} 大卡比較</div>
                  </div>
                  <div style={{ marginTop: 14, paddingTop: 14, borderTop: `1px solid ${C.line}` }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: C.sub, marginBottom: 8 }}>逐項明細(可改重量或刪除)</div>
                  {(items || []).map((it, i) => (
                    <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 0", borderBottom: `1px solid ${C.line}` }}>
                      <input value={it.name} onChange={(e) => setItem(i, { name: e.target.value })}
                        style={{ ...inputStyle, flex: 1, minWidth: 0, padding: "6px 8px", fontSize: 13 }} />
                      <input type="number" value={it.grams ?? ""} onChange={(e) => scaleItem(i, e.target.value)}
                        style={{ ...inputStyle, width: 62, padding: "6px 8px", fontSize: 13, textAlign: "right" }} />
                      <span style={{ fontSize: 12, color: C.faint }}>g</span>
                      <span style={{ fontSize: 13, fontWeight: 600, color: C.cal, width: 62, textAlign: "right" }}>{r0(it.calories)}</span>
                      <button onClick={() => delItem(i)} style={{ background: "none", border: "none", cursor: "pointer", padding: 2 }}><Trash2 size={14} color={C.faint} /></button>
                    </div>
                  ))}
                  <button onClick={addItem} style={{ background: "none", border: "none", color: C.cal, fontSize: 13, cursor: "pointer", fontFamily: FONT, marginTop: 10, padding: 0 }}>
                    ＋ 新增食物
                  </button>
                  </div>
                </>
              }
              onConfirm={confirm} onRetry={() => { setItems(null); setStatus("idle"); }} onEdit={() => setStatus("manual")} />
          );
        })()}
        {status === "result" && result && !isFood && (
          <ResultCard title={result.activity} sub={[`約 ${r0(result.duration_min)} 分鐘`, result.source === "screen" ? "讀取畫面" : result.source === "estimate" ? "AI 估算" : ""].filter(Boolean).join(" · ")} confidence={result.confidence}
            rows={[["消耗熱量", `${r0(result.calories_burned)} kcal`]]}
            onConfirm={confirm} onRetry={() => setStatus("idle")} onEdit={() => setStatus("manual")} />
        )}

        {status === "barcode" && (
          <BarcodeView onResult={(data) => { setResult(data); setQty(1); setStatus("result"); }} />
        )}

        {status === "batch" && (() => {
          const ready = batch.filter((x) => x.status === "done");
          const commit = () => { ready.forEach((it) => { if (!it.added) addBatchItem(it); }); onClose(); };
          return (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <span style={{ fontSize: 13, color: C.sub }}>以下{ready.length ? ` ${ready.length} ` : ""}項會被記錄{isFood ? "、可調份數" : ""}</span>
                {batchNote && <span style={{ fontSize: 11.5, color: C.faint }}>{batchNote}</span>}
              </div>
              <div style={{ fontSize: 11.5, color: C.faint, marginBottom: 12 }}>不要的按 🗑 移除,按「完成」全部記進今天</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {batch.map((it) => (
                  <div key={it.id} style={{ display: "flex", gap: 12, alignItems: "center", border: `1px solid ${C.line}`, borderRadius: 14, padding: 10 }}>
                    {it.preview
                      ? <img src={it.preview} alt="" style={{ width: 52, height: 52, borderRadius: 10, objectFit: "cover", flexShrink: 0 }} />
                      : <div style={{ width: 52, height: 52, borderRadius: 10, background: C.card, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Utensils size={20} color={C.faint} /></div>}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      {it.status === "loading" && <div style={{ fontSize: 13, color: C.sub, display: "flex", alignItems: "center", gap: 8 }}><Loader2 size={15} color={C.cal} style={{ animation: "spin 1s linear infinite" }} /> 分析中…</div>}
                      {it.status === "error" && (
                        <div>
                          <div style={{ fontSize: 13, color: C.warn, fontWeight: 600 }}>分析失敗</div>
                          {it.error && <div style={{ fontSize: 11, color: C.faint, marginTop: 3, lineHeight: 1.45, wordBreak: "break-all" }}>{String(it.error).slice(0, 160)}</div>}
                          <button onClick={() => runBatchItem(it)} style={{ background: "none", border: "none", color: C.cal, fontSize: 12.5, cursor: "pointer", fontFamily: FONT, padding: "4px 0 0" }}>重試</button>
                        </div>
                      )}
                      {it.status === "done" && (
                        <>
                          <div style={{ fontSize: 14, fontWeight: 600, color: C.ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{isFood ? it.data.food_name : it.data.activity}</div>
                          <div style={{ fontSize: 12, color: C.faint, marginTop: 2 }}>
                            {isFood
                              ? `${r0(it.data.calories * (it.qty || 1))} kcal · P${r0(it.data.protein * (it.qty || 1))} C${r0(it.data.carbs * (it.qty || 1))} F${r0(it.data.fat * (it.qty || 1))}`
                              : `${r0(it.data.calories_burned)} kcal`}
                          </div>
                        </>
                      )}
                    </div>
                    {it.status === "done" && isFood && (
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                        <button onClick={() => setItemQty(it.id, (it.qty || 1) - 1)} style={miniStep}>−</button>
                        <span style={{ fontSize: 14, fontWeight: 700, minWidth: 16, textAlign: "center" }}>{it.qty || 1}</span>
                        <button onClick={() => setItemQty(it.id, (it.qty || 1) + 1)} style={miniStep}>+</button>
                      </div>
                    )}
                    <button onClick={() => removeBatch(it.id)} style={{ background: "none", border: "none", cursor: "pointer", padding: 4, flexShrink: 0 }}><Trash2 size={15} color={C.faint} /></button>
                  </div>
                ))}
              </div>
              <Btn kind="primary" onClick={commit} style={{ marginTop: 16 }}>
                <Check size={17} /> 完成{ready.length ? `,記錄 ${ready.length} 項` : ""}
              </Btn>
            </>
          );
        })()}

        {status === "manual" && (
          <ManualForm isFood={isFood} err={err} init={result}
            onSubmit={(entry) => { onAdd(entry); onClose(); }} />
        )}
      </div>
    </div>
  );
}

function ResultCard({ title, sub, rows, confidence, qty, setQty, extra, onConfirm, onRetry, onEdit }) {
  const conf = { high: ["估算可信度高", C.good], medium: ["估算為概略值", C.carbs], low: ["照片較模糊,建議手動校正", C.warn] }[confidence] || ["", C.sub];
  const stepBtn = (label, fn, disabled) => (
    <button onClick={fn} disabled={disabled} style={{
      width: 34, height: 34, borderRadius: 9, border: `1px solid ${C.line}`,
      background: disabled ? C.card : C.bg, color: disabled ? C.faint : C.ink,
      fontSize: 20, fontWeight: 600, cursor: disabled ? "default" : "pointer", fontFamily: FONT, lineHeight: 1,
    }}>{label}</button>
  );
  return (
    <div>
      <div style={{ background: C.card, borderRadius: 14, padding: 16, marginBottom: 14 }}>
        <div style={{ fontSize: 17, fontWeight: 700, color: C.ink }}>{title}</div>
        {sub && <div style={{ fontSize: 13, color: C.sub, marginTop: 2 }}>{sub}</div>}
        {setQty && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 14, paddingTop: 14, borderTop: `1px solid ${C.line}` }}>
            <span style={{ fontSize: 14, color: C.sub }}>份數</span>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              {stepBtn("−", () => setQty(Math.max(1, qty - 1)), qty <= 1)}
              <span style={{ fontSize: 18, fontWeight: 700, color: C.ink, minWidth: 28, textAlign: "center" }}>{qty}</span>
              {stepBtn("+", () => setQty(qty + 1))}
            </div>
          </div>
        )}
        <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 9 }}>
          {rows.map(([k, v]) => (
            <div key={k} style={{ display: "flex", justifyContent: "space-between", fontSize: 15 }}>
              <span style={{ color: C.sub }}>{k}</span>
              <span style={{ color: C.ink, fontWeight: 600 }}>{v}</span>
            </div>
          ))}
        </div>
        {extra}
        {conf[0] && <div style={{ fontSize: 12, color: conf[1], marginTop: 12 }}>● {conf[0]}</div>}
      </div>
      <Btn onClick={onConfirm} kind="accent" style={{ marginBottom: 8 }}><Check size={18} /> 加入紀錄</Btn>
      <div style={{ display: "flex", gap: 8 }}>
        <Btn onClick={onRetry} kind="ghost"><Camera size={16} /> 重拍</Btn>
        <Btn onClick={onEdit} kind="ghost"><Pencil size={16} /> 微調數字</Btn>
      </div>
    </div>
  );
}

function ManualForm({ isFood, onSubmit, err, init }) {
  const [v, setV] = useState(
    isFood
      ? { name: init?.food_name || "", calories: r0(init?.calories) || "", protein: r0(init?.protein) || "", carbs: r0(init?.carbs) || "", fat: r0(init?.fat) || "" }
      : { name: init?.activity || "", burned: r0(init?.calories_burned) || "", duration: r0(init?.duration_min) || "" }
  );
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  function submit() {
    if (isFood) onSubmit({ id: uid(), date: todayStr(), type: "food", name: v.name || "食物", calories: +v.calories || 0, protein: +v.protein || 0, carbs: +v.carbs || 0, fat: +v.fat || 0 });
    else onSubmit({ id: uid(), date: todayStr(), type: "exercise", name: v.name || "運動", burned: +v.burned || 0, duration: +v.duration || 0 });
  }
  return (
    <div>
      {err && <p style={{ fontSize: 13, color: C.warn, margin: "0 0 12px" }}>{err}</p>}
      <Field label={isFood ? "食物名稱" : "運動類型"}><input style={inputStyle} value={v.name} onChange={set("name")} /></Field>
      {isFood ? (
        <>
          <Field label="熱量 kcal"><input type="number" style={inputStyle} value={v.calories} onChange={set("calories")} /></Field>
          <div style={{ display: "flex", gap: 10 }}>
            <div style={{ flex: 1 }}><Field label="蛋白質 g"><input type="number" style={inputStyle} value={v.protein} onChange={set("protein")} /></Field></div>
            <div style={{ flex: 1 }}><Field label="澱粉 g"><input type="number" style={inputStyle} value={v.carbs} onChange={set("carbs")} /></Field></div>
            <div style={{ flex: 1 }}><Field label="脂肪 g"><input type="number" style={inputStyle} value={v.fat} onChange={set("fat")} /></Field></div>
          </div>
        </>
      ) : (
        <div style={{ display: "flex", gap: 10 }}>
          <div style={{ flex: 1 }}><Field label="消耗 kcal"><input type="number" style={inputStyle} value={v.burned} onChange={set("burned")} /></Field></div>
          <div style={{ flex: 1 }}><Field label="分鐘"><input type="number" style={inputStyle} value={v.duration} onChange={set("duration")} /></Field></div>
        </div>
      )}
      <Btn onClick={submit} kind="accent" style={{ marginTop: 4 }}><Check size={18} /> 加入紀錄</Btn>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  今天                                                               */
/* ------------------------------------------------------------------ */
function DeficitMeter({ deficit, target, consumed, burned, tdee }) {
  const pct = target > 0 ? Math.max(0, Math.min(100, (deficit / target) * 100)) : 0;
  const done = deficit >= target;
  const gap = Math.round(target - deficit);
  const over = Math.round(deficit - target);
  return (
    <div style={{ background: C.card, borderRadius: 16, padding: 16, marginBottom: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 10 }}>
        <span style={{ fontSize: 14, fontWeight: 700, color: C.ink }}>今日減脂進度</span>
        <span style={{ fontSize: 13, fontWeight: 600, color: done ? C.good : C.cal }}>{done ? "已達標 ✓" : `${Math.round(pct)}%`}</span>
      </div>
      <div style={{ height: 10, background: C.line, borderRadius: 99, overflow: "hidden" }}>
        <div style={{ height: 10, width: `${pct}%`, background: done ? C.good : C.cal, borderRadius: 99, transition: "width .4s" }} />
      </div>
      <div style={{ fontSize: 13.5, color: C.sub, marginTop: 11, lineHeight: 1.5 }}>
        {done
          ? <>今天已製造 <b style={{ color: C.good }}>{Math.round(deficit)}</b> 大卡缺口{over > 0 ? `,超前 ${over} 大卡` : ""},很棒,守住!</>
          : <>還差 <b style={{ color: C.cal }}>{gap}</b> 大卡達成今日目標 —— 少吃 {gap} 或再運動消耗 {gap} 都算。</>}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: C.faint, marginTop: 10, paddingTop: 10, borderTop: `1px solid ${C.line}` }}>
        <span>基礎消耗 {r0(tdee)}</span>
        <span>已吃 {r0(consumed)}</span>
        <span>運動 +{r0(burned)}</span>
        <span>= 缺口 {r0(deficit)}</span>
      </div>
    </div>
  );
}
const Sep = () => <span style={{ fontSize: 20, color: "rgba(255,255,255,.4)", fontWeight: 700 }}>:</span>;
function Countdown({ startDate, planDays, calRemaining }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const elapsed = Math.max(0, daysBetween(startDate, todayStr()));
  const daysLeft = Math.max(0, (planDays || PLAN_DAYS) - elapsed);
  const d = new Date(now);
  const nextMid = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0);
  const ms = Math.max(0, nextMid - now);
  const hrs = Math.floor(ms / 3600000);
  const mins = Math.floor((ms % 3600000) / 60000);
  const secs = Math.floor((ms % 60000) / 1000);
  const over = calRemaining < 0;
  const box = (v, label) => (
    <div style={{ textAlign: "center", minWidth: 42 }}>
      <div style={{ fontSize: 22, fontWeight: 700, color: "#fff", fontVariantNumeric: "tabular-nums", lineHeight: 1 }}>{String(v).padStart(2, "0")}</div>
      <div style={{ fontSize: 10, color: "rgba(255,255,255,.7)", marginTop: 5 }}>{label}</div>
    </div>
  );
  return (
    <div style={{ background: C.ink, borderRadius: 16, padding: "16px 18px", marginBottom: 16 }}>
      <div style={{ fontSize: 13, color: "rgba(255,255,255,.75)", marginBottom: 12 }}>距離目標達成</div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0 4px" }}>
        {box(daysLeft, "天")}<Sep />{box(hrs, "時")}<Sep />{box(mins, "分")}<Sep />{box(secs, "秒")}
      </div>
      <div style={{ borderTop: "1px solid rgba(255,255,255,.15)", marginTop: 14, paddingTop: 12, display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <span style={{ fontSize: 13, color: "rgba(255,255,255,.75)" }}>今天還可以吃</span>
        <span style={{ fontSize: 20, fontWeight: 700, color: over ? "#FF8B7A" : "#fff" }}>
          {over ? `超出 ${Math.abs(calRemaining)}` : calRemaining}
          <span style={{ fontSize: 12, fontWeight: 400, color: "rgba(255,255,255,.6)" }}> kcal</span>
        </span>
      </div>
    </div>
  );
}
/* ------------------------------------------------------------------ */
/*  首頁帳本(Daily Ledger)                                           */
/* ------------------------------------------------------------------ */
const L = {
  ink: "#1F1B16", sub: "#7A6F62", faint: "#A89D8F", rule: "rgba(31,27,22,.14)",
  gold: "#8A6A44", card: "rgba(255,255,255,.62)", cardEdge: "rgba(255,255,255,.85)",
  red: "#B0484A", redBg: "rgba(176,72,74,.14)", green: "#5E7F5C", greenBg: "rgba(94,127,92,.14)", blue: "#5A7E9E",
};
const SERIF = 'Georgia, "Times New Roman", "Songti TC", serif';
const MEAL_DOT = { 早: "#C79A3C", 午: "#5E7F5C", 晚: "#8A6A44", 點心: "#C2643A", 其他: "#A89D8F" };
const fmtN = (n) => r0(n).toLocaleString("en-US");

function Ledger({ viewDate, isToday, setDate, today, dayNo, foods, exs, healthDay, plan, consumed, burned, protein, carbs, fat, waterMl, onWater, weight, bodyFat, onEvalEntry, onEditEntry }) {
  const target = plan.intakeTarget || 1;
  const pct = Math.round((consumed / target) * 100);
  const over = pct > 100;
  const net = consumed - burned;
  const d = parseLocal(viewDate);
  const WD = ["日", "一", "二", "三", "四", "五", "六"][d.getDay()];
  const waterTarget = Math.round(((weight || 70) * 35) / 250) * 250;
  const groups = MEALS.concat("其他").map((m) => ({ m, rows: foods.filter((e) => (e.meal || "其他") === m) })).filter((g) => g.rows.length);
  const active = healthDay && healthDay.active ? r0(healthDay.active) : null;

  const glass = { background: L.card, border: `1px solid ${L.cardEdge}`, borderRadius: 22, backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)", boxShadow: "0 1px 0 rgba(255,255,255,.6) inset, 0 8px 24px rgba(60,45,25,.06)" };
  const arrow = (label, fn, dis) => (
    <button onClick={fn} disabled={dis} style={{ background: "none", border: "none", fontSize: 18, color: dis ? "transparent" : L.faint, cursor: dis ? "default" : "pointer", padding: "0 4px", fontFamily: FONT }}>{label}</button>
  );
  const tile = (label, val, unit, cur, goal, good, extra) => {
    const ratio = goal ? Math.min(1, cur / goal) : 0;
    return (
      <div style={{ ...glass, borderRadius: 16, padding: "10px 10px 9px", flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", minHeight: 18 }}>
          <span style={{ fontSize: 11.5, color: L.sub }}>{label}</span>
          {extra}
        </div>
        <div style={{ textAlign: "right", margin: "6px 0 7px", whiteSpace: "nowrap" }}>
          <span style={{ fontSize: 18, fontWeight: 700, color: L.ink, fontVariantNumeric: "tabular-nums", letterSpacing: -0.3 }}>{val}</span>
          <span style={{ fontSize: 10, color: L.faint }}>{unit}</span>
        </div>
        <div style={{ height: 4, background: "rgba(31,27,22,.08)", borderRadius: 99, overflow: "hidden" }}>
          <div style={{ height: 4, width: `${ratio * 100}%`, background: good, borderRadius: 99, transition: "width .4s" }} />
        </div>
      </div>
    );
  };
  // 蛋白質吃到下限就算好(綠);碳水/脂肪超過目標轉紅
  const pColor = protein >= (plan.proteinMin || plan.proteinTarget) ? L.green : L.gold;
  const cColor = carbs > plan.carbTarget * 1.05 ? L.red : L.green;
  const fColor = fat > (plan.fatMax || plan.fatTarget) ? L.red : L.green;

  return (
    <div style={{ color: L.ink }}>
      {/* 標頭 */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", paddingTop: 6 }}>
        <div>
          <div style={{ fontFamily: SERIF, fontStyle: "italic", fontSize: 34, lineHeight: 1, color: L.ink, letterSpacing: -0.5 }}>kcal</div>
          <div style={{ fontSize: 9, letterSpacing: 3, color: L.sub, borderTop: `1px solid ${L.gold}`, display: "inline-block", marginTop: 4, padding: "2px 2px 0 6px" }}>LEDGER</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: 11.5, color: L.sub }}>星期{WD} · 第 {dayNo} 天</div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end" }}>
            {arrow("‹", () => setDate(addDays(viewDate, -1)), false)}
            <span style={{ fontSize: 24, fontWeight: 700, fontVariantNumeric: "tabular-nums", letterSpacing: 0.5 }}>{pad2(d.getMonth() + 1)}.{pad2(d.getDate())}</span>
            {arrow("›", () => setDate(addDays(viewDate, 1)), isToday)}
          </div>
          {!isToday && <button onClick={() => setDate(today)} style={{ background: "none", border: "none", color: L.gold, fontSize: 11.5, cursor: "pointer", fontFamily: FONT, padding: 0 }}>回到今天</button>}
        </div>
      </div>

      {/* 今日攝取 */}
      <div style={{ fontSize: 12.5, color: L.sub, marginTop: 10 }}>{isToday ? "今日攝取" : "當日攝取"}</div>
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 8 }}>
        <div style={{ whiteSpace: "nowrap", minWidth: 0 }}>
          <span style={{ fontSize: 46, fontWeight: 800, letterSpacing: -1.5, fontVariantNumeric: "tabular-nums", lineHeight: 1.05 }}>{fmtN(consumed)}</span>
          <span style={{ fontSize: 18, fontWeight: 600, color: L.gold, marginLeft: 6 }}>kcal</span>
          <span style={{ fontSize: 12, color: L.sub, marginLeft: 6 }}>/ 目標 {fmtN(target)}</span>
        </div>
        <span style={{ fontSize: 12, fontWeight: 700, padding: "5px 11px", borderRadius: 99, marginBottom: 8, whiteSpace: "nowrap",
          color: over ? L.red : L.green, background: over ? L.redBg : L.greenBg }}>
          {over ? "超標" : "達標"} {pct}%
        </span>
      </div>
      <div style={{ height: 9, borderRadius: 99, background: "rgba(31,27,22,.08)", overflow: "hidden", margin: "10px 0 8px" }}>
        <div style={{ height: 9, width: `${Math.min(100, pct)}%`, borderRadius: 99, background: over ? `linear-gradient(90deg, ${L.gold}, ${L.red})` : `linear-gradient(90deg, ${L.gold}, ${L.green})`, transition: "width .5s" }} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <span style={{ fontSize: 12.5, color: L.sub }}>{isToday ? "今天" : "這天"}吃了 {foods.length} 樣</span>
        <span style={{ fontSize: 12.5, color: L.sub }}>淨熱量 <b style={{ fontSize: 20, color: L.ink, fontVariantNumeric: "tabular-nums" }}>{fmtN(net)}</b> kcal</span>
      </div>

      {/* 餐點帳本 */}
      <div style={{ ...glass, padding: "16px 16px 12px", marginTop: 14 }}>
        {groups.length === 0 ? (
          <div style={{ textAlign: "center", color: L.faint, fontSize: 13, padding: "18px 0" }}>還沒有紀錄,點下方「記錄飲食」開始</div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", columnGap: 18, rowGap: 6 }}>
            {groups.map(({ m, rows }) => (
              <div key={m} style={{ minWidth: 0, marginBottom: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, paddingBottom: 5, borderBottom: `1px solid ${L.rule}`, marginBottom: 4 }}>
                  <span style={{ width: 7, height: 7, borderRadius: 99, background: MEAL_DOT[m] }} />
                  <span style={{ fontSize: 12, color: L.sub, fontWeight: 600 }}>{m === "其他" || m === "點心" ? m : m + "餐"}</span>
                  <span style={{ marginLeft: "auto", fontSize: 11.5, color: L.faint, fontVariantNumeric: "tabular-nums" }}>{fmtN(rows.reduce((s, e) => s + e.calories, 0))}</span>
                </div>
                {rows.map((e) => (
                  <button key={e.id} onClick={() => onEvalEntry(e)} style={{ display: "flex", width: "100%", alignItems: "baseline", gap: 6, background: "none", border: "none", padding: "5px 0", cursor: "pointer", fontFamily: FONT, textAlign: "left" }}>
                    <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, color: L.ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{e.name}</span>
                    <span style={{ fontSize: 13.5, fontWeight: 700, color: L.ink, fontVariantNumeric: "tabular-nums" }}>{fmtN(e.calories)}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 運動與活動 */}
      <div style={{ ...glass, padding: "12px 14px", marginTop: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, paddingBottom: 9, borderBottom: `1px solid ${L.rule}` }}>
          <span style={{ width: 24, height: 24, borderRadius: 7, background: L.gold, display: "flex", alignItems: "center", justifyContent: "center" }}><Activity size={14} color="#fff" /></span>
          <span style={{ fontSize: 13, color: L.sub, fontWeight: 600 }}>運動與活動</span>
          <span style={{ marginLeft: "auto", fontSize: 12, color: L.sub }}>消耗 <b style={{ fontSize: 16, color: L.ink, fontVariantNumeric: "tabular-nums" }}>{fmtN(burned)}</b> kcal</span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 7, marginTop: 10 }}>
          {exs.length === 0 && active == null && <span style={{ fontSize: 12, color: L.faint }}>還沒有運動紀錄</span>}
          {exs.map((e) => (
            <button key={e.id} onClick={() => { if (e.src !== "health") onEditEntry(e); }} style={{ border: `1px solid ${L.rule}`, background: "rgba(255,255,255,.75)", borderRadius: 99, padding: "5px 11px", fontSize: 12.5, color: L.ink, fontFamily: FONT, cursor: e.src === "health" ? "default" : "pointer", whiteSpace: "nowrap" }}>
              {e.src === "health" ? "Apple 健康 " : ""}{e.name} <b style={{ fontVariantNumeric: "tabular-nums" }}>{fmtN(e.burned)}</b>
            </button>
          ))}
          {active != null && (
            <span style={{ border: `1px dashed ${L.rule}`, borderRadius: 99, padding: "5px 11px", fontSize: 12.5, color: L.sub, whiteSpace: "nowrap" }}>
              每日活動消耗 <b style={{ fontVariantNumeric: "tabular-nums" }}>{fmtN(active)}</b>
            </span>
          )}
        </div>
        {active != null && <div style={{ fontSize: 10.5, color: L.faint, marginTop: 7 }}>虛線為 Apple 活動消耗,僅供參考(已含在每日總消耗,不重複計入)</div>}
      </div>

      {/* 營養素與飲水 */}
      <div style={{ display: "flex", gap: 7, marginTop: 12 }}>
        {tile("蛋白質", r0(protein), "g", protein, plan.proteinTarget, pColor)}
        {tile("脂肪", r0(fat), "g", fat, plan.fatTarget, fColor)}
        {tile("碳水", r0(carbs), "g", carbs, plan.carbTarget, cColor)}
        {tile("飲水", fmtN(waterMl), "mL", waterMl, waterTarget, L.blue,
          <span style={{ display: "flex", gap: 2 }}>
            <button onClick={() => onWater(-250)} aria-label="減少 250mL" style={{ border: "none", background: "none", color: L.faint, fontSize: 15, padding: "0 3px", cursor: "pointer", lineHeight: 1 }}>−</button>
            <button onClick={() => onWater(250)} aria-label="增加 250mL" style={{ border: "none", background: "none", color: L.blue, fontSize: 16, fontWeight: 700, padding: "0 3px", cursor: "pointer", lineHeight: 1 }}>+</button>
          </span>
        )}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, color: L.sub, marginTop: 10, letterSpacing: 0.4 }}>
        <span>MY DAILY LEDGER</span>
        <span>{weight ? `體重 ${weight} kg` : ""}{weight && bodyFat ? "  |  " : ""}{bodyFat ? `體脂 ${bodyFat}%` : ""}</span>
      </div>
    </div>
  );
}

function Today({ profile, entries, plan, onRemove, openSheet, openMeal, streak, date, setDate, onEditEntry, onEvalEntry, onAddMany, health, water, onWater, weight, bodyFat }) {
  const today = todayStr();
  const viewDate = date || today;
  const isToday = viewDate === today;
  const todays = entries.filter((e) => e.date === viewDate);
  const foods = todays.filter((e) => e.type === "food");
  const exs = todays.filter((e) => e.type === "exercise");
  const prevFoods = entries.filter((e) => e.date === addDays(viewDate, -1) && e.type === "food" && e.src !== "health");
  const healthDay = (health && health[viewDate]) || null;
  const waterMl = (water && water[viewDate]) || 0;

  const consumed = foods.reduce((s, e) => s + e.calories, 0);
  const burned = exs.reduce((s, e) => s + e.burned, 0);
  const protein = foods.reduce((s, e) => s + e.protein, 0);
  const carbs = foods.reduce((s, e) => s + e.carbs, 0);
  const fat = foods.reduce((s, e) => s + e.fat, 0);

  const budget = plan.intakeTarget + burned; // 運動可換回一些額度
  const netDeficit = r0(plan.tdee - consumed + burned);

  const dayNo = Math.max(1, daysBetween(profile.startDate, viewDate) + 1);
  const planDays = planDaysOf(profile);

  return (
    <div style={{ padding: "0 0 96px", background: "linear-gradient(180deg, #EFDDBF 0%, #EEE6D9 38%, #DCE1E6 72%, #C9D3DE 100%)", minHeight: "100vh" }}>
      <div style={{ padding: "8px 18px 0" }}>
        <Ledger
          viewDate={viewDate} isToday={isToday} setDate={setDate} today={today} dayNo={dayNo}
          foods={foods} exs={exs} healthDay={healthDay} plan={plan}
          consumed={consumed} burned={burned} protein={protein} carbs={carbs} fat={fat}
          waterMl={waterMl} onWater={(d) => onWater(viewDate, d)} weight={weight} bodyFat={bodyFat}
          onEvalEntry={onEvalEntry} onEditEntry={onEditEntry}
        />

        <div style={{ display: "flex", gap: 10, margin: "14px 0 10px" }}>
          <Btn onClick={() => openSheet("food")} kind="accent" style={{ background: L.gold }}><Utensils size={17} /> 記錄飲食</Btn>
          <Btn onClick={() => openSheet("exercise")} kind="primary" style={{ background: L.ink }}><Activity size={17} /> 記錄運動</Btn>
        </div>
        {prevFoods.length > 0 && (
          <button onClick={() => onAddMany(prevFoods.map((e) => ({ type: "food", name: e.name, calories: e.calories, protein: e.protein, carbs: e.carbs, fat: e.fat, meal: e.meal, fiber: e.fiber ?? null, sodium: e.sodium ?? null })))}
            style={{ display: "block", width: "100%", background: "none", border: "none", color: C.cal, fontSize: 13, cursor: "pointer", fontFamily: FONT, marginBottom: 14 }}>
            複製前一天的飲食({prevFoods.length} 項)
          </button>
        )}

      {isToday && <Countdown startDate={profile.startDate} planDays={planDays} calRemaining={r0(budget - consumed)} />}

      <DeficitMeter deficit={netDeficit} target={plan.dailyDeficitNeeded} consumed={consumed} burned={burned} tdee={plan.tdee} />

      {plan.exerciseTarget > 0 && (
        <div style={{ background: C.card, borderRadius: 16, padding: 16, marginBottom: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 10 }}>
            <span style={{ fontSize: 14, fontWeight: 700, color: C.ink }}>今日運動目標</span>
            <span style={{ fontSize: 13, fontWeight: 600, color: burned >= plan.exerciseTarget ? C.good : C.sub }}>
              {r0(burned)} / {r0(plan.exerciseTarget)} kcal{burned >= plan.exerciseTarget ? " ✓" : ""}
            </span>
          </div>
          <div style={{ height: 10, background: C.line, borderRadius: 99, overflow: "hidden" }}>
            <div style={{ height: 10, width: `${Math.min(100, plan.exerciseTarget ? (burned / plan.exerciseTarget) * 100 : 0)}%`, background: burned >= plan.exerciseTarget ? C.good : C.protein, borderRadius: 99, transition: "width .4s" }} />
          </div>
        </div>
      )}

      {(streak.cur > 0 || streak.best > 0) && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, background: C.card, borderRadius: 12, padding: "10px 14px", marginBottom: 16 }}>
          <Flame size={18} color={C.cal} />
          <span style={{ fontSize: 14, color: C.ink, fontWeight: 600 }}>連續達標 {streak.cur} 天</span>
          {streak.best > 0 && <span style={{ fontSize: 12.5, color: C.faint, marginLeft: "auto" }}>最佳 {streak.best} 天</span>}
        </div>
      )}

      {/* 今天還剩 / 還要補 */}
      <RemainingCard
        cal={r0(budget - consumed)}
        protein={Math.max(0, r0(plan.proteinTarget - protein))}
        carbs={Math.max(0, r0(plan.carbTarget - carbs))}
        fat={Math.max(0, r0(plan.fatTarget - fat))}
      />

      <Btn kind="ghost" onClick={() => openMeal({
        needProtein: Math.max(0, r0(plan.proteinTarget - protein)),
        calBudget: Math.max(0, r0(budget - consumed)),
        carbLeft: Math.max(0, r0(plan.carbTarget - carbs)),
        fatLeft: Math.max(0, r0(plan.fatTarget - fat)),
      })} style={{ marginBottom: 20 }}>
        <Sparkles size={16} /> 照剩餘幫我配餐
      </Btn>

      </div>
    </div>
  );
}
const SectionLabel = ({ children }) => (
  <div style={{ fontSize: 13, fontWeight: 600, color: C.sub, margin: "16px 0 8px" }}>{children}</div>
);
function LogRow({ left, sub, right, rightColor, onClick, onRemove }) {
  return (
    <div style={{ display: "flex", alignItems: "center", padding: "12px 0", borderBottom: `1px solid ${C.line}` }}>
      <div onClick={onClick} style={{ flex: 1, cursor: onClick ? "pointer" : "default" }}>
        <div style={{ fontSize: 15, color: C.ink, fontWeight: 500 }}>{left}</div>
        {sub && <div style={{ fontSize: 12, color: C.faint, marginTop: 2 }}>{sub}</div>}
      </div>
      <div onClick={onClick} style={{ fontSize: 15, fontWeight: 600, color: rightColor, marginRight: 12, cursor: onClick ? "pointer" : "default" }}>{right}</div>
      <button onClick={onRemove} style={{ background: "none", border: "none", cursor: "pointer", padding: 4 }}>
        <Trash2 size={16} color={C.faint} />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  進度                                                               */
/* ------------------------------------------------------------------ */
function Progress({ profile, entries, weights, plan, onAddWeight, bodyComp, openBodyComp }) {
  const [w, setW] = useState("");
  const today = todayStr();

  // 每日淨缺口
  const byDay = {};
  entries.forEach((e) => {
    byDay[e.date] = byDay[e.date] || { eat: 0, burn: 0 };
    if (e.type === "food") byDay[e.date].eat += e.calories;
    else byDay[e.date].burn += e.burned;
  });
  const dayKeys = Object.keys(byDay).sort();
  const deficitData = dayKeys.slice(-14).map((d) => ({
    date: fmtDate(d),
    缺口: r0(plan.tdee - byDay[d].eat + byDay[d].burn),
  }));

  const loggedDays = dayKeys.length;
  const avgDeficit = loggedDays
    ? dayKeys.reduce((s, d) => s + (plan.tdee - byDay[d].eat + byDay[d].burn), 0) / loggedDays
    : 0;
  const projectedLoss = (avgDeficit * planDaysOf(profile)) / KCAL_PER_KG;

  // 體重曲線
  const allW = [{ date: profile.startDate, kg: profile.startWeight }, ...weights]
    .filter((x) => x.kg)
    .sort((a, b) => new Date(a.date) - new Date(b.date));
  const wData = allW.map((x, i, arr) => {
    const win = arr.slice(Math.max(0, i - 6), i + 1);
    const ma = win.reduce((s, p) => s + p.kg, 0) / win.length;
    return { date: fmtDate(x.date), kg: x.kg, ma: Math.round(ma * 10) / 10 };
  });
  const latest = allW[allW.length - 1]?.kg ?? profile.startWeight;
  const lost = profile.startWeight - latest;
  const targetW = profile.startWeight - profile.targetLossKg;

  return (
    <div style={{ padding: "8px 18px 96px" }}>
      <h1 style={{ fontSize: 21, fontWeight: 700, color: C.ink, margin: "12px 0 16px" }}>進度</h1>

      {/* 三個關鍵數字 */}
      <div style={{ display: "flex", gap: 10, marginBottom: 18 }}>
        <Stat icon={<Scale size={16} color={C.ink} />} label="已減" val={`${lost.toFixed(1)}`} unit="kg" />
        <Stat icon={<Target size={16} color={C.cal} />} label="目標" val={`${profile.targetLossKg}`} unit="kg" />
        <Stat icon={<TrendingDown size={16} color={C.good} />} label="預估達成" val={projectedLoss > 0 ? projectedLoss.toFixed(1) : "0"} unit="kg" />
      </div>

      {/* 身體組成 */}
      <SectionLabel>身體組成</SectionLabel>
      {(() => {
        const bc = [...(bodyComp || [])].sort((a, b) => new Date(a.date) - new Date(b.date));
        const latest = bc[bc.length - 1];
        const prev = bc.length > 1 ? bc[bc.length - 2] : null;
        const fatMass = (x) => (x && x.weight != null && x.body_fat != null) ? (x.weight * x.body_fat / 100) : null;
        const leanMass = (x) => (x && x.weight != null && fatMass(x) != null) ? (x.weight - fatMass(x)) : null;
        const trend = bc.filter((x) => x.body_fat != null || x.muscle_mass != null)
          .map((x) => ({ date: fmtDate(x.date), 體脂: x.body_fat ?? null, 肌肉: x.muscle_mass ?? null }));
        const chart = trend.length > 1;
        const dstat = (label, cur, unit, d, goodDown) => {
          const c = d == null || d === 0 ? C.faint : (((d < 0) === goodDown) ? C.good : C.warn);
          return (
            <div style={{ flex: 1, textAlign: "center" }}>
              <div style={{ fontSize: 18, fontWeight: 700, color: C.ink }}>{cur != null ? `${cur}${unit}` : "—"}</div>
              <div style={{ fontSize: 11.5, color: C.sub, marginTop: 3 }}>{label}</div>
              {d != null && d !== 0 && <div style={{ fontSize: 11, color: c, marginTop: 2 }}>{d < 0 ? "▼" : "▲"} {Math.abs(d).toFixed(1)}</div>}
            </div>
          );
        };
        const dfFat = (latest && prev && latest.body_fat != null && prev.body_fat != null) ? latest.body_fat - prev.body_fat : null;
        const dfMus = (latest && prev && latest.muscle_mass != null && prev.muscle_mass != null) ? latest.muscle_mass - prev.muscle_mass : null;
        const dfVis = (latest && prev && latest.visceral_fat != null && prev.visceral_fat != null) ? latest.visceral_fat - prev.visceral_fat : null;
        const fmChange = (fatMass(latest) != null && fatMass(prev) != null) ? fatMass(latest) - fatMass(prev) : null;
        const lmChange = (leanMass(latest) != null && leanMass(prev) != null) ? leanMass(latest) - leanMass(prev) : null;
        return (
          <div style={{ background: C.card, borderRadius: 16, padding: 16, marginBottom: 22 }}>
            {latest ? (
              <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
                {dstat("體脂率", latest.body_fat, "%", dfFat, true)}
                {dstat("肌肉量", latest.muscle_mass, "kg", dfMus, false)}
                {dstat("內臟脂肪", latest.visceral_fat, "", dfVis, true)}
              </div>
            ) : (
              <div style={{ fontSize: 13, color: C.faint, textAlign: "center", padding: "6px 0 14px" }}>還沒有體脂數據,拍一張截圖開始追蹤</div>
            )}

            {(fmChange != null || lmChange != null) && (
              <div style={{ background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, padding: 12, marginBottom: 14, fontSize: 12.5, lineHeight: 1.6 }}>
                <div style={{ fontWeight: 600, color: C.ink, marginBottom: 4 }}>減脂品質(距上次)</div>
                {fmChange != null && <span style={{ color: fmChange <= 0 ? C.good : C.warn }}>脂肪量 {fmChange <= 0 ? "▼" : "▲"} {Math.abs(fmChange).toFixed(1)} kg　</span>}
                {lmChange != null && <span style={{ color: lmChange >= 0 ? C.good : C.warn }}>淨體重(含肌肉) {lmChange >= 0 ? "▲" : "▼"} {Math.abs(lmChange).toFixed(1)} kg</span>}
                <div style={{ color: C.faint, marginTop: 4 }}>
                  {fmChange != null && fmChange < 0 && (lmChange == null || lmChange >= -0.2) ? "理想:減的是脂肪、肌肉守住了 👍" : "留意:別讓肌肉跟著掉,蛋白質吃夠、加阻力訓練。"}
                </div>
              </div>
            )}

            {chart && (
              <div style={{ height: 150, marginBottom: 8 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trend} margin={{ top: 8, right: 4, left: -22, bottom: 0 }}>
                    <CartesianGrid stroke={C.line} vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: C.faint }} axisLine={false} tickLine={false} />
                    <YAxis yAxisId="l" domain={["dataMin - 1", "dataMax + 1"]} tick={{ fontSize: 10, fill: C.fat }} axisLine={false} tickLine={false} width={30} />
                    <YAxis yAxisId="r" orientation="right" domain={["dataMin - 1", "dataMax + 1"]} tick={{ fontSize: 10, fill: C.protein }} axisLine={false} tickLine={false} width={30} />
                    <Tooltip contentStyle={{ borderRadius: 10, border: `1px solid ${C.line}`, fontSize: 12 }} />
                    <Line yAxisId="l" type="monotone" dataKey="體脂" stroke={C.fat} strokeWidth={2.5} dot={{ r: 3, fill: C.fat }} connectNulls />
                    <Line yAxisId="r" type="monotone" dataKey="肌肉" stroke={C.protein} strokeWidth={2.5} dot={{ r: 3, fill: C.protein }} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
            {chart && <div style={{ fontSize: 11.5, color: C.faint, marginBottom: 10 }}><span style={{ color: C.fat }}>● 體脂率 %</span>　<span style={{ color: C.protein }}>● 肌肉量 kg</span></div>}

            <Btn kind="ghost" onClick={openBodyComp}><Camera size={16} /> 拍體脂 App 截圖 / 更新</Btn>
          </div>
        );
      })()}

      {/* 預測句 */}
      <div style={{ background: C.card, borderRadius: 14, padding: 14, marginBottom: 20, fontSize: 13.5, color: C.sub, lineHeight: 1.6 }}>
        {loggedDays < 2 ? (
          "累積 2 天以上紀錄後,這裡會依你的實際平均缺口,推算能不能如期達標。"
        ) : projectedLoss >= profile.targetLossKg ? (
          <>照目前平均每天 <b style={{ color: C.good }}>{r0(avgDeficit)}</b> kcal 缺口,90 天約可減 <b style={{ color: C.good }}>{projectedLoss.toFixed(1)}</b> kg — <b style={{ color: C.good }}>可望達標</b>,穩住節奏。</>
        ) : (
          <>照目前平均每天 <b style={{ color: C.cal }}>{r0(avgDeficit)}</b> kcal 缺口,90 天約減 <b style={{ color: C.cal }}>{projectedLoss.toFixed(1)}</b> kg,離目標還差 {(profile.targetLossKg - projectedLoss).toFixed(1)} kg。每天再多動或少吃約 {r0((plan.dailyDeficitNeeded - avgDeficit))} kcal 就能補上。</>
        )}
      </div>

      {/* 每週回顧 */}
      <WeeklyReview stats={weekStats(entries, weights, profile, plan)} profile={profile} plan={plan}
        progress={{
          startWeight: profile.startWeight, currentWeight: latest, targetWeight: targetW,
          lostSoFar: lost, remainingKg: latest - targetW,
          remainingDays: Math.max(0, daysBetween(todayStr(), profile.targetDate || addDays(profile.startDate, PLAN_DAYS))),
          projectedLoss, onTrack: projectedLoss >= profile.targetLossKg,
        }} />

      {/* 體重圖 */}
      <SectionLabel>體重趨勢</SectionLabel>
      <div style={{ height: 180, marginBottom: 12 }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={wData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid stroke={C.line} vertical={false} />
            <XAxis dataKey="date" tick={{ fontSize: 11, fill: C.faint }} axisLine={false} tickLine={false} />
            <YAxis domain={["dataMin - 1", "dataMax + 1"]} tick={{ fontSize: 11, fill: C.faint }} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={{ borderRadius: 10, border: `1px solid ${C.line}`, fontSize: 12 }} />
            <ReferenceLine y={targetW} stroke={C.good} strokeDasharray="4 4" label={{ value: `目標 ${targetW}`, fontSize: 10, fill: C.good, position: "insideBottomRight" }} />
            <Line type="monotone" dataKey="kg" stroke={C.ink} strokeWidth={2.5} dot={{ r: 3, fill: C.ink }} />
            <Line type="monotone" dataKey="ma" stroke={C.protein} strokeWidth={2} dot={false} strokeDasharray="5 3" />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div style={{ fontSize: 11.5, color: C.faint, marginTop: -4, marginBottom: 8 }}>● 實測體重　<span style={{ color: C.protein }}>┅ 趨勢(移動平均)</span>,看趨勢線比單日更準。</div>
      <div style={{ display: "flex", gap: 8, marginBottom: 24 }}>
        <input type="number" placeholder="今天體重 kg" value={w} onChange={(e) => setW(e.target.value)} style={{ ...inputStyle, flex: 1 }} />
        <button onClick={() => { if (+w) { onAddWeight({ date: today, kg: +w }); setW(""); } }}
          style={{ background: C.ink, color: "#fff", border: "none", borderRadius: 10, padding: "0 20px", fontSize: 15, fontWeight: 600, cursor: "pointer", fontFamily: FONT }}>
          記錄
        </button>
      </div>

      {/* 缺口圖 */}
      <SectionLabel>近 14 天每日淨缺口</SectionLabel>
      <div style={{ height: 170 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={deficitData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid stroke={C.line} vertical={false} />
            <XAxis dataKey="date" tick={{ fontSize: 10, fill: C.faint }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 11, fill: C.faint }} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={{ borderRadius: 10, border: `1px solid ${C.line}`, fontSize: 12 }} cursor={{ fill: C.card }} />
            <ReferenceLine y={plan.dailyDeficitNeeded} stroke={C.cal} strokeDasharray="4 4" />
            <Bar dataKey="缺口" fill={C.protein} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p style={{ fontSize: 12, color: C.faint, marginTop: 8 }}>橘色虛線為每日目標缺口 {r0(plan.dailyDeficitNeeded)} kcal。</p>
    </div>
  );
}
function Stat({ icon, label, val, unit }) {
  return (
    <div style={{ flex: 1, background: C.card, borderRadius: 14, padding: "14px 12px" }}>
      <div style={{ marginBottom: 8 }}>{icon}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color: C.ink, lineHeight: 1 }}>{val}<span style={{ fontSize: 12, color: C.sub, fontWeight: 400 }}> {unit}</span></div>
      <div style={{ fontSize: 12, color: C.sub, marginTop: 4 }}>{label}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  我的                                                               */
/* ------------------------------------------------------------------ */
function Me({ profile, plan, onEdit, onUpdateProfile }) {
  return (
    <div style={{ padding: "8px 18px 96px" }}>
      <h1 style={{ fontSize: 21, fontWeight: 700, color: C.ink, margin: "12px 0 16px" }}>我的計畫</h1>
      <div style={{ background: C.card, borderRadius: 16, padding: 18, marginBottom: 16 }}>
        <PlanRow k={`基礎代謝 BMR(${plan.bmrSource || "估算"})`} v={`${r0(plan.bmr)} kcal`} />
        <PlanRow k="每日總消耗 TDEE" v={`${r0(plan.tdee)} kcal`} />
        <PlanRow k="每日建議攝取" v={`${plan.intakeLow}–${plan.intakeHigh} kcal`} hi />
        <PlanRow k="每日運動目標" v={`${r0(plan.exerciseTarget)} kcal`} />
        <PlanRow k="每日目標總缺口" v={`${r0(plan.dailyDeficitNeeded)} kcal`} />
        <div style={{ height: 1, background: C.line, margin: "10px 0" }} />
        <PlanRow k="蛋白質" v={`${plan.proteinMin}–${plan.proteinMax} g`} hi />
        <PlanRow k="脂肪" v={`${r0(plan.fatMin)}–${r0(plan.fatMax)} g`} />
        <PlanRow k="澱粉(其餘)" v={`約 ${r0(plan.carbTarget)} g`} />
        <PlanRow k="纖維" v={`≥ ${plan.fiberTarget} g`} />
        <div style={{ fontSize: 11.5, color: C.faint, lineHeight: 1.6, marginTop: 10 }}>
          {plan.leanKg
            ? `蛋白質以你的淨體重約 ${r0(plan.leanKg)} kg 計(2.0 g/kg,減脂保肌肉);上傳體脂後會更準。`
            : "蛋白質以體重 1.8 g/kg 估;上傳體脂報表後改用淨體重計算會更準。"}
          脂肪抓總熱量 20–30%,其餘給澱粉(可依口味彈性)。
        </div>
      </div>

      {plan.tooAggressive && (
        <div style={{ display: "flex", gap: 10, padding: 12, background: "#FBEEEE", borderRadius: 12, marginBottom: 16, border: `1px solid #F0D5D5` }}>
          <AlertTriangle size={18} color={C.warn} style={{ flexShrink: 0, marginTop: 1 }} />
          <span style={{ fontSize: 12.5, color: "#7A2E2E", lineHeight: 1.5 }}>
            建議攝取已被拉到基礎代謝的下限。這個目標偏積極,若感到疲勞、頭暈或情緒低落,請放慢速度或諮詢專業。
          </span>
        </div>
      )}

      <div style={{ fontSize: 12, color: C.faint, lineHeight: 1.7, marginBottom: 18 }}>
        拍照估算為概略值(通常誤差 ±20-30%),請把它當作趨勢參考而非精確數字。體重會隨水分波動,建議每週固定時間量一次、看長期曲線。若有慢性病或特殊狀況,開始前請先諮詢醫師或營養師。
      </div>

      <HealthSyncBox />

      <SaveModeBox profile={profile} onUpdate={onUpdateProfile} />

      <ReminderBox profile={profile} onUpdate={onUpdateProfile} />

      <SyncBox />

      <Btn onClick={onEdit} kind="ghost" style={{ marginTop: 12 }}><Pencil size={16} /> 修改個人資料與目標</Btn>
    </div>
  );
}
function HealthSyncBox() {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState("");
  const code = getUid();
  const url = (typeof window !== "undefined" ? window.location.origin : "") + "/api/health";
  const copy = async (t, k) => { try { await navigator.clipboard.writeText(t); setCopied(k); setTimeout(() => setCopied(""), 1500); } catch {} };
  const mono = { fontFamily: "ui-monospace, Menlo, monospace", fontSize: 12, background: C.bg, border: `1px solid ${C.line}`, borderRadius: 8, padding: "7px 9px", wordBreak: "break-all", flex: 1 };
  const cbtn = (k, t) => <button onClick={() => copy(t, k)} style={{ background: C.ink, color: "#fff", border: "none", borderRadius: 8, padding: "0 12px", fontSize: 12.5, cursor: "pointer", fontFamily: FONT, flexShrink: 0 }}>{copied === k ? "已複製" : "複製"}</button>;
  const step = (n, t) => <div style={{ display: "flex", gap: 8, fontSize: 12.5, color: C.ink, lineHeight: 1.6, marginBottom: 6 }}><b style={{ color: C.cal, flexShrink: 0 }}>{n}</b><span>{t}</span></div>;
  return (
    <div style={{ background: C.card, borderRadius: 16, padding: 16, marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: C.ink }}>Apple Watch / 健康 自動同步</div>
        <button onClick={() => setOpen(!open)} style={{ background: "none", border: "none", color: C.cal, fontSize: 13, cursor: "pointer", fontFamily: FONT }}>{open ? "收起" : "設定方式"}</button>
      </div>
      <div style={{ fontSize: 11.5, color: C.faint, lineHeight: 1.6, marginTop: 8 }}>
        透過 iPhone「捷徑」把 Apple 健康的運動與活動消耗自動送進來,不用再截圖。
      </div>
      {!code ? (
        <div style={{ fontSize: 12.5, color: C.warn, marginTop: 10 }}>請先在下方「跨裝置同步」設定同步碼,捷徑才知道要送到哪個帳號。</div>
      ) : (
        <>
          <div style={{ fontSize: 12, color: C.sub, margin: "12px 0 5px" }}>上傳網址</div>
          <div style={{ display: "flex", gap: 6 }}><div style={mono}>{url}</div>{cbtn("u", url)}</div>
          <div style={{ fontSize: 12, color: C.sub, margin: "10px 0 5px" }}>同步碼(u)</div>
          <div style={{ display: "flex", gap: 6 }}><div style={mono}>{code}</div>{cbtn("c", code)}</div>
        </>
      )}
      {open && (
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: `1px solid ${C.line}` }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: C.ink, marginBottom: 8 }}>捷徑 A:運動結束自動上傳</div>
          {step("1", "捷徑 App → 自動化 → 新增個人自動化 →「Apple Watch 體能訓練」→ 選「結束時」→ 立即執行。")}
          {step("2", "加入動作「尋找健康樣本」:類型「動態能量」,開始日期「過去 3 小時內」,排序最新。")}
          {step("3", "加入「計算統計資料」→ 總和(得到這次運動的動態大卡)。")}
          {step("4", "加入「取得 URL 內容」:網址貼上上方上傳網址,方法 POST,要求本文選 JSON,欄位:u=同步碼、kind=workout、name=運動名稱(例:健身房)、kcal=上一步的總和、id=目前日期。")}
          <div style={{ fontSize: 13, fontWeight: 700, color: C.ink, margin: "12px 0 8px" }}>捷徑 B:每日活動消耗(選用)</div>
          {step("1", "新增個人自動化 →「時間」每天 21:30 → 立即執行。")}
          {step("2", "「尋找健康樣本」動態能量,開始日期「今天」→「計算統計資料」總和。")}
          {step("3", "「取得 URL 內容」POST JSON:u=同步碼、kind=active、kcal=總和。")}
          <div style={{ fontSize: 11.5, color: C.faint, lineHeight: 1.6, marginTop: 8 }}>
            第一次執行時 iPhone 會詢問是否允許捷徑讀取健康資料,請按允許。運動消耗會計入今日消耗;每日活動消耗只顯示參考(已含在 TDEE,避免重複計算)。若同一筆你也截圖記錄過,熱量相近會自動去重。
          </div>
        </div>
      )}
    </div>
  );
}
function SaveModeBox({ profile, onUpdate }) {
  const on = !!profile.thrifty;
  function toggle() {
    const next = !on;
    try { localStorage.setItem("nutri:thrifty", next ? "1" : "0"); } catch {}
    onUpdate({ thrifty: next });
  }
  return (
    <div style={{ background: C.card, borderRadius: 16, padding: 16, marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: C.ink }}>省錢模式</div>
        <button onClick={toggle} style={{
          width: 52, height: 30, borderRadius: 99, border: "none", cursor: "pointer", position: "relative",
          background: on ? C.good : C.line, transition: "background .2s",
        }}>
          <span style={{ position: "absolute", top: 3, left: on ? 25 : 3, width: 24, height: 24, borderRadius: 99, background: "#fff", transition: "left .2s" }} />
        </button>
      </div>
      <div style={{ fontSize: 11.5, color: C.faint, lineHeight: 1.6, marginTop: 10 }}>
        開啟後,所有 AI 分析改用便宜的模型,並關閉食物「上網查」(改用純視覺估算/讀標示)。條碼、吃過的清單、手動記錄本來就不花錢。想要更準時再關掉即可。
      </div>
    </div>
  );
}
function ReminderBox({ profile, onUpdate }) {
  const supported = typeof window !== "undefined" && "Notification" in window;
  async function toggle() {
    if (profile.reminderOn) { onUpdate({ reminderOn: false }); return; }
    if (!supported) { alert("這個瀏覽器不支援通知。"); return; }
    let perm = Notification.permission;
    if (perm === "default") perm = await Notification.requestPermission();
    if (perm === "granted") onUpdate({ reminderOn: true });
    else alert("瀏覽器未允許通知,請到瀏覽器/系統設定開啟後再試。");
  }
  return (
    <div style={{ background: C.card, borderRadius: 16, padding: 16, marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: C.ink }}>每日記錄提醒</div>
        <button onClick={toggle} style={{
          width: 52, height: 30, borderRadius: 99, border: "none", cursor: "pointer", position: "relative",
          background: profile.reminderOn ? C.good : C.line, transition: "background .2s",
        }}>
          <span style={{ position: "absolute", top: 3, left: profile.reminderOn ? 25 : 3, width: 24, height: 24, borderRadius: 99, background: "#fff", transition: "left .2s" }} />
        </button>
      </div>
      {profile.reminderOn && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 14 }}>
          <span style={{ fontSize: 13, color: C.sub }}>提醒時間</span>
          <input type="time" value={profile.reminderTime || "20:00"} onChange={(e) => onUpdate({ reminderTime: e.target.value })}
            style={{ ...inputStyle, width: "auto", flex: 1 }} />
        </div>
      )}
      <div style={{ fontSize: 11.5, color: C.faint, lineHeight: 1.6, marginTop: 12 }}>
        到設定時間會跳一則通知提醒你記錄。需維持 App 在背景執行(手機建議「加入主畫面」);完全關閉 App 時可能不會觸發。
      </div>
    </div>
  );
}
function SyncBox() {
  const [code, setCode] = useState(getUid());
  const [saved, setSaved] = useState(false);
  function save() {
    setUid(code.trim());
    setSaved(true);
    setTimeout(() => window.location.reload(), 600); // 重新載入以拉取雲端資料
  }
  return (
    <div style={{ background: C.card, borderRadius: 16, padding: 16, marginBottom: 4 }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: C.ink, marginBottom: 4 }}>跨裝置同步</div>
      <div style={{ fontSize: 12, color: C.sub, lineHeight: 1.6, marginBottom: 12 }}>
        自訂一組同步碼,手機和電腦填「一模一樣」的,資料就會共用同一份。留空則只存這台裝置。
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <input value={code} onChange={(e) => { setCode(e.target.value); setSaved(false); }}
          placeholder="例:rain-2025-secret" style={{ ...inputStyle, flex: 1 }} />
        <button onClick={save} style={{ background: C.ink, color: "#fff", border: "none", borderRadius: 10, padding: "0 18px", fontSize: 15, fontWeight: 600, cursor: "pointer", fontFamily: FONT }}>
          {saved ? "已存" : "儲存"}
        </button>
      </div>
    </div>
  );
}
function PlanRow({ k, v, hi }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "7px 0" }}>
      <span style={{ fontSize: 14, color: C.sub }}>{k}</span>
      <span style={{ fontSize: 14, fontWeight: 600, color: hi ? C.cal : C.ink }}>{v}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  運動建議                                                           */
/* ------------------------------------------------------------------ */
function Suggest({ profile, entries, plan, weight, onAdd, onUpdateProfile, openSheet }) {
  const equipment =
    profile.equipment && profile.equipment.length
      ? profile.equipment
      : ["stair", "treadmill", "spin", "trainer"];
  const today = todayStr();
  const burnedToday = entries
    .filter((e) => e.date === today && e.type === "exercise")
    .reduce((s, e) => s + e.burned, 0);
  const need = Math.max(0, r0(plan.exerciseTarget - burnedToday));

  const [items, setItems] = useState([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiErr, setAiErr] = useState("");

  const poolKey = equipment.join(",");
  const pool = useMemo(() => WORKOUTS.filter((w) => equipment.includes(w.equip)), [poolKey]);

  const buildLocal = () => {
    const picks = [...pool].sort(() => Math.random() - 0.5).slice(0, 3);
    return picks.map((w) => {
      const perMin = (w.met * 3.5 * weight) / 200;
      let mins = need > 0 ? need / perMin : (w.min + w.max) / 2;
      mins = Math.min(w.max, Math.max(w.min, mins));
      mins = Math.round(mins / 5) * 5;
      return { name: w.name, type: w.type, duration_min: mins, calories: Math.round(perMin * mins), howto: w.howto };
    });
  };

  useEffect(() => { setItems(buildLocal()); /* eslint-disable-next-line */ }, [poolKey, need]);

  async function aiSuggest() {
    setAiLoading(true); setAiErr("");
    try {
      const labels = equipment.map((k) => (EQUIP.find((e) => e.key === k) || {}).label).filter(Boolean);
      const arr = await suggestWorkoutsAI({ equipment: labels, needKcal: need || 300, weight, targetLossKg: profile.targetLossKg });
      const norm = arr.slice(0, 3).map((x) => ({
        name: x.name, type: x.type || "", duration_min: r0(x.duration_min), calories: r0(x.calories), howto: x.howto || "",
      }));
      if (norm.length) setItems(norm);
    } catch {
      setAiErr("AI 一時想不出來,先給你一組現成的。");
      setItems(buildLocal());
    }
    setAiLoading(false);
  }

  const toggleEquip = (k) => {
    const next = equipment.includes(k) ? equipment.filter((x) => x !== k) : [...equipment, k];
    if (next.length) onUpdateProfile({ equipment: next });
  };

  const typeColor = { 間歇: C.cal, 穩定: C.protein, 長時間: C.carbs, 肌力: C.fat };

  return (
    <div style={{ padding: "8px 18px 96px" }}>
      <h1 style={{ fontSize: 21, fontWeight: 700, color: C.ink, margin: "12px 0 4px" }}>運動建議</h1>
      <p style={{ fontSize: 13, color: C.sub, margin: "0 0 16px" }}>依你的器材和今天還缺的消耗,給你可以直接照做的菜單。</p>

      <div style={{ background: C.card, borderRadius: 14, padding: "14px 16px", marginBottom: 16 }}>
        {need > 0 ? (
          <div style={{ fontSize: 14, color: C.sub }}>今天還需運動消耗約 <b style={{ fontSize: 20, color: C.cal }}>{need}</b> kcal</div>
        ) : (
          <div style={{ fontSize: 14, color: C.good, fontWeight: 600 }}>✓ 今日運動目標已達成,下面是想加碼時的選擇</div>
        )}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 18 }}>
        {EQUIP.map((e) => {
          const on = equipment.includes(e.key);
          return (
            <button key={e.key} onClick={() => toggleEquip(e.key)} style={{
              padding: "7px 14px", borderRadius: 99, fontSize: 13, fontFamily: FONT, cursor: "pointer",
              border: `1px solid ${on ? C.ink : C.line}`, background: on ? C.ink : C.bg, color: on ? "#fff" : C.sub,
            }}>{e.label}</button>
          );
        })}
      </div>

      {items.map((w, i) => (
        <div key={i} style={{ border: `1px solid ${C.line}`, borderRadius: 16, padding: 16, marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <span style={{ fontSize: 16, fontWeight: 700, color: C.ink }}>{w.name}</span>
            {w.type && (
              <span style={{ fontSize: 11, color: typeColor[w.type] || C.sub, border: `1px solid ${typeColor[w.type] || C.line}`, borderRadius: 99, padding: "1px 8px" }}>{w.type}</span>
            )}
          </div>
          <div style={{ display: "flex", gap: 16, marginBottom: 10 }}>
            <span style={{ fontSize: 14, color: C.sub }}>建議 <b style={{ color: C.ink }}>{w.duration_min}</b> 分</span>
            <span style={{ fontSize: 14, color: C.sub }}>約消耗 <b style={{ color: C.cal }}>{w.calories}</b> kcal</span>
          </div>
          <div style={{ fontSize: 13, color: C.sub, lineHeight: 1.5, marginBottom: 14 }}>{w.howto}</div>
          <Btn kind="ghost" onClick={() => onAdd({ id: uid(), date: today, type: "exercise", name: w.name, burned: w.calories, duration: w.duration_min })}>
            <Check size={16} /> 記錄這筆
          </Btn>
        </div>
      ))}

      {aiErr && <p style={{ fontSize: 12.5, color: C.warn, margin: "2px 0 10px" }}>{aiErr}</p>}

      <div style={{ display: "flex", gap: 10, marginTop: 6, marginBottom: 22 }}>
        <Btn kind="ghost" onClick={() => setItems(buildLocal())}><RefreshCw size={16} /> 換一批</Btn>
        <Btn kind="primary" onClick={aiSuggest}>
          {aiLoading ? <Loader2 size={16} style={{ animation: "spin 1s linear infinite" }} /> : <Sparkles size={16} />} AI 幫我想
        </Btn>
      </div>

      <div style={{ borderTop: `1px solid ${C.line}`, paddingTop: 18 }}>
        <div style={{ fontSize: 13, color: C.sub, marginBottom: 10 }}>已經運動完?直接拍運動 App 紀錄,自動抓消耗</div>
        <Btn kind="accent" onClick={() => openSheet("exercise")}><Camera size={17} /> 拍運動 App 紀錄</Btn>
      </div>
    </div>
  );
}

function SyncBadge() {
  const [n, setN] = useState(0);
  const [uid, setUidState] = useState(getUid());
  useEffect(() => {
    const update = () => { setN(Object.keys(loadPending()).length); setUidState(getUid()); };
    update();
    window.addEventListener("nutri:sync", update);
    const t = setInterval(update, 5000);
    return () => { window.removeEventListener("nutri:sync", update); clearInterval(t); };
  }, []);
  let color = C.faint, label = "僅存本機";
  if (uid) { if (n > 0) { color = C.carbs; label = `待傳 ${n}`; } else { color = C.good; label = "已同步"; } }
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <span style={{ width: 8, height: 8, borderRadius: 99, background: color, display: "inline-block" }} />
      <span style={{ fontSize: 12, color: C.sub }}>{label}</span>
    </div>
  );
}

async function coachComment({ name, items, totals, plan }) {
  const list = (items || []).map((x) => `${x.name}${x.grams ? ` ${r0(x.grams)}g` : ""} ${r0(x.calories)}大卡`).join("、") || "(未拆項)";
  const blocks = await claudeBlocks([{
    type: "text",
    text:
      `使用者正在減脂。這餐:「${name}」,組成:${list}。` +
      `總計 ${r0(totals.calories)} 大卡、蛋白質 ${r0(totals.protein)}g、碳水 ${r0(totals.carbs)}g、脂肪 ${r0(totals.fat)}g。` +
      (plan ? `他每日目標約 ${r0(plan.intakeTarget)} 大卡、蛋白質 ${r0(plan.proteinTarget)}g。` : "") +
      "請用像健身教練朋友的口吻,繁體中文寫 2–4 句評語:先肯定做得好的地方,再給一個具體可執行的小建議(例如補蛋白質、加蔬菜、下一餐怎麼配)。語氣親切自然、正向,不要說教、不要列點、不要用 JSON,只回傳純文字。",
  }]);
  return blocks.join("\n").trim();
}
function mealScore(e, plan) {
  const cal = e.calories || 0, p = e.protein || 0, f = e.fat || 0;
  const fiber = e.fiber, sodium = e.sodium;
  let s = 5; const notes = [];
  const pd = cal > 0 ? p / (cal / 100) : 0; // 每 100 kcal 的蛋白質克數
  if (pd >= 8 || p >= 30) s += 2; else if (pd >= 5 || p >= 20) s += 1; else { s -= 1; notes.push("蛋白質偏少"); }
  const fatShare = cal > 0 ? (f * 9) / cal : 0;
  if (fatShare > 0.45) { s -= 1; notes.push("脂肪比例偏高"); }
  if (fiber != null) { if (fiber >= 5) s += 1; else if (fiber < 3) { s -= 1; notes.push("纖維不足"); } }
  if (sodium != null) { if (sodium > 1200) { s -= 2; notes.push("鈉偏高"); } else if (sodium > 800) { s -= 1; notes.push("鈉略高"); } }
  if (plan && plan.intakeTarget && cal / plan.intakeTarget > 0.6) { s -= 1; notes.push("單餐熱量偏高"); }
  return { score: Math.max(0, Math.min(10, Math.round(s))), notes };
}
function EvalSheet({ entry, plan, onEdit, onClose }) {
  const { score, notes } = mealScore(entry, plan);
  const col = score >= 7 ? C.good : score >= 4 ? C.carbs : C.warn;
  const verdict = score >= 8 ? "吃得不錯,繼續保持!" : score >= 5 ? "還可以,注意下面幾點就更好。" : "這餐較不均衡,下一餐補回來。";
  const pct = (v, t) => (t ? Math.round((v / t) * 100) : null);
  const [coach, setCoach] = useState("");
  const [loading, setLoading] = useState(false);
  // 參考餐:每日目標的三分之一(約一餐),沒有計畫時用 800 大卡
  const refCal = plan && plan.intakeTarget ? Math.round(plan.intakeTarget / 3) : 800;
  const barPct = Math.max(0, Math.min(100, ((entry.calories || 0) / refCal) * 100));
  async function gen() {
    setLoading(true);
    try {
      setCoach(await coachComment({
        name: entry.name, items: entry.items,
        totals: { calories: entry.calories, protein: entry.protein, carbs: entry.carbs, fat: entry.fat }, plan,
      }));
    } catch (e) { setCoach((e && e.message) || "評語產生失敗,請稍後再試。"); }
    setLoading(false);
  }
  const row = (label, val, unit, tv) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 0", borderBottom: `1px solid ${C.line}` }}>
      <span style={{ fontSize: 14, color: C.sub }}>{label}</span>
      <span style={{ fontSize: 14, color: C.ink, fontWeight: 600 }}>
        {r0(val)}{unit}{tv ? <span style={{ color: C.faint, fontWeight: 400 }}> / {r0(tv)}{unit} ({pct(val, tv)}%)</span> : null}
      </span>
    </div>
  );
  return (
    <Sheet title="這餐評價" onClose={onClose}>
      <div style={{ fontSize: 17, fontWeight: 700, color: C.ink, marginBottom: 4 }}>{entry.name}</div>
      {(entry.meal || entry.time) && <div style={{ fontSize: 12, color: C.faint, marginBottom: 12 }}>{[entry.meal ? entry.meal + "餐" : "", entry.time].filter(Boolean).join(" · ")}</div>}

      {/* 份量參考比較條 */}
      <div style={{ background: C.card, borderRadius: 14, padding: 16, marginBottom: 14 }}>
        <div style={{ fontSize: 12, color: C.sub }}>熱量</div>
        <div style={{ fontSize: 32, fontWeight: 700, color: C.ink, lineHeight: 1.1, margin: "2px 0 10px" }}>
          {r0(entry.calories)}<span style={{ fontSize: 15, color: C.sub, fontWeight: 400 }}> 大卡</span>
        </div>
        <div style={{ height: 8, background: C.line, borderRadius: 99, overflow: "hidden" }}>
          <div style={{ height: 8, width: `${barPct}%`, background: barPct > 100 ? C.warn : C.good, borderRadius: 99 }} />
        </div>
        <div style={{ fontSize: 11.5, color: C.faint, marginTop: 7 }}>與你的一餐參考量約 {refCal} 大卡比較</div>
      </div>

      {Array.isArray(entry.items) && entry.items.length > 0 && (
        <div style={{ background: C.card, borderRadius: 12, padding: 12, marginBottom: 14 }}>
          <div style={{ fontSize: 12.5, fontWeight: 600, color: C.sub, marginBottom: 8 }}>組成明細</div>
          {entry.items.map((it, i) => (
            <div key={i} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: C.ink, padding: "3px 0" }}>
              <span>{it.name}{it.grams ? ` · ${r0(it.grams)}g` : ""}</span>
              <span style={{ color: C.cal, fontWeight: 600 }}>{r0(it.calories)} kcal</span>
            </div>
          ))}
        </div>
      )}
      <div style={{ marginBottom: 14 }}>
        {row("熱量", entry.calories, " kcal", plan && plan.intakeTarget)}
        {row("蛋白質", entry.protein, " g", plan && plan.proteinTarget)}
        {row("碳水", entry.carbs, " g", plan && plan.carbTarget)}
        {row("脂肪", entry.fat, " g", plan && plan.fatTarget)}
        {entry.fiber != null && row("膳食纖維", entry.fiber, " g", null)}
        {entry.sodium != null && row("鈉", entry.sodium, " mg", null)}
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 14px", background: C.card, borderRadius: 12 }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: C.ink }}>飲食均衡分</span>
        <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ width: 12, height: 12, borderRadius: 99, background: col, display: "inline-block" }} />
          <span style={{ fontSize: 18, fontWeight: 700, color: col }}>{score}/10</span>
        </span>
      </div>
      <div style={{ fontSize: 13.5, color: C.ink, lineHeight: 1.6, marginTop: 12 }}>
        {verdict}{notes.length ? " " + notes.join("、") + "。" : ""}
      </div>

      {coach && (
        <div style={{ background: C.card, borderRadius: 12, padding: 14, marginTop: 12, fontSize: 13.5, color: C.ink, lineHeight: 1.65, whiteSpace: "pre-wrap" }}>
          {coach}
        </div>
      )}
      <Btn kind="ghost" onClick={gen} style={{ marginTop: 12 }}>
        {loading ? <Loader2 size={16} style={{ animation: "spin 1s linear infinite" }} /> : <Sparkles size={16} />} {coach ? "重新產生綜合分析" : "產生教練評語"}
      </Btn>
      {(entry.fiber == null && entry.sodium == null) && (
        <div style={{ fontSize: 11.5, color: C.faint, marginTop: 8 }}>這筆沒有纖維/鈉資料(手動輸入的);用拍照或條碼記錄會更完整。</div>
      )}
      <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
        <Btn kind="ghost" onClick={onEdit}><Pencil size={16} /> 編輯</Btn>
        <Btn kind="primary" onClick={onClose}>完成</Btn>
      </div>
    </Sheet>
  );
}
function EditSheet({ entry, onSave, onDelete, onClose }) {
  const isFood = entry.type === "food";
  const [v, setV] = useState(
    isFood
      ? { name: entry.name || "", calories: entry.calories, protein: entry.protein, carbs: entry.carbs, fat: entry.fat, meal: entry.meal || "其他" }
      : { name: entry.name || "", burned: entry.burned, duration: entry.duration || 0 }
  );
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  function save() {
    if (isFood) onSave({ name: v.name || "食物", calories: +v.calories || 0, protein: +v.protein || 0, carbs: +v.carbs || 0, fat: +v.fat || 0, meal: v.meal });
    else onSave({ name: v.name || "運動", burned: +v.burned || 0, duration: +v.duration || 0 });
  }
  return (
    <Sheet title="編輯紀錄" onClose={onClose}>
      <Field label={isFood ? "食物名稱" : "運動類型"}><input style={inputStyle} value={v.name} onChange={set("name")} /></Field>
      {isFood && (
        <Field label="餐別">
          <div style={{ display: "flex", gap: 8 }}>
            {MEALS.map((m) => (
              <button key={m} onClick={() => setV({ ...v, meal: m })} style={{
                flex: 1, padding: "9px 0", borderRadius: 9, fontSize: 14, fontFamily: FONT, cursor: "pointer",
                border: `1px solid ${v.meal === m ? C.ink : C.line}`, background: v.meal === m ? C.ink : C.bg, color: v.meal === m ? "#fff" : C.sub,
              }}>{m}</button>
            ))}
          </div>
        </Field>
      )}
      {isFood ? (
        <>
          <Field label="熱量 kcal"><input type="number" style={inputStyle} value={v.calories} onChange={set("calories")} /></Field>
          <div style={{ display: "flex", gap: 10 }}>
            <div style={{ flex: 1 }}><Field label="蛋白質 g"><input type="number" style={inputStyle} value={v.protein} onChange={set("protein")} /></Field></div>
            <div style={{ flex: 1 }}><Field label="澱粉 g"><input type="number" style={inputStyle} value={v.carbs} onChange={set("carbs")} /></Field></div>
            <div style={{ flex: 1 }}><Field label="脂肪 g"><input type="number" style={inputStyle} value={v.fat} onChange={set("fat")} /></Field></div>
          </div>
        </>
      ) : (
        <div style={{ display: "flex", gap: 10 }}>
          <div style={{ flex: 1 }}><Field label="消耗 kcal"><input type="number" style={inputStyle} value={v.burned} onChange={set("burned")} /></Field></div>
          <div style={{ flex: 1 }}><Field label="分鐘"><input type="number" style={inputStyle} value={v.duration} onChange={set("duration")} /></Field></div>
        </div>
      )}
      <Btn kind="accent" onClick={save} style={{ marginTop: 4 }}><Check size={18} /> 儲存變更</Btn>
      <Btn kind="ghost" onClick={onDelete} style={{ marginTop: 8, color: C.warn }}><Trash2 size={16} /> 刪除這筆</Btn>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ */
/*  主程式                                                             */
/* ------------------------------------------------------------------ */
export default function App() {
  const [loaded, setLoaded] = useState(false);
  const [profile, setProfile] = useState(null);
  const [entries, setEntries] = useState([]);
  const [weights, setWeights] = useState([]);
  const [tab, setTab] = useState("today");
  const [editing, setEditing] = useState(false);
  const [sheet, setSheet] = useState(null); // 'food' | 'exercise' | null
  const [bodyComp, setBodyComp] = useState([]);
  const [mealData, setMealData] = useState(null);
  const [bcOpen, setBcOpen] = useState(false);
  const [selDate, setSelDate] = useState(todayStr()); // 目前檢視/記錄的日期
  const [editEntry, setEditEntry] = useState(null);
  const [evalEntry, setEvalEntry] = useState(null);
  const [health, setHealth] = useState({}); // Apple 健康(捷徑上傳):{ 日期: { active, workouts:[] } }
  const [water, setWater] = useState({});   // 飲水:{ 日期: mL }

  useEffect(() => {
    (async () => {
      const p = await store.get("profile");
      const e = await store.get("entries");
      const w = await store.get("weights");
      const bc = await store.get("bodycomp");
      // 向前相容:舊資料缺的新欄位自動補預設,既有值一律保留
      if (p) { const merged = { ...PROFILE_DEFAULTS, ...p, targetDate: p.targetDate || addDays(p.startDate || todayStr(), PLAN_DAYS) }; setProfile(merged); try { localStorage.setItem("nutri:thrifty", merged.thrifty ? "1" : "0"); } catch {} }
      if (Array.isArray(e)) setEntries(e);
      if (Array.isArray(w)) setWeights(w);
      if (Array.isArray(bc)) setBodyComp(bc);
      const hl = await store.get("health");
      if (hl && typeof hl === "object") setHealth(hl);
      const wt = await store.get("water");
      if (wt && typeof wt === "object") setWater(wt);
      setLoaded(true);
      flushPending(); // 補傳先前離線時未上傳的變動
    })();
  }, []);

  // 每日提醒:App 開啟時,到設定時間跳一次瀏覽器通知(當天只跳一次)
  useEffect(() => {
    if (!profile?.reminderOn) return;
    const tick = () => {
      if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      if (hhmm !== (profile.reminderTime || "20:00")) return;
      let last = ""; try { last = localStorage.getItem("nutri:lastReminded") || ""; } catch {}
      if (last === todayStr()) return;
      try { localStorage.setItem("nutri:lastReminded", todayStr()); } catch {}
      try { new Notification("Snap 熱量", { body: "記得記錄今天的飲食、運動與體重 💪" }); } catch {}
    };
    const id = setInterval(tick, 30000);
    return () => clearInterval(id);
  }, [profile?.reminderOn, profile?.reminderTime]);

  // 跨日守衛:過了午夜自動跳到新日期(若正停在「今天」)
  useEffect(() => {
    let cur = todayStr();
    const check = () => {
      const t = todayStr();
      if (t !== cur) { const prev = cur; cur = t; setSelDate((s) => (s === prev ? t : s)); }
    };
    const onVis = () => { if (typeof document !== "undefined" && document.visibilityState === "visible") check(); };
    const id = setInterval(check, 15000);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
    if (typeof window !== "undefined") window.addEventListener("focus", check);
    return () => {
      clearInterval(id);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
      if (typeof window !== "undefined") window.removeEventListener("focus", check);
    };
  }, []);

  const saveProfile = (p) => { setProfile(p); store.set("profile", p); setEditing(false); };
  const updateProfile = (patch) => { const p = { ...profile, ...patch }; setProfile(p); store.set("profile", p); };
  const stampEntry = (en) => {
    const base = { ...en, date: selDate };
    if (en.type === "food") {
      const d = new Date();
      base.time = en.time || `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
      base.meal = en.meal || mealFromMinutes(d.getHours() * 60 + d.getMinutes());
    }
    return base;
  };
  const addEntry = (en) => setEntries((prev) => { const next = [...prev, stampEntry(en)]; store.set("entries", next); return next; });
  const addEntries = (arr) => setEntries((prev) => { const next = [...prev, ...arr.map((e) => stampEntry({ ...e, id: uid() }))]; store.set("entries", next); return next; });
  const removeEntry = (id) => setEntries((prev) => { const next = prev.filter((e) => e.id !== id); store.set("entries", next); return next; });
  const updateEntry = (id, patch) => setEntries((prev) => { const next = prev.map((e) => (e.id === id ? { ...e, ...patch } : e)); store.set("entries", next); return next; });
  const addWater = (date, delta) => setWater((prev) => {
    const next = { ...prev, [date]: Math.max(0, (prev[date] || 0) + delta) };
    store.set("water", next); return next;
  });
  // App 回到前景時重抓 Apple 健康資料(捷徑可能剛上傳)
  useEffect(() => {
    const refresh = async () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      const hl = await store.get("health");
      if (hl && typeof hl === "object") setHealth(hl);
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => { document.removeEventListener("visibilitychange", refresh); window.removeEventListener("focus", refresh); };
  }, []);
  const addWeight = (rec) => {
    const next = [...weights.filter((x) => x.date !== rec.date), rec];
    setWeights(next); store.set("weights", next);
  };
  const addBodyComp = (rec) => {
    const next = [...bodyComp.filter((x) => x.date !== rec.date), rec].sort((a, b) => new Date(a.date) - new Date(b.date));
    setBodyComp(next); store.set("bodycomp", next);
    if (rec.weight) addWeight({ date: rec.date, kg: rec.weight });
  };

  const currentWeight = weights.length
    ? [...weights].sort((a, b) => new Date(b.date) - new Date(a.date))[0].kg
    : (profile ? profile.startWeight : 0);
  const measuredBmr = (bodyComp || []).slice().reverse().find((x) => x && x.bmr)?.bmr || null;
  const latestBf = (bodyComp || []).slice().reverse().find((x) => x && x.body_fat)?.body_fat || null;
  const plan = useMemo(() => {
    if (!profile) return null;
    const w = currentWeight || profile.startWeight; // 用目前體重動態重算,越減越準
    const estBmr = bmrOf({ sex: profile.sex, weight: w, height: profile.height, age: profile.age });
    const bmr = measuredBmr || estBmr; // 有體脂計量測值就用量測的,更貼近本人
    const bmrSource = measuredBmr ? "量測" : "估算";
    const tdee = bmr * profile.activity;
    const planDays = planDaysOf(profile);
    const dailyDeficitNeeded = (profile.targetLossKg * KCAL_PER_KG) / planDays;
    // 攝取目標:TDEE 減飲食缺口,但不低於 BMR、且不低於安全下限
    const floor = Math.max(bmr, profile.sex === "male" ? 1500 : 1200);
    let intakeTarget = tdee - profile.dietDeficit;
    let tooAggressive = false;
    if (intakeTarget < floor) { intakeTarget = floor; tooAggressive = true; }
    const dietDeficitActual = tdee - intakeTarget;
    const autoExerciseTarget = Math.max(0, dailyDeficitNeeded - dietDeficitActual);
    const exerciseTarget = profile.exerciseGoal > 0 ? profile.exerciseGoal : autoExerciseTarget;
    // 蛋白質:有體脂就以「淨體重」抓(2.0 g/kg,減脂保肌肉更準),否則用體重 1.8 g/kg
    const leanKg = latestBf ? w * (1 - latestBf / 100) : null;
    const pBasis = leanKg || w;
    const proteinTarget = Math.round(pBasis * (leanKg ? 2.0 : 1.8));
    const proteinMin = Math.round(pBasis * (leanKg ? 1.8 : 1.6));
    const proteinMax = Math.round(pBasis * (leanKg ? 2.4 : 2.2));
    // 脂肪 20–30%(取 25% 當目標),其餘給澱粉;纖維約每 1000 kcal 14 g
    const fatTarget = (intakeTarget * 0.25) / 9;
    const fatMin = (intakeTarget * 0.20) / 9;
    const fatMax = (intakeTarget * 0.30) / 9;
    const carbTarget = Math.max(0, (intakeTarget - proteinTarget * 4 - fatTarget * 9) / 4);
    const fiberTarget = Math.min(38, Math.max(25, Math.round((intakeTarget / 1000) * 14)));
    const intakeLow = Math.round(intakeTarget - 75), intakeHigh = Math.round(intakeTarget + 75);
    return {
      bmr, bmrSource, tdee, dailyDeficitNeeded, intakeTarget, intakeLow, intakeHigh, exerciseTarget, tooAggressive,
      proteinTarget, proteinMin, proteinMax, fatTarget, fatMin, fatMax, carbTarget, fiberTarget, leanKg,
    };
  }, [profile, currentWeight, measuredBmr, latestBf]);

  if (!loaded) return <Shell><div style={{ padding: 40, textAlign: "center", color: C.faint }}>載入中…</div></Shell>;
  if (!profile || editing) return <Shell><ProfileForm initial={profile} onSave={saveProfile} /></Shell>;

  const latestBodyComp = bodyComp.length ? bodyComp[bodyComp.length - 1] : null;
  // Apple 健康運動轉成運動紀錄;與手動/截圖紀錄同日且熱量相差 ≤ 10 視為同一筆,不重複
  const healthEntries = [];
  Object.keys(health || {}).forEach((dt) => {
    const ws = (health[dt] && health[dt].workouts) || [];
    ws.forEach((w) => {
      const k = r0(w.kcal);
      if (!k) return;
      const dup = entries.some((e) => e.type === "exercise" && e.date === dt && Math.abs((e.burned || 0) - k) <= 10);
      if (!dup) healthEntries.push({ id: "h_" + (w.id || dt + "_" + k), date: dt, type: "exercise", name: w.name || "運動", burned: k, duration: r0(w.duration), src: "health" });
    });
  });
  const allEntries = healthEntries.length ? [...entries, ...healthEntries] : entries;
  const streak = plan ? computeStreak(allEntries, profile, plan) : { cur: 0, best: 0 };

  return (
    <Shell>
      <div style={{ position: "sticky", top: 0, background: C.bg, borderBottom: `1px solid ${C.line}`, padding: "14px 18px", zIndex: 10, display: "flex", alignItems: "center" }}>
        <span style={{ fontSize: 16, fontWeight: 700, color: C.ink }}>Snap 熱量</span>
        <span style={{ fontSize: 13, color: C.faint, marginLeft: 8 }}>90 天減 {profile.targetLossKg} kg</span>
        <div style={{ marginLeft: "auto" }}><SyncBadge /></div>
      </div>

      {tab === "today" && <Today profile={profile} entries={allEntries} plan={plan} onRemove={removeEntry} openSheet={setSheet} openMeal={setMealData} streak={streak} date={selDate} setDate={setSelDate} onEditEntry={setEditEntry} onEvalEntry={setEvalEntry} onAddMany={addEntries} health={health} water={water} onWater={addWater} weight={currentWeight} bodyFat={latestBf} />}
      {tab === "suggest" && <Suggest profile={profile} entries={allEntries} plan={plan} weight={currentWeight} onAdd={addEntry} onUpdateProfile={updateProfile} openSheet={setSheet} />}
      {tab === "progress" && <Progress profile={profile} entries={allEntries} weights={weights} plan={plan} onAddWeight={addWeight} bodyComp={bodyComp} openBodyComp={() => setBcOpen(true)} />}
      {tab === "me" && <Me profile={profile} plan={plan} onEdit={() => setEditing(true)} onUpdateProfile={updateProfile} />}

      {/* 底部導覽 */}
      <div style={{
        position: "fixed", bottom: 0, left: 0, right: 0, maxWidth: 480, margin: "0 auto",
        background: C.bg, borderTop: `1px solid ${C.line}`, display: "flex",
        padding: "8px 0 max(8px, env(safe-area-inset-bottom))",
      }}>
        {[["today", Home, "今天"], ["suggest", Dumbbell, "運動"], ["progress", BarChart3, "進度"], ["me", User, "我的"]].map(([k, Icon, label]) => (
          <button key={k} onClick={() => setTab(k)}
            style={{ flex: 1, background: "none", border: "none", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 3, padding: "4px 0", fontFamily: FONT }}>
            <Icon size={22} color={tab === k ? C.ink : C.faint} />
            <span style={{ fontSize: 11, color: tab === k ? C.ink : C.faint, fontWeight: tab === k ? 600 : 400 }}>{label}</span>
          </button>
        ))}
      </div>

      {sheet && <CaptureSheet mode={sheet} profile={profile} entries={entries} plan={plan} onAdd={addEntry} onClose={() => setSheet(null)} />}
      {mealData && <MealSheet remaining={mealData} onAdd={addEntry} onClose={() => setMealData(null)} />}
      {bcOpen && <BodyCompSheet profile={profile} plan={plan} previous={latestBodyComp} onSave={addBodyComp} onClose={() => setBcOpen(false)} />}
      {editEntry && <EditSheet entry={editEntry} onSave={(patch) => { updateEntry(editEntry.id, patch); setEditEntry(null); }} onDelete={() => { removeEntry(editEntry.id); setEditEntry(null); }} onClose={() => setEditEntry(null)} />}
      {evalEntry && <EvalSheet entry={evalEntry} plan={plan} onEdit={() => { setEditEntry(evalEntry); setEvalEntry(null); }} onClose={() => setEvalEntry(null)} />}
      <style>{`@keyframes spin{to{transform:rotate(360deg)}} *{-webkit-tap-highlight-color:transparent}`}</style>
    </Shell>
  );
}

function Shell({ children }) {
  return (
    <div style={{ fontFamily: FONT, background: C.bg, minHeight: "100vh", maxWidth: 480, margin: "0 auto", position: "relative", color: C.ink }}>
      {children}
    </div>
  );
}
