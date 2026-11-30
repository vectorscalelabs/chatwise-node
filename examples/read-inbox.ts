// The latest open conversations, with the last messages of each.
// Scopes: conversations:read and messages:read.
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

const { data: conversations } = await chatwise.conversations.list({ status: 'open', limit: 10 });

for (const conversation of conversations) {
  console.log(`${conversation.channel} ${conversation.participant.name ?? conversation.participant.channelId}`);
  const { data: messages } = await chatwise.messages.listInConversation(conversation.id, { limit: 3 });
  for (const message of messages.reverse()) {
    console.log(`  ${message.direction === 'inbound' ? '<' : '>'} ${message.text ?? `(${message.type})`}`);
  }
}
