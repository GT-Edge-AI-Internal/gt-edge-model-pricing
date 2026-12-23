#!/usr/bin/env node
// GT Edge Model Pricing - daily catalog updater.
// Pure Node.js 20+ (uses global fetch), no npm install required.
//
// Sources (all public, no API keys):
//   - LiteLLM model_prices_and_context_window.json (GitHub raw)  -> first-party & cloud provider prices
//   - OpenRouter public /api/v1/models JSON                        -> OpenRouter router prices + metadata
//   - GPU cloud provider pricing pages (Lambda, RunPod, CoreWeave, Crusoe, Nebius, DigitalOcean, Modal)
//
// Fallback: if an upstream feed is unreachable, the previously published records from that
// feed are kept (pricing.json), then the curated baseline (data/baseline-pricing.json).
//
// Usage: node scripts/update-pricing.mjs [--offline]
// Environment overrides (for testing): LITELLM_URL, OPENROUTER_URL

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_JSON = resolve(ROOT, "pricing.json");
const OUT_CSV = resolve(ROOT, "pricing.csv");
const OUT_GPU_CSV = resolve(ROOT, "gpu-cloud-pricing.csv");
const BASELINE = resolve(ROOT, "data", "baseline-pricing.json");
const README = resolve(ROOT, "README.md");
const OFFLINE = process.argv.includes("--offline");

const LITELLM_URL = process.env.LITELLM_URL ||
  "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const OPENROUTER_URL = process.env.OPENROUTER_URL || "https://openrouter.ai/api/v1/models";
const UA = "gt-edge-model-pricing-updater (+https://github.com/GT-Edge-AI-Internal/gt-edge-model-pricing)";

const SCHEMA_VERSION = "1.1.0";

