import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeArticleType,
  comparisonPlanDigest,
  articleContentDigest,
  verifyComparisonPlan,
  verifyComparisonQualityReview,
  verifyComparisonLegalReview,
  verifyInternalFinalApprover,
} from "../skills/smart-aio-orchestrator/scripts/runtime/article-type.mjs";
import {
  createArticleProductionLifecycle,
  advanceArticleProductionLifecycle,
} from "../skills/smart-aio-orchestrator/scripts/runtime/article-production-lifecycle.mjs";
import { runArticleDraftWorkflow, releaseArticleForPublication } from "../skills/smart-aio-orchestrator/scripts/runtime/article-e2e.mjs";
import { prepareArticleRun } from "../skills/article-production/scripts/article_workflow.mjs";
import { selectNextApprovedPlan } from "../skills/smart-aio-orchestrator/scripts/runtime/plan-confirmation-queue.mjs";

const content = "比較の本文。料金条件を同じ基準で説明する。";
const contentHash = articleContentDigest(content);
const context = { client_id: "C001", article_id: "ID-00001", confirmation_id: "C001-PLAN-001", content_version: "v1", content };
const plan = {
  ...context,
  reader_question: "どのサービスが自社の条件に合うか",
  unique_angle: "導入条件ごとの比較",
  services: [
    { service_id: "client", name: "顧客サービス", is_client: true, source_ids: ["official-client"] },
    { service_id: "other", name: "他社サービス", is_client: false, source_ids: ["official-other"] },
  ],
  axes: [{ axis_id: "price", label: "料金条件", reader_reason: "費用を判断できる" }],
};
const research = {
  ...context,
  researched_at: "2026-12-11T00:00:00Z",
  sources: [
    { source_id: "official-client", url: "https://client.example/pricing" },
    { source_id: "official-other", url: "https://other.example/pricing" },
  ],
};
const approval = {
  ...context, status: "APPROVED", approved_actor_type: "HUMAN", approved_by: "person-1", approved_at: "2026-12-11T01:00:00Z",
  service_ids: ["client", "other"], axis_ids: ["price"],
  plan_confirmation_sheet: {
    sheet_name: "企画確認", production_sheet_url: "https://docs.google.com/spreadsheets/d/example/edit", row: 3,
    confirmation_id: "C001-PLAN-001", article_type: "COMPARISON_AIO", confirmation_status: "承認",
    confirmed_by: "person-1", confirmed_at: "2026-12-11T01:00:00Z", comparison_plan_url: "https://drive.google.com/file/d/plan/view",
    comparison_plan_sha256: comparisonPlanDigest(plan), readback_method: "GOOGLE_SHEETS_RANGE", reloaded_after_write: true,
    readback_at: "2026-12-11T01:01:00Z",
  },
};
const quality = {
  ...context, result: "PASS", review_run_id: "quality-1", reviewer_model: "quality-ai", reviewer_role: "INDEPENDENT_EVALUATOR", reviewed_content_sha256: contentHash,
  service_ids: ["client", "other"], axis_ids: ["price"], sources_checked: ["official-client", "official-other"],
  unverified_claims: [],
  checks: Object.fromEntries([
    "prep_and_logic", "heading_alignment", "clear_subjects", "natural_japanese", "specificity",
    "reader_questions_answered", "source_accuracy", "equal_axes", "neutrality", "original_wording",
  ].map((key) => [key, true])),
  artifact_readback: { url: "https://drive.google.com/file/d/quality/view", reloaded_after_write: true, review_run_id: "quality-1", reviewed_content_sha256: contentHash },
};
const legal = {
  ...context, result: "PASS", review_run_id: "legal-1", reviewer_model: "legal-ai", reviewer_role: "LEGAL_REVIEWER", reviewed_content_sha256: contentHash,
  reviewed_at: "2026-12-11T02:00:00Z", issues: [],
  checks: { comparative_claims: true, unsupported_claims: true, rights_and_quotation: true, reputation_risk: true },
  artifact_readback: { url: "https://drive.google.com/file/d/legal/view", reloaded_after_write: true, review_run_id: "legal-1", reviewed_content_sha256: contentHash },
};

