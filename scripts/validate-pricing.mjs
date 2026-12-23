#!/usr/bin/env node
// Validates pricing.json: schema shape, value types, referential integrity,
// Provenance (country of origin, chineseOrigin / distilledFromChineseModel) is recorded as
// metadata only so admins can filter or govern by country/region via policy. No provider or
// model is excluded by origin (GT Edge SOP 2026-12-23: show all global providers and models).
//
// Usage: node scripts/validate-pricing.mjs [path/to/pricing.json]

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const file = resolve(process.argv[2] ?? resolve(here, "..", "pricing.json"));

const errors = [];
const warnings = [];
const err = (msg) => errors.push(msg);

// Providers / model families that are Chinese-origin, plus well-known
// distillations of Chinese models. Matched case-insensitively against
// provider id/name, modelId, displayName, modelDeveloper and provenance notes.
const BLOCKED_PATTERNS = [
  /\bqwen/i, /\bqwq\b/i, /deepseek/i, /baichuan/i,
  /\byi[-\s]?(lightning|large|1\.5|\d)/i, /\b01\.ai\b/i, /\bbaai\b/i, /\bbge[-\s]/i,
  /\bglm[-\s]?\d/i, /chatglm/i, /zhipu/i, /\bz\.?ai\b/i, /kimi/i, /moonshot/i,
  /minimax/i, /internlm/i, /hunyuan/i, /\bernie\b/i, /\bbaidu\b/i, /doubao/i, /bytedance/i,
  /stepfun/i, /\bstep-[12]/i, /skywork/i, /\btelechat\b/i, /\bxverse\b/i,
  /\bsensetime\b/i, /\biflytek\b/i, /chines/i, /\bchina\b/i,
];

// provenance.origin is an ISO 3166-1 alpha-2 code (US, EU, CN, FR, CA, ...) or "unknown".
const ORIGIN_RE = /^([A-Z]{2}|unknown)$/;
const ALLOWED_STATUS = new Set(["active", "preview", "deprecated", "retired", "enterprise"]);
const ALLOWED_MODALITIES = new Set([
  "text", "chat", "vision", "reasoning", "code", "embedding", "reranker",
  "audio", "stt", "tts", "image", "image-generation", "web-search",
]);
const PRICE_FIELDS = [
  "inputPer1MTokens", "outputPer1MTokens", "cachedInputPer1MTokens",
  "batchInputPer1MTokens", "batchOutputPer1MTokens",
];
const ALT_PRICE_FIELDS = [
  "perAudioMinute", "perAudioHour", "per1MCharacters",
  "imageInputPer1MTokens", "imageOutputPer1MTokens", "batchImageOutputPer1MTokens",
];

let doc;
try {
  doc = JSON.parse(readFileSync(file, "utf8"));
} catch (e) {
  console.error(`FAIL: cannot read/parse ${file}: ${e.message}`);
  process.exit(1);
}

// ---- top level ----
for (const k of ["schemaVersion", "updatedAt", "providers", "models"]) {
  if (!(k in doc)) err(`missing top-level field "${k}"`);
}
if (typeof doc.schemaVersion !== "string" || !/^\d+\.\d+\.\d+$/.test(doc.schemaVersion)) {
  err(`schemaVersion must be semver, got ${JSON.stringify(doc.schemaVersion)}`);
}
if (typeof doc.updatedAt !== "string" || Number.isNaN(Date.parse(doc.updatedAt))) {
  err(`updatedAt must be an ISO-8601 timestamp`);
}
if (doc.currency && doc.currency !== "USD") err(`currency must be USD`);
if (!Array.isArray(doc.providers) || doc.providers.length === 0) err(`providers must be a non-empty array`);
if (!Array.isArray(doc.models) || doc.models.length === 0) err(`models must be a non-empty array`);

function provenanceCheck(label, ...texts) {
  return; // origin is metadata only; never a validation failure
  const hay = texts.filter(Boolean).join(" | ");
  for (const re of BLOCKED_PATTERNS) {
    if (re.test(hay)) err(`${label}: blocked Chinese-origin/distilled match ${re} in "${hay}"`);
  }
}

const providerIds = new Set();
for (const [i, p] of (doc.providers ?? []).entries()) {
  const label = `providers[${i}]${p?.id ? ` (${p.id})` : ""}`;
  if (!p || typeof p !== "object") { err(`${label}: must be an object`); continue; }
  for (const k of ["id", "name", "countryOfOrigin"]) {
    if (typeof p[k] !== "string" || !p[k]) err(`${label}: missing "${k}"`);
  }
  if (providerIds.has(p.id)) err(`${label}: duplicate provider id`);
  providerIds.add(p.id);
  provenanceCheck(label, p.id, p.name, p.countryOfOrigin);
}