// ---------------------------------------------------------------------------
// Provider metadata (inference). country = ISO 3166-1 alpha-2 of the provider HQ.
// ---------------------------------------------------------------------------
const PROVIDERS = {
  "alibaba-qwen": { name: "Alibaba Cloud (Qwen / DashScope)", country: "CN", homeUrl: "https://www.alibabacloud.com/en/product/modelstudio", productsUrl: "https://www.alibabacloud.com/en/product/modelstudio", pricingUrl: "https://www.alibabacloud.com/help/en/model-studio/models", defaultEndpoint: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1" },
  "anthropic": { name: "Anthropic", country: "US", homeUrl: "https://www.anthropic.com", productsUrl: "https://www.anthropic.com/claude", pricingUrl: "https://platform.claude.com/docs/en/about-claude/pricing", defaultEndpoint: "https://api.anthropic.com/v1" },
  "aws-bedrock": { name: "Amazon Bedrock", country: "US", homeUrl: "https://aws.amazon.com/bedrock/", productsUrl: "https://aws.amazon.com/bedrock/models/", pricingUrl: "https://aws.amazon.com/bedrock/pricing/", defaultEndpoint: "https://bedrock-runtime.us-east-1.amazonaws.com" },
  "azure-openai": { name: "Azure OpenAI", country: "US", homeUrl: "https://azure.microsoft.com/en-us/products/ai-services/openai-service", productsUrl: "https://ai.azure.com/catalog", pricingUrl: "https://azure.microsoft.com/en-us/pricing/details/cognitive-services/openai-service/", defaultEndpoint: "https://{resource}.openai.azure.com" },
  "cerebras": { name: "Cerebras", country: "US", homeUrl: "https://www.cerebras.ai", productsUrl: "https://www.cerebras.ai/inference", pricingUrl: "https://www.cerebras.ai/pricing", defaultEndpoint: "https://api.cerebras.ai/v1" },
  "cohere": { name: "Cohere", country: "CA", homeUrl: "https://cohere.com", productsUrl: "https://cohere.com/models", pricingUrl: "https://cohere.com/pricing", defaultEndpoint: "https://api.cohere.com/v2" },
  "deepinfra": { name: "DeepInfra", country: "US", homeUrl: "https://deepinfra.com", productsUrl: "https://deepinfra.com/models", pricingUrl: "https://deepinfra.com/pricing", defaultEndpoint: "https://api.deepinfra.com/v1/openai" },
  "deepseek": { name: "DeepSeek", country: "CN", homeUrl: "https://www.deepseek.com", productsUrl: "https://api-docs.deepseek.com", pricingUrl: "https://api-docs.deepseek.com/quick_start/pricing", defaultEndpoint: "https://api.deepseek.com" },
  "fireworks": { name: "Fireworks AI", country: "US", homeUrl: "https://fireworks.ai", productsUrl: "https://fireworks.ai/models", pricingUrl: "https://fireworks.ai/pricing", defaultEndpoint: "https://api.fireworks.ai/inference/v1" },
  "google-gemini": { name: "Google Gemini API", country: "US", homeUrl: "https://ai.google.dev", productsUrl: "https://ai.google.dev/gemini-api/docs/models", pricingUrl: "https://ai.google.dev/gemini-api/docs/pricing", defaultEndpoint: "https://generativelanguage.googleapis.com/v1beta" },
  "google-vertex": { name: "Google Vertex AI", country: "US", homeUrl: "https://cloud.google.com/vertex-ai", productsUrl: "https://cloud.google.com/vertex-ai/generative-ai/docs/learn/models", pricingUrl: "https://cloud.google.com/vertex-ai/generative-ai/pricing", defaultEndpoint: "https://{region}-aiplatform.googleapis.com" },
  "groq": { name: "Groq", country: "US", homeUrl: "https://groq.com", productsUrl: "https://groq.com/products", pricingUrl: "https://groq.com/pricing", defaultEndpoint: "https://api.groq.com/openai/v1" },
  "local-vllm": { name: "Local / vLLM", country: "US", homeUrl: null, productsUrl: null, pricingUrl: null, defaultEndpoint: "http://{host}:8000/v1" },
  "mistral": { name: "Mistral AI", country: "FR", homeUrl: "https://mistral.ai", productsUrl: "https://mistral.ai/products", pricingUrl: "https://mistral.ai/pricing/api", defaultEndpoint: "https://api.mistral.ai/v1" },
  "moonshot": { name: "Moonshot AI (Kimi)", country: "CN", homeUrl: "https://www.moonshot.ai", productsUrl: "https://platform.moonshot.ai", pricingUrl: "https://platform.moonshot.ai/docs/pricing/chat", defaultEndpoint: "https://api.moonshot.ai/v1" },
  "nvidia-nim": { name: "NVIDIA NIM", country: "US", homeUrl: "https://www.nvidia.com/en-us/ai/", productsUrl: "https://build.nvidia.com/models", pricingUrl: "https://build.nvidia.com", defaultEndpoint: "https://integrate.api.nvidia.com/v1" },
  "openai": { name: "OpenAI", country: "US", homeUrl: "https://openai.com", productsUrl: "https://platform.openai.com/docs/models", pricingUrl: "https://platform.openai.com/docs/pricing", defaultEndpoint: "https://api.openai.com/v1" },
  "openrouter": { name: "OpenRouter", country: "US", homeUrl: "https://openrouter.ai", productsUrl: "https://openrouter.ai/models", pricingUrl: "https://openrouter.ai/models", defaultEndpoint: "https://openrouter.ai/api/v1" },
  "perplexity": { name: "Perplexity", country: "US", homeUrl: "https://www.perplexity.ai", productsUrl: "https://docs.perplexity.ai", pricingUrl: "https://docs.perplexity.ai/getting-started/pricing", defaultEndpoint: "https://api.perplexity.ai" },
  "together": { name: "Together AI", country: "US", homeUrl: "https://www.together.ai", productsUrl: "https://www.together.ai/models", pricingUrl: "https://www.together.ai/pricing", defaultEndpoint: "https://api.together.xyz/v1" },
  "xai": { name: "xAI", country: "US", homeUrl: "https://x.ai", productsUrl: "https://x.ai/api", pricingUrl: "https://docs.x.ai/docs/models", defaultEndpoint: "https://api.x.ai/v1" },
  "zai": { name: "Z.ai (Zhipu AI)", country: "CN", homeUrl: "https://z.ai", productsUrl: "https://docs.z.ai", pricingUrl: "https://docs.z.ai/guides/overview/pricing", defaultEndpoint: "https://api.z.ai/api/paas/v4" },
};

// LiteLLM provider key -> our provider id. Prefixes stripped from LiteLLM keys.
const LITELLM_PROVIDERS = [
  { lp: ["openai"], id: "openai", strip: [] },
  { lp: ["anthropic"], id: "anthropic", strip: [] },
  { lp: ["gemini"], id: "google-gemini", strip: ["gemini/"] },
  { lp: ["vertex_ai", "vertex_ai-language-models", "vertex_ai-anthropic_models", "vertex_ai-llama_models", "vertex_ai-mistral_models", "vertex_ai-deepseek_models", "vertex_ai-qwen_models", "vertex_ai-embedding-models", "vertex_ai-ai21_models", "vertex_ai-minimax_models", "vertex_ai-openai_models", "vertex_ai-zai_models", "vertex_ai-text-models"], id: "google-vertex", strip: ["vertex_ai/"] },
  { lp: ["xai"], id: "xai", strip: ["xai/"] },
  { lp: ["groq"], id: "groq", strip: ["groq/"] },
  { lp: ["mistral"], id: "mistral", strip: ["mistral/"] },
  { lp: ["deepseek"], id: "deepseek", strip: ["deepseek/"] },
  { lp: ["cohere_chat", "cohere"], id: "cohere", strip: ["cohere_chat/", "cohere/"] },
  { lp: ["together_ai"], id: "together", strip: ["together_ai/"] },
  { lp: ["fireworks_ai", "fireworks_ai-embedding-models"], id: "fireworks", strip: ["fireworks_ai/accounts/fireworks/models/", "fireworks_ai/"] },
  { lp: ["perplexity"], id: "perplexity", strip: ["perplexity/"] },
  { lp: ["cerebras"], id: "cerebras", strip: ["cerebras/"] },
  { lp: ["bedrock", "bedrock_converse"], id: "aws-bedrock", strip: ["bedrock/", "bedrock_converse/"] },
  { lp: ["azure", "azure_ai"], id: "azure-openai", strip: ["azure/", "azure_ai/"] },
  { lp: ["deepinfra"], id: "deepinfra", strip: ["deepinfra/"] },
  { lp: ["dashscope", "qwen_ai_platform", "qwencloud"], id: "alibaba-qwen", strip: ["dashscope/", "qwen_ai_platform/", "qwencloud/"] },
  { lp: ["moonshot"], id: "moonshot", strip: ["moonshot/"] },
  { lp: ["zai"], id: "zai", strip: ["zai/"] },
  { lp: ["nvidia_nim"], id: "nvidia-nim", strip: ["nvidia_nim/"] },
];

// GPU cloud providers.
const GPU_PROVIDERS = {
  "coreweave": { name: "CoreWeave", country: "US", homeUrl: "https://www.coreweave.com", productsUrl: "https://www.coreweave.com/products", pricingUrl: "https://www.coreweave.com/pricing" },
  "crusoe": { name: "Crusoe Cloud", country: "US", homeUrl: "https://www.crusoe.ai", productsUrl: "https://www.crusoe.ai/cloud", pricingUrl: "https://crusoe.ai/cloud/pricing" },
  "digitalocean": { name: "DigitalOcean GPU Droplets", country: "US", homeUrl: "https://www.digitalocean.com", productsUrl: "https://www.digitalocean.com/products/gpu-droplets", pricingUrl: "https://www.digitalocean.com/pricing/gpu-droplets" },
  "lambda": { name: "Lambda", country: "US", homeUrl: "https://lambda.ai", productsUrl: "https://lambda.ai/instances", pricingUrl: "https://lambda.ai/pricing" },
  "modal": { name: "Modal", country: "US", homeUrl: "https://modal.com", productsUrl: "https://modal.com/products", pricingUrl: "https://modal.com/pricing" },
  "nebius": { name: "Nebius AI Cloud", country: "NL", homeUrl: "https://nebius.com", productsUrl: "https://nebius.com/ai-cloud", pricingUrl: "https://nebius.com/prices" },
  "runpod": { name: "RunPod", country: "US", homeUrl: "https://www.runpod.io", productsUrl: "https://www.runpod.io/product/cloud-gpus", pricingUrl: "https://www.runpod.io/pricing" },
};

// ---------------------------------------------------------------------------
// Model developer / origin inference (metadata only; never used to exclude).
// ---------------------------------------------------------------------------
const ORIGIN_RULES = [
  [/(^|[\/._-])(qwen|qwq|tongyi)/i, "Alibaba (Qwen)", "CN"],
  [/deepseek/i, "DeepSeek", "CN"],
  [/(^|[\/._-])(glm|chatglm)|z-ai|zhipu/i, "Zhipu AI (Z.ai)", "CN"],
  [/kimi|moonshot/i, "Moonshot AI", "CN"],
  [/minimax/i, "MiniMax", "CN"],
  [/baichuan/i, "Baichuan", "CN"],
  [/(^|[\/._-])yi-/i, "01.AI", "CN"],
  [/hunyuan|tencent/i, "Tencent", "CN"],
  [/ernie|baidu/i, "Baidu", "CN"],
  [/doubao|bytedance|seedream|seed-/i, "ByteDance", "CN"],
  [/(^|[\/._-])step-|stepfun/i, "StepFun", "CN"],
  [/internlm|internvl/i, "Shanghai AI Lab", "CN"],
  [/xiaomi|mimo/i, "Xiaomi", "CN"],
  [/inclusionai|ling-|bailing/i, "Ant Group", "CN"],
  [/claude|anthropic/i, "Anthropic", "US"],
  [/gpt|openai|(^|[\/._-])o[134](-|$|\.)|davinci|whisper|dall-e|sora|codex|text-embedding|tts-|babbage/i, "OpenAI", "US"],
  [/gemini|gemma|palm|bison|imagen|veo|chirp|learnlm|google/i, "Google", "US"],
  [/grok|x-ai|xai/i, "xAI", "US"],
  [/llama|(^|[\/._-])meta/i, "Meta", "US"],
  [/nova|titan|amazon|palmyra/i, "Amazon", "US"],
  [/phi-|phi4|microsoft|mai-/i, "Microsoft", "US"],
  [/nemotron|nvidia|nv-|neva/i, "NVIDIA", "US"],
  [/granite|ibm/i, "IBM", "US"],
  [/command|cohere|aya|north-|embed-english|embed-multilingual|rerank/i, "Cohere", "CA"],
  [/mistral|mixtral|codestral|ministral|pixtral|devstral|magistral|voxtral|magistral/i, "Mistral AI", "FR"],
  [/jamba|ai21|jurassic/i, "AI21 Labs", "IL"],
  [/sonar|pplx|perplexity|r1-1776/i, "Perplexity", "US"],
  [/nomic/i, "Nomic AI", "US"],
  [/smollm|huggingfacetb/i, "Hugging Face", "FR"],
  [/dbrx|databricks/i, "Databricks", "US"],
  [/olmo|allenai/i, "Allen AI", "US"],
  [/snowflake|arctic/i, "Snowflake", "US"],
  [/stable|sd3|sdxl|stability/i, "Stability AI", "GB"],
  [/flux|black-forest/i, "Black Forest Labs", "DE"],
  [/voyage/i, "Voyage AI", "US"],
  [/jina/i, "Jina AI", "DE"],
  [/reka/i, "Reka AI", "US"],
  [/liquid|lfm/i, "Liquid AI", "US"],
  [/writer|palmyra/i, "Writer", "US"],
  [/solar|upstage/i, "Upstage", "KR"],
  [/sakana/i, "Sakana AI", "JP"],
  [/hyperclova|naver/i, "Naver", "KR"],
  [/lg-|exaone/i, "LG AI", "KR"],
];
const CHINESE_FAMILY = /(^|[\/._-])(qwen|qwq|tongyi)|deepseek|(^|[\/._-])(glm|chatglm)|zhipu|kimi|moonshot|minimax|baichuan|(^|[\/._-])yi-|hunyuan|ernie|doubao|bytedance|(^|[\/._-])step-|internlm|\bbaai|\bbge-/i;
const DISTILLED_FROM_CHINESE = /deepseek[-_ ]?r1[-_ ]?distill|r1[-_ ]distill|distill[-_ ]?(qwen|deepseek)/i;

function developerOf(modelId, providerId) {
  const s = String(modelId);
  for (const [re, dev, country] of ORIGIN_RULES) if (re.test(s)) return { developer: dev, country };
  const p = PROVIDERS[providerId];
  return { developer: p ? p.name : providerId, country: null };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const now = new Date();
const NOW_ISO = now.toISOString().replace(/\.\d{3}Z$/, "Z");
const TODAY = NOW_ISO.slice(0, 10);

function perMillion(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null; // negative = "variable/unknown" on OpenRouter
  return Math.round(n * 1e6 * 1e6) / 1e6;
}
function posInt(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}
function round(n, d = 4) { const f = 10 ** d; return Math.round(n * f) / f; }

async function fetchText(url, { timeoutMs = 45000, accept = "*/*" } = {}) {
  if (OFFLINE) throw new Error("offline mode");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: accept }, signal: ctrl.signal, redirect: "follow" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}
async function fetchJson(url) { return JSON.parse(await fetchText(url, { accept: "application/json" })); }

function readJson(p) { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } }

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " | ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&trade;|™/g, "")
    .replace(/\s+/g, " ")
    .replace(/(\s*\|\s*)+/g, " | ");
}