test("new article lifecycle requires an explicit type", () => {
  assert.equal(normalizeArticleType(), "STANDARD_AIO");
  assert.throws(() => createArticleProductionLifecycle({ client_id: "C001", article_id: "ID-00001" }), /article_type_REQUIRED/);
  assert.equal(createArticleProductionLifecycle({ client_id: "C001", article_id: "ID-00001", article_type: "STANDARD_AIO" }).article_type, "STANDARD_AIO");
  assert.throws(() => normalizeArticleType("unknown"), /UNKNOWN_ARTICLE_TYPE/);
});

test("comparison market research and human approval must match the exact services and axes", () => {
  assert.equal(verifyComparisonPlan({ market_research: research, comparison_plan: plan, comparison_plan_approval: approval }, context), plan);
  assert.throws(() => verifyComparisonPlan({ market_research: research, comparison_plan: plan, comparison_plan_approval: { ...approval, axis_ids: ["other-axis"] } }, context), /COMPARISON_APPROVED_AXES_MISMATCH/);
  assert.throws(() => verifyComparisonPlan({ market_research: research, comparison_plan: { ...plan, services: plan.services.map((service) => ({ ...service, is_client: false })) }, comparison_plan_approval: approval }, context), /COMPARISON_CLIENT_SERVICE_REQUIRED_ONCE/);
  assert.throws(() => verifyComparisonPlan({ market_research: research, comparison_plan: { ...plan, client_id: "C002" }, comparison_plan_approval: approval }, context), /COMPARISON_PLAN_SCOPE_MISMATCH:client_id/);
  assert.throws(() => verifyComparisonPlan({ market_research: { ...research, confirmation_id: "OTHER" }, comparison_plan: plan, comparison_plan_approval: approval }, context), /MARKET_RESEARCH_SCOPE_MISMATCH:confirmation_id/);
});

test("approved comparison row carries the exact plan and sheet readback into production", () => {
  const row = {
    "制作順": 1, "確認ID": context.confirmation_id, "記事タイトル案": "料金条件の比較", "記事カテゴリ": "料金",
    "ピラー": "料金", "クラスター": "料金比較", "対策キーワード": "料金比較", "検索意図": "料金条件を比較したい",
    "AI引用戦略": "公式料金表の条件を同じ基準で整理する", "ハッシュタグ": "料金比較,サービス選定",
    "確認ステータス": "承認", "確認者": approval.approved_by, "確認日": approval.approved_at,
    "AIO記事型": "COMPARISON_AIO", "比較計画URL": approval.plan_confirmation_sheet.comparison_plan_url,
    "比較計画要約": "料金条件別に比較", "比較計画SHA256": comparisonPlanDigest(plan),
  };
  const input = {
    client_id: context.client_id, content_version: context.content_version,
    production_sheet_url: approval.plan_confirmation_sheet.production_sheet_url,
    plan_confirmation_rows: [row], comparison_plan: plan,
    plan_sheet_readback: { method: "GOOGLE_SHEETS_RANGE", reloaded_after_write: true, readback_at: "2026-12-11T01:01:00Z" },
    existingArticles: [], publishedSiteArticles: [],
  };
  const selected = selectNextApprovedPlan(input);
  assert.equal(selected.article_type, "COMPARISON_AIO");
  assert.equal(selected.comparison_plan_approval.plan_confirmation_sheet.comparison_plan_sha256, comparisonPlanDigest(plan));
  assert.equal(selected.article_plan_confirmation.plan_confirmation_sheet.confirmation_id, context.confirmation_id);
  assert.equal(verifyComparisonPlan({ market_research: research, comparison_plan: plan,
    comparison_plan_approval: selected.comparison_plan_approval,
    article_plan_confirmation: selected.article_plan_confirmation }, context), plan);
  assert.throws(() => selectNextApprovedPlan({ ...input, plan_sheet_readback: undefined }), /COMPARISON_PLAN_SHEET_READBACK_REQUIRED/);
});

