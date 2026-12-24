# GT Edge Model Pricing

Public, daily-updated catalog of **LLM inference pricing** and **GPU cloud hourly rates** for all major global providers, maintained by GT Edge AI for **GT Edge Server** (Model Pricing, Model Catalog / Add Models auto-pricing, and Financial Controls) and for anyone who wants a simple machine-readable price list.

## Download (raw)

| File | Raw URL |
| --- | --- |
| `pricing.json` (canonical JSON) | https://raw.githubusercontent.com/GT-Edge-AI-Internal/gt-edge-model-pricing/main/pricing.json |
| `pricing.csv` (flat model prices) | https://raw.githubusercontent.com/GT-Edge-AI-Internal/gt-edge-model-pricing/main/pricing.csv |
| `gpu-cloud-pricing.csv` (GPU cloud hourly rates) | https://raw.githubusercontent.com/GT-Edge-AI-Internal/gt-edge-model-pricing/main/gpu-cloud-pricing.csv |

No token or account is needed.

## Update cadence

A GitHub Actions workflow (`.github/workflows/daily-pricing-update.yml`) runs **once a day at 06:00 UTC** and can also be started manually (workflow_dispatch). It runs `node scripts/update-pricing.mjs`, validates the result, and commits `chore: daily model pricing update YYYY-MM-DD` to `main` only when prices or metadata actually changed. Timestamps are only bumped when the data changes, so unchanged days create no commit.

If an upstream feed is temporarily unreachable, the previously published records from that feed are kept (then the curated baseline in `data/baseline-pricing.json`), so the catalog never goes empty because of one failed source. The `sources` array in `pricing.json` records which feeds were live on the last run.

## Sources

