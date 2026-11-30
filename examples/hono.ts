import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { verifyWebhook, WebhookVerificationError, type WebhookEvent } from '@chatwise/node';

const app = new Hono();

app.post('/webhooks/chatwise', async (c) => {
  let event: WebhookEvent;
  try {
    // text(), not json(): the signature is of the body as it was received.
    event = verifyWebhook({ payload: await c.req.text(), headers: c.req.raw.headers, secret: process.env.CHATWISE_WEBHOOK_SECRET });
  } catch (error) {
    if (!(error instanceof WebhookVerificationError)) throw error; // A 500, so Chatwise tries again.
    return c.text(error.code, 400);
  }

  // Answer within 10 seconds. Put longer work in a queue.
  if (event.type === 'message.received') {
    console.log(`New message in conversation ${event.data.message.conversationId}`);
  }
  return c.body(null, 204);
});

serve({ fetch: app.fetch, port: 3000 });
