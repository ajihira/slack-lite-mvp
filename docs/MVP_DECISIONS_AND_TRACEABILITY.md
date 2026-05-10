# MVP 決定事項と要件トレーサビリティ

## スコープ決定（decide-scope）

| 項目 | 決定 |
|------|------|
| プライベートチャンネル（FR-C4） | **フェーズ2（MVP対象外）**。公開チャンネルのみ。 |
| メンション（FR-N2） | **MVPに含める（簡易）**。本文内 `@表示名` をクライアントで強調。バックエンドは本文保存のみ（メンション専用インデックスなし）。通知はチャンネル未読バッジで代替。 |
| メッセージ編集・削除（FR-M5） | **MVPに含める**。削除は `deleted_at` によるソフトデリート。 |

## 技術スタック決定（decide-stack）

| 項目 | 決定 |
|------|------|
| クライアント | **Web のみ**（Vite + React + TypeScript、レスポンシブ） |
| リアルタイム（FR-M3） | **WebSocket**（`ws`）。チャンネル／DM ごとに購読。 |
| API | REST（JSON）+ JWT（`Authorization: Bearer`） |
| データストア | **SQLite**（`better-sqlite3`）、単一ファイル・単一リージョンで運用 |

## 要件トレーサビリティ（Given-When-Then / テスト観点）

| ID | 受け入れ基準（要約） | テスト観点 |
|----|----------------------|------------|
| FR-A1 | Given 未登録ユーザー When 有効なメール・パスワードで登録 Then アカウントが作成されログインできる | 登録 API 200、重複メール 409 |
| FR-A2 | Given ログイン済み When トークン付きで API 呼出 Then 200、無効トークン Then 401 | `/api/auth/me` |
| FR-A3 | Given プロフィール When 表示名を更新 Then 一覧・メッセージに反映 | PATCH 後 GET |
| FR-W1–W3 | Given ユーザー When ワークスペース作成・招待コード参加 Then 複数 WS に所属し切替可能 | 作成、join、一覧 |
| FR-C1–C2 | Given WS When 同名チャンネル二重作成 Then 409 | 一意制約 |
| FR-M1–M4 | Given チャンネル When メッセージ送信 Then 時系列表示・ページング・WS で他ユーザーに反映 | 送信、履歴、購読 |
| FR-D1–D2 | Given 2 ユーザー When DM 開始 Then スレッド一意、未読バッジ更新 | DM API、既読 |
| FR-S1 | Given チャンネル When 検索クエリ Then 該当メッセージのみ | search API |
| FR-N1 | Given 別チャンネル更新 When 未読 Then サイドバーにバッジ | last_read 更新で解除 |
| FR-AD1–AD2 | Given オーナー When メンバー一覧・キック Then 権限制御 | 403 for non-owner |
