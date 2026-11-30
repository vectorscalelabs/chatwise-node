// Creates a webhook endpoint and sends it a test event.
// Scopes: webhooks:write and messages:read.
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

const endpoint = await chatwise.webhookEndpoints.create({
  name: 'Order support',
  url: 'https://example.com/webhooks/chatwise',
  events: ['message.received'],
});

// The only time the secret is returned. Store it where your endpoint reads it.
console.log(`CHATWISE_WEBHOOK_SECRET=${endpoint.signingSecret}`);

const { delivered, statusCode, error } = await chatwise.webhookEndpoints.test(endpoint.id);
console.log(delivered ? `It answered ${statusCode}.` : `It failed: ${error}.`);
