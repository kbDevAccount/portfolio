# Case Study: AI-Powered Product Name Normalization

## The Problem

FrugalNinja compares grocery prices across multiple retailers. A core challenge: the same product appears under different names at different stores.

- Kroger: `"Kroger Whole Milk, 1 Gallon"`
- Target: `"Good & Gather Whole Milk 128 fl oz"`
- Walmart: `"Great Value Whole Milk, 1 gal"`

To match these as the same product, the names need to be normalized to a canonical form that strips brand, retailer prefix, and unit variation. Rule-based string matching fails quickly — the variation is too wide. AI handles it well.

## The Approach

A dedicated Lambda function (`fn-ai`) wraps AWS Bedrock (Claude Haiku 4.5) behind a clean invocation interface. Other services call it synchronously via Lambda-to-Lambda invocation. Results are cached in DynamoDB with a 7-day TTL keyed by SHA256 hash of the input — so the same product name never hits Bedrock twice within a week.

**Why Claude Haiku?** It's fast (low latency for synchronous use), cheap (Bedrock pricing scales with tokens), and highly capable at structured extraction tasks like name normalization.

## The Implementation

### Lambda-to-Lambda Invocation

The price comparison Lambda (`fn-prices`) calls the AI Lambda synchronously:

```typescript
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';

const lambda = new LambdaClient({});

async function normalizeItemName(rawName: string): Promise<string> {
  const payload = { action: 'normalize', input: rawName };

  const result = await lambda.send(new InvokeCommand({
    FunctionName: process.env.AI_FUNCTION_NAME!,
    InvocationType: 'RequestResponse',   // synchronous — wait for result
    Payload: JSON.stringify(payload),
  }));

  const response = JSON.parse(Buffer.from(result.Payload!).toString());
  return response.normalized;
}
```

The AI Lambda is the only function with Bedrock permissions in its IAM role. Other functions don't need to know anything about Bedrock — they just call `fn-ai`.

### Caching with SHA256

Before every Bedrock call, `fn-ai` checks the cache:

```typescript
import { createHash } from 'crypto';

async function normalize(rawName: string): Promise<string> {
  const cacheKey = createHash('sha256').update(rawName.toLowerCase().trim()).digest('hex');

  // Cache check
  const cached = await dynamodb.send(new GetItemCommand({
    TableName: process.env.AI_CACHE_TABLE!,
    Key: { cacheKey: { S: cacheKey } },
  }));
  if (cached.Item?.normalized?.S) return cached.Item.normalized.S;

  // Bedrock call
  const normalized = await callBedrock(rawName);

  // Cache write (7-day TTL)
  await dynamodb.send(new PutItemCommand({
    TableName: process.env.AI_CACHE_TABLE!,
    Item: {
      cacheKey: { S: cacheKey },
      normalized: { S: normalized },
      ttl: { N: String(Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60) },
    },
  }));

  return normalized;
}
```

### The Bedrock Prompt

```typescript
async function callBedrock(rawName: string): Promise<string> {
  const response = await bedrock.send(new InvokeModelCommand({
    modelId: 'us.anthropic.claude-haiku-4-5',
    body: JSON.stringify({
      anthropic_version: 'bedrock-2023-05-31',
      max_tokens: 64,
      messages: [{
        role: 'user',
        content: `Normalize this grocery product name to a generic form.
Strip brand names, retailer prefixes, and unit sizes.
Return only the normalized name, nothing else.

Product: "${rawName}"`,
      }],
    }),
  }));

  const body = JSON.parse(Buffer.from(response.body).toString());
  return body.content[0].text.trim();
}
```

**Example transformations:**
| Input | Normalized |
|-------|-----------|
| `Kroger Whole Milk, 1 Gallon` | `Whole Milk` |
| `Good & Gather Whole Milk 128 fl oz` | `Whole Milk` |
| `Great Value Large White Eggs, 12 ct` | `Eggs` |
| `Tillamook Sharp Cheddar Cheese Block, 16 oz` | `Sharp Cheddar Cheese` |

### FDC Seeder Integration

The same pattern runs during the FDC seeder job, which normalizes the USDA food database offline before building the search index. It also uses AI to compute a `genericTerm` (e.g., "milk" for all milk variants) used to boost search relevance (see [Food Search Engine](./02-food-search-engine.md)).

The seeder runs Bedrock calls with throttling logic to stay within API quota:

```typescript
// Process in batches of 10 with 100ms delay between batches
for (let i = 0; i < entries.length; i += BATCH_SIZE) {
  const batch = entries.slice(i, i + BATCH_SIZE);
  await Promise.all(batch.map(entry => normalizeEntry(entry)));
  if (i + BATCH_SIZE < entries.length) await delay(100);
}
```

## The Results

- **Zero repeated Bedrock calls** for the same product within 7 days — cache hit rate >90% after initial population
- **<200ms added latency** for uncached normalizations (Haiku is fast)
- **Clean cross-store matching** — "Whole Milk" matches across Kroger, Target, and Walmart product names
- **Separation of concerns** — AI logic isolated in `fn-ai`; price logic in `fn-prices` stays focused on comparison
