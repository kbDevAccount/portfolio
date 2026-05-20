/**
 * Offline index builder — run this as a seeder/batch job, not as a Lambda.
 *
 * Reads food entries from DynamoDB, tokenizes names, and writes a gzipped
 * JSON index to S3. The search Lambda loads this index at cold start.
 */

import { DynamoDBClient, ScanCommand } from '@aws-sdk/client-dynamodb';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { gzip } from 'zlib';
import { promisify } from 'util';

const gzipAsync = promisify(gzip);

const dynamodb = new DynamoDBClient({ region: process.env.AWS_REGION ?? 'us-east-1' });
const s3 = new S3Client({ region: process.env.AWS_REGION ?? 'us-east-1' });

export interface IndexEntry {
  id: string;
  name: string;
  genericTerm: string;
  brand?: string;
  tokens: string[];
}

/**
 * Tokenizes a food name into searchable terms.
 *
 * Handles edge cases like "2%" (splits into "2" and "%"),
 * strips punctuation, and lowercases everything.
 */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/([0-9]+)(%)/g, '$1 $2')   // "2%" → "2 %"
    .replace(/[^a-z0-9% ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

async function loadFoodEntries(): Promise<Array<{ id: string; name: string; genericTerm: string; brand?: string }>> {
  const entries: Array<{ id: string; name: string; genericTerm: string; brand?: string }> = [];
  let lastKey: Record<string, any> | undefined;

  do {
    const result = await dynamodb.send(new ScanCommand({
      TableName: process.env.DYNAMODB_TABLE!,
      ExclusiveStartKey: lastKey,
      ProjectionExpression: 'id, #n, genericTerm, brand',
      ExpressionAttributeNames: { '#n': 'name' },
    }));

    for (const item of result.Items ?? []) {
      entries.push({
        id: item.id?.S ?? '',
        name: item.name?.S ?? '',
        genericTerm: item.genericTerm?.S ?? '',
        brand: item.brand?.S,
      });
    }

    lastKey = result.LastEvaluatedKey;
  } while (lastKey);

  return entries;
}

async function buildAndUploadIndex(): Promise<void> {
  console.log('Loading food entries from DynamoDB...');
  const entries = await loadFoodEntries();
  console.log(`Loaded ${entries.length} entries`);

  console.log('Tokenizing...');
  const index: IndexEntry[] = entries
    .filter(e => e.name)
    .map(e => ({
      id: e.id,
      name: e.name,
      genericTerm: e.genericTerm,
      brand: e.brand,
      tokens: tokenize(e.name),
    }));

  console.log('Compressing...');
  const json = JSON.stringify(index);
  const compressed = await gzipAsync(json);
  const compressionRatio = ((1 - compressed.length / json.length) * 100).toFixed(1);
  console.log(`Index: ${(json.length / 1024 / 1024).toFixed(1)}MB raw → ${(compressed.length / 1024).toFixed(0)}KB compressed (${compressionRatio}% reduction)`);

  console.log('Uploading to S3...');
  await s3.send(new PutObjectCommand({
    Bucket: process.env.S3_BUCKET!,
    Key: process.env.INDEX_KEY ?? 'search/index.json.gz',
    Body: compressed,
    ContentType: 'application/json',
    ContentEncoding: 'gzip',
  }));

  console.log('Index uploaded successfully');
}

buildAndUploadIndex().catch(console.error);
