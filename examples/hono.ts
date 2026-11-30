import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { verifyWebhook, WebhookVerificationError, type WebhookEvent } from '@chatwise/node';

const app = new Hono();

// Anyone can send a request, so limit what is read. Chatwise sends up to 256 KB. The connection is closed,
// so that what wasn't read can't get in the way of another request.
const limit = bodyLimit({ maxSize: 300 * 1024, onError: (c) => c.body(null, 413, { Connection: 'close' }) });

app.post('/webhooks/chatwise', limit, async (c) => {
  let event: WebhookEvent;
  try {
    // text(), not json(): the signature is of the body as it was received.
    event = verifyWebhook({ payload: await c.req.text(), headers: c.req.raw.headers, secret: process.env.CHATWISE_WEBHOOK_SECRET });
  } catch (error) {
    if (!(error instanceof WebhookVerificationError)) throw error; // A 500, so Chatwise tries again.
    console.error(error.message); // After a 400 it doesn't, so watch for these.
    return c.text(error.code, 400);
  }

  // Answer within 10 seconds. Put longer work in a queue.
  if (event.type === 'message.received') {
    console.log(`New message in conversation ${event.data.message.conversationId}`);
  }
  return c.body(null, 204);
});

serve({ fetch: app.fetch, port: 3000 });
