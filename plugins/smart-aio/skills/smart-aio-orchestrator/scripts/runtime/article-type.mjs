import { createHash } from "node:crypto";

export const ARTICLE_TYPES = Object.freeze(["STANDARD_AIO", "COMPARISON_AIO"]);

export function canonicalArticleText(value) {
  return required(value, "comparison_content").normalize("NFKC").replace(/\s+/gu, "");
}

export function articleContentDigest(value) {
  return createHash("sha256").update(canonicalArticleText(value)).digest("hex");
}

export function comparisonPlanDigest(plan) {
  const canonical = (value) => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)])) : value;
  return createHash("sha256").update(JSON.stringify(canonical(plan))).digest("hex");
}

function required(value, label) {
  const text = String(value ?? "").trim();
  if (!text) throw new Error(`${label}_REQUIRED`);
  return text;
}

function scope(record, context, label) {
  for (const key of ["client_id", "content_version"]) {
    if (required(record?.[key], `${label}.${key}`) !== required(context[key], `context.${key}`)) {
      throw new Error(`${label}_SCOPE_MISMATCH:${key}`);
    }
  }
  if (record?.article_id) {
    if (required(record.article_id, `${label}.article_id`) !== required(context.article_id, "context.article_id")) {
      throw new Error(`${label}_SCOPE_MISMATCH:article_id`);
    }
    if (record.confirmation_id && context.confirmation_id && record.confirmation_id !== context.confirmation_id) {
      throw new Error(`${label}_SCOPE_MISMATCH:confirmation_id`);
    }
  } else if (!record?.confirmation_id || record.confirmation_id !== context.confirmation_id) {
    throw new Error(`${label}_SCOPE_MISMATCH:confirmation_id`);
  }
}

function ids(items, key, label, minimum = 1) {
  if (!Array.isArray(items) || items.length < minimum) throw new Error(`${label}_REQUIRED`);
  const values = items.map((item) => required(item?.[key], `${label}.${key}`));
  if (new Set(values).size !== values.length) throw new Error(`${label}_DUPLICATE`);
  return values;
}

function sameIds(actual, expected, label) {
  if (!Array.isArray(actual) || actual.length !== expected.length ||
    new Set(actual.map(String)).size !== expected.length ||
    actual.some((value) => !expected.includes(String(value)))) throw new Error(`${label}_MISMATCH`);
}

function contentDigest(content) {
  return articleContentDigest(content);
}

function sameContent(review, context, label) {
  if (required(review.reviewed_content_sha256, `${label}.reviewed_content_sha256`) !== contentDigest(context.content)) {
    throw new Error(`${label}_CONTENT_MISMATCH`);
  }
}

