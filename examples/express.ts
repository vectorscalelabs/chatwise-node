import express from 'express';
import { verifyWebhook, WebhookVerificationError, type WebhookEvent } from '@chatwise/node';

const app = express();

// express.raw keeps the body as it was received, whatever its type. Put this route before any
// app.use(express.json()), which would parse it. Chatwise sends up to 256 KB, more than Express's own limit.
app.post('/webhooks/chatwise', express.raw({ type: () => true, limit: '300kb' }), (request, response) => {
  let event: WebhookEvent;
  try {
    event = verifyWebhook({ payload: request.body ?? '', headers: request.headers, secret: process.env.CHATWISE_WEBHOOK_SECRET });
  } catch (error) {
    if (!(error instanceof WebhookVerificationError)) throw error; // A 500, so Chatwise tries again.
    console.error(error.message); // After a 400 it doesn't, so watch for these.
    response.status(400).send(error.code);
    return;
  }

  // Answer within 10 seconds. An event that was answered isn't sent again, so first put work that must not
  // be lost in a queue.
  response.sendStatus(204);

  if (event.type === 'message.received') {
    console.log(`New message in conversation ${event.data.message.conversationId}`);
  }
});

app.listen(3000);
