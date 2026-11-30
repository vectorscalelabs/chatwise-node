// app/webhooks/chatwise/route.ts
import { verifyWebhook, WebhookVerificationError, type WebhookEvent } from '@chatwise/node';

// verifyWebhook uses Node's crypto, which the Edge runtime doesn't have.
export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  let event: WebhookEvent;
  try {
    // text(), not json(): the signature is of the body as it was received.
    event = verifyWebhook({ payload: await request.text(), headers: request.headers, secret: process.env.CHATWISE_WEBHOOK_SECRET });
  } catch (error) {
    if (!(error instanceof WebhookVerificationError)) throw error; // A 500, so Chatwise tries again.
    return new Response(error.code, { status: 400 });
  }

  // Answer within 10 seconds. Put longer work in a queue, or in Next.js's after().
  if (event.type === 'message.received') {
    console.log(`New message in conversation ${event.data.message.conversationId}`);
  }
  return new Response(null, { status: 204 });
}
