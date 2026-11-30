// app/webhooks/chatwise/route.ts
import { verifyWebhook, WebhookVerificationError, type WebhookEvent } from '@chatwise/node';

// verifyWebhook uses Node's crypto, which the Edge runtime doesn't have.
export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  // Anyone can send a request, and Next.js has no limit. Chatwise sends up to 256 KB. A request without a
  // Content-Length has to be limited by your host or proxy.
  if (Number(request.headers.get('content-length')) > 300 * 1024) return new Response(null, { status: 413 });

  let event: WebhookEvent;
  try {
    // text(), not json(): the signature is of the body as it was received.
    event = verifyWebhook({ payload: await request.text(), headers: request.headers, secret: process.env.CHATWISE_WEBHOOK_SECRET });
  } catch (error) {
    if (!(error instanceof WebhookVerificationError)) throw error; // A 500, so Chatwise tries again.
    console.error(error.message); // After a 400 it doesn't, so watch for these.
    return new Response(error.code, { status: 400 });
  }

  // Answer within 10 seconds. Put longer work in a queue, or in Next.js's after().
  if (event.type === 'message.received') {
    console.log(`New message in conversation ${event.data.message.conversationId}`);
  }
  return new Response(null, { status: 204 });
}
