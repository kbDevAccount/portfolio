# Case Study: Alexa Voice Skill with APL Visual Interface

## The Problem

FrugalNinja needed a hands-free interface for the grocery store. A user standing in the dairy aisle shouldn't have to open an app to add milk to their list or check what's already on it. Alexa is the natural fit — but a good Alexa skill goes beyond just voice: devices with screens (Echo Show, Fire TV) should show a visual list the user can interact with by touch.

## The Approach

Build a full Alexa skill backed by a Lambda function that handles both voice intents and visual APL interactions. The skill links to the user's FrugalNinja account via Cognito OAuth, so it operates on their actual data — not a separate Alexa-only list.

**Architecture decision:** The Alexa skill invokes the Lambda function directly (not through API Gateway). Alexa's service principal (`alexa-appkit.amazon.com`) is granted `lambda:InvokeFunction` permission directly on the function ARN. This avoids an extra network hop and simplifies IAM.

## The Implementation

### Account Linking (Cognito OAuth)

Alexa account linking uses the OAuth 2.0 Authorization Code flow. A critical non-obvious requirement: **Alexa requires the Cognito app client to have a client secret** (`generateSecret: true`). Without it, the OAuth token exchange silently fails.

The Cognito-hosted UI handles the login flow. After the user authenticates, Alexa stores the access token and sends it with every skill request. The Lambda extracts and verifies it:

```typescript
const accessToken = handlerInput.requestEnvelope.context.System.user.accessToken;
if (!accessToken) {
  return handlerInput.responseBuilder
    .speak("Please link your FrugalNinja account in the Alexa app.")
    .withLinkAccountCard()
    .getResponse();
}
// Verify token with Cognito and extract userId
const userId = await verifyToken(accessToken);
```

### Intent Handlers

The skill implements several intents via the ASK SDK:

```typescript
// "Alexa, add milk to my shopping list"
const AddItemIntentHandler: RequestHandler = {
  canHandle: (input) =>
    Alexa.isIntentRequest(input.requestEnvelope, 'AddItemIntent'),
  handle: async (input) => {
    const itemName = Alexa.getSlotValue(input.requestEnvelope, 'ItemName');
    await addItemToDefaultList(userId, itemName);
    return input.responseBuilder
      .speak(`Added ${itemName} to your list.`)
      .getResponse();
  },
};
```

**Intents implemented:**
- `AddItemIntent` — "Alexa, add [item] to my list"
- `ViewListIntent` — reads list aloud
- `ImportAlexaListIntent` — imports unchecked items from the native Alexa shopping list
- Standard: `HelpIntent`, `CancelIntent`, `StopIntent`, `NavigateHomeIntent`

### APL Visual Interface (Sent at Runtime)

The most interesting pattern: the APL document is **not uploaded to the Alexa developer console**. Instead, it's sent as a `RenderDocument` directive in the Lambda response at request time. This means:

- The visual layout can be dynamically generated (item count, check states, prices)
- No console round-trips to update the UI
- The APL document is version-controlled in the codebase alongside the handler logic

```typescript
function buildListDirective(items: ListItem[]): interfaces.alexa.presentation.apl.RenderDocumentDirective {
  return {
    type: 'Alexa.Presentation.APL.RenderDocument',
    document: APL_DOCUMENT,       // imported JSON constant
    datasources: {
      listData: {
        type: 'object',
        properties: {
          items: items.map(item => ({
            primaryText: item.name,
            secondaryText: item.checked ? '✓' : '',
            itemId: item.id,
          })),
        },
      },
    },
  };
}
```

### Touch Interactions via UserEvent

When a user taps a list item on an Echo Show, Alexa sends an `Alexa.Presentation.APL.UserEvent` request back to the Lambda. The APL document defines `onPress` handlers that include the item ID and action:

```typescript
const APLUserEventHandler: RequestHandler = {
  canHandle: (input) =>
    Alexa.getRequestType(input.requestEnvelope) === 'Alexa.Presentation.APL.UserEvent',
  handle: async (input) => {
    const [action, itemId] = (input.requestEnvelope.request as any).arguments;

    if (action === 'check') await toggleItem(userId, itemId);
    if (action === 'delete') await deleteItem(userId, itemId);

    const updatedItems = await getListItems(userId);
    return input.responseBuilder
      .addDirective(buildListDirective(updatedItems))
      .getResponse();
  },
};
```

### Alexa List Sync (`ImportAlexaListIntent`)

Users can say "Alexa, import my shopping list" to pull unchecked items from the native Alexa Shopping List into FrugalNinja. This uses the ASK SDK's `DefaultApiClient` and `ListManagementServiceClient`:

```typescript
const listClient = new Alexa.services.listManagement.ListManagementServiceClient(
  handlerInput.serviceClientFactory!,
);
const lists = await listClient.getListsMetadata();
const shoppingList = lists?.lists?.find(l => l.name === 'Alexa shopping list');
const items = await listClient.getList(shoppingList!.listId!, 'active');
const unchecked = items?.items?.filter(i => i.status === 'active') ?? [];
```

Each unchecked item is then added to the user's FrugalNinja default list via the same `addItem` logic used by the voice intent.

## The Results

- Fully voice-driven list management — add, view, and import items hands-free
- Visual APL interface on Echo Show with real-time touch interactions (check, delete)
- Alexa Shopping List sync brings users' existing Alexa habits into FrugalNinja
- Account linking ties the skill to the user's live FrugalNinja data with zero manual sync
