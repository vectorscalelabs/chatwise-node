import { createRequester, type ChatwiseOptions } from './core/http.js';
import { Conversations } from './resources/conversations.js';
import { Messages } from './resources/messages.js';
import { WebhookDeliveries } from './resources/webhook-deliveries.js';
import { WebhookEndpoints } from './resources/webhook-endpoints.js';
import { WebhookEventTypes } from './resources/webhook-event-types.js';
import { WhatsappTemplates } from './resources/whatsapp-templates.js';

/**
 * A client of the Chatwise API, for one workspace: the API key's. Use it on a server only, because
 * anyone who has the key can use it.
 */
export class Chatwise {
  readonly conversations: Conversations;
  readonly messages: Messages;
  readonly whatsappTemplates: WhatsappTemplates;
  readonly webhookEndpoints: WebhookEndpoints;
  readonly webhookDeliveries: WebhookDeliveries;
  readonly webhookEventTypes: WebhookEventTypes;

  constructor(options: ChatwiseOptions = {}) {
    const request = createRequester(options);
    this.conversations = new Conversations(request);
    this.messages = new Messages(request);
    this.whatsappTemplates = new WhatsappTemplates(request);
    this.webhookEndpoints = new WebhookEndpoints(request);
    this.webhookDeliveries = new WebhookDeliveries(request);
    this.webhookEventTypes = new WebhookEventTypes(request);
  }
}
