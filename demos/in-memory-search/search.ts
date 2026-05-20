/**
 * Lambda handler — in-memory food search using the S3-backed index.
 *
 * The index is loaded once at cold start and reused across all warm invocations.
 * Search latency is <5ms after the index is loaded.
 */

import { S3Client, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { gunzip } from 'zlib';
import { promisify } from 'util';

const gunzipAsync = promisify(gunzip);
const s3 = new S3Client({ region: process.env.AWS_REGION ?? 'us-east-1' });

interface IndexEntry {
  id: string;
  name: string;
  genericTerm: string;
  brand?: string;
  tokens: string[];
}

// Module-level state — persists across warm invocations within the same container
let searchIndex: IndexEntry[] | null = null;
let loadedETag: string | null = null;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/([0-9]+)(%)/g, '$1 $2')
    .replace(/[^a-z0-9% ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Loads the index from S3, using ETag to skip re-download if unchanged.
 */
async function ensureIndex(): Promise<IndexEntry[]> {
  const bucket = process.env.S3_BUCKET!;
  const key = process.env.INDEX_KEY ?? 'search/index.json.gz';

  // Check current ETag without downloading the full object
  const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  const currentETag = head.ETag;

  if (searchIndex && loadedETag === currentETag) {
    return searchIndex;  // Index unchanged — reuse in-memory copy
  }

  console.log('Loading search index from S3...');
  const response = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const compressed = await response.Body!.transformToByteArray();
  const raw = await gunzipAsync(compressed);
  searchIndex = JSON.parse(raw.toString()) as IndexEntry[];
  loadedETag = currentETag ?? null;

  console.log(`Index loaded: ${searchIndex.length} entries`);
  return searchIndex;
}

/**
 * Scores an entry against the query tokens.
 * Exact token matches score +1; genericTerm match scores +2 (weighted higher).
 */
function scoreEntry(entry: IndexEntry, queryTokens: string[]): number {
  let score = 0;
  for (const qt of queryTokens) {
    if (entry.tokens.includes(qt)) score += 1;
    if (entry.genericTerm === qt) score += 2;
  }
  return score;
}

/**
 * Searches the in-memory index for entries matching the query.
 */
function search(query: string, index: IndexEntry[], limit = 10): IndexEntry[] {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return [];

  return index
    .map(entry => ({ entry, score: scoreEntry(entry, queryTokens) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ entry }) => entry);
}

interface SearchEvent {
  queryStringParameters?: { q?: string; limit?: string };
}

interface SearchResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export async function handler(event: SearchEvent): Promise<SearchResponse> {
  const query = event.queryStringParameters?.q ?? '';
  const limit = parseInt(event.queryStringParameters?.limit ?? '10', 10);

  if (!query.trim()) {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Missing query parameter: q' }),
    };
  }

  const index = await ensureIndex();
  const start = Date.now();
  const results = search(query, index, limit);
  const latencyMs = Date.now() - start;

  console.log(`Search "${query}" → ${results.length} results in ${latencyMs}ms`);

  return {
    statusCode: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'max-age=60',   // Client-side cache: same query within 60s served locally
    },
    body: JSON.stringify({ results, latencyMs }),
  };
}