function modalitiesFrom(entry, mode, arch) {
  const out = new Set();
  const ins = (arch && arch.input_modalities) || entry.supported_modalities || [];
  const outs = (arch && arch.output_modalities) || entry.supported_output_modalities || [];
  const m = mode || "";
  if (m === "embedding") return ["embedding"];
  if (m === "rerank") return ["reranker"];
  if (m === "audio_transcription") return ["audio", "stt"];
  if (m === "audio_speech") return ["audio", "tts"];
  if (m === "image_generation") return ["image", "image-generation"];
  if (m === "moderation") return ["text"];
  for (const x of ins) {
    if (x === "text") out.add("text");
    else if (x === "image") out.add("vision");
    else if (x === "audio") out.add("audio");
  }
  if (outs.includes("image")) out.add("image-generation");
  if (outs.includes("audio")) out.add("audio");
  if (["chat", "responses", "completion", "realtime"].includes(m) || !m) out.add("chat");
  if (entry.supports_reasoning) out.add("reasoning");
  if (out.size === 0) out.add("text");
  return [...out];
}

const ALLOWED_MODALITIES = new Set(["text", "chat", "vision", "reasoning", "code", "embedding", "reranker", "audio", "stt", "tts", "image", "image-generation", "web-search"]);

function statusFrom(modelId, deprecationDate) {
  if (deprecationDate && /^\d{4}-\d{2}-\d{2}$/.test(deprecationDate) && deprecationDate <= TODAY) return "deprecated";
  if (/preview/i.test(modelId)) return "preview";
  return "active";
}

