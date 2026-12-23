# GT Edge Model Pricing

Maintained, versioned model pricing catalog for **Gen 4 GT Edge Server**. GT Edge Server pulls
`pricing.json` from this repository to auto-populate **Model Pricing**, model metadata
(modalities, context window, max output tokens, provenance) in the **Model Catalog / Add Models**
flow, and the cost figures used by **Financial Controls** and usage/spend reporting.

Internal only. Mirrored to NAS Gitea for LAN / air-gapped deployments.

## Files

| File | Purpose |
| --- | --- |
| `pricing.json` | The pricing catalog (schema below). |
| `scripts/validate-pricing.mjs` | Validates the schema and enforces the provenance policy. |

## Schema (`pricing.json`, `schemaVersion` 1.0.0)

```jsonc
{
  "schemaVersion": "1.0.0",          // semver of this schema
  "catalogVersion": "2026.12.23",    // catalog revision (date-based)
  "updatedAt": "2026-12-23T00:00:00Z",
  "currency": "USD",
  "policy": { "excludeChineseOriginModels": true, "excludeChineseDistilledModels": true, "preferredOrigins": ["US", "EU"] },
  "providers": [
    {
      "id": "openai",               // stable provider key used by GT Edge Server provider tiles
      "name": "OpenAI",
      "countryOfOrigin": "US",
      "pricingUrl": "https://platform.openai.com/docs/pricing",
      "defaultEndpoint": "https://api.openai.com/v1"
    }
  ],
  "models": [
    {
      "id": "openai/gpt-4o",        // "<provider>/<modelId>"
      "provider": "openai",
      "modelId": "gpt-4o",          // provider API model id
      "displayName": "GPT-4o",
      "status": "deprecated",       // active | preview | deprecated | retired | enterprise
      "modalities": ["text", "vision", "chat"],
      "contextWindow": 128000,       // tokens, or null if unknown / not applicable
      "maxOutputTokens": 16384,      // tokens, or null
      "countryOfOrigin": "US",
      "modelDeveloper": "OpenAI",
      "provenance": {
        "origin": "US",             // US | EU
        "chineseOrigin": false,
        "distilledFromChineseModel": false,
        "notes": null
      },
      "pricing": {
        "inputPer1MTokens": 2.5,
        "outputPer1MTokens": 10,
        "cachedInputPer1MTokens": 1.25,
        "batchInputPer1MTokens": 1.25,
        "batchOutputPer1MTokens": 5
        // optional, when billing is not per token:
        // "perAudioMinute", "perAudioHour", "per1MCharacters",
        // "imageInputPer1MTokens", "imageOutputPer1MTokens", "batchImageOutputPer1MTokens",
        // "billingModel" (e.g. "self-hosted-or-partner")
      },
      "replacementModelId": "openai/gpt-6-luna",  // optional
      "source": "https://platform.openai.com/docs/pricing",
      "notes": "optional"
    }
  ]
}
```

All prices are **USD**. Token prices are **per 1 million tokens**. `null` means the provider does
not publish or does not offer that price dimension (for example, embeddings have no output price).
Local / vLLM models are `$0` per 1M tokens because there is no per-token provider charge.

### Lifecycle status

Several models named in the original catalog request have since been deprecated or retired by
their providers. They are kept in the catalog with `status` set to `deprecated`, `retired`, or
`enterprise`, their **last published list price**, and (where the provider names one) a
`replacementModelId`. Current successor models are included alongside them. GT Edge Server should
hide `retired` models from new selections by default and show a notice for `deprecated` models.

| Status | Meaning |
| --- | --- |
| `active` | Currently offered at the listed price. |
| `preview` | Offered, but the provider may change it at short notice. |
| `deprecated` | Still callable but scheduled for shutdown or auto-routed to a replacement. |
| `retired` | No longer served (or redirected to another model); price is historical. |
| `enterprise` | Available only under an enterprise agreement; price is the last public list price. |

## Provenance policy (SOP)

Chinese-origin models and models post-trained or distilled on Chinese-model outputs (for example
Qwen, DeepSeek, DeepSeek-R1-Distill, Baichuan, Yi, BAAI/BGE, GLM, Kimi, MiniMax) are **excluded**.
US-origin first-party models are preferred; EU models (Mistral, SmolLM) are acceptable. Every model
carries `provenance.origin` of `US` or `EU` and explicit `chineseOrigin` /
`distilledFromChineseModel` flags set to `false`.

## Validation

```bash
node scripts/validate-pricing.mjs            # validates ./pricing.json
node scripts/validate-pricing.mjs path.json  # validates another file
```

The validator checks required fields, types, unique ids, provider references, allowed statuses and
modalities, non-negative prices, replacement references, and fails if any provider or model matches
a blocked Chinese-origin / Chinese-distilled name or is flagged as Chinese origin. Requires Node 18+.

## How GT Edge Server consumes `pricing.json`

1. **Source.** Admin chooses the pricing source on the Model Pricing page: this GitHub repo
   (private; read-only token), the NAS Gitea mirror for LAN/air-gapped installs, or a manual upload.
2. **Fetch.** Server fetches the raw `pricing.json` for a branch or tag (default `main`) and records
   `catalogVersion`, `updatedAt`, and the commit SHA.
3. **Validate.** Server re-runs the same schema and provenance checks as
   `scripts/validate-pricing.mjs`. A file that fails validation, or has a `schemaVersion` major
   version the server does not support, is rejected and the previous catalog stays active.
4. **Preview and apply.** Server shows a diff (new models, changed prices, newly deprecated or
   retired models). Admin-edited prices (overrides) are preserved unless the admin chooses to reset
   to catalog defaults ("Reset to defaults" on Model Pricing).
5. **Use.** Applied prices feed cost calculation for usage, Financial Controls balance/spend
   tracking and threshold alerts (80% warning / 90% critical / 100% hard stop). Model metadata
   (modalities, context window, provenance) pre-fills the Add Models flow.
6. **Refresh.** Server can re-check the source on a schedule and notify admins when a newer
   `catalogVersion` is available.

## Updating prices

1. Check each provider's pricing page (links in `providers[].pricingUrl`) and lifecycle pages.
2. Edit `pricing.json`, bump `catalogVersion` and `updatedAt`.
3. Run `node scripts/validate-pricing.mjs`.
4. Commit and push to GitHub **and** the NAS Gitea mirror.
