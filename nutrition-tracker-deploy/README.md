# 90天減脂追蹤 App

這是由 `nutrition-tracker.jsx` 整理成的 Vite + React 專案，可部署到 Vercel。

## 本機測試

```bash
npm install
npm run dev
```

## Anthropic API Key

不要把 API Key 寫進前端。請設定環境變數：

`ANTHROPIC_API_KEY`

Vercel：Project → Settings → Environment Variables → Add。

## 保護網址（建議一定要設）

- `APP_SYNC_CODE`：填 App「跨裝置同步」裡用的同一組同步碼。設了之後，只有這組同步碼能用 AI 和讀寫資料。
- `AI_DAILY_MAX`：每天 AI 次數上限，沒設是 150 次（要有連 KV 才會計數）。
- `ALLOWED_MODELS`：放行的模型，用逗號分開。改 App 的模型時要一起改。

設好後要重新部署才會生效。

## 部署

1. 將整個資料夾上傳到 GitHub。
2. 在 Vercel Import Git Repository。
3. Framework 選 Vite（通常會自動偵測）。
4. 在 Environment Variables 加入 `ANTHROPIC_API_KEY`。
5. Deploy。
