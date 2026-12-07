import { createRequester, type ChatwiseOptions } from './core/http.js';
import { Automations } from './resources/automations.js';
import { Categories } from './resources/categories.js';
import { Conversations } from './resources/conversations.js';
import { InboxMetrics } from './resources/inbox-metrics.js';
import { Messages } from './resources/messages.js';
import { TeamMembers } from './resources/team-members.js';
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
  readonly categories: Categories;
  readonly teamMembers: TeamMembers;
  readonly inboxMetrics: InboxMetrics;
  readonly whatsappTemplates: WhatsappTemplates;
  readonly automations: Automations;
  readonly webhookEndpoints: WebhookEndpoints;
  readonly webhookDeliveries: WebhookDeliveries;
  readonly webhookEventTypes: WebhookEventTypes;

  constructor(options: ChatwiseOptions = {}) {
    const request = createRequester(options);
    this.conversations = new Conversations(request);
    this.messages = new Messages(request);
    this.categories = new Categories(request);
    this.teamMembers = new TeamMembers(request);
    this.inboxMetrics = new InboxMetrics(request);
    this.whatsappTemplates = new WhatsappTemplates(request);
    this.automations = new Automations(request);
    this.webhookEndpoints = new WebhookEndpoints(request);
    this.webhookDeliveries = new WebhookDeliveries(request);
    this.webhookEventTypes = new WebhookEventTypes(request);
  }
}
