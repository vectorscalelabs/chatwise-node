// Sends an endpoint's failed deliveries again, after you fixed what made them fail.
// Scopes: webhooks:read, webhooks:write and messages:read.
import { BadRequestError, Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();
const endpointId = 'we_01JE2Z3K8Q9V7W5X4Y3Z2A1B0C';

for await (const delivery of chatwise.webhookDeliveries.list(endpointId, { status: 'FAILED' })) {
  try {
    await chatwise.webhookDeliveries.redeliver(delivery.id);
    console.log(`Sending ${delivery.eventType} ${delivery.eventId} again.`);
  } catch (error) {
    // The message was deleted or the comment hidden since, or the endpoint no longer subscribes to the event.
    if (!(error instanceof BadRequestError)) throw error;
    console.log(`${delivery.eventId}: ${error.message}`);
  }
}