function provenanceFor(modelId, devInfo) {
  const s = String(modelId);
  const chinese = CHINESE_FAMILY.test(s) || devInfo.country === "CN";
  const distilled = DISTILLED_FROM_CHINESE.test(s);
  return {
    origin: devInfo.country || "unknown",
    chineseOrigin: chinese,
    distilledFromChineseModel: distilled,
    notes: null,
  };
}

function makeModel({ providerId, modelId, displayName, status, modalities, contextWindow, maxOutputTokens, pricing, source, sourceUrl, extra }) {
  const dev = developerOf(modelId, providerId);
  const prov = PROVIDERS[providerId];
  const m = {
    id: providerId + "/" + modelId,
    provider: providerId,
    modelId,
    displayName: displayName || modelId,
    status: status || "active",
    modalities: (modalities || ["text", "chat"]).filter((x) => ALLOWED_MODALITIES.has(x)),
    contextWindow: contextWindow ?? null,
    maxOutputTokens: maxOutputTokens ?? null,
    countryOfOrigin: dev.country || (prov ? prov.country : "unknown"),
    modelDeveloper: dev.developer,
    provenance: provenanceFor(modelId, dev),
    pricing: {
      inputPer1MTokens: pricing.inputPer1MTokens ?? null,
      outputPer1MTokens: pricing.outputPer1MTokens ?? null,
      cachedInputPer1MTokens: pricing.cachedInputPer1MTokens ?? null,
      batchInputPer1MTokens: pricing.batchInputPer1MTokens ?? null,
      batchOutputPer1MTokens: pricing.batchOutputPer1MTokens ?? null,
    },
    // Flat aliases used by GT Edge Server repo sync (inputPer1m / outputPer1m / cachedPer1m).
    inputPer1m: pricing.inputPer1MTokens ?? null,
    outputPer1m: pricing.outputPer1MTokens ?? null,
    cachedPer1m: pricing.cachedInputPer1MTokens ?? null,
    pricingUrl: prov ? prov.pricingUrl : null,
    source,
    sourceUrl: sourceUrl || null,
    updatedAt: NOW_ISO,
    ...(extra || {}),
  };
  if (m.modalities.length === 0) m.modalities = ["text"];
  for (const k of ["perAudioMinute", "perAudioHour", "per1MCharacters", "imageInputPer1MTokens", "imageOutputPer1MTokens", "billingModel"]) {
    if (pricing[k] !== undefined) m.pricing[k] = pricing[k];
  }
  return m;
}

// ---------------------------------------------------------------------------
// LiteLLM
// ---------------------------------------------------------------------------
const SKIP_MODES = new Set(["image_generation", "video_generation", "image_edit", "guardrail", "vector_store", "ocr", "extraction", "decisions"]);

