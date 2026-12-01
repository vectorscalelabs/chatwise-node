// Downloads the files of a message, such as one a message.received event is about.
// Scope: messages:read.
import { setTimeout as wait } from 'node:timers/promises';
import { Chatwise, type Message, type MessageFile } from '@chatwise/node';

const chatwise = new Chatwise();

/** Waits a little for what Chatwise is still copying. A story isn't even listed before that. */
async function filesOf({ id, conversationId, attachments }: Message): Promise<MessageFile[]> {
  const hasStory = attachments.some(({ type }) => type.includes('story'));
  for (let attempt = 1; ; attempt++) {
    const files = await chatwise.messages.listFiles(conversationId, id);
    const copying = files.some(({ status }) => status === 'pending') || (hasStory && files.length === 0);
    if (!copying || attempt === 5) return files;
    await wait(attempt * 1000);
  }
}

const message = await chatwise.messages.get('1234', '5678');

for (const file of await filesOf(message)) {
  if (file.url === null) {
    console.log(`${file.type}: ${file.status}`);
    continue;
  }
  // The link is all it takes. Don't send your API key with it, and don't store it: it works for five minutes.
  const response = await fetch(file.url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`The file answered ${response.status}.`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  // The id is safe in a path. The name isn't: it is what the sender called the file.
  console.log(`${file.id}: ${file.name ?? file.type}, ${bytes.length} bytes`);
}
