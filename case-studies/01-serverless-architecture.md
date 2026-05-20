# Case Study: Production Serverless Architecture on AWS

## The Problem

Building FrugalNinja required a backend that could handle multiple independent services (auth, lists, prices, Alexa, AI normalization) without coupling them tightly, support multiple deployment environments, and scale to zero when idle — all while keeping infrastructure costs predictable.

## The Approach

**AWS CDK (TypeScript)** for all infrastructure — every resource is code, diffable, reviewable, and repeatable across environments. The infrastructure is split into 6 focused stacks to minimize blast radius on deploys and keep separation of concerns clear:

| Stack | Responsibility |
|-------|---------------|
| `DatabaseStack` | DynamoDB tables, GSIs, backups |
| `AuthStack` | Cognito User Pool, app clients |
| `ApiStack` | API Gateway, Lambda functions, IAM roles |
| `HostingStack` | Amplify app, CloudFront, Route 53 |
| `CiStack` | GitHub OIDC role, deployment permissions |
| `ScraperStack` | SQS queue, Fargate cluster, ECR |

Each Lambda function is its own service under `services/` in the monorepo, with its own `package.json`, bundled independently by CDK's `NodejsFunction` construct (esbuild under the hood).

## The Implementation

### DynamoDB Key Design

Every table uses prefixed partition keys to enable multi-entity patterns without ambiguity:

```
PK: USER#<uuid>        SK: METADATA
PK: LIST#<uuid>        SK: METADATA
PK: LIST#<uuid>        SK: ITEM#<uuid>
PK: FOOD#<fdcId>       SK: PREF#<normalizedName>   ← user preference
PK: FOOD#<fdcId>       SK: CUSTOM#<id>             ← user-created food
```

Global secondary indexes provide the access patterns that DynamoDB's primary key doesn't support natively — e.g., "all lists owned by userId" uses a GSI on `ownerId`.

### Feature Flags Without Redeployment

A DynamoDB config table (`config-{env}`) lets us toggle adapter and feature behavior at runtime:

```typescript
// Written once, cached in-process for 5 minutes
const cache = new Map<string, { value: boolean; expiresAt: number }>();

export async function isEnabled(flagKey: string): Promise<boolean> {
  const cached = cache.get(flagKey);
  if (cached && Date.now() < cached.expiresAt) return cached.value;

  const result = await dynamodb.send(new GetItemCommand({
    TableName: process.env.CONFIG_TABLE!,
    Key: { configKey: { S: flagKey } },
  }));

  const value = result.Item?.enabled?.BOOL ?? false;
  cache.set(flagKey, { value, expiresAt: Date.now() + 5 * 60 * 1000 });
  return value;
}
```

This powers adapter-level switches (`adapter:kroger`, `adapter:walmart`) that can be toggled via AWS CLI without touching a deployment.

### CI/CD with OIDC (No Long-Lived Credentials)

GitHub Actions uses OIDC federation to assume an AWS IAM role — no AWS keys stored in GitHub secrets:

```yaml
- uses: aws-actions/configure-aws-credentials@v4
  with:
    role-to-assume: arn:aws:iam::ACCOUNT:role/GithubActionsDeployRole
    aws-region: us-east-1
```

The CDK `CiStack` creates this role with a trust policy scoped to the specific GitHub org/repo, granting only the permissions needed to deploy the CDK stacks.

**Deployment flow:**
- Push to `main` → auto-deploy to staging
- Push a version tag (`v1.2.0`) → deploy to production

### Shared Types as the Source of Truth

A `@frugalninja/types` package defines every interface used across services, web, and mobile. When a Lambda response shape changes, TypeScript catches every consumer that doesn't handle it — before the code ships.

```
packages/types/src/
├── list.ts       → ListItem, GroceryList
├── price.ts      → PriceResult, RetailerAdapter
├── food.ts       → FdcFood, UserFoodPreference
└── alexa.ts      → AlexaListItem, SyncResult
```

## The Results

- **Zero-config scaling** — Lambda scales to zero at rest, handles spikes without pre-provisioning
- **Multi-env parity** — dev/staging/prod are structurally identical, diff is only resource naming
- **No credentials in CI** — OIDC eliminates the credential rotation problem
- **Safe deploys** — CDK `cdk diff` previews every infrastructure change before apply
- **Runtime config** — Feature flags allow disabling a broken adapter without a deploy and without downtime