- [LiteLLM `model_prices_and_context_window.json`](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json) - first-party and cloud provider token prices, context windows, deprecation dates.
- [OpenRouter public models API](https://openrouter.ai/api/v1/models) - OpenRouter router prices and model metadata.
- GPU cloud providers' public pricing pages: CoreWeave, Crusoe, DigitalOcean, Lambda, Modal, Nebius, RunPod.
- `data/baseline-pricing.json` - curated, hand-verified baseline (lifecycle status for deprecated/retired models, per-minute audio prices, local/vLLM $0 models).

All prices are normalized to **USD per 1 million tokens**. GPU cloud prices are **USD per GPU-hour** (and per instance-hour where an instance has several GPUs).

## Coverage and ordering

All available global inference providers and models are included, regardless of country of origin. Providers and GPU cloud providers are listed **alphabetically (A-Z)** by display name; models are sorted by provider, then model id. Each provider and model carries country/region metadata (`country`, `countryOfOrigin`, `provenance.origin`) so administrators can filter or govern by country through their own policy. The catalog itself does not exclude any provider or model by origin.

## Schema (`pricing.json`, `schemaVersion` 1.1.0)

```jsonc
{
  "schemaVersion": "1.1.0",
  "catalogVersion": "2026.12.23",
  "updatedAt": "2026-12-23T22:57:39Z",
  "currency": "USD",
  "sources": [ { "id": "litellm", "url": "...", "ok": true, "records": 1825 } ],
  "stats": { "providers": 22, "models": 2297, "gpuCloudProviders": 7, "gpuCloudOffers": 79 },
  "providers": [
    {
      "id": "openai",
      "name": "OpenAI",
      "country": "US",              // ISO 3166-1 alpha-2 of the provider
      "countryOfOrigin": "US",      // same value (schema 1.0 name)
      "homeUrl": "https://openai.com",
      "productsUrl": "https://platform.openai.com/docs/models",
      "pricingUrl": "https://platform.openai.com/docs/pricing",
      "defaultEndpoint": "https://api.openai.com/v1",
      "modelCount": 160
    }
  ],
  "models": [
    {
      "id": "openai/gpt-4o",        // "<provider>/<modelId>"
      "provider": "openai",
      "modelId": "gpt-4o",
      "displayName": "GPT-4o",
      "status": "deprecated",       // active | preview | deprecated | retired | enterprise
      "modalities": ["text", "chat", "vision"],
      "contextWindow": 128000,
      "maxOutputTokens": 16384,
      "countryOfOrigin": "US",      // model developer origin (metadata only)
      "modelDeveloper": "OpenAI",
      "provenance": { "origin": "US", "chineseOrigin": false, "distilledFromChineseModel": false, "notes": null },
      "pricing": {
        "inputPer1MTokens": 2.5,
        "outputPer1MTokens": 10,
        "cachedInputPer1MTokens": 1.25,
        "batchInputPer1MTokens": 1.25,
        "batchOutputPer1MTokens": 5
      },
      "inputPer1m": 2.5,            // flat aliases of pricing.* for simple consumers
      "outputPer1m": 10,
      "cachedPer1m": 1.25,
      "pricingUrl": "https://platform.openai.com/docs/pricing",
      "source": "litellm",          // litellm | openrouter | curated-baseline
      "sourceUrl": "https://developers.openai.com/api/docs/pricing",
      "updatedAt": "2026-12-23T22:57:39Z"
    }
  ],
  "gpuCloudProviders": [ { "id": "runpod", "name": "RunPod", "country": "US", "homeUrl": "...", "productsUrl": "...", "pricingUrl": "..." } ],
  "gpuClouds": [
    {
      "id": "runpod/h100-sxm",
      "provider": "runpod",
      "providerName": "RunPod",
      "gpu": "H100 SXM",
      "gpuCount": 1,
      "memoryGb": 80,
      "pricePerGpuHourUsd": 4.39,
      "pricePerInstanceHourUsd": 4.39,
      "pricingType": "on-demand (pods)",
      "currency": "USD",
      "country": "US",
      "pricingUrl": "https://www.runpod.io/pricing",
      "source": "provider-pricing-page",
      "sourceUrl": "https://www.runpod.io/pricing",
      "updatedAt": "2026-12-23T22:57:39Z"
    }
  ]
}
```

`null` means the provider does not publish or does not offer that price dimension (for example, embeddings have no output price). Some audio/TTS models are billed per audio minute or per 1M characters; those carry `perAudioMinute` or `per1MCharacters` in `pricing`. Local / vLLM models are $0 per 1M tokens because there is no per-token provider charge.

### `pricing.csv` columns

`provider,model_id,display_name,input_per_1m_usd,output_per_1m_usd,cached_input_per_1m_usd,context_window,currency,pricing_url,source,updated_at`

### `gpu-cloud-pricing.csv` columns

`provider,provider_name,gpu,gpu_count,memory_gb,price_per_gpu_hour_usd,price_per_instance_hour_usd,pricing_type,country,pricing_url,source,updated_at`

### Lifecycle status

| Status | Meaning |
| --- | --- |
| `active` | Currently offered at the listed price. |
| `preview` | Offered, but the provider may change it at short notice. |
| `deprecated` | Still callable but scheduled for shutdown, past its deprecation date, or auto-routed to a replacement. |
| `retired` | No longer served; price is historical. |
| `enterprise` | Available only under an enterprise agreement; price is the last public list price. |

## Current catalog

<!-- STATS:START -->
Last updated: **2026-12-24T13:30:37Z** (catalog version 2026.12.24)

- Inference providers: **22**
- Models: **2298** (litellm: 1825, curated-baseline: 21, openrouter: 452)
- GPU cloud providers: **7** with **79** GPU offers

| Provider | Country | Models |
| --- | --- | ---: |
| Alibaba Cloud (Qwen / DashScope) | CN | 45 |
| Amazon Bedrock | US | 168 |
| Anthropic | US | 30 |
| Azure OpenAI | US | 267 |
| Cerebras | US | 8 |
| Cohere | CA | 26 |
| DeepInfra | US | 140 |
| DeepSeek | CN | 10 |
| Fireworks AI | US | 357 |
| Google Gemini API | US | 71 |
| Google Vertex AI | US | 192 |
| Groq | US | 12 |
| Local / vLLM | US | 5 |
| Mistral AI | FR | 86 |
| Moonshot AI (Kimi) | CN | 13 |
| NVIDIA NIM | US | 5 |
| OpenAI | US | 160 |
| OpenRouter | US | 452 |
| Perplexity | US | 91 |
| Together AI | US | 93 |
| xAI | US | 49 |
| Z.ai (Zhipu AI) | CN | 18 |

| GPU cloud | Country | Offers |
| --- | --- | ---: |
| CoreWeave | US | 11 |
| Crusoe Cloud | US | 8 |
| DigitalOcean GPU Droplets | US | 7 |
| Lambda | US | 14 |
| Modal | US | 11 |
| Nebius AI Cloud | NL | 7 |
| RunPod | US | 21 |

Feed status on last run: litellm OK, openrouter OK, gpu:coreweave OK, gpu:crusoe OK, gpu:digitalocean OK, gpu:lambda OK, gpu:modal fallback, gpu:nebius OK, gpu:runpod OK
<!-- STATS:END -->

## Using it with GT Edge Server

GT Edge Server can sync `pricing.json` from this repository (Model Pricing > pricing source) or from a LAN mirror, and `POST /api/pricing/lookup` uses the catalog to auto-populate input/output prices when a model is added to the Model Router. Admin price overrides on the server are preserved across syncs.

## Scripts

```bash
node scripts/update-pricing.mjs             # refresh pricing.json, pricing.csv, gpu-cloud-pricing.csv, README stats (Node 20+, no npm install)
node scripts/update-pricing.mjs --offline   # rebuild from the previous catalog + baseline without network
node scripts/validate-pricing.mjs           # validate schema, types, references and GPU offers
```

## Disclaimer, license and attribution

Prices are aggregated from public sources and may lag or differ from a provider's current price, regional pricing, committed-use discounts, or negotiated rates. Always confirm on the provider's own pricing page (linked per provider) before making purchasing decisions. Provider and model names are trademarks of their respective owners.

The catalog data is published for free public use. Upstream data comes from the LiteLLM project (MIT License), the OpenRouter public models API, and the GPU cloud providers' public pricing pages; those sources keep their own terms.
