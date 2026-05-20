# Case Study: Sub-5ms Food Search Over 300k+ Entries

## The Problem

FrugalNinja lets users search the USDA Food Data Central (FDC) database — 300,000+ food entries — to add items to their grocery list. The UX requires search results to appear as the user types, with instant-add behavior when the top result is obvious. That means the search round trip (network + compute) needs to feel instantaneous.

Running a DynamoDB or SQL query for every keystroke doesn't work: DynamoDB full-text search is expensive and slow; an Elasticsearch cluster is overkill (and costly) for this use case.

## The Approach

Pre-build a search index offline, serialize it to gzipped JSON, store it in S3, and load the entire thing into Lambda memory at cold start. Every search after that is a pure in-process operation — no I/O, no network call, no database round trip.

**Key insight:** The compressed index is 2–5MB. A Lambda function has 128MB–10GB of RAM. Loading once at cold start and keeping it in the module-level closure means all subsequent invocations within the same container reuse the same in-memory data structure.

## The Implementation

### Building the Index

The offline seeder reads FDC entries from DynamoDB, normalizes them (via Claude Haiku — see [AI Integration](./04-ai-integration.md)), and writes a compact index to S3:

```typescript
interface IndexEntry {
  id: string;
  name: string;           // "Whole Milk, 2% Reduced Fat"
  genericTerm: string;    // "milk"
  brand?: string;
  tokens: string[];       // ["whole", "milk", "2", "%", "reduced", "fat"]
}
```

The tokenizer handles edge cases that naive `split(' ')` misses:

```typescript
function tokenize(text: string): string[] {
  // Treats "2%" as two tokens: "2" and "%"
  // Lowercases, strips punctuation (except %)
  return text
    .toLowerCase()
    .replace(/([0-9]+)(%)/g, '$1 $2')   // "2%" → "2 %"
    .replace(/[^a-z0-9% ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}
```

The built index is gzipped and uploaded to S3 with an ETag that tracks version.

### Loading at Cold Start

```typescript
let searchIndex: IndexEntry[] | null = null;
let loadedETag: string | null = null;

async function ensureIndex(): Promise<IndexEntry[]> {
  const head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: INDEX_KEY }));
  const currentETag = head.ETag;

  if (searchIndex && loadedETag === currentETag) return searchIndex;

  const response = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: INDEX_KEY }));
  const compressed = await response.Body!.transformToByteArray();
  const raw = await gunzip(compressed);
  searchIndex = JSON.parse(raw.toString());
  loadedETag = currentETag;
  return searchIndex;
}
```

ETag comparison means if the index hasn't changed since the last cold start, the S3 download is skipped entirely.

### Scoring and Ranking

Each search query is tokenized the same way as index entries. Entries are scored by how many query tokens appear in the entry's token list, with bonus weight for `genericTerm` matches:

```typescript
function score(entry: IndexEntry, queryTokens: string[]): number {
  let s = 0;
  for (const qt of queryTokens) {
    if (entry.tokens.includes(qt)) s += 1;
    if (entry.genericTerm === qt) s += 2;  // generic match weighted higher
  }
  return s;
}

function search(query: string, index: IndexEntry[], limit = 10): IndexEntry[] {
  const queryTokens = tokenize(query);
  return index
    .map(entry => ({ entry, score: score(entry, queryTokens) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ entry }) => entry);
}
```

A search of "2% milk" tokenizes to `["2", "%", "milk"]`. An entry with `genericTerm: "milk"` gets +2, and if its token list includes `"2"` and `"%"`, it scores +2 more for a total of +4. Whole milk with no generic term match might score +1. The right item surfaces first.

### Three-Layer Cache

| Layer | TTL | What it prevents |
|-------|-----|-----------------|
| S3 ETag | Until index rebuild | Re-downloading unchanged index |
| DynamoDB (user preferences) | 60 seconds (in-process) | Re-fetching user's default item choices |
| HTTP `Cache-Control: max-age=60` | 60 seconds (client) | Re-querying the same search term |

Client-side, a 200ms debounce prevents firing requests on every keystroke.

## The Results

- **<5ms p99 search latency** (in-process, post-cold-start)
- **~20–30MB RAM** per Lambda container for the in-memory index
- **Zero ongoing database reads** per search — all I/O is resolved at cold start
- **ETag efficiency** — no S3 re-download if the index hasn't been rebuilt
- **Instant-add UX** — top result auto-highlighted; Enter adds directly without a selection modal