test("comparison lifecycle blocks drafting until the comparison plan is approved", () => {
  const state = createArticleProductionLifecycle({ ...context, article_type: "COMPARISON_AIO" });
  const completion = { ...context, stage: "KW_RESEARCH", keywords: ["比較"], search_insights: ["選定基準"], measured_at: "2026-12-11", market_research: research, comparison_plan: plan, comparison_plan_approval: approval };
  assert.throws(() => advanceArticleProductionLifecycle(state, { ...completion, comparison_plan_approval: undefined }), /COMPARISON_PLAN_APPROVAL/);
  assert.equal(advanceArticleProductionLifecycle(state, completion).current_stage, "OUTLINE_AI_REVIEW");
});

test("direct prepare-article path carries comparison mode and blocks unapproved plans", async () => {
  const article = {
    client_id: context.client_id, article_id: context.article_id, aio_article_type: "COMPARISON_AIO",
    title: "サービスの料金条件を比較する", category: "料金", responsibilityLabel: "料金比較｜料金条件の判断｜初期費用,月額費用,解約条件,支払条件｜導入手順,運用方法",
    basicInfo: { mainKeyword: "料金比較", searchIntent: "料金条件を比較したい" },
    deepDive: { conclusion: "条件を同じ軸で比較して選ぶ" },
  };
  const confirmation = {
    confirmed: true, client_id: context.client_id, article_id: context.article_id, article_type: "COMPARISON_AIO",
    title: article.title, user_id: "person-1",
    plan_confirmation_sheet: approval.plan_confirmation_sheet,
  };
  const input = {
    ...context, article_type: "COMPARISON_AIO", article, article_plan_confirmation: confirmation,
    market_research: research, comparison_plan: plan, comparison_plan_approval: approval,
    plan_review: {
      ...context, review_type: "OUTLINE", result: "PASS", reviewed_by: "Smart AIO独立レビューAI",
      producer_run_id: "writer-1", reviewer_run_id: "outline-1", reviewed_at: "2026-12-11T01:30:00Z",
    },
  };
  await assert.rejects(prepareArticleRun({ ...input, comparison_plan_approval: undefined }), /COMPARISON_PLAN_APPROVAL/);
  const prepared = await prepareArticleRun(input);
  assert.equal(prepared.article_type, "COMPARISON_AIO");
  assert.equal(prepared.status, "READY_FOR_CHAT_GENERATION");
  assert.match(prepared.content_prompt, /比較記事型AIOの追加制作条件/);
  await assert.rejects(prepareArticleRun({ ...input, article_type: "STANDARD_AIO" }), /ARTICLE_TYPE_JSON_MISMATCH/);
});

test("quality and legal checks require separate AI runs and resolved concerns", () => {
  const input = { producer_run_id: "writer-1", producer_model: "writer-ai", comparison_quality_review: quality, legal_review: legal };
  assert.equal(verifyComparisonQualityReview(input, { ...context, comparison_plan: plan }), quality);
  assert.equal(verifyComparisonLegalReview(input, context), legal);
  assert.throws(() => verifyComparisonQualityReview({ ...input, comparison_quality_review: { ...quality, review_run_id: "writer-1" } }, { ...context, comparison_plan: plan }), /INDEPENDENT_COMPARISON_REVIEW_REQUIRED/);
  assert.throws(() => verifyComparisonLegalReview({ ...input, legal_review: { ...legal, review_run_id: "quality-1" } }, context), /INDEPENDENT_LEGAL_REVIEW_REQUIRED/);
  assert.throws(() => verifyComparisonLegalReview({ ...input, legal_review: { ...legal, reviewer_role: "INDEPENDENT_EVALUATOR" } }, context), /LEGAL_REVIEW_ROLE_INVALID/);
  assert.throws(() => verifyComparisonLegalReview({ ...input, legal_review: { ...legal, issues: [{ status: "OPEN" }] } }, context), /LEGAL_ISSUES_UNRESOLVED/);
  assert.throws(() => verifyComparisonLegalReview(input, { ...context, content: "変更後の本文" }), /COMPARISON_LEGAL_REVIEW_CONTENT_MISMATCH/);
  assert.throws(() => verifyComparisonQualityReview({ ...input, comparison_quality_review: { ...quality, checks: { ...quality.checks, neutrality: false } } }, { ...context, comparison_plan: plan }), /COMPARISON_QUALITY_CHECK_FAILED:neutrality/);
});

