# 比較記事型AIO契約

## 分岐と担当

- クライアント調査で記事型を尋ね、企画確認シートの `AIO記事型` と記事JSONの `aio_article_type` に保存する。値は `STANDARD_AIO` または `COMPARISON_AIO`。既存記事は移行時に通常版を明示記入する。新規記事の無指定は停止する。`種別=ピラー/クラスター` は別項目。
- 調査・企画と本文は制作AI、品質は別実行IDの独立レビューAI、法務チェックはさらに別実行IDのAIが担当する。各AIのモデル名と役割も記録する。同じモデルを使う場合も独立した評価実行にする。
- 比較対象・比較軸の承認と完成物の最終承認は人が行う。完成物の最終承認者は御社側の `admin` または `internal-approver` とし、`approver_organization=INTERNAL` を記録する。

## 市場調査と企画承認

`KW_RESEARCH` の比較記事用追加証拠は `market_research`、`comparison_plan`、`comparison_plan_approval`。3件とも同じ `client_id`、`content_version` を持つ。記事ID採番前は同じ `confirmation_id`、採番後は同じ `article_id` または承認時の `confirmation_id` に結び付ける。

- `market_research`: `researched_at` と、`source_id`・`url` を持つ `sources`。各サービスの公式情報と読者の比較目的を調べ、事実の確認日を残す。
- `comparison_plan`: `reader_question`、`unique_angle`、2件以上の `services`、1件以上の `axes`。`services` は `service_id`、`name`、`is_client`、`source_ids` を持ち、クライアントサービスをちょうど1件含める。`axes` は `axis_id`、`label`、`reader_reason` を持つ。出典IDは市場調査に存在するものだけを使う。
- `comparison_plan_approval`: `status=APPROVED`、`approved_actor_type=HUMAN`、`approved_by`、`approved_at` と、承認した `service_ids`、`axis_ids`。対象一覧が企画と一致しない場合は執筆を止める。企画確認シートのU〜X列に `AIO記事型`、`比較計画URL`、`比較計画要約`、`比較計画SHA256` を記録する。承認行を Google Sheets から再読込し、確認ID、行番号、承認者、承認日時、計画SHAを照合する。

## 執筆とレビュー

PREP法は各見出しの説明の基本とし、表や列挙に機械的に強制しない。見出しとの一致、主語・目的語、自然な接続、具体例、読者の疑問への回答、簡潔な日本語を確認する。同じ文末、読点・「や」の過用を避け、4項目以上は原則表または箇条書き。説明を公式サイトへの確認だけに委ねない。各サービスに同じ軸を適用し、クライアントの優位を根拠なく演出しない。確認不能な事実は推測しない。他サイトの文章を直接引用・転載せず、参照元は監査データに保存する。

`FACT_CHECK` で `comparison_quality_review` を必須とする。`result=PASS`、`review_run_id`、`reviewer_model`、`reviewer_role=INDEPENDENT_EVALUATOR`、`reviewed_content_sha256`、保存後の `artifact_readback`、承認済みの `service_ids`・`axis_ids`、各サービスの出典を含む `sources_checked`、`unverified_claims=[]` を持つ。制作側の `producer_run_id` と異なること。`checks` の `prep_and_logic`、`heading_alignment`、`clear_subjects`、`natural_japanese`、`specificity`、`reader_questions_answered`、`source_accuracy`、`equal_axes`、`neutrality`、`original_wording` はすべて `true`。

本文生成と品質合格後、`FINISHING` で `legal_review` を必須とする。`result=PASS`、`review_run_id`、`reviewer_model`、`reviewer_role=LEGAL_REVIEWER`、`reviewed_at`、`reviewed_content_sha256`、保存後の `artifact_readback`、`issues` を持ち、制作・品質レビューとは別実行IDを使う。品質と法務の両レビューで最終本文のSHA-256一致を確認する。完成報告ではGoogle Docs再読込本文の `NFKC_REMOVE_WHITESPACE` SHAと照合する。`checks` の `comparative_claims`、`unsupported_claims`、`rights_and_quotation`、`reputation_risk` はすべて `true`。`issues` は空または全件 `status=RESOLVED` とし、修正後は新版を再レビューする。AIの法務チェックは人による最終承認のための事前確認である。

## 停止条件と検証

記事型未選択、別顧客・別記事・別版の証拠、出典欠損、クライアントサービス欠落、対象・軸の未承認、制作AIと同じ品質評価AI、品質と同じ法務チェックAI、未確認主張、未解決の法務指摘、御社側以外の最終承認で停止する。通常版は既存ゲートのままとする。正常系、未承認、対象・軸の不一致、顧客混入、モデル・実行ID重複、未解決指摘、通常版の回帰をテストする。
