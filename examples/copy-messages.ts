// Copies the messages Chatwise stored since a time, imported history included. Run it on a schedule.
// Scope: messages:read.
import { Chatwise, type Message } from '@chatwise/node';

const chatwise = new Chatwise();

// Runs overlap a little, so save() must not mind seeing a message twice.
const to = new Date();
const from = new Date(to.getTime() - 65 * 60 * 1000);

async function save(message: Message): Promise<void> {
  console.log(message.id, message.ingestedAt); // In your program: an upsert by message.id.
}

for await (const message of chatwise.messages.list({ timeField: 'ingestedAt', order: 'asc', from, to, limit: 100 })) {
  await save(message);
}
