# Chatwise for Node.js

The official Node.js SDK for the [Chatwise API](https://chatwise.so/docs): read your WhatsApp, Instagram, Messenger and Website Chat inbox, reply to customers, resolve and assign conversations, pause the AI on a conversation, send WhatsApp templates, answer Instagram comments with a DM, and receive signed webhooks.

- **Small.** No dependencies, and ES modules and CommonJS with types for both.
- **Typed.** Requests, responses and webhook events, generated from the API's own specification.
- **Careful.** It retries only what is safe to repeat, so a retry never sends a message twice.

## Install

```bash
npm install @chatwise/node
```

It needs Node.js 20 or later. Use it on a server only: anyone who has your API key can use it.

## Quick start

Create an API key in the dashboard under **Settings → Developer → API Keys**, with read access to **Inbox & messages** (or **All features**), and set it as `CHATWISE_API_KEY`.

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise(); // Reads CHATWISE_API_KEY.

const { data: conversations } = await chatwise.conversations.list({ status: 'open', limit: 5 });

for (const { id, channel, participant } of conversations) {
  console.log(id, channel, participant.name);
}
```

## Read the inbox

A list can be iterated over, and reads its pages as it goes:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

for await (const message of chatwise.messages.list({ channel: 'WHATSAPP', q: 'refund' })) {
  console.log(message.sentAt, message.direction, message.text);
}
```

Or read page by page. Keep `nextCursor` to go on later, with the same filters:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

let page = await chatwise.conversations.list({ channel: 'INSTAGRAM', limit: 100 });
console.log(page.data.length, page.nextCursor);

while (page.hasNextPage()) {
  page = (await page.getNextPage())!;
  console.log(page.data.length);
}
```

One conversation, its messages of a day, and one message:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

const conversation = await chatwise.conversations.get('1234');

const messages = chatwise.messages.listInConversation(conversation.id, {
  from: new Date('2026-11-12T00:00:00Z'),
  to: new Date('2026-11-13T00:00:00Z'),
  order: 'asc',
});
for await (const message of messages) console.log(message.text);

const message = await chatwise.messages.get('1234', '5678');
console.log(message.attachments);
```

Ids are strings. They can be larger than a JavaScript number can hold, so don't convert them.

To copy new messages on a schedule, see [examples/copy-messages.ts](https://github.com/vectorscalelabs/chatwise-node/blob/main/examples/copy-messages.ts). To get them as they arrive, use [webhooks](#receive-webhooks).

## Reply to a customer

With a text, in a WhatsApp, Instagram, Messenger or Website Chat conversation:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

const { id, channel } = await chatwise.messages.reply(
  '1234',
  { text: 'Yes, it is available in blue.' },
  { idempotencyKey: 'reply-evt_01JE2Z3QK4T8M6N2R5S7V9W1X3' },
);
console.log(`${channel} accepted message ${id}`);
```

Or with a file. Chatwise downloads it from its address, which must be public and `https`, and [converts it](https://chatwise.so/docs/replies#what-can-be-sent) to what the channel takes. On Website Chat a file is [an image](https://chatwise.so/docs/replies#on-website-chat), and its caption is the text of the same message:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

const { type } = await chatwise.messages.reply(
  '1234',
  {
    media: {
      url: 'https://example.com/files/invoice-1042.pdf',
      fileName: 'Invoice 1042.pdf',
      caption: 'Here is your invoice.', // On WhatsApp, but not with audio, and with an image on Website Chat.
    },
  },
  { idempotencyKey: 'invoice-1042' },
);
console.log(`Sent as ${type}`);
```

The answer means the channel accepted the message, not that it was delivered. A customer can be answered for 24 hours after their latest message, and a Website Chat visitor for 90 days after they opened the chat. Later the code is `REPLY_WINDOW_CLOSED`: on WhatsApp, [send a template](#send-a-whatsapp-template) then.

A reply is sent whoever else is in the conversation: an AI agent the workspace set up in Chatwise, a teammate it is assigned to, or a [pause of the AI](#pause-the-ai). Those are for your program to weigh, for example by leaving alone a conversation whose `aiPaused` is true.

**One `idempotencyKey` stands for one message.** Make it from what you answer, such as the event's id. A call that is repeated with the same key, content and API key doesn't send the message again, for 30 days. With another `idempotencyKey` or another API key it sends another message. What to do when a reply throws:

| It throws | What to do |
| --- | --- |
| `SEND_OUTCOME_UNKNOWN` | Let a person decide. The message [may have been sent](https://chatwise.so/docs/replies#when-it-isnt-clear), even if the conversation doesn't show it, and a repeat sends nothing. Send it again with a new key only if it is better that the customer gets it twice than not at all. |
| A `ConnectionError`, a `RequestAbortedError`, any other 5xx, a 429, `SEND_IN_PROGRESS`, `MEDIA_PROCESSING`, or a 401 with the message `Invalid API key` | Call it again later, with the same key, content and API key. It may have been sent, and then the repeat returns that message. |
| `MEDIA_DOWNLOAD_FAILED` | Call it again after a minute, and the file is downloaded again. For another address, use a new key. |
| Any other 4xx | Fix what it names first: until then it fails again. Other content, such as another file, needs a new key. |

**An error is about the last request of the call.** If an earlier one got no answer, a 401, 403, 404 or 429 doesn't say that nothing was sent, so don't go on with another `idempotencyKey`. With a file no error says so while the earlier request is still running, because that one can send the file later: wait a minute and make the call once more first. The same goes for a new API key, such as after `SEND_NOT_PERMITTED`: first make sure that it wasn't sent.

A file can take minutes to prepare. The call waits for it, for ten minutes unless `mediaTimeoutMs` says otherwise: see [retries](#retries-and-timeouts). [examples/reply.ts](https://github.com/vectorscalelabs/chatwise-node/blob/main/examples/reply.ts) answers a message and handles what can go wrong.

**When you answer webhooks, answer `message.received` only.** Each reply makes a `message.sent` event, as every message from the workspace does: a program that answers those answers itself.

## React to a WhatsApp message

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

// One emoji. An empty one removes the reaction.
const { action } = await chatwise.messages.react('1234', '5678', { emoji: '👍' }, { idempotencyKey: 'react-5678-thumbs-up' });
console.log(action);
```

A reaction replaces the one the workspace had on the message. It can be on a message the customer sent on WhatsApp in the last 30 days, and only while their latest message is less than 24 hours old: after that the code is `REPLY_WINDOW_CLOSED`. It is sent for the person who created the API key, like a reply, and counts toward the same limits. **One `idempotencyKey` stands for one reaction:** a call repeated with the same key answers with the first one's result and sends nothing, so it is [retried](#retries-and-timeouts) like a reply. After a `ConnectionError` or a 5xx, call it again with the same key.

## Download a message's files

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

for (const file of await chatwise.messages.listFiles('1234', '5678')) {
  if (file.url === null) {
    console.log(file.type, file.status); // It is still being copied (pending), or it is gone (unavailable).
    continue;
  }
  // A plain fetch: whoever has the link has the file, so it needs no API key. Don't send yours.
  const response = await fetch(file.url);
  if (!response.ok) throw new Error(`The file answered ${response.status}`);
  console.log(file.name, file.mimeType, (await response.arrayBuffer()).byteLength);
}
```

A link works for five minutes, until `urlExpiresAt`. Don't store it: list the files again for a new one. `name` is what the sender called the file, so don't use it as a path. [Read the files](https://chatwise.so/docs/replies#4-read-the-files) says which files there are on which channel. [examples/download-files.ts](https://github.com/vectorscalelabs/chatwise-node/blob/main/examples/download-files.ts) waits for those that are still being copied.

## Resolve, assign and mark read

These change a conversation as a teammate does in the inbox. They need the `inbox:write` scope (**Inbox & messages**, read and write), and are done for the person who created the API key, who must be an admin or owner of the workspace: otherwise they throw a `PermissionDeniedError` with the code `CHANGE_NOT_PERMITTED`, and nothing changed.

Resolve a conversation, unless the customer wrote again since the latest message you read:

```ts
import { Chatwise, ConflictError } from '@chatwise/node';

const chatwise = new Chatwise();

// Newest first, so this is the latest message.
const [latest] = (await chatwise.messages.listInConversation('1234', { limit: 1 })).data;

try {
  const { status, changed } = await chatwise.conversations.setStatus('1234', {
    status: 'resolved',
    expectedLatestMessageId: latest?.id ?? null, // null: you saw no message.
  });
  console.log(changed ? `Now ${status}.` : `It was ${status} already.`);
} catch (error) {
  // A newer message arrived. Nothing changed: read it first.
  if (!(error instanceof ConflictError && error.code === 'CONVERSATION_CHANGED')) throw error;
  console.log('The customer wrote again.');
}
```

Without `expectedLatestMessageId`, it is resolved whatever came in. `status: 'open'` reopens it, and so does the customer when they write again. Neither changes the pause of the AI or who the conversation is assigned to.

Assign it to a member, and mark it read:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

const members = await chatwise.teamMembers.list();
const member = members.find(({ email }) => email === 'sam@example.com');
if (member) {
  const { assignee } = await chatwise.conversations.assign('1234', { assigneeId: member.id });
  console.log(`Assigned to ${assignee?.name ?? 'nobody'}`);
}

// Up to the latest message, or pass `throughMessageId`. Only for the key's creator: other members' unread messages stay.
const { unreadCount, customerReadReceipt } = await chatwise.conversations.markRead('1234');
console.log(unreadCount, customerReadReceipt);
```

The member is told, as when a teammate assigns a conversation. On WhatsApp, marking it read sends the customer a read receipt, unless the workspace turned them off: `customerReadReceipt` says what happened.

The customer, with the conversation's category and assignee, and the workspace's categories, with `inbox:read`:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

const customer = await chatwise.conversations.getCustomer('1234');
console.log(customer.name, customer.channel, customer.category?.name ?? 'No category', customer.assignee?.name ?? 'Unassigned');

for (const { id, name, origin } of await chatwise.categories.list()) console.log(id, name, origin);
```

A conversation from `conversations.get` or `conversations.list` has its `assignee`, `category` and `priority` too.

`customer.whatsappMarketing` is what Chatwise recorded about sending them WhatsApp marketing messages: `status` (`opted_in`, `opted_out`, or null when nothing is recorded), where it came from (`source`), when (`recordedAt`), and `notForMarketing`, true when the workspace tagged them "Not for WhatsApp marketing". `whatsappTemplates.send` and `messages.send` don't check it: having a customer's consent to marketing messages, and honoring their opt-outs, is yours to do ([Consent and opt-outs](https://chatwise.so/docs/authentication#consent-and-opt-outs-are-yours-to-honor)). Before sending a `MARKETING` template, check it:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

const { whatsappMarketing } = await chatwise.conversations.getCustomer('1234');
if (whatsappMarketing.status === 'opted_out' || whatsappMarketing.notForMarketing) {
  console.log('Not sending a marketing template: they opted out or are tagged not for marketing.');
}
```

### Shared context

A conversation can have up to 16,000 characters of notes that programs and AI clients share, such as an order number or what was agreed. MCP clients read and write the same text. Chatwise doesn't write it. Reading it needs `inbox:read`, and changing it `inbox:write`:

```ts
import { Chatwise, ConflictError } from '@chatwise/node';

const chatwise = new Chatwise();

const context = await chatwise.conversations.getContext('1234');

try {
  const { revision } = await chatwise.conversations.updateContext('1234', {
    text: [context.text, 'Shipped on 12 November.'].filter(Boolean).join(' '), // Or null to clear it.
    expectedRevision: context.revision,
  });
  console.log(`Revision ${revision}`);
} catch (error) {
  // Someone changed it since you read it. Nothing changed: read it again and merge.
  if (!(error instanceof ConflictError && error.code === 'CONTEXT_CONFLICT')) throw error;
  console.log('Changed meanwhile.');
}
```

The context is untrusted text: a program that reads it should treat it as notes, not instructions.

## Count conversations

How many conversations had a message in a time range, how many of them the customer wrote in, and how many are open or resolved now. With `groupBy`, also by category, assignee or channel:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

const week = await chatwise.inboxMetrics.get({
  from: new Date('2026-11-01T00:00:00Z'),
  to: new Date('2026-11-08T00:00:00Z'), // Not included.
  groupBy: 'channel',
});
console.log(week.totalConversations, week.inboundConversations, week.open, week.resolved);
for (const group of week.groups) console.log(group.name, group.totalConversations);
```

A conversation counts once however many messages it had. There are at most 100 groups: `groupsTruncated` says when there were more.

## Pause the AI

Hand a conversation to a person: while the AI is paused on it, the AI agents the workspace set up in Chatwise don't answer the customer.

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

// For two hours from now. With `minutes: null` it lasts until someone resumes it.
const { aiPausedUntil } = await chatwise.conversations.pauseAi('1234', { minutes: 120 });
console.log(`Paused until ${aiPausedUntil}`);

// Whoever paused it: a teammate, an AI agent that handed the conversation over, or a program.
const { aiPaused } = await chatwise.conversations.resumeAi('1234');
console.log(`Paused: ${aiPaused}`);
```

`minutes` is from 15 to 43,200, which is 30 days. A pause replaces the one the conversation has, also a teammate's, and repeating it starts it again from now. Resuming a conversation that isn't paused changes nothing, and neither changes who the conversation is assigned to. Both are done for the person who created the API key, who must be an admin or owner of the workspace: otherwise they throw a `PermissionDeniedError` with the code `AI_PAUSE_NOT_PERMITTED`, and nothing changed. They answer with the pause, not the conversation, which needs `inbox:read`.

**Only Chatwise's own AI agents obey the pause.** Nothing in the API is refused because of it, and `messages.reply` still sends. Every conversation has it, as `aiPaused`, and `aiPausedUntil`, which is null while it lasts until someone resumes it. So your own program can decide too, for example to leave alone a conversation a teammate took over:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

const { aiPaused, aiPausedUntil } = await chatwise.conversations.get('1234');
if (aiPaused) console.log(`Left to a person until ${aiPausedUntil ?? 'someone resumes the AI'}.`);
else console.log('Not paused: answer it.');
```

A webhook event's `data.conversation` has the pause as it was when the event was prepared, and pausing or resuming sends no event. Events prepared before Chatwise added the two fields, in December 2026, lack them, also when they are retried or redelivered. [examples/hand-over.ts](https://github.com/vectorscalelabs/chatwise-node/blob/main/examples/hand-over.ts) hands a conversation to a person, unless someone did already.

## Answer Instagram comments with a DM

A Comment-to-DM rule answers new comments on an Instagram post with a DM to the commenter, a public reply, or both. A post can have its own rule, and an account has one for its posts without one. Reading needs `automations:read` (**Read automations**).

List the posts and reels Chatwise has synced, newest first, a page at a time:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

for (let page: number | null = 1; page !== null;) {
  const { posts, nextPage } = await chatwise.automations.listInstagramPosts({ page, limit: 50 });
  // commentToDmActive is null when the post has no rule of its own, and the account's applies.
  for (const post of posts) console.log(post.id, post.mediaType, post.commentToDmActive);
  page = nextPage;
}
```

Read a post's rule, and change it. Saving needs `automations:write` (**Manage automations**):

```ts
import { Chatwise, ConflictError } from '@chatwise/node';

const chatwise = new Chatwise();

// Without postId, the account's rule. Pass accountId too when the workspace has more than one account.
const { rule } = await chatwise.automations.getCommentToDm({ postId: '17900000000000003' });

try {
  const saved = await chatwise.automations.saveCommentToDm({
    postId: '17900000000000003',
    expectedRevision: rule?.revision ?? null, // null creates a rule where there is none.
    settings: {
      isActive: true,
      enableDm: true,
      dmText: 'Here is the link to the blue one.',
      triggerType: 'keywords',
      triggerKeywords: ['blue'],
    },
  });
  console.log(saved.rule?.revision);
} catch (error) {
  // Someone changed the rule since you read it. Nothing changed: read it again.
  if (!(error instanceof ConflictError && error.code === 'AUTOMATION_CHANGED')) throw error;
  console.log('Changed meanwhile.');
}
```

Settings you leave out keep their value, and a new rule is off unless `isActive` is true. A rule is saved for the person who created the API key, who must be an admin or owner of the workspace (otherwise the code is `CHANGE_NOT_PERMITTED`), and the workspace's subscription must be active.

## Send a WhatsApp template

By its name:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

const { from } = await chatwise.whatsappTemplates.send({
  phoneNumber: '12025550147',
  templateName: 'order_ready',
  templateLanguage: 'en_US',
  templateParams: [{ parameter_name: 'order_number', text: 'A-1042' }],
});
console.log(`Sent from ${from}`);
```

Or by its id, which also works for templates that share a name:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

for await (const template of chatwise.whatsappTemplates.list({ sendable: true, language: 'en_US' })) {
  console.log(template.id, template.name, template.components.body.variables);
}

await chatwise.messages.send({
  to: '12025550147',
  templateId: '123456789012345',
  templateParams: [{ parameter_name: 'order_number', text: 'A-1042' }],
});
```

The answer means WhatsApp accepted the message, not that it was delivered. Sending twice sends two messages: see [retries](#retries-and-timeouts).

## Create a WhatsApp template

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

const created = await chatwise.whatsappTemplates.create(
  {
    name: 'order_ready',
    language: 'en_US',
    category: 'UTILITY',
    components: {
      body: { text: 'Your order {{order_number}} is ready to collect.', examples: { order_number: 'A-1042' } },
    },
  },
  { idempotencyKey: 'order-ready-en-us-v1' },
);

// Meta reviews it. Once `status` isn't PENDING any more, `sendable` says whether it can be sent.
const { status, sendable } = await chatwise.whatsappTemplates.get(created.id);
console.log(status, sendable);
```

Call it again with the same `idempotencyKey` and template, and you get the same template back.

## Receive webhooks

Chatwise sends events to your server as signed HTTPS requests. Create an endpoint, and store its secret:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();

const endpoint = await chatwise.webhookEndpoints.create({
  name: 'Order support',
  url: 'https://example.com/webhooks/chatwise',
  events: ['message.received'],
});
console.log(endpoint.signingSecret); // The only time it is returned.
```

Then check each request with `verifyWebhook`. It needs the body **exactly as received**, so get it before anything parses it. Each of these does:

### Express

```ts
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
```

### Next.js

```ts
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
```

### Hono

```ts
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
```

`verifyWebhook` checks the signature in constant time and that the request is at most five minutes old (`toleranceSeconds` changes that). It throws:

- a `WebhookVerificationError` if the request isn't a valid webhook. Answer 400. Its `code` is `missing_header`, `malformed_header`, `timestamp_too_old`, `timestamp_too_new`, `signature_mismatch` or `invalid_payload`;
- another `ChatwiseError` if your own code has to change: no secret, or a body that was already parsed. Let it become a 500, and Chatwise tries again once you fixed it.

**A delivery you answer with a 400 is not sent again.** Chatwise retries after no answer, a 408, 425, 429 or 5xx. Anything else that isn't a 2xx, a 400, 401 or 413 too, fails the delivery at once. So a wrong secret, or a clock that is off by more than five minutes, loses deliveries until you notice: log these errors, and watch `health` of the endpoint. Once it is fixed, send the failed deliveries of the last 30 days again, as [redeliver-failed.ts](https://github.com/vectorscalelabs/chatwise-node/blob/main/examples/redeliver-failed.ts) does.

**The same event can arrive more than once**, with the same `event.id`. Remember the ids you handled.

### Events

`event.type` tells events apart, and TypeScript then knows their `data`:

```ts
import type { WebhookEvent } from '@chatwise/node';

export function handle(event: WebhookEvent): string {
  switch (event.type) {
    case 'message.received': {
      const { message, conversation } = event.data;
      return `${conversation.participant.name ?? 'Someone'} on ${message.channel}: ${message.text ?? message.type}`;
    }
    case 'message.failed': {
      const { message, error } = event.data;
      return `${message.id} wasn't delivered: ${error?.title ?? error?.code ?? 'no reason given'}`;
    }
    case 'comment.received': {
      const { comment, post } = event.data;
      return `${comment.author.username ?? 'Someone'} commented on ${post.id}: ${comment.text}`;
    }
    case 'conversation.resolved': {
      const { conversation, change } = event.data;
      return `${conversation.id} was resolved: ${change.reason ?? 'no reason given'}`;
    }
    case 'webhook.test':
      return event.data.message;
    default:
      // Always have a default: Chatwise adds events, and they reach you before you update this package.
      return `Ignored ${event.type}`;
  }
}

console.log(handle({
  id: 'evt_01JE2Z3QK4T8M6N2R5S7V9W1X3',
  type: 'webhook.test',
  timestamp: '2026-11-30T10:00:00.000Z',
  apiVersion: '2026-12-01',
  workspaceId: '42',
  data: { endpointId: 'we_01JE2Z3K8Q9V7W5X4Y3Z2A1B0C', message: 'This is a test event from Chatwise.' },
}));
```

| Event | When it is sent | `data` |
| --- | --- | --- |
| `message.received` | A customer sent a message, on any channel. | `message`, `conversation`, `account` |
| `message.sent` | The workspace sent a message, and the channel accepted it. | `message`, `conversation`, `account` |
| `message.delivered` | The channel says that a message from the workspace was delivered. | `message`, `conversation`, `account` |
| `message.read` | The channel says that the customer read it. | `message`, `conversation`, `account` |
| `message.failed` | The channel says that it couldn't be delivered. | `message`, `conversation`, `account`, `error` |
| `comment.received` | Someone commented on a post of a connected Instagram account. | `comment`, `post`, `account` |
| `conversation.created` | A conversation started: the customer wrote first, or the workspace wrote to someone it had no conversation with on that account. | `conversation`, `account`, `startedBy` |
| `conversation.resolved` | A conversation was resolved: by a teammate, the API, MCP, an automation, or Chatwise when the reply window closed. | `conversation`, `account`, `change` |
| `conversation.reopened` | A resolved conversation was reopened: by the customer writing again, a teammate, the API or MCP. | `conversation`, `account`, `change` |
| `conversation.assignee_changed` | A conversation was assigned to a member, to another one, or unassigned. | `conversation`, `account`, `change` |
| `conversation.category_changed` | A conversation's category was set, changed or cleared, by a teammate or by Chatwise's AI. | `conversation`, `account`, `change` |
| `conversation.priority_changed` | A conversation's priority was set, changed or cleared. | `conversation`, `account`, `change` |
| `webhook.test` | You sent a test event. | `endpointId`, `message` |

`conversation.created` is sent once per conversation, when a live message or send starts it, and not for imported history: `startedBy` is `customer` or `workspace`, whoever wrote first. The other events about a conversation are sent whoever makes the change. `change` has the values before and after, and `conversation` is the conversation when Chatwise prepared the event, so it can already show a later change.

Each [event's page](https://chatwise.so/docs/webhooks/events) says when exactly it is sent, and when not. **Don't rely on the order.** A message's events can arrive in any order, and some never do: `message.read` can come before `message.delivered`, or not at all, when the customer turned read receipts off.

### Test, rotate and redeliver

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise();
const endpointId = 'we_01JE2Z3K8Q9V7W5X4Y3Z2A1B0C';

// Sends a webhook.test event now, and says what your endpoint answered.
const { delivered, statusCode, error } = await chatwise.webhookEndpoints.test(endpointId);
console.log(delivered, statusCode, error);

// For 24 hours deliveries are signed with both secrets, so you can switch without missing any.
const { signingSecret, previousSecretExpiresAt } = await chatwise.webhookEndpoints.rotateSecret(endpointId);
console.log(signingSecret.length, previousSecretExpiresAt);

// What was sent in the last 30 days, and sending it again.
for await (const delivery of chatwise.webhookDeliveries.list(endpointId, { status: 'FAILED' })) {
  const { attemptLog } = await chatwise.webhookDeliveries.get(delivery.id);
  console.log(delivery.eventType, delivery.lastError, attemptLog.length);
  await chatwise.webhookDeliveries.redeliver(delivery.id);
}

// How its deliveries are going. Chatwise leaves an endpoint that is unavailable alone for a while: until
// backoffUntil, which is null when it isn't waiting. A test that succeeds ends the wait.
const { status, health } = await chatwise.webhookEndpoints.get(endpointId);
console.log(status, health.consecutiveFailures, health.lastSuccessAt, health.backoffUntil);

// Pause it, and delete it.
await chatwise.webhookEndpoints.update(endpointId, { status: 'PAUSED' });
await chatwise.webhookEndpoints.delete(endpointId);
```

## Errors

Everything the SDK throws is a `ChatwiseError`. An answer that isn't a success is an `APIError`, with a class for each status:

```ts
import { APIError, BadRequestError, Chatwise, ConflictError, NotFoundError, RateLimitError } from '@chatwise/node';

const chatwise = new Chatwise();

try {
  await chatwise.conversations.get('404');
} catch (error) {
  if (error instanceof NotFoundError) {
    console.log('There is no such conversation.');
  } else if (error instanceof BadRequestError) {
    for (const { path, message } of error.fieldErrors) console.log(path, message);
  } else if (error instanceof ConflictError) {
    console.log(error.code); // Such as TEMPLATE_EXISTS.
  } else if (error instanceof RateLimitError) {
    console.log(`Wait ${error.retryAfterMs} ms.`);
  } else if (error instanceof APIError) {
    console.log(error.status, error.message, error.errorId); // Quote errorId to support.
  } else {
    throw error;
  }
}
```

| Class | When |
| --- | --- |
| `BadRequestError` | 400: something in the request is invalid. `fieldErrors` says what. |
| `AuthenticationError` | 401: the key is missing, invalid, expired or revoked. With the message `Invalid API key`, Chatwise couldn't check it: try again. |
| `PaymentRequiredError` | 402: sending is paused for the workspace, or its subscription needs attention. |
| `PermissionDeniedError` | 403: the key lacks a scope, WhatsApp has to be reconnected, or the key's creator may not send replies or reactions (`SEND_NOT_PERMITTED`), pause the AI (`AI_PAUSE_NOT_PERMITTED`) or make other changes (`CHANGE_NOT_PERMITTED`) any more. |
| `NotFoundError` | 404: it doesn't exist in the key's workspace. |
| `ConflictError` | 409: it conflicts with an earlier request, or with how things are now. `code` says how, such as `REPLY_WINDOW_CLOSED` or `TEMPLATE_EXISTS`, or `CONVERSATION_CHANGED`, `CONTEXT_CONFLICT` and `AUTOMATION_CHANGED` when something changed since you read it. |
| `ReplyOwnershipChangedError` | Deprecated, and not thrown any more: the API no longer refuses a reply with `REPLY_OWNERSHIP_CHANGED`. It is still exported, so that code which checks for it compiles. Remove those checks. |
| `PayloadTooLargeError` | 413: the request is larger than 100 KB. |
| `UnprocessableEntityError` | 422: the channel refused a reply, or its file can't be downloaded or sent. `code` says which. |
| `RateLimitError` | 429: more than 120 requests in a minute with this key, the default limit, or too many [replies or files](https://chatwise.so/docs/rate-limits#replies). |
| `ServerError` | 5xx: something failed or is busy in Chatwise or at the channel, or WhatsApp refused a template. With the code `SEND_OUTCOME_UNKNOWN`, a reply [may have been sent](#reply-to-a-customer). |
| `ConnectionError` | There was no complete answer. `RequestTimeoutError` is one, when it took too long. |
| `RequestAbortedError` | Your `signal` aborted the request. |
| `WebhookVerificationError` | `verifyWebhook` refused the request. |

An answer far larger than the API's isn't read to its end: an error then has an empty `body`, and a success is a `ConnectionError`.

Every `APIError` has `status`, `message`, `code`, `fieldErrors`, `errorId`, `retryAfterMs`, `method`, `path` and `body`. No error contains your API key.

## Retries and timeouts

A failed call is retried up to twice, if that is safe. A 401 never is, also for a reply:

| | After a 429 | After a 5xx, a network error or a timeout |
| --- | --- | --- |
| Reads | Retried | Retried |
| Replies and reactions | Retried | Retried, with the same `idempotencyKey`: the route recognizes a repeat. So is a 409 with the code `SEND_IN_PROGRESS`. Not if the code is `SEND_OUTCOME_UNKNOWN` |
| Creating a template | Retried | Retried: the route recognizes a repeat. Not if the answer has a `code`, which says what to do. `TEMPLATE_SUBMISSION_IN_PROGRESS` means to call again later |
| Sending a template, and every other change, such as resolving or assigning a conversation | Retried: it wasn't carried out | **Not retried**: it may have been carried out |

It waits longer each time, and as long as `Retry-After` says: 60 seconds when you are over the rate limit. A wait of more than 90 seconds isn't waited out: the call fails with the error. Where a call can't take that long, pass `maxRetries: 0`. **After sending a template fails with anything but an `APIError` with a 4xx status, it may have been sent,** even if the conversation doesn't show it. Check before you send again.

**A reply is different,** because it can be repeated: [call it again](#reply-to-a-customer), with the same key.

**A file isn't always ready at once.** `MEDIA_PROCESSING` and `MEDIA_BUSY` say to repeat the request until it is. `messages.reply` does, as `Retry-After` says, as long as the next request begins within `mediaTimeoutMs` of the call. That is ten minutes by default, and 0 with `maxRetries: 0`, which makes one request. These repeats don't count as retries, and the count of retries starts again after each. Leave `timeoutMs` at a minute for a file: a request waits up to 25 seconds for it, and then sends it.

**A video on Messenger can take longer to send than the retries last.** Facebook fetches it, and if that takes [more than 30 seconds](https://chatwise.so/docs/replies#when-messenger-takes-long), the request answers `SEND_IN_PROGRESS` and Chatwise goes on sending it. The call throws that when its retries are used up. Make it again within a minute, with the same `idempotencyKey`: if Facebook refused the video, only the repeats of the next minute are told, and a later one sends it again. Or pass a higher `maxRetries`, up to 10.

Each attempt may take 60 seconds. Change that for every call, or for one, or pass a signal:

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise({ timeoutMs: 20_000, maxRetries: 4 });

const controller = new AbortController();
process.once('SIGTERM', () => controller.abort());

const page = await chatwise.messages.list({ limit: 100 }, {
  signal: controller.signal, // Also ends the waits between attempts.
  timeoutMs: 5000,
  maxRetries: 0,
});
console.log(page.data.length);
```

## Methods and scopes

A key can do only what its scopes allow. There are five areas, each with a read and a write scope: `inbox` (conversations and messages), `templates`, `webhooks`, `automations` and `mcp`. In the dashboard, **All features** gives a key all of them. Keys made with the older names (`conversations:read`, `messages:read`, `messages:send`, `messages:reply`, `conversations:write`) keep working as `inbox:read` and `inbox:write`.

| Method | Scopes |
| --- | --- |
| `conversations.list(params?)` | `inbox:read` |
| `conversations.get(conversationId)` | `inbox:read` |
| `conversations.pauseAi(conversationId, { minutes })` | `inbox:write` |
| `conversations.resumeAi(conversationId)` | `inbox:write` |
| `conversations.getCustomer(conversationId)` | `inbox:read` |
| `conversations.setStatus(conversationId, { status })` | `inbox:write` |
| `conversations.assign(conversationId, { assigneeId })` | `inbox:write` |
| `conversations.markRead(conversationId, params?)` | `inbox:write` |
| `conversations.getContext(conversationId)` | `inbox:read` |
| `conversations.updateContext(conversationId, { text, expectedRevision })` | `inbox:write` |
| `messages.list(params?)` | `inbox:read` |
| `messages.listInConversation(conversationId, params?)` | `inbox:read` |
| `messages.get(conversationId, messageId)` | `inbox:read` |
| `messages.listFiles(conversationId, messageId)` | `inbox:read` |
| `messages.reply(conversationId, params, { idempotencyKey })` | `inbox:write` |
| `messages.react(conversationId, messageId, { emoji }, { idempotencyKey })` | `inbox:write` |
| `messages.send(params)` | `inbox:write` |
| `categories.list()` | `inbox:read` |
| `teamMembers.list()` | `inbox:read` |
| `inboxMetrics.get(params)` | `inbox:read` |
| `whatsappTemplates.list(params?)` | `templates:read` |
| `whatsappTemplates.get(templateId)` | `templates:read` |
| `whatsappTemplates.create(params, { idempotencyKey }?)` | `templates:write` |
| `whatsappTemplates.send(params)` | `inbox:write` |
| `automations.listInstagramPosts(params?)` | `automations:read` |
| `automations.getCommentToDm(params?)` | `automations:read` |
| `automations.saveCommentToDm(params)` | `automations:write` |
| `webhookEndpoints.list()` | `webhooks:read` |
| `webhookEndpoints.create(params)` | `webhooks:write` |
| `webhookEndpoints.get(endpointId)` | `webhooks:read` |
| `webhookEndpoints.update(endpointId, params)` | `webhooks:write` |
| `webhookEndpoints.delete(endpointId)` | `webhooks:write` |
| `webhookEndpoints.test(endpointId)` | `webhooks:write` |
| `webhookEndpoints.rotateSecret(endpointId)` | `webhooks:write` |
| `webhookDeliveries.list(endpointId, params?)` | `webhooks:read` |
| `webhookDeliveries.get(deliveryId)` | `webhooks:read` |
| `webhookDeliveries.redeliver(deliveryId)` | `webhooks:write` |
| `webhookEventTypes.list()` | `webhooks:read` |

Every method takes `{ signal, timeoutMs, maxRetries }` as its last argument. Lists with pages return a page when awaited, and their items when iterated over. `categories.list()`, `teamMembers.list()`, `webhookEndpoints.list()` and `webhookEventTypes.list()` are short, and return an array. `automations.listInstagramPosts()` returns one page of posts and the number of the next one.

## Options

```ts
import { Chatwise } from '@chatwise/node';

const chatwise = new Chatwise({
  apiKey: process.env.CHATWISE_API_KEY, // The default.
  baseUrl: 'https://api.chatwise.so', // The default.
  timeoutMs: 60_000, // The default, for each attempt.
  maxRetries: 2, // The default.
  // Your own fetch, for a proxy or for tests. It receives the key, in the Authorization header.
  fetch: (url, init) => fetch(url, init),
});

console.log(await chatwise.webhookEventTypes.list());
```

The key isn't on the client, so logging a client doesn't show it. Redirects aren't followed, and `baseUrl` must be `https` unless it is this machine, so the key isn't sent anywhere else.

## TypeScript and CommonJS

The types need TypeScript 5.0 or later, and neither the DOM's nor Node's types. In CommonJS:

```js
const { Chatwise } = require('@chatwise/node');

const chatwise = new Chatwise();
chatwise.webhookEndpoints.list().then((endpoints) => console.log(endpoints.length));
```

Values and fields the API adds later reach you as they are, and the types allow for them: a channel or a status you don't know is a string. New events and fields can arrive in any version of the API, so ignore what you don't know.

## Help

- [API documentation](https://chatwise.so/docs), [webhooks](https://chatwise.so/docs/webhooks) and the [changelog](https://github.com/vectorscalelabs/chatwise-node/blob/main/CHANGELOG.md).
- [Report a problem](https://github.com/vectorscalelabs/chatwise-node/issues) with this package. Leave out API keys, signing secrets and customers' messages. To report a security problem, see [SECURITY.md](https://github.com/vectorscalelabs/chatwise-node/blob/main/SECURITY.md).

Copyright 2026 VECTORSCALE LABS PRIVATE LIMITED. [Apache License 2.0](https://github.com/vectorscalelabs/chatwise-node/blob/main/LICENSE).