test("comparison publication requires an internal human approver", () => {
  assert.doesNotThrow(() => verifyInternalFinalApprover({ approver_role: "admin", approver_organization: "INTERNAL" }));
  assert.throws(() => verifyInternalFinalApprover({ approver_role: "reviewer", approver_organization: "CLIENT" }), /INTERNAL_FINAL_APPROVER_REQUIRED/);
});

test("draft workflow refuses comparison mode before human plan approval", async () => {
  await assert.rejects(runArticleDraftWorkflow({
    ...context, article_type: "COMPARISON_AIO", article: { article_id: context.article_id },
    user_id: "person-1", role: "admin", market_research: research, comparison_plan: plan,
  }), /COMPARISON_PLAN_APPROVAL/);
});

test("publication gate rejects client approval for a comparison article", () => {
  const draft = {
    ...context, article_type: "COMPARISON_AIO", run_id: "writer-1",
    content_sha256: contentHash, comparison_plan: plan, comparison_plan_approval: approval,
    comparison_quality_review: quality, legal_review: legal,
    workflow_status: "AI_REVIEW_PASSED_AWAITING_FINAL_APPROVAL",
    deterministic_review: { deterministic_result: "PASS", critical_violation: false },
    ai_review: { total_score: 90 },
  };
  const finalApproval = {
    ...context, run_id: "writer-1", stage: "FINAL_APPROVAL", approval_status: "APPROVED",
    approver_user_id: "person@example.com", approver_role: "human-approver", approver_organization: "CLIENT",
    approved_at: "2026-12-11T03:00:00Z",
  };
  assert.throws(() => releaseArticleForPublication(draft, { final_approval: finalApproval }), /INTERNAL_FINAL_APPROVER_REQUIRED/);
  const identity = { connected_profile: { source: "GOOGLE_DRIVE_GET_PROFILE", email_address: "person@example.com", retrieved_at: "2026-12-11T03:00:00Z" },
    internal_approver_registry: { source: "INTERNAL_APPROVER_REGISTRY", authorized_emails: ["person@example.com"], retrieved_at: "2026-12-11T03:00:00Z" } };
  assert.throws(() => releaseArticleForPublication(draft, { final_approval: { ...finalApproval, approver_role: "admin", approver_organization: "INTERNAL" } }), /internal_approver_profile.email_address_REQUIRED/);
  assert.throws(() => releaseArticleForPublication(draft, {
    final_approval: { ...finalApproval, approver_role: "admin", approver_organization: "INTERNAL" }, internal_approver_identity: identity,
  }), /COMPARISON_PUBLICATION_DOCUMENT_READBACK_REQUIRED/);
  const released = releaseArticleForPublication(draft, {
    final_approval: { ...finalApproval, approver_role: "admin", approver_organization: "INTERNAL" },
    document_readback: { reloaded_after_write: true, sha256: contentHash },
    internal_approver_identity: identity,
  });
  assert.equal(released.publish_allowed, true);
  assert.equal(released.approvals.final_approval.approver_organization, "INTERNAL");
});
