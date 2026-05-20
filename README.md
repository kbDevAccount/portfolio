# Kenny Burnham — Developer Portfolio

Product Manager using AI as a Full Stack engineer focused on cloud-native TypeScript applications, serverless AWS architecture, and multi-platform product development. I build things end-to-end: from DynamoDB access patterns and Lambda microservices to React frontends, React Native mobile apps, and Alexa voice skills.

---

## Featured Project: FrugalNinja

A production grocery price comparison platform built entirely from scratch. Users add items to shared shopping lists, compare real-time prices across major retailers, and interact via web, mobile, or Alexa voice commands.

**Live at:** `frugal.ninja` (private repository)

### Architecture

```
┌─────────────────────────────────────────────────────┐
│  CLIENT LAYER                                        │
│  Next.js 14 (Web) │ React Native/Expo │ Alexa Skill │
└──────────┬─────────────────┬──────────┬─────────────┘
           │                 │          │
           ▼                 ▼          │ (direct Lambda invoke)
  ┌──────────────────────────────────┐  │
  │  AWS API Gateway HTTP API v2     │  │
  │  JWT Authorizer (Cognito)        │  │
  └──┬──────┬──────┬──────┬─────────┘  │
     │      │      │      │            │
  ┌──▼──┐┌──▼──┐┌──▼──┐┌──▼──┐   ┌────▼──────┐
  │Auth ││Lists││Price││Users│   │  Alexa    │
  │  λ  ││  λ  ││  λ  ││  λ  │   │    λ      │
  └──┬──┘└──┬──┘└──┬──┘└──┬──┘   └────┬──────┘
     │      │      │      │            │
     └──────┴──────┴──────┴────────────┘
                    │
     ┌──────────────┼──────────────────┐
     ▼              ▼                  ▼
 DynamoDB          S3               SQS
 (9 tables)    (search index)    (scraper jobs)
                                       │
                              ┌────────▼────────┐
                              │ Fargate Workers  │
                              │ (Playwright)     │
                              └─────────────────┘
                    │
                    ▼
             AWS Bedrock
          (Claude Haiku 4.5)
```

### Tech Stack

**Languages & Runtimes**
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js_20-339933?style=flat&logo=nodedotjs&logoColor=white)

**Frontend & Mobile**
![Next.js](https://img.shields.io/badge/Next.js_14-000000?style=flat&logo=nextdotjs&logoColor=white)
![React Native](https://img.shields.io/badge/React_Native-61DAFB?style=flat&logo=react&logoColor=black)
![Expo](https://img.shields.io/badge/Expo-000020?style=flat&logo=expo&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-06B6D4?style=flat&logo=tailwindcss&logoColor=white)

**AWS Services**
![Lambda](https://img.shields.io/badge/Lambda-FF9900?style=flat&logo=awslambda&logoColor=white)
![DynamoDB](https://img.shields.io/badge/DynamoDB-4053D6?style=flat&logo=amazondynamodb&logoColor=white)
![CDK](https://img.shields.io/badge/CDK-FF9900?style=flat&logo=amazonaws&logoColor=white)
![Fargate](https://img.shields.io/badge/Fargate-FF9900?style=flat&logo=amazonaws&logoColor=white)
![Cognito](https://img.shields.io/badge/Cognito-DD344C?style=flat&logo=amazonaws&logoColor=white)

**AI**
![Claude](https://img.shields.io/badge/Claude_Haiku-D97757?style=flat&logo=anthropic&logoColor=white)
![Bedrock](https://img.shields.io/badge/AWS_Bedrock-FF9900?style=flat&logo=amazonaws&logoColor=white)

**Tooling**
![Turborepo](https://img.shields.io/badge/Turborepo-EF4444?style=flat&logo=turborepo&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-F69220?style=flat&logo=pnpm&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-2088FF?style=flat&logo=githubactions&logoColor=white)

---

## Key Technical Accomplishments

- **[Sub-5ms food search](case-studies/02-food-search-engine.md)** — Built an in-memory search engine over 300k+ USDA food entries using a pre-built gzipped S3 index loaded at Lambda cold start, with a custom tokenizer and three-layer cache strategy.

- **[Alexa voice skill](case-studies/03-alexa-voice-skill.md)** — Full Alexa integration: voice commands, APL visual list rendering on screen-capable devices, touch interactions, Alexa list sync, and Cognito OAuth account linking.

- **[AI-powered normalization](case-studies/04-ai-integration.md)** — Integrated Claude Haiku via AWS Bedrock for product name normalization. Lambda-to-Lambda invocation with SHA256-keyed DynamoDB cache (7-day TTL) to minimize Bedrock API calls.

- **[Serverless AWS architecture](case-studies/01-serverless-architecture.md)** — 6-stack CDK monorepo with multi-environment deployments (dev/staging/prod), OIDC-based GitHub Actions CI/CD, and a DynamoDB feature flag system for runtime configuration without redeployment.

- **[Async scraper pipeline](case-studies/05-async-job-pipeline.md)** — SQS-backed job queue with on-demand Fargate workers running Playwright for price scraping. Fire-and-forget Lambda trigger, DLQ for failed jobs, auto-terminate on completion.

---

## Case Studies

In-depth write-ups on the most interesting technical challenges:

| # | Topic | Highlights |
|---|-------|-----------|
| 1 | [Serverless Architecture](case-studies/01-serverless-architecture.md) | AWS CDK, DynamoDB key design, CI/CD, feature flags |
| 2 | [Food Search Engine](case-studies/02-food-search-engine.md) | <5ms search, S3 index, tokenizer, multi-layer cache |
| 3 | [Alexa Voice Skill](case-studies/03-alexa-voice-skill.md) | ASK SDK, APL, account linking, list sync |
| 4 | [AI Integration](case-studies/04-ai-integration.md) | Bedrock, Lambda-to-Lambda, cache, normalization |
| 5 | [Async Job Pipeline](case-studies/05-async-job-pipeline.md) | SQS, Fargate, Playwright, DLQ |

---

## Code Demos

Standalone, runnable TypeScript examples extracted from production patterns:

| Demo | What it shows |
|------|---------------|
| [in-memory-search](demos/in-memory-search/) | Build + query a gzipped S3-backed search index |
| [feature-flags-dynamodb](demos/feature-flags-dynamodb/) | Runtime feature flags with in-process cache |
| [alexa-apl-directives](demos/alexa-apl-directives/) | Alexa APL visual directives + touch event handling |

---

## Contact

**GitHub:** [kbDevAccount](https://github.com/kbDevAccount)
**Email:** kennyburnham@gmail.com
