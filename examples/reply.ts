// Answers a customer's message with a text and a file.
// Scope: messages:reply.
import { APIError, Chatwise, ConnectionError, type SendReplyParams } from '@chatwise/node';

const chatwise = new Chatwise();

type Outcome = 'sent' | 'call again later' | 'may have been sent' | 'refused';

async function reply(conversationId: string, params: SendReplyParams, idempotencyKey: string): Promise<Outcome> {
  try {
    const { id, type } = await chatwise.messages.reply(conversationId, params, { idempotencyKey });
    console.log(`The channel accepted the ${type}, as message ${id}.`);
    return 'sent';
  } catch (error) {
    // No answer, so it may have been sent. The same call with the same key doesn't send it twice.
    if (error instanceof ConnectionError) return 'call again later';
    if (!(error instanceof APIError)) throw error;

    const { status, code, message } = error;
    console.error(`${code ?? status}: ${message}`);
    // A repeat sends nothing, and the conversation doesn't always show the message. A person has to decide.
    if (code === 'SEND_OUTCOME_UNKNOWN') return 'may have been sent';
    const passes = status >= 500 || status === 429 || message === 'Invalid API key' // Chatwise couldn't check the key.
      || code === 'SEND_IN_PROGRESS' || code === 'MEDIA_PROCESSING' || code === 'MEDIA_DOWNLOAD_FAILED'
      // An AI agent of the workspace or a teammate has the conversation. Leave it to them, or read the conversation
      // and call again later: it is sent once neither holds it.
      || code === 'REPLY_OWNERSHIP_CHANGED';
    // Otherwise it fails again until you fix what it names. If that takes a new API key or idempotency key, first
    // make sure that no earlier call sent it: with another key the same call sends another message.
    return passes ? 'call again later' : 'refused';
  }
}

// Made from what is answered, so that an event that arrives twice is answered once. Each message has its own.
const eventId = 'evt_01JE2Z3QK4T8M6N2R5S7V9W1X3';

let outcome = await reply('1234', { text: 'Here is your invoice.' }, `text-${eventId}`);
if (outcome === 'sent') {
  // Chatwise downloads it. The address is part of the message: call again with the same one.
  const media = { url: 'https://example.com/files/invoice-1042.pdf', fileName: 'Invoice 1042.pdf' };
  outcome = await reply('1234', { media }, `file-${eventId}`);
}
if (outcome !== 'sent') {
  // Keep the event and, if it says so, run this again with it: what was sent isn't sent again.
  console.error(`Not done: ${outcome}.`);
  process.exitCode = 1;
}
