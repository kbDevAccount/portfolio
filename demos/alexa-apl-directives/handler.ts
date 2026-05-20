/**
 * Alexa skill handler — voice intents + APL visual interface + touch interactions.
 *
 * Key patterns demonstrated:
 * - APL RenderDocument sent at runtime (not uploaded to Alexa console)
 * - Touch interactions via Alexa.Presentation.APL.UserEvent
 * - Account linking token extraction (Cognito OAuth)
 */

import * as Alexa from 'ask-sdk-core';
import { RequestHandler, SkillBuilders } from 'ask-sdk-core';
import { interfaces } from 'ask-sdk-model';

// ---------------------------------------------------------------------------
// Data types
// ---------------------------------------------------------------------------

interface ListItem {
  id: string;
  name: string;
  checked: boolean;
}

// ---------------------------------------------------------------------------
// Stub — replace with your real DynamoDB calls
// ---------------------------------------------------------------------------

async function getListItems(_userId: string): Promise<ListItem[]> {
  return [
    { id: '1', name: 'Whole Milk', checked: false },
    { id: '2', name: 'Eggs', checked: true },
  ];
}

async function addItem(_userId: string, _name: string): Promise<void> {}
async function toggleItem(_userId: string, _itemId: string): Promise<void> {}
async function deleteItem(_userId: string, _itemId: string): Promise<void> {}

// ---------------------------------------------------------------------------
// APL document — sent at runtime, not uploaded to Alexa console
// This is a simplified structure; a real APL document is larger.
// ---------------------------------------------------------------------------

const APL_DOCUMENT = {
  type: 'APL',
  version: '1.9',
  mainTemplate: {
    parameters: ['listData'],
    items: [{
      type: 'Sequence',
      data: '${listData.items}',
      items: [{
        type: 'TouchWrapper',
        onPress: [{
          type: 'SendEvent',
          arguments: ['check', '${data.itemId}'],
        }],
        items: [{
          type: 'Text',
          text: '${data.primaryText}',
          style: '${data.checked ? "textStyleSecondary" : "textStylePrimary"}',
        }],
      }],
    }],
  },
};

