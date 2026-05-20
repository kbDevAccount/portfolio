# Demo: Runtime Feature Flags with DynamoDB

This demo shows a lightweight feature flag system backed by DynamoDB with a 5-minute in-process cache — no third-party service required.

## The Pattern

- Flags are stored as items in a DynamoDB table with `configKey` (string) as the partition key and `enabled` (boolean) as the value.
- The Lambda checks the flag before running feature-specific code.
- A 5-minute in-process `Map` cache prevents DynamoDB reads on every invocation.

## Why This Matters

Feature flags let you change behavior without deploying new code. Use cases:
- **Disable a broken third-party adapter** without a deploy or rollback
- **Gradual rollout** — enable a flag for 10% of Lambda containers by time-slicing
- **Emergency kill switch** — turn off a feature instantly via AWS CLI

## Files

- [`feature-flags.ts`](./feature-flags.ts) — Complete implementation with DynamoDB + in-process cache

## Setup

```bash
npm install @aws-sdk/client-dynamodb
```

DynamoDB table schema:
```
Table name: feature-flags (or any name — pass as CONFIG_TABLE env var)
Partition key: configKey (String)
Attributes: enabled (Boolean)
```

Set environment variable:
```
CONFIG_TABLE=feature-flags
```

## Usage

```typescript
import { isEnabled } from './feature-flags';

// In your Lambda handler:
if (await isEnabled('feature:new-checkout')) {
  return handleNewCheckout(event);
}
return handleLegacyCheckout(event);
```

## Toggle a Flag (AWS CLI)

```bash
# Enable
aws dynamodb put-item \
  --table-name feature-flags \
  --item '{"configKey": {"S": "feature:new-checkout"}, "enabled": {"BOOL": true}}'

# Disable
aws dynamodb put-item \
  --table-name feature-flags \
  --item '{"configKey": {"S": "feature:new-checkout"}, "enabled": {"BOOL": false}}'
```

Changes take effect within 5 minutes (the cache TTL). No deploy required.