function fromLiteLLM(data) {
  const out = new Map(); // id -> model
  for (const cfg of LITELLM_PROVIDERS) {
    for (const [key, e] of Object.entries(data)) {
      if (!e || typeof e !== "object" || !cfg.lp.includes(e.litellm_provider)) continue;
      if (key === "sample_spec") continue;
      let modelId = key;
      for (const p of cfg.strip) if (modelId.startsWith(p)) { modelId = modelId.slice(p.length); break; }
      if (!modelId) continue;
      // Skip regional duplicates (us./eu./apac. cross-region profiles, azure/eu/..., ft: fine-tunes, pseudo tier keys)
      if (/^(us|eu|apac|us-gov|global|jp|au|ca)\./i.test(modelId)) continue;
      if (/^(us|eu|apac)\//i.test(modelId)) continue;
      if (/^ft:/i.test(modelId) || /^(fireworks-ai|together-ai)-/.test(key) || /^(container|\*|.*\*)/.test(modelId)) continue;
      if (/^(1024-x-1024|512-x-512|\d+x\d+)\//.test(modelId)) continue;
      // Bedrock region-scoped duplicates ("eu-west-1/anthropic...", "us-gov-west-1/...") repeat the base model price per region
      if (cfg.id === "aws-bedrock" && /^[a-z]{2}(-gov)?-[a-z]+-\d+\//.test(modelId)) continue;
      const mode = e.mode || "chat";
      if (SKIP_MODES.has(mode)) continue;
      let input = perMillion(e.input_cost_per_token);
      let output = perMillion(e.output_cost_per_token);
      const cached = perMillion(e.cache_read_input_token_cost ?? e.input_cost_per_token_cache_hit);
      const pricing = {
        inputPer1MTokens: input,
        outputPer1MTokens: output,
        cachedInputPer1MTokens: cached,
        batchInputPer1MTokens: perMillion(e.input_cost_per_token_batches),
        batchOutputPer1MTokens: perMillion(e.output_cost_per_token_batches),
      };
      if (input === null && output === null) {
        if (e.input_cost_per_second !== undefined && mode.startsWith("audio")) {
          pricing.perAudioMinute = round(Number(e.input_cost_per_second) * 60, 6);
        } else if (e.input_cost_per_audio_token !== undefined) {
          // audio-token billed realtime models: keep text token price unavailable
          continue;
        } else if (e.input_cost_per_character !== undefined) {
          pricing.per1MCharacters = perMillion(e.input_cost_per_character);
        } else if (mode === "audio_transcription" && e.input_cost_per_second === undefined) {
          continue;
        } else {
          continue; // no usable price
        }
      }
      const srcUrl = typeof e.source === "string" && /^https?:/.test(e.source) ? e.source : (PROVIDERS[cfg.id]?.pricingUrl || null);
      const m = makeModel({
        providerId: cfg.id,
        modelId,
        displayName: modelId,
        status: statusFrom(modelId, e.deprecation_date),
        modalities: modalitiesFrom(e, mode),
        contextWindow: posInt(e.max_input_tokens) || posInt(e.max_tokens),
        maxOutputTokens: posInt(e.max_output_tokens),
        pricing,
        source: "litellm",
        sourceUrl: srcUrl,
        extra: e.deprecation_date ? { deprecationDate: e.deprecation_date } : undefined,
      });
      // Prefer plain entries over duplicates; keep first seen (bedrock before bedrock_converse only if priced)
      if (!out.has(m.id) || (out.get(m.id).pricing.inputPer1MTokens === null && m.pricing.inputPer1MTokens !== null)) out.set(m.id, m);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// OpenRouter
// ---------------------------------------------------------------------------
function fromOpenRouter(data) {
  const out = new Map();
  for (const e of data.data || []) {
    const modelId = e.id;
    if (!modelId || modelId.startsWith("~")) continue; // "~" = OpenRouter meta/alias routers
    const p = e.pricing || {};
    const input = perMillion(p.prompt);
    const output = perMillion(p.completion);
    if ((input === null || input === 0) && (output === null || output === 0) && perMillion(p.request) === null) {
      if (input === null && output === null) continue;
    }
    const arch = e.architecture || {};
    const outs = arch.output_modalities || [];
    if (outs.length && !outs.includes("text")) continue; // skip image/audio-only generators
    const pricing = {
      inputPer1MTokens: input,
      outputPer1MTokens: output,
      cachedInputPer1MTokens: perMillion(p.input_cache_read),
      batchInputPer1MTokens: null,
      batchOutputPer1MTokens: null,
    };
    const status = e.expiration_date && e.expiration_date <= TODAY ? "deprecated" : (/preview/i.test(modelId) ? "preview" : "active");
    const name = String(e.name || modelId).replace(/^[^:]{2,30}:\s*/, "");
    const m = makeModel({
      providerId: "openrouter",
      modelId,
      displayName: name + " (OpenRouter)",
      status,
      modalities: modalitiesFrom({}, "chat", arch),
      contextWindow: posInt(e.context_length) || posInt(e.top_provider && e.top_provider.context_length),
      maxOutputTokens: posInt(e.top_provider && e.top_provider.max_completion_tokens),
      pricing,
      source: "openrouter",
      sourceUrl: "https://openrouter.ai/" + (e.canonical_slug || modelId),
      extra: { openWeight: !!e.is_open_weight, huggingFaceId: e.hugging_face_id || null },
    });
    if (e.expiration_date) m.expirationDate = e.expiration_date;
    out.set(m.id, m);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Curated baseline (previous hand-verified catalog) as fallback / supplement
// ---------------------------------------------------------------------------
function normalizeBaselineRecord(b, sourceLabel) {
  const prov = PROVIDERS[b.provider];
  const pricing = { ...(b.pricing || {}) };
  const m = {
    ...b,
    pricing: {
      inputPer1MTokens: pricing.inputPer1MTokens ?? null,
      outputPer1MTokens: pricing.outputPer1MTokens ?? null,
      cachedInputPer1MTokens: pricing.cachedInputPer1MTokens ?? null,
      batchInputPer1MTokens: pricing.batchInputPer1MTokens ?? null,
      batchOutputPer1MTokens: pricing.batchOutputPer1MTokens ?? null,
      ...Object.fromEntries(Object.entries(pricing).filter(([k]) => !["inputPer1MTokens", "outputPer1MTokens", "cachedInputPer1MTokens", "batchInputPer1MTokens", "batchOutputPer1MTokens"].includes(k))),
    },
    inputPer1m: pricing.inputPer1MTokens ?? null,
    outputPer1m: pricing.outputPer1MTokens ?? null,
    cachedPer1m: pricing.cachedInputPer1MTokens ?? null,
    pricingUrl: b.pricingUrl ?? (prov ? prov.pricingUrl : null),
    source: sourceLabel,
    sourceUrl: b.sourceUrl ?? (b.source && /^https?:/.test(b.source) ? b.source : (prov ? prov.pricingUrl : null)),
    ...(b.source && !/^https?:/.test(b.source) ? { sourceNote: b.source } : {}),
    updatedAt: b.updatedAt || null,
  };
  return m;
}


function cellText(h) {
  return html_unescape(h.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}
function html_unescape(s) {
  return s.replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&trade;|™/g, "").replace(/&#x27;/g, "'");
}
function tableRows(html) {
  // returns array of rows, each an array of cell texts (tr/td/th)
  const rows = [];
  for (const tr of html.matchAll(/<tr[\s>][\s\S]*?<\/tr>/gi)) {
    const cells = [...tr[0].matchAll(/<t[dh][\s>][\s\S]*?<\/t[dh]>/gi)].map((c) => cellText(c[0]));
    if (cells.length) rows.push(cells);
  }
  return rows;
}
function priceNum(s) {
  const m = String(s || "").match(/\$\s*([\d.]+)/);
  return m ? Number(m[1]) : null;
}

// ---------------------------------------------------------------------------
// GPU cloud pricing pages
// ---------------------------------------------------------------------------
const GPU_NAME = "(NVIDIA |Nvidia |AMD Instinct |AMD )?([A-Za-z0-9][A-Za-z0-9 .\\-]*?)";

function gpuMemFromName(s) { const m = s.match(/(\d+)\s*GB/i); return m ? Number(m[1]) : null; }


function parseLambda(html) {
  const i = html.indexOf("Instances pricing");
  if (i < 0) return [];
  const sec = html.slice(i);
  const panels = sec.split(/<div role="tabpanel"/).slice(1);
  const labels = [...sec.matchAll(/<button role="tab"[^>]*>\s*(\d)x\s*<\/button>/g)].map((m) => Number(m[1]));
  const best = new Map(); // gpu -> row, prefer smallest gpuCount (1x single-GPU price)
  panels.forEach((panel, idx) => {
    const n = labels[idx] || 1;
    for (const tr of panel.matchAll(/<tr[^>]*data-plan="([^"]+)"[\s\S]*?<\/tr>/g)) {
      const cells = [...tr[0].matchAll(/<t[dh][\s>][\s\S]*?<\/t[dh]>/gi)].map((c) => cellText(c[0]));
      const price = priceNum(cells[cells.length - 1]);
      if (price === null) continue;
      const gpu = cellText(tr[1]);
      const mem = gpuMemFromName(cells[1] || "");
      const row = { gpu, gpuCount: n, memoryGb: mem, pricePerGpuHourUsd: price, pricePerInstanceHourUsd: round(price * n), pricingType: n > 1 ? `on-demand (${n}x instance, per-GPU price)` : "on-demand (1x instance)" };
      const cur = best.get(gpu);
      if (!cur || n < cur.gpuCount) best.set(gpu, row);
    }
  });
  return [...best.values()];
}

function parseRunpod(html) {
  const t = htmlToText(html);
  const start = t.indexOf("Per hour | Per second");
  if (start < 0) return [];
  let sec = t.slice(start);
  const end = sec.indexOf("Workers");
  if (end > 0) sec = sec.slice(0, end);
  const rows = [];
  const re = /\| ([A-Za-z0-9][A-Za-z0-9 .\-]*?) \| (\d+) ?GB (?:VRAM|HBM3e) \| [^|]+ \| \d+ \| vCPUs \| \$ \| ([\d.]+) \| \/hr \|/g;
  for (const m of sec.matchAll(re)) rows.push({ gpu: m[1].trim(), gpuCount: 1, memoryGb: Number(m[2]), pricePerGpuHourUsd: Number(m[3]), pricePerInstanceHourUsd: Number(m[3]), pricingType: "on-demand (pods)" });
  return rows;
}

function parseCoreweave(html) {
  const t = htmlToText(html);
  const rows = [];
  const re = /\| ((?:NVIDIA|AMD) [^|]+?) \| On-Demand Price: \| \$([\d.]+) \| \/ Hour \| Spot Price: \| (\$[\d.]+|Contact sales) \| \/ Hour \| Inference Single CPU Price: \| (\$[\d.]+|Contact sales) \| \/ Hour \| [^|]+ \| [^|]+ \| (\d+)\^?\d? \| GPU Count \| (\d+) \| VRAM/g;
  for (const m of t.matchAll(re)) {
    const n = Number(m[5]);
    const total = Number(m[2]);
    rows.push({
      gpu: m[1].trim(), gpuCount: n, memoryGb: Number(m[6]),
      pricePerGpuHourUsd: round(total / n), pricePerInstanceHourUsd: total,
      spotInstanceHourUsd: m[3].startsWith("$") ? Number(m[3].slice(1)) : null,
      pricingType: n > 1 ? `on-demand (${n}-GPU instance)` : "on-demand",
    });
  }
  return rows;
}

function parseCrusoe(html) {
  const s = html.indexOf("GPU instances pricing");
  const e = html.indexOf("CPU instances pricing");
  if (s < 0 || e < 0) return [];
  const sec = html.slice(s, e);
  const items = sec.split(/(?=<div[^>]*role="listitem")/).slice(1).map((it) => {
    const nm = it.match(/data-sort-name="([^"]+)"/);
    return { name: nm ? cellText(nm[1]) : null, text: cellText(it) };
  });
  const labels = items.filter((x) => x.name);
  const prices = items.filter((x) => !x.name && /Contact sales|\$/.test(x.text));
  if (!labels.length || labels.length !== prices.length) return [];
  const rows = [];
  labels.forEach((l, i) => {
    const p = priceNum(prices[i].text);
    if (p === null) return;
    const mem = l.text.match(/(\d+)\s*GB/i);
    const form = l.text.replace(l.name, "").replace(/\d+\s*GB/i, "").replace(/[|]/g, " ").trim();
    const gpu = (l.name + (form ? " " + form : "")).trim();
    rows.push({ gpu, gpuCount: 1, memoryGb: mem ? Number(mem[1]) : null, pricePerGpuHourUsd: p, pricePerInstanceHourUsd: p, pricingType: "on-demand" });
  });
  return rows;
}

function parseNebius(html) {
  const rows = [];
  const blocks = html.split(/pc-highlight-table-block__row/).slice(1);
  for (const b of blocks) {
    const cells = b.split(/pc-highlight-table-block__cell/).slice(1).map((c) => cellText(c.replace(/^[^>]*>/, "").split(/<\/div>\s*<\/div>/)[0] + " "));
    if (cells.length < 5) continue;
    const gpu = cells[0].trim();
    if (!/^NVIDIA/.test(gpu)) continue;
    const p = priceNum(cells[4]);
    if (p === null || /contact/i.test(cells[4])) continue;
    rows.push({ gpu, gpuCount: 1, memoryGb: gpuMemFromName(gpu), pricePerGpuHourUsd: p, pricePerInstanceHourUsd: p, pricingType: "on-demand" });
  }
  return rows;
}

function parseDigitalOcean(html) {
  const t = htmlToText(html);
  const s = t.indexOf("On-Demand Plans");
  if (s < 0) return [];
  const sec = t.slice(s);
  const rows = [];
  const re = /\| ((?:NVIDIA|AMD)[^|]+?) \| \$([\d.]+) \| \/GPU\/hour \| On-Demand Price \|[^|]*\|[^|]*\| GPU Memory \| (\d+) GB/g;
  for (const m of sec.matchAll(re)) rows.push({ gpu: m[1].trim(), gpuCount: 1, memoryGb: Number(m[3]), pricePerGpuHourUsd: Number(m[2]), pricePerInstanceHourUsd: Number(m[2]), pricingType: "on-demand" });
  return rows;
}

function parseModal(html) {
  const s = html.indexOf("GPU Tasks");
  if (s < 0) return [];
  let sec = html.slice(s);
  const e = sec.indexOf(">CPU<");
  if (e > 0) sec = sec.slice(0, e);
  const rows = [];
  for (const li of sec.matchAll(/<li[\s>][\s\S]*?<\/li>/gi)) {
    const name = li[0].match(/>(Nvidia[^<]+)</);
    const val = li[0].match(/sr-only">\s*([\d.]+)\s*</);
    if (!name || !val) continue;
    const gpu = cellText(name[1]).replace(/^Nvidia/, "NVIDIA");
    const perHour = round(Number(val[1]) * 3600);
    rows.push({ gpu, gpuCount: 1, memoryGb: gpuMemFromName(gpu), pricePerGpuHourUsd: perHour, pricePerInstanceHourUsd: perHour, pricingType: "per-second billing (per-hour equivalent)" });
  }
  return rows;
}

const GPU_PARSERS = { lambda: parseLambda, runpod: parseRunpod, coreweave: parseCoreweave, crusoe: parseCrusoe, nebius: parseNebius, digitalocean: parseDigitalOcean, modal: parseModal };

async function collectGpu(prevGpu, feedStatus) {
  const result = [];
  const providersOut = [];
  for (const [pid, meta] of Object.entries(GPU_PROVIDERS).sort((a, b) => a[1].name.localeCompare(b[1].name))) {
    let rows = [];
    let err = null;
    try {
      const html = await fetchText(meta.pricingUrl);
      rows = GPU_PARSERS[pid](html).filter((r) => Number.isFinite(r.pricePerGpuHourUsd) && r.pricePerGpuHourUsd > 0 && r.pricePerGpuHourUsd < 200);
    } catch (e) { err = e.message; }
    const prev = (prevGpu || []).filter((g) => g.provider === pid);
    let status;
    if (rows.length) {
      status = "live";
      for (const r of rows) {
        result.push({
          id: pid + "/" + r.gpu.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + (r.gpuCount > 1 ? "-x" + r.gpuCount : ""),
          provider: pid, providerName: meta.name, country: meta.country,
          ...r, currency: "USD",
          homeUrl: meta.homeUrl, productsUrl: meta.productsUrl, pricingUrl: meta.pricingUrl,
          source: "provider-pricing-page", sourceUrl: meta.pricingUrl, updatedAt: NOW_ISO,
        });
      }
    } else if (prev.length) {
      status = "fallback-previous";
      result.push(...prev);
    } else {
      status = "unavailable";
    }
    feedStatus.push({ id: "gpu:" + pid, url: meta.pricingUrl, ok: status === "live", status, records: rows.length || prev.length, error: err || (rows.length ? null : "no prices parsed") });
    providersOut.push({ id: pid, name: meta.name, country: meta.country, countryOfOrigin: meta.country, homeUrl: meta.homeUrl, productsUrl: meta.productsUrl, pricingUrl: meta.pricingUrl });
  }
  // de-duplicate ids: on collision keep the smaller instance (lower gpuCount)
  const seen = new Map();
  for (const r of result) {
    const cur = seen.get(r.id);
    if (!cur || r.gpuCount < cur.gpuCount) seen.set(r.id, r);
  }
  return { rows: [...seen.values()], providers: providersOut };
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------
function csvCell(v) {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(header, rows) { return [header.join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\n") + "\n"; }

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const previous = readJson(OUT_JSON);
  const baseline = readJson(BASELINE) || { models: [] };
  const feeds = [];

  let litellm = null, openrouter = null;
  try {
    const d = await fetchJson(LITELLM_URL);
    litellm = fromLiteLLM(d);
    if (litellm.size < 100) throw new Error("suspiciously few records: " + litellm.size);
    feeds.push({ id: "litellm", url: LITELLM_URL, ok: true, records: litellm.size });
  } catch (e) { litellm = null; feeds.push({ id: "litellm", url: LITELLM_URL, ok: false, error: e.message }); }
  try {
    const d = await fetchJson(OPENROUTER_URL);
    openrouter = fromOpenRouter(d);
    if (openrouter.size < 50) throw new Error("suspiciously few records: " + openrouter.size);
    feeds.push({ id: "openrouter", url: OPENROUTER_URL, ok: true, records: openrouter.size });
  } catch (e) { openrouter = null; feeds.push({ id: "openrouter", url: OPENROUTER_URL, ok: false, error: e.message }); }

  const prevModels = new Map(((previous && previous.models) || []).map((m) => [m.id, m]));
  const baseModels = new Map((baseline.models || []).map((m) => [m.id, m]));
  const models = new Map();

  // 1. live LiteLLM
  if (litellm) for (const [id, m] of litellm) models.set(id, m);
  else for (const [id, m] of prevModels) if (m.source === "litellm") models.set(id, m);
  // 2. live OpenRouter
  if (openrouter) for (const [id, m] of openrouter) models.set(id, m);
  else for (const [id, m] of prevModels) if (m.source === "openrouter") models.set(id, m);

  // 3. curated baseline supplements: keep curated records that live feeds do not cover
  //    (retired/deprecated lifecycle entries, per-minute audio pricing, local/vLLM $0 models).
  for (const [id, b] of baseModels) {
    if (models.has(id)) {
      const live = models.get(id);
      // keep curated lifecycle status (deprecated/retired/enterprise) and curated notes
      const merged = { ...live };
      if (["deprecated", "retired", "enterprise"].includes(b.status)) merged.status = b.status;
      if (b.replacementModelId) merged.replacementModelId = b.replacementModelId;
      if (b.notes) merged.notes = b.notes;
      if (b.displayName) merged.displayName = b.displayName;
      // curated non-token prices (per audio minute etc.)
      for (const k of ["perAudioMinute", "perAudioHour", "per1MCharacters", "billingModel"]) if (b.pricing && b.pricing[k] !== undefined && merged.pricing[k] === undefined) merged.pricing[k] = b.pricing[k];
      models.set(id, merged);
      continue;
    }
    if (b.provider === "openrouter" && openrouter) continue;
    const rec = normalizeBaselineRecord(b, "curated-baseline");
    if (!rec.updatedAt) rec.updatedAt = (baseline.updatedAt || NOW_ISO);
    models.set(id, rec);
  }
  // 4. anything previously published that is no longer produced (e.g. removed upstream) is kept as last-known
  for (const [id, m] of prevModels) {
    if (!models.has(id) && !(m.provider === "aws-bedrock" && /^[a-z]{2}(-gov)?-[a-z]+-\d+\//.test(m.modelId))) models.set(id, { ...m, stale: true });
  }
  // local-vllm always from baseline
  for (const [id, b] of baseModels) if (b.provider === "local-vllm" && !models.has(id)) models.set(id, normalizeBaselineRecord(b, "curated-baseline"));

  // Normalize any record missing aliases
  for (const [id, m] of models) {
    if (m.inputPer1m === undefined) models.set(id, normalizeBaselineRecord(m, m.source || "previous"));
  }

  // GPU clouds
  const gpu = await collectGpu(previous && previous.gpuClouds, feeds);

  // Providers present in the data, alphabetical by display name
  const usedProviders = new Set([...models.values()].map((m) => m.provider));
  const providers = [...usedProviders].filter((id) => PROVIDERS[id]).map((id) => ({
    id, name: PROVIDERS[id].name, country: PROVIDERS[id].country, countryOfOrigin: PROVIDERS[id].country,
    homeUrl: PROVIDERS[id].homeUrl, productsUrl: PROVIDERS[id].productsUrl, pricingUrl: PROVIDERS[id].pricingUrl,
    defaultEndpoint: PROVIDERS[id].defaultEndpoint,
    modelCount: [...models.values()].filter((m) => m.provider === id).length,
  })).sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));

  const modelList = [...models.values()].sort((a, b) => a.provider.localeCompare(b.provider) || a.modelId.localeCompare(b.modelId));
  const gpuRows = gpu.rows.sort((a, b) => a.providerName.localeCompare(b.providerName) || a.gpu.localeCompare(b.gpu) || a.gpuCount - b.gpuCount);
  const gpuProviders = gpu.providers.map((p) => ({ ...p, offerCount: gpuRows.filter((g) => g.provider === p.id).length })).filter((p) => p.offerCount > 0 || true);

  const bySource = {};
  for (const m of modelList) bySource[m.source] = (bySource[m.source] || 0) + 1;

  const doc = {
    schemaVersion: SCHEMA_VERSION,
    catalogVersion: TODAY.replace(/-/g, "."),
    updatedAt: NOW_ISO,
    currency: "USD",
    priceUnit: "per 1M tokens unless a pricing field says otherwise; GPU cloud prices are USD per GPU-hour",
    license: "Data aggregated from public pricing sources; see README.md (License & attribution)",
    sources: feeds,
    stats: {
      providers: providers.length,
      models: modelList.length,
      modelsBySource: bySource,
      gpuCloudProviders: new Set(gpuRows.map((g) => g.provider)).size,
      gpuCloudOffers: gpuRows.length,
    },
    providers,
    models: modelList,
    gpuCloudProviders: gpuProviders.sort((a, b) => a.name.localeCompare(b.name)),
    gpuClouds: gpuRows,
  };

  // Change detection that ignores timestamps / feed status, so unchanged days produce no commit.
  const strip = (d) => {
    if (!d) return null;
    const c = structuredClone(d);
    delete c.updatedAt; delete c.catalogVersion; delete c.sources;
    for (const m of c.models || []) delete m.updatedAt;
    for (const g of c.gpuClouds || []) delete g.updatedAt;
    return JSON.stringify(c);
  };
  const changed = strip(previous) !== strip(doc);
  if (!changed && previous) {
    doc.updatedAt = previous.updatedAt;
    doc.catalogVersion = previous.catalogVersion;
    const prevById = new Map(previous.models.map((m) => [m.id, m]));
    for (const m of doc.models) if (prevById.get(m.id)?.updatedAt) m.updatedAt = prevById.get(m.id).updatedAt;
    const prevGpu = new Map((previous.gpuClouds || []).map((g) => [g.id, g]));
    for (const g of doc.gpuClouds) if (prevGpu.get(g.id)?.updatedAt) g.updatedAt = prevGpu.get(g.id).updatedAt;
  }

  writeFileSync(OUT_JSON, JSON.stringify(doc, null, 2) + "\n");

  const csvHeader = ["provider", "model_id", "display_name", "input_per_1m_usd", "output_per_1m_usd", "cached_input_per_1m_usd", "context_window", "currency", "pricing_url", "source", "updated_at"];
  writeFileSync(OUT_CSV, toCsv(csvHeader, doc.models.map((m) => [
    m.provider, m.modelId, m.displayName, m.pricing.inputPer1MTokens, m.pricing.outputPer1MTokens, m.pricing.cachedInputPer1MTokens,
    m.contextWindow, "USD", m.pricingUrl, m.source, m.updatedAt,
  ])));
  const gpuHeader = ["provider", "provider_name", "gpu", "gpu_count", "memory_gb", "price_per_gpu_hour_usd", "price_per_instance_hour_usd", "pricing_type", "country", "pricing_url", "source", "updated_at"];
  writeFileSync(OUT_GPU_CSV, toCsv(gpuHeader, doc.gpuClouds.map((g) => [
    g.provider, g.providerName, g.gpu, g.gpuCount, g.memoryGb, g.pricePerGpuHourUsd, g.pricePerInstanceHourUsd, g.pricingType, g.country, g.pricingUrl, g.source, g.updatedAt,
  ])));

  if (existsSync(README)) {
    const rd = readFileSync(README, "utf8");
    const s = "<!-- STATS:START -->", e = "<!-- STATS:END -->";
    if (rd.includes(s) && rd.includes(e)) {
      const lines = [];
      lines.push(s);
      lines.push("Last updated: **" + doc.updatedAt + "** (catalog version " + doc.catalogVersion + ")");
      lines.push("");
      lines.push("- Inference providers: **" + doc.stats.providers + "**");
      lines.push("- Models: **" + doc.stats.models + "** (" + Object.entries(bySource).map(([k, v]) => k + ": " + v).join(", ") + ")");
      lines.push("- GPU cloud providers: **" + doc.stats.gpuCloudProviders + "** with **" + doc.stats.gpuCloudOffers + "** GPU offers");
      lines.push("");
      lines.push("| Provider | Country | Models |");
      lines.push("| --- | --- | ---: |");
      for (const p of providers) lines.push("| " + p.name + " | " + p.country + " | " + p.modelCount + " |");
      lines.push("");
      lines.push("| GPU cloud | Country | Offers |");
      lines.push("| --- | --- | ---: |");
      for (const p of doc.gpuCloudProviders) lines.push("| " + p.name + " | " + p.country + " | " + p.offerCount + " |");
      lines.push("");
      lines.push("Feed status on last run: " + feeds.map((f) => f.id + " " + (f.ok ? "OK" : "fallback")).join(", "));
      lines.push(e);
      const next = rd.slice(0, rd.indexOf(s)) + lines.join("\n") + rd.slice(rd.indexOf(e) + e.length);
      writeFileSync(README, next);
    }
  }

  console.log("pricing.json written: providers=" + doc.stats.providers + " models=" + doc.stats.models + " gpuProviders=" + doc.stats.gpuCloudProviders + " gpuOffers=" + doc.stats.gpuCloudOffers + " changed=" + changed);
  for (const f of feeds) console.log("  feed " + f.id + ": " + (f.ok ? "OK (" + f.records + ")" : "FAILED/fallback " + (f.status || "") + " " + (f.error || "")));
  for (const p of providers) console.log("  " + p.id + ": " + p.modelCount);
  const failedCore = feeds.filter((f) => (f.id === "litellm" || f.id === "openrouter") && !f.ok).length;
  if (failedCore === 2 && !previous) { console.error("Both core feeds failed and no previous catalog exists"); process.exit(1); }
}

main().catch((e) => { console.error(e); process.exit(1); });