function buildListDirective(items: ListItem[]): interfaces.alexa.presentation.apl.RenderDocumentDirective {
  return {
    type: 'Alexa.Presentation.APL.RenderDocument',
    document: APL_DOCUMENT as any,
    datasources: {
      listData: {
        type: 'object',
        properties: {
          items: items.map(item => ({
            primaryText: item.name,
            checked: item.checked,
            itemId: item.id,
          })),
        },
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Token extraction helper
// ---------------------------------------------------------------------------

function extractUserId(handlerInput: Alexa.HandlerInput): string | null {
  const token = handlerInput.requestEnvelope.context.System.user.accessToken;
  if (!token) return null;
  // In production: verify the JWT with Cognito and extract the sub claim
  // For demo purposes, we decode the payload without verification
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString());
  return payload.sub ?? null;
}

// ---------------------------------------------------------------------------
// Intent Handlers
// ---------------------------------------------------------------------------

const LaunchRequestHandler: RequestHandler = {
  canHandle: (input) => Alexa.getRequestType(input.requestEnvelope) === 'LaunchRequest',
  handle: async (input) => {
    const userId = extractUserId(input);
    if (!userId) {
      return input.responseBuilder
        .speak('Please link your account in the Alexa app to use this skill.')
        .withLinkAccountCard()
        .getResponse();
    }

    const items = await getListItems(userId);
    const itemCount = items.filter(i => !i.checked).length;

    const builder = input.responseBuilder
      .speak(`You have ${itemCount} item${itemCount === 1 ? '' : 's'} on your list. What would you like to do?`)
      .reprompt('You can say "add milk" or "read my list".');

    if (Alexa.getSupportedInterfaces(input.requestEnvelope)['Alexa.Presentation.APL']) {
      builder.addDirective(buildListDirective(items));
    }

    return builder.getResponse();
  },
};

const AddItemIntentHandler: RequestHandler = {
  canHandle: (input) =>
    Alexa.getRequestType(input.requestEnvelope) === 'IntentRequest' &&
    Alexa.getIntentName(input.requestEnvelope) === 'AddItemIntent',
  handle: async (input) => {
    const userId = extractUserId(input);
    if (!userId) {
      return input.responseBuilder
        .speak('Please link your account first.')
        .withLinkAccountCard()
        .getResponse();
    }

    const itemName = Alexa.getSlotValue(input.requestEnvelope, 'ItemName') ?? 'that item';
    await addItem(userId, itemName);

    const items = await getListItems(userId);
    const builder = input.responseBuilder.speak(`Added ${itemName} to your list.`);

    if (Alexa.getSupportedInterfaces(input.requestEnvelope)['Alexa.Presentation.APL']) {
      builder.addDirective(buildListDirective(items));
    }

    return builder.getResponse();
  },
};

const ViewListIntentHandler: RequestHandler = {
  canHandle: (input) =>
    Alexa.getRequestType(input.requestEnvelope) === 'IntentRequest' &&
    Alexa.getIntentName(input.requestEnvelope) === 'ViewListIntent',
  handle: async (input) => {
    const userId = extractUserId(input);
    if (!userId) {
      return input.responseBuilder.speak('Please link your account first.').withLinkAccountCard().getResponse();
    }

    const items = await getListItems(userId);
    const unchecked = items.filter(i => !i.checked);

    const speech = unchecked.length === 0
      ? 'Your list is empty.'
      : `You need: ${unchecked.map(i => i.name).join(', ')}.`;

    const builder = input.responseBuilder.speak(speech);

    if (Alexa.getSupportedInterfaces(input.requestEnvelope)['Alexa.Presentation.APL']) {
      builder.addDirective(buildListDirective(items));
    }

    return builder.getResponse();
  },
};

// ---------------------------------------------------------------------------
// APL Touch Event Handler
// Handles taps on list items from screen-capable Echo devices.
// ---------------------------------------------------------------------------

const APLUserEventHandler: RequestHandler = {
  canHandle: (input) =>
    Alexa.getRequestType(input.requestEnvelope) === 'Alexa.Presentation.APL.UserEvent',
  handle: async (input) => {
    const userId = extractUserId(input);
    if (!userId) return input.responseBuilder.speak('').getResponse();

    const [action, itemId] = ((input.requestEnvelope.request as any).arguments ?? []) as string[];

    if (action === 'check' && itemId) await toggleItem(userId, itemId);
    if (action === 'delete' && itemId) await deleteItem(userId, itemId);

    const items = await getListItems(userId);

    return input.responseBuilder
      .addDirective(buildListDirective(items))
      .getResponse();
  },
};

// ---------------------------------------------------------------------------
// Standard handlers
// ---------------------------------------------------------------------------

const HelpIntentHandler: RequestHandler = {
  canHandle: (input) =>
    Alexa.getRequestType(input.requestEnvelope) === 'IntentRequest' &&
    Alexa.getIntentName(input.requestEnvelope) === 'AMAZON.HelpIntent',
  handle: (input) =>
    input.responseBuilder
      .speak('You can say "add milk", "read my list", or "check off eggs".')
      .reprompt('What would you like to do?')
      .getResponse(),
};

const StopCancelIntentHandler: RequestHandler = {
  canHandle: (input) =>
    Alexa.getRequestType(input.requestEnvelope) === 'IntentRequest' &&
    ['AMAZON.StopIntent', 'AMAZON.CancelIntent'].includes(Alexa.getIntentName(input.requestEnvelope) ?? ''),
  handle: (input) =>
    input.responseBuilder.speak('Goodbye!').withShouldEndSession(true).getResponse(),
};

// ---------------------------------------------------------------------------
// Skill builder
// ---------------------------------------------------------------------------

export const handler = SkillBuilders.custom()
  .addRequestHandlers(
    LaunchRequestHandler,
    AddItemIntentHandler,
    ViewListIntentHandler,
    APLUserEventHandler,
    HelpIntentHandler,
    StopCancelIntentHandler,
  )
  .lambda();
