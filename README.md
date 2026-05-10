# Slack Lite MVP

Slack 風の簡易チームチャット（ワークスペース・公開チャンネル・DM・未読・検索・WebSocket 配信）の Web アプリです。

## 必要環境

- Node.js 20+

## 開発

```bash
npm install
npm run dev
```

- フロント: http://localhost:5173（`/api` と `/ws` は Vite がプロキシ）
- API / WS: http://localhost:3000

## 本番ビルド

```bash
npm run build
npm run start
```

`client/dist` を Express が静的配信します。`JWT_SECRET` と `DATABASE_PATH` を環境変数で上書きできます。

## ドキュメント

- [MVP 決定事項と要件トレーサビリティ](docs/MVP_DECISIONS_AND_TRACEABILITY.md)