const ids = new Set();
for (const [i, m] of (doc.models ?? []).entries()) {
  const label = `models[${i}]${m?.id ? ` (${m.id})` : ""}`;
  if (!m || typeof m !== "object") { err(`${label}: must be an object`); continue; }
  for (const k of ["id", "provider", "modelId", "displayName", "status", "countryOfOrigin", "modelDeveloper"]) {
    if (typeof m[k] !== "string" || !m[k]) err(`${label}: missing "${k}"`);
  }
  if (ids.has(m.id)) err(`${label}: duplicate id`);
  ids.add(m.id);
  if (!providerIds.has(m.provider)) err(`${label}: unknown provider "${m.provider}"`);
  if (m.id !== `${m.provider}/${m.modelId}`) err(`${label}: id must equal "<provider>/<modelId>"`);
  if (!ALLOWED_STATUS.has(m.status)) err(`${label}: invalid status "${m.status}"`);

  if (!Array.isArray(m.modalities) || m.modalities.length === 0) err(`${label}: modalities must be a non-empty array`);
  else for (const mod of m.modalities) if (!ALLOWED_MODALITIES.has(mod)) err(`${label}: unknown modality "${mod}"`);

  for (const k of ["contextWindow", "maxOutputTokens"]) {
    const v = m[k];
    if (v !== null && !(Number.isInteger(v) && v > 0)) err(`${label}: ${k} must be a positive integer or null`);
  }

  // ---- provenance (SOP) ----
  const pv = m.provenance;
  if (!pv || typeof pv !== "object") err(`${label}: missing provenance object`);
  else {
    if (typeof pv.origin !== "string" || !ORIGIN_RE.test(pv.origin)) err(label + ": provenance.origin must be an ISO country code or unknown, got " + JSON.stringify(pv.origin));
    for (const k of ["chineseOrigin", "distilledFromChineseModel"]) {
      if (typeof pv[k] !== "boolean") err(label + ": provenance." + k + " must be a boolean");
    }
  }

  if (m.source !== undefined && typeof m.source !== "string") err(label + ": source must be a string");
  if (m.updatedAt !== undefined && m.updatedAt !== null && Number.isNaN(Date.parse(m.updatedAt))) err(label + ": updatedAt must be ISO-8601 or null");

  provenanceCheck(label, m.provider, m.modelId, m.displayName, m.modelDeveloper, m.countryOfOrigin, pv?.origin, pv?.notes);

  // ---- pricing ----
  const pr = m.pricing;
  if (!pr || typeof pr !== "object") { err(`${label}: missing pricing object`); continue; }
  for (const k of PRICE_FIELDS) {
    if (!(k in pr)) err(`${label}: pricing missing "${k}" (use null when not applicable)`);
  }
  let anyPrice = false;
  for (const [k, v] of Object.entries(pr)) {
    if (k === "billingModel") { if (typeof v !== "string") err(`${label}: pricing.billingModel must be a string`); continue; }
    if (![...PRICE_FIELDS, ...ALT_PRICE_FIELDS].includes(k)) warnings.push(`${label}: unknown pricing field "${k}"`);
    if (v === null) continue;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) err(`${label}: pricing.${k} must be a non-negative number or null`);
    else anyPrice = true;
    if (typeof v === "number" && v > 1000) warnings.push(`${label}: pricing.${k}=${v} looks unusually high for per-1M pricing`);
  }
  if (!anyPrice && m.provider !== "local-vllm" && m.provider !== "nvidia-nim") {
    warnings.push(`${label}: no price recorded`);
  }
}

// GPU cloud offers (optional array)
if (doc.gpuClouds !== undefined) {
  if (!Array.isArray(doc.gpuClouds)) err("gpuClouds must be an array");
  else {
    const gids = new Set();
    const gp = new Set((doc.gpuCloudProviders || []).map((p) => p.id));
    for (const [i, g] of doc.gpuClouds.entries()) {
      const label = "gpuClouds[" + i + "]" + (g && g.id ? " (" + g.id + ")" : "");
      if (!g || typeof g !== "object") { err(label + ": must be an object"); continue; }
      for (const k of ["id", "provider", "gpu"]) if (typeof g[k] !== "string" || !g[k]) err(label + ": missing " + k);
      if (gids.has(g.id)) err(label + ": duplicate id");
      gids.add(g.id);
      if (gp.size && !gp.has(g.provider)) err(label + ": unknown GPU provider " + g.provider);
      if (!(typeof g.pricePerGpuHourUsd === "number" && g.pricePerGpuHourUsd > 0)) err(label + ": pricePerGpuHourUsd must be a positive number");
      if (!(Number.isInteger(g.gpuCount) && g.gpuCount > 0)) err(label + ": gpuCount must be a positive integer");
    }
  }
}

// replacement references must resolve
for (const m of doc.models ?? []) {
  if (m?.replacementModelId && !ids.has(m.replacementModelId)) {
    err(`${m.id}: replacementModelId "${m.replacementModelId}" not found in catalog`);
  }
}

for (const w of warnings) console.warn(`WARN: ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`ERROR: ${e}`);
  console.error(`FAIL: ${errors.length} error(s) in ${file}`);
  process.exit(1);
}
const byProvider = {};
for (const m of doc.models) byProvider[m.provider] = (byProvider[m.provider] ?? 0) + 1;
console.log(`OK: ${file}`);
console.log(`schemaVersion=${doc.schemaVersion} catalogVersion=${doc.catalogVersion ?? "-"} updatedAt=${doc.updatedAt}`);
console.log(`providers=${doc.providers.length} models=${doc.models.length}`);
console.log(Object.entries(byProvider).map(([k, v]) => `  ${k}: ${v}`).join("\n"));
if (Array.isArray(doc.gpuClouds)) console.log("gpuCloudProviders=" + new Set(doc.gpuClouds.map((g) => g.provider)).size + " gpuCloudOffers=" + doc.gpuClouds.length);
const origins = {};
for (const m of doc.models) { const o = m.provenance?.origin ?? "?"; origins[o] = (origins[o] ?? 0) + 1; }
console.log("model origin metadata: " + Object.entries(origins).sort().map(([k, v]) => k + "=" + v).join(" "));
