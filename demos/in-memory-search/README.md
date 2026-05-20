# Demo: In-Memory S3-Backed Search Index

This demo shows how to build a high-performance, serverless search engine using a pre-built index stored in S3 and loaded into Lambda memory at cold start.

## The Pattern

1. **Offline:** Build a search index from your data source, serialize it to gzipped JSON, upload to S3.
2. **Cold start:** Lambda downloads and decompresses the index into a module-level variable.
3. **Hot path:** Every search is a pure in-process operation — no I/O, no database, no network.

## Performance

- **Search latency:** <5ms p99 (after cold start)
- **Index size:** 2–5MB compressed (~20–30MB in RAM)
- **Data size:** 300,000+ entries

## Files

- [`build-index.ts`](./build-index.ts) — Offline index builder (run as a seeder job)
- [`search.ts`](./search.ts) — Lambda handler with cold-start loading and search logic

## Setup

```bash
npm install @aws-sdk/client-s3 @aws-sdk/client-dynamodb
```

Set environment variables:
```
S3_BUCKET=your-search-index-bucket
INDEX_KEY=search/index.json.gz
DYNAMODB_TABLE=your-food-table
```

## How It Works

### Tokenizer

The tokenizer is the core of search quality. It handles numeric/symbol edge cases that simple word splitting misses:

```
"2% Reduced Fat Milk" → ["2", "%", "reduced", "fat", "milk"]
"100% Whole Wheat"    → ["100", "%", "whole", "wheat"]
```

### Scoring

Each entry is scored by counting how many query tokens appear in the entry's token list. A `genericTerm` field (e.g., "milk" for all milk varieties) gets a 2x bonus weight to surface the most relevant category matches.

### ETag Caching

The index is versioned by S3 ETag. If the Lambda container has already loaded the index and the ETag hasn't changed, the S3 download is skipped entirely — saving ~200ms per cold start after the first.
