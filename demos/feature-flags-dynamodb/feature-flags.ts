/**
 * Runtime feature flags backed by DynamoDB with a 5-minute in-process cache.
 *
 * Flags are stored as DynamoDB items:
 *   { configKey: "feature:my-flag", enabled: true }
 *
 * The 5-minute cache prevents DynamoDB reads on every Lambda invocation
 * while still allowing near-real-time flag changes without a deploy.
 */

import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';

const dynamodb = new DynamoDBClient({ region: process.env.AWS_REGION ?? 'us-east-1' });

const CACHE_TTL_MS = 5 * 60 * 1000;  // 5 minutes

interface CacheEntry {
  value: boolean;
  expiresAt: number;
}

// Module-level cache — persists across warm invocations within the same container
const cache = new Map<string, CacheEntry>();

/**
 * Returns true if the named feature flag is enabled.
 *
 * Missing flags default to false (opt-in semantics).
 * Cached for 5 minutes to avoid DynamoDB reads on every invocation.
 */
export async function isEnabled(flagKey: string): Promise<boolean> {
  const cached = cache.get(flagKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  let value = false;

  try {
    const result = await dynamodb.send(new GetItemCommand({
      TableName: process.env.CONFIG_TABLE!,
      Key: { configKey: { S: flagKey } },
    }));
    value = result.Item?.enabled?.BOOL ?? false;
  } catch (err) {
    // Fail open — if DynamoDB is unreachable, treat flag as disabled
    console.error(`Feature flag lookup failed for "${flagKey}":`, err);
  }

  cache.set(flagKey, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

/**
 * Clears the in-process cache. Useful for testing.
 */
export function clearCache(): void {
  cache.clear();
}

// --- Example usage in a Lambda handler ---

/*
import { isEnabled } from './feature-flags';

export async function handler(event: APIGatewayProxyEvent) {
  if (await isEnabled('adapter:kroger')) {
    return fetchKrogerPrices(event);
  }

  return { statusCode: 503, body: JSON.stringify({ error: 'Kroger integration is currently disabled' }) };
}
*/