function persistedReview(review, label) {
  const artifact = review.artifact_readback;
  if (!artifact || artifact.reloaded_after_write !== true || artifact.review_run_id !== review.review_run_id ||
    artifact.reviewed_content_sha256 !== review.reviewed_content_sha256 ||
    !/^https:\/\//.test(String(artifact.url || ""))) throw new Error(`${label}_ARTIFACT_READBACK_REQUIRED`);
}

export function normalizeArticleType(value) {
  const type = String(value ?? "STANDARD_AIO").trim().toUpperCase();
  if (!ARTICLE_TYPES.includes(type)) throw new Error(`UNKNOWN_ARTICLE_TYPE:${type}`);
  return type;
}

export function requireArticleType(value) {
  return normalizeArticleType(required(value, "article_type"));
}

export function resolvePersistedArticleType(input = {}, article = {}, confirmation = {}) {
  const fromInput = requireArticleType(input.article_type);
  const fromArticle = article.aio_article_type ?? article.article_type;
  const fromConfirmation = confirmation.article_type ?? confirmation.plan_confirmation_sheet?.article_type;
  if ((!fromArticle || !fromConfirmation) && !(fromInput === "STANDARD_AIO" && input.preexisting_article_record === true &&
    input.migration_evidence?.existing_record_verified === true)) throw new Error("ARTICLE_TYPE_PERSISTENCE_REQUIRED");
  if (fromArticle && requireArticleType(fromArticle) !== fromInput) throw new Error("ARTICLE_TYPE_JSON_MISMATCH");
  if (fromConfirmation && requireArticleType(fromConfirmation) !== fromInput) throw new Error("ARTICLE_TYPE_PLAN_MISMATCH");
  return fromInput;
}

export function verifyComparisonPlan(input, context) {
  const research = input.market_research;
  scope(research, context, "MARKET_RESEARCH");
  required(research.researched_at, "market_research.researched_at");
  const researchSources = ids(research.sources, "source_id", "MARKET_SOURCES");
  for (const source of research.sources) required(source.url, "market_research.sources.url");
  const plan = input.comparison_plan;
  scope(plan, context, "COMPARISON_PLAN");
  required(plan.reader_question, "comparison_plan.reader_question");
  required(plan.unique_angle, "comparison_plan.unique_angle");
  const serviceIds = ids(plan.services, "service_id", "COMPARISON_SERVICES", 2);
  const axisIds = ids(plan.axes, "axis_id", "COMPARISON_AXES");
  if (plan.services.filter((service) => service.is_client === true).length !== 1) throw new Error("COMPARISON_CLIENT_SERVICE_REQUIRED_ONCE");
  for (const service of plan.services) {
    required(service.name, "comparison_plan.services.name");
    const cited = ids(Array.isArray(service.source_ids) ? service.source_ids.map((source_id) => ({ source_id })) : null, "source_id", "COMPARISON_SERVICE_SOURCES");
    if (cited.some((id) => !researchSources.includes(id))) throw new Error("COMPARISON_SOURCE_NOT_IN_RESEARCH");
  }
  for (const axis of plan.axes) {
    required(axis.label, "comparison_plan.axes.label");
    required(axis.reader_reason, "comparison_plan.axes.reader_reason");
  }
  const approval = input.comparison_plan_approval;
  scope(approval, context, "COMPARISON_PLAN_APPROVAL");
  if (approval.status !== "APPROVED") throw new Error("COMPARISON_PLAN_APPROVAL_REQUIRED");
  if (approval.approved_actor_type !== "HUMAN") throw new Error("HUMAN_COMPARISON_PLAN_APPROVAL_REQUIRED");
  required(approval.approved_by, "comparison_plan_approval.approved_by");
  required(approval.approved_at, "comparison_plan_approval.approved_at");
  sameIds(approval.service_ids, serviceIds, "COMPARISON_APPROVED_SERVICES");
  sameIds(approval.axis_ids, axisIds, "COMPARISON_APPROVED_AXES");
  const sheet = approval.plan_confirmation_sheet;
  if (!sheet || sheet.readback_method !== "GOOGLE_SHEETS_RANGE" || sheet.reloaded_after_write !== true) {
    throw new Error("COMPARISON_PLAN_SHEET_READBACK_REQUIRED");
  }
  required(sheet.readback_at, "comparison_plan_approval.plan_confirmation_sheet.readback_at");
  required(sheet.confirmation_id, "comparison_plan_approval.plan_confirmation_sheet.confirmation_id");
  required(sheet.comparison_plan_url, "comparison_plan_approval.plan_confirmation_sheet.comparison_plan_url");
  required(sheet.production_sheet_url, "comparison_plan_approval.plan_confirmation_sheet.production_sheet_url");
  if (!String(sheet.production_sheet_url).includes("docs.google.com/spreadsheets/d/") ||
    !/^https:\/\//.test(sheet.comparison_plan_url) || sheet.sheet_name !== "企画確認" ||
    !Number.isInteger(Number(sheet.row)) || Number(sheet.row) < 2) throw new Error("COMPARISON_PLAN_SHEET_SCOPE_INVALID");
  if (sheet.article_type !== "COMPARISON_AIO" || !["OK", "承認", "APPROVED"].includes(sheet.confirmation_status)) {
    throw new Error("COMPARISON_PLAN_SHEET_APPROVAL_REQUIRED");
  }
  if (required(sheet.confirmed_by, "comparison_plan_approval.plan_confirmation_sheet.confirmed_by") !== approval.approved_by ||
    required(sheet.confirmed_at, "comparison_plan_approval.plan_confirmation_sheet.confirmed_at") !== approval.approved_at) {
    throw new Error("COMPARISON_PLAN_APPROVER_MISMATCH");
  }
  if (sheet.comparison_plan_sha256 !== comparisonPlanDigest(plan)) throw new Error("COMPARISON_PLAN_SHA256_MISMATCH");
  const confirmation = input.article_plan_confirmation;
  if (confirmation) {
    const row = confirmation.plan_confirmation_sheet || {};
    if (String(row.row) !== String(sheet.row) || row.production_sheet_url !== sheet.production_sheet_url ||
      row.confirmation_id !== sheet.confirmation_id || row.comparison_plan_sha256 !== sheet.comparison_plan_sha256 ||
      confirmation.article_type !== "COMPARISON_AIO" ||
      (confirmation.user_id && confirmation.user_id !== approval.approved_by)) throw new Error("COMPARISON_PLAN_CONFIRMATION_MISMATCH");
  }
  return plan;
}

export function verifyComparisonQualityReview(input, context) {
  const review = input.comparison_quality_review;
  scope(review, context, "COMPARISON_QUALITY_REVIEW");
  if (review.result !== "PASS") throw new Error("COMPARISON_QUALITY_REVIEW_REQUIRED");
  const runId = required(review.review_run_id, "comparison_quality_review.review_run_id");
  sameContent(review, context, "COMPARISON_QUALITY_REVIEW");
  required(review.reviewer_model, "comparison_quality_review.reviewer_model");
  if (review.reviewer_role !== "INDEPENDENT_EVALUATOR") throw new Error("COMPARISON_REVIEW_ROLE_INVALID");
  if (runId === required(input.producer_run_id, "producer_run_id")) throw new Error("INDEPENDENT_COMPARISON_REVIEW_REQUIRED");
  persistedReview(review, "COMPARISON_QUALITY_REVIEW");
  for (const check of ["prep_and_logic", "heading_alignment", "clear_subjects", "natural_japanese", "specificity", "reader_questions_answered", "source_accuracy", "equal_axes", "neutrality", "original_wording"]) {
    if (review.checks?.[check] !== true) throw new Error(`COMPARISON_QUALITY_CHECK_FAILED:${check}`);
  }
  sameIds(review.service_ids, context.comparison_plan.services.map((service) => service.service_id), "COMPARISON_REVIEW_SERVICES");
  sameIds(review.axis_ids, context.comparison_plan.axes.map((axis) => axis.axis_id), "COMPARISON_REVIEW_AXES");
  const requiredSources = context.comparison_plan.services.flatMap((service) => service.source_ids);
  if (!Array.isArray(review.sources_checked) || requiredSources.some((id) => !review.sources_checked.includes(id)) ||
    !Array.isArray(review.unverified_claims) || review.unverified_claims.length) {
    throw new Error("COMPARISON_SOURCE_REVIEW_INCOMPLETE");
  }
  return review;
}

export function verifyComparisonLegalReview(input, context) {
  const review = input.legal_review;
  scope(review, context, "COMPARISON_LEGAL_REVIEW");
  if (review.result !== "PASS") throw new Error("COMPARISON_LEGAL_REVIEW_REQUIRED");
  const runId = required(review.review_run_id, "legal_review.review_run_id");
  sameContent(review, context, "COMPARISON_LEGAL_REVIEW");
  required(review.reviewer_model, "legal_review.reviewer_model");
  if (review.reviewer_role !== "LEGAL_REVIEWER") throw new Error("LEGAL_REVIEW_ROLE_INVALID");
  required(review.reviewed_at, "legal_review.reviewed_at");
  if ([input.producer_run_id, input.comparison_quality_review?.review_run_id].includes(runId)) {
    throw new Error("INDEPENDENT_LEGAL_REVIEW_REQUIRED");
  }
  persistedReview(review, "COMPARISON_LEGAL_REVIEW");
  for (const check of ["comparative_claims", "unsupported_claims", "rights_and_quotation", "reputation_risk"]) {
    if (review.checks?.[check] !== true) throw new Error(`LEGAL_CHECK_FAILED:${check}`);
  }
  if (!Array.isArray(review.issues) || review.issues.some((issue) => issue.status !== "RESOLVED")) {
    throw new Error("LEGAL_ISSUES_UNRESOLVED");
  }
  return review;
}

export function verifyInternalFinalApprover(approval) {
  if (approval?.approver_organization !== "INTERNAL" ||
    !["admin", "internal-approver"].includes(String(approval.approver_role ?? "").toLowerCase())) {
    throw new Error("INTERNAL_FINAL_APPROVER_REQUIRED");
  }
}

export function verifyInternalApproverIdentity(approval, evidence = {}) {
  verifyInternalFinalApprover(approval);
  const profile = evidence.connected_profile || {};
  const registry = evidence.internal_approver_registry || {};
  const email = required(profile.email_address, "internal_approver_profile.email_address").toLowerCase();
  if (profile.source !== "GOOGLE_DRIVE_GET_PROFILE" || !profile.retrieved_at ||
    registry.source !== "INTERNAL_APPROVER_REGISTRY" || !registry.retrieved_at ||
    !Array.isArray(registry.authorized_emails) || !registry.authorized_emails.map((item) => String(item).toLowerCase()).includes(email) ||
    String(approval.approver_user_id || "").toLowerCase() !== email) {
    throw new Error("INTERNAL_FINAL_APPROVER_IDENTITY_REQUIRED");
  }
  return Object.freeze({ email_address: email, profile_retrieved_at: profile.retrieved_at, registry_retrieved_at: registry.retrieved_at });
}
