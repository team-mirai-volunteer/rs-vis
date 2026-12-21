# 2026年版 Astra 評価の運用

対象は2026年版の5,826事業で、執行実績は2025年度。Lunaのデータを残し、評価の生成・公開準備・表示切り替えを分離する。リポジトリのルートで Python 3.10 以上、展開済みの2026年版CSVと公開JSON、ChatGPTでログインした Codex CLI を使う。

## 少量ずつ評価する

```sh
python -X utf8 scripts/astra_queue.py status
python -X utf8 scripts/astra_queue.py run --limit 5
python -X utf8 scripts/astra_queue.py retry --limit 5 --batch 1
python -X utf8 scripts/astra_queue.py review
```

- run は未処理分だけをID一覧順に実行する。上限は1回1〜100件、1バッチ1〜5件。省略時はどちらも5件。並列実行はロックで防ぐ。pilot は2026年12月13日の5件の初回取り込み専用。
- 1バッチごとに既存点を含まない一時資料を作り、読み取り専用の GPT-6.3 Astra low と Web 検索で調査する。APIキー認証では停止する。ChatGPTの残り利用枠や追加クレジットの消費は判定できない。件数上限は料金上限ではない。
- 回答の欠落や形式エラーでは正常な個別結果を保存し、そのバッチで停止する。ログイン・実行エラーなどでバッチ全体が失敗した場合は全対象が失敗扱いになる。失敗は通常実行で飛ばし、原因解消後に retry で再実行する。
- 強制終了時に .lock が残った場合は同じキューや採点処理が実行中でないと確認し、空の data/astra-evaluation/.lock ディレクトリだけを取り除く。status は毎回保存結果から進捗を再計算する。

## 保存内容と点検

[プロンプト](../../data/astra-evaluation/prompts/v1.md)と [2026/v1](../../data/astra-evaluation/2026/v1/) を保存する。manifest.json は入力ファイルとプロンプトの SHA-256、モデル、推論強度、件数を固定する。変更時は停止するので、元の資料に戻すか新しい版を分ける。results 以下の各PIDファイルに採点根拠、支出先ごとの判定、出典、質疑案、評価日時、同じバッチのIDを保存する。計算式は費用対内容の記述に含む。支出先は入力順に連続件数と2桁の判定で保持する。

[進捗](../../data/astra-evaluation/2026/v1/progress.json)の failed は再試行待ち、invalid は破損・別版等のため隔離が必要なファイル。review は[差分一覧](../../data/astra-evaluation/2026/v1/review.json)を再生成する。透明性のみ10点換算して最大変動の大きい順に並べる。資料の正しさまでは自動検証できないため、変動の大きい事業、出典なし、対象範囲の怪しい単価を重点確認する。

## 全件完成後の切り替え

1. status が ready になり、review の内容を点検してから python scripts/astra_queue.py release を実行する。全PID、入力ハッシュ、評価値、根拠、出典形式、支出先判定数を再検証して public/data/astra-quality-scores-2026.json.gz を生成する。
2. このファイルを配備してからサーバー環境変数 RS_ASTRA_2026=1 を設定し、再起動または再デプロイする。2026年版とその評価を利用する要求ベースの年度が切り替わる。サーバーは元データのハッシュ、件数、ID順、モデルを確認し、不一致ならエラーで停止する。
3. 復旧は同じ環境変数を外して再起動または再デプロイする。元のLunaファイルは上書きしない。

切り替え先は既存のスコア読込API。現行の政策分類や機械計算欄は引き継ぐ。出典、質疑案などの追加情報は個別JSONに保持し、画面の追加表示は別作業となる。
