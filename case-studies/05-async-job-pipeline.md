# Case Study: Async Scraper Pipeline with SQS and Fargate

## The Problem

Fetching grocery prices from retailers that don't offer a public API requires web scraping — running a real browser, navigating pages, and extracting prices from the DOM. A single scrape job takes 5–30 seconds. Running that synchronously inside a Lambda function (15-minute max execution, but users expect instant responses) creates a terrible experience.

Additionally, multiple users might request prices for the same item within a short window. Running redundant scrape jobs wastes time and risks rate limiting.

## The Approach

Decouple the user request from the scrape execution using SQS. When a user requests prices for an item, the Lambda immediately returns a `{ status: "pending" }` response and enqueues a job. Fargate workers pull jobs from the queue, run Playwright browser automation, and write results to DynamoDB. The next time the user's client polls (or they refresh), the prices are ready.

Results are cached with a TTL so popular items benefit everyone — one scrape, many users served.

## The Implementation

### Request Flow

```
User Request
     │
     ▼
fn-prices Lambda
     │
     ├─ Check DynamoDB price cache (hit?) ──→ Return cached results immediately
     │
     └─ Cache miss:
          ├─ Write job to SQS queue
          ├─ Fire-and-forget: wake Fargate launcher Lambda
          └─ Return { status: "pending", cacheKey: "..." }
```

### SQS Job Enqueue

```typescript
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';

const sqs = new SQSClient({});

async function enqueueScrapeJob(item: ScrapeJob): Promise<void> {
  await sqs.send(new SendMessageCommand({
    QueueUrl: process.env.SCRAPER_QUEUE_URL!,
    MessageBody: JSON.stringify(item),
    MessageDeduplicationId: item.cacheKey,   // SQS FIFO: dedup within 5 min window
    MessageGroupId: item.retailer,
  }));
}
```

The `MessageDeduplicationId` is set to the normalized item + retailer cache key. If two users request the same item within 5 minutes, SQS deduplicates them — one scrape job runs, both users get the result.

### Fargate Launch (Fire-and-Forget)

The Lambda doesn't wait for Fargate to start. It fires an async Lambda invocation to a lightweight "launcher" function:

```typescript
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';

const lambda = new LambdaClient({});

async function wakeScraperPool(): Promise<void> {
  await lambda.send(new InvokeCommand({
    FunctionName: process.env.SCRAPER_LAUNCHER_ARN!,
    InvocationType: 'Event',   // async — don't wait for response
    Payload: JSON.stringify({ trigger: 'price-request' }),
  }));
}
```

The launcher function is idempotent — if Fargate tasks are already running, it exits immediately. If not, it starts a task that will pull from SQS.

### Fargate Worker

The Fargate container is a Node.js process running Playwright:

```typescript
async function runWorker(): Promise<void> {
  while (true) {
    const message = await pollQueue();
    if (!message) break;   // Queue empty — container exits, ECS terminates task

    const job = JSON.parse(message.Body!) as ScrapeJob;

    try {
      const prices = await scrapeRetailer(job.retailer, job.normalizedName);

      // Write to DynamoDB price cache with TTL
      await writePriceResults(job.cacheKey, prices, TTL_SECONDS);

      // Delete from queue — job complete
      await deleteMessage(message.ReceiptHandle!);
    } catch (err) {
      // Message becomes visible again after visibility timeout → retry
      // After maxReceiveCount retries → DLQ
      console.error('Scrape failed:', err);
    }
  }
  // Container reaches here when queue is empty — ECS Fargate terminates the task
}
```

**Self-termination:** When the queue is empty, the while loop exits and the process ends. ECS Fargate detects the task exit and stops billing. No idle infrastructure.

### Dead Letter Queue

Failed jobs (after N retries) land in a DLQ. This gives visibility into failures without losing job data:

```typescript
// CDK configuration
const scraperQueue = new sqs.Queue(this, 'ScraperQueue', {
  fifo: true,
  contentBasedDeduplication: true,
  visibilityTimeout: Duration.seconds(120),
  deadLetterQueue: {
    queue: new sqs.Queue(this, 'ScraperDLQ', { fifo: true }),
    maxReceiveCount: 3,
  },
});
```

DLQ messages can be manually redriven via the AWS console or CLI when the underlying issue is resolved.

### Playwright Price Extraction

```typescript
async function scrapeRetailer(retailer: string, itemName: string): Promise<PriceResult[]> {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  // Intercept API responses (more reliable than DOM parsing)
  const prices: PriceResult[] = [];
  page.on('response', async (response) => {
    if (response.url().includes('/api/products')) {
      const data = await response.json();
      prices.push(...extractPrices(data));
    }
  });

  await page.goto(`https://${retailer}.com/search?q=${encodeURIComponent(itemName)}`);
  await page.waitForLoadState('networkidle');
  await browser.close();

  return prices;
}
```

Intercepting API responses (rather than scraping rendered HTML) is more stable — internal APIs change less often than visual layouts, and the JSON data is already structured.

## The Results

- **Instant user response** — `{ status: "pending" }` returned in <100ms regardless of scrape duration
- **Zero redundant scrapes** — SQS FIFO deduplication collapses concurrent requests for the same item
- **Zero idle infrastructure cost** — Fargate tasks self-terminate when the queue drains
- **Resilient to failures** — DLQ captures all failed jobs for inspection and manual retry
- **6-hour price cache** — frequently-requested items served from DynamoDB, scraper never triggered
