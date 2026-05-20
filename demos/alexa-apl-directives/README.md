# Demo: Alexa APL Visual Directives + Touch Interactions

This demo shows how to build an Alexa skill that renders a dynamic visual interface on screen-capable Echo devices (Echo Show, Echo Spot, Fire TV) and handles touch interactions — all from a single Lambda function.

## The Pattern

- The APL (Alexa Presentation Language) document is **not uploaded to the Alexa developer console**. It's sent as a `RenderDocument` directive in the Lambda response at runtime.
- This means the visual layout can be generated dynamically based on live data (item count, check states, prices).
- Touch interactions come back as `Alexa.Presentation.APL.UserEvent` requests, routed through a dedicated handler.

## Why Runtime APL?

Uploading APL to the Alexa console locks you into static templates. Sending it at runtime gives you:
- **Dynamic content** — render the actual current list, not a hardcoded example
- **Version control** — APL lives in your repo alongside the handler code
- **No console round-trips** — update the UI by deploying your Lambda, not clicking through a web console

## Files

- [`handler.ts`](./handler.ts) — Complete skill handler: voice intents + APL directives + touch event routing

## Key Non-Obvious Requirements

### Account Linking: `generateSecret: true`

If your Alexa skill uses Cognito for account linking, the Cognito app client **must** have `generateSecret: true`. Without a client secret, the OAuth token exchange silently fails during account linking. This is an Alexa-specific requirement and isn't documented clearly in AWS docs.

### Direct Lambda Invocation

The Alexa skill invokes your Lambda directly (not through API Gateway). The CDK/CloudFormation resource for this:

```typescript
alexaLambda.addPermission('AlexaInvoke', {
  principal: new iam.ServicePrincipal('alexa-appkit.amazon.com'),
  eventSourceToken: process.env.ALEXA_SKILL_ID,
});
```

### UserEvent Arguments

When the user touches a list item, the arguments array in the `UserEvent` contains whatever you put in the APL `onPress` handler. Design your argument structure carefully — it's the interface between your APL document and your Lambda handler.

## Setup

```bash
npm install ask-sdk-core ask-sdk-model
```

Set environment variables:
```
ALEXA_SKILL_ID=amzn1.ask.skill.your-skill-id
DYNAMODB_TABLE=your-lists-table
```
