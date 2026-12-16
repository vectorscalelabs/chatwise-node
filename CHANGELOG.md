# Changelog

What changed in each version of `@chatwise/node`. Versions follow [semantic versioning](https://semver.org): before 1.0.0 a minor version can change what your code has to do, and says so here.

## 0.1.11

- The webhook event `conversation.created`: a conversation started, because the customer wrote first or the workspace wrote to someone it had no conversation with on that account. It has the `conversation`, its `account`, and `startedBy`, `customer` or `workspace`. It is sent once per conversation, on every channel, when a live message or send starts it, and not for imported history. Its first message has its own `message.received` or `message.sent` event, which can arrive before it. Until 0.1.10 it reached you as an `UnknownWebhookEvent`.
- A `conversation.category_changed` event's `change.source` is null when the category was cleared, or when Chatwise doesn't know who set it. Only the description changed.

## 0.1.10

- Webhook events about conversations: `conversation.resolved`, `conversation.reopened`, `conversation.assignee_changed`, `conversation.category_changed` and `conversation.priority_changed`. Each has the `conversation`, its `account`, and `change`: the `field` that changed, its value `from` and `to`, and for a resolve its `reason` (`manual`, `reply_window_expired` or `automation`), for a category its `source` (`ai` or `manual`). They are sent whoever makes the change, on every channel. Until 0.1.9 they reached you as an `UnknownWebhookEvent`.
- A `Conversation` has `assignee` (`{ id, name }` or null), `category` (`{ id, name }` or null) and `priority` (`low`, `medium`, `high`, `urgent` or null). `conversations.get` and `conversations.list` return them, and so do webhook events. In the events of a message, they are missing from events prepared before Chatwise added them, also when retried or redelivered.

## 0.1.9

- `conversations.getCustomer` returns `whatsappMarketing`: what Chatwise recorded about sending the customer WhatsApp marketing messages. `status` is `opted_in`, `opted_out` or null when nothing is recorded; `source` says where it came from (`whatsapp_stopped` when WhatsApp refused a marketing message with error 131050, `whatsapp_preferences` when they turned marketing off or on in WhatsApp, `whatsapp_stop_button` when they tapped a broadcast's stop button, `broadcast_confirmed` when an admin confirmed their opt-in when sending a broadcast); `recordedAt` is when; and `notForMarketing` is true when the workspace tagged them "Not for WhatsApp marketing". `messages.send` and `whatsappTemplates.send` don't check it: honoring consent and opt-outs is the caller's responsibility, so check it before sending a `MARKETING` template.
- The README's scopes follow the API's five areas, `inbox`, `templates`, `webhooks`, `automations` and `mcp`, each with `:read` and `:write`. The older names still work. Subscribing a webhook endpoint to `message.*` events, and reading or redelivering their deliveries, no longer needs a messages scope besides `webhooks:read` or `webhooks:write`.

## 0.1.8

- A `Message` has `status`, `statusAt` and `error`: where a message from the workspace has got to (`pending`, `sent`, `delivered`, `read`, `failed`, or `unknown` when Chatwise has no status for it), when it got there, and for a `failed` one why, as the channel reported it, in the same form as a `message.failed` event's `error`. The status is the furthest its receipts took it, whatever order they came in. Channels report different receipts: `delivered` on WhatsApp and Messenger, `read` on WhatsApp, Instagram and Messenger, `failed` on WhatsApp only, and none on Website Chat. They are null for messages from the customer. `messages.get`, `messages.list` and `messages.listInConversation` return them.
- A webhook event's `data.message` is a `WebhookMessage`: a `Message` with the status from when the event was prepared, so a `message.sent` event can already say `delivered`, or `unknown`. An event prepared before Chatwise added the three fields, in December 2026, doesn't have them, also when it is retried or redelivered, so they are optional there.

## 0.1.7

- `conversations.setStatus(conversationId, { status, expectedLatestMessageId })` resolves or reopens a conversation. With `expectedLatestMessageId`, the latest message you saw, or null for none, it throws a `ConflictError` with the code `CONVERSATION_CHANGED` and changes nothing when a newer one arrived. `conversations.assign(conversationId, { assigneeId })` assigns it to a member, and `conversations.markRead(conversationId, { throughMessageId }?)` marks it read for the key's creator, which on WhatsApp sends the customer a read receipt unless the workspace turned them off. They need the new scope `conversations:write`.
- `conversations.getContext(conversationId)` reads a conversation's shared context, up to 16,000 characters that programs and AI clients keep there, and `conversations.updateContext(conversationId, { text, expectedRevision })` replaces or clears it: when someone changed it since you read it, it throws a `ConflictError` with the code `CONTEXT_CONFLICT`. Reading needs `conversations:read`, changing `conversations:write`.
- `conversations.getCustomer(conversationId)` reads a conversation's customer, with its category, its assignee and when the customer last wrote. `categories.list()` and `teamMembers.list()` list the workspace's categories and the members conversations can be assigned to, and `inboxMetrics.get({ from, to, channel?, groupBy? })` counts conversations in a time range, also by category, assignee or channel. They need `conversations:read`.
- `messages.react(conversationId, messageId, { emoji }, { idempotencyKey })` reacts to a customer's WhatsApp message, or removes the reaction with an empty emoji. It needs `messages:reply`. Like `messages.reply`, it takes an `idempotencyKey`, with which a repeat sends nothing, so it is retried like a reply.
- `automations.listInstagramPosts({ page?, limit?, accountId? })` lists the synced Instagram posts, a page at a time: pass `nextPage` as `page`. `automations.getCommentToDm({ postId?, accountId? })` reads a post's or an account's Comment-to-DM rule, and `automations.saveCommentToDm({ postId, expectedRevision, settings })` creates or changes one, or throws a `ConflictError` with the code `AUTOMATION_CHANGED` when it changed since you read it. They need the new scopes `automations:read` and `automations:write`.
- The changes are made for the person who created the API key, who must be an admin or owner of the workspace: otherwise they throw a `PermissionDeniedError` with the code `CHANGE_NOT_PERMITTED` (`SEND_NOT_PERMITTED` for a reaction). Those without an `idempotencyKey` are retried only after a 429.
- New types for the requests and answers of these methods, such as `Category`, `TeamMember`, `SetConversationStatusParams` and `GetInboxMetricsResult`.

## 0.1.6

- `conversations.pauseAi(conversationId, { minutes })` pauses the AI agents the workspace set up in Chatwise on a conversation, for 15 to 43,200 minutes or, with `minutes: null`, until someone resumes them, to hand it to a person. `conversations.resumeAi(conversationId)` resumes them, whoever paused them. Both need `messages:reply`, and the key's creator must be an admin or owner of the workspace: otherwise they throw a `PermissionDeniedError` with the code `AI_PAUSE_NOT_PERMITTED`. They answer with the pause, not the conversation, and as changes they are retried only after a 429. `examples/hand-over.ts` uses them.
- A conversation has `aiPaused` and `aiPausedUntil`: whether the AI is paused on it, and until when (null while it lasts until someone resumes it). Only Chatwise's own AI agents obey the pause: nothing in the API is refused because of it. A webhook event's `data.conversation` has them too, except an event prepared before Chatwise added them, in December 2026, also when it is retried or redelivered.
- The API no longer refuses a reply with `REPLY_OWNERSHIP_CHANGED`: a reply is sent whoever else is in the conversation, an AI agent, a teammate or a pause of the AI. `ReplyOwnershipChangedError` is deprecated and isn't thrown any more. It stays exported, so that code which checks for it compiles. `examples/reply.ts` no longer handles it.

## 0.1.5

- `SendMessageResult.from` is always there: `messages.send` returns the WhatsApp number that sent the template. The API now refuses a send by id without a `templateId` (`TEMPLATE_ID_REQUIRED`) or on Instagram (`CHANNEL_NOT_SUPPORTED`), with a 400, where it used to answer 201 and send nothing. `messages.send` refused both before asking the API, and still does.
- `WebhookDeliveryDetails.attemptLog` is oldest first, and each attempt has `run`: 1 for the first run, then one more for each redelivery, whose attempts are numbered from 1 again. There is no need to sort them by `startedAt` any more.
- `messages.send` and `whatsappTemplates.send` are refused with a `BadRequestError` when a text has a NUL character or half of a character that was cut in two (an unpaired surrogate). `fieldErrors` names the field, and nothing was sent. The types' comments say so.
- The types' comments have the API's current words: a WhatsApp template sent with the API isn't held back while an AI agent or a teammate has the conversation, and `message.sent` comes also from the AI agents the workspace set up in Chatwise.

## 0.1.4

- `ReplyOwnershipChangedError`, a `ConflictError`, for a reply the API refuses with `REPLY_OWNERSHIP_CHANGED`: on WhatsApp, Instagram or Website Chat one of the AI agents the workspace set up in Chatwise is still answering the customer, or a teammate has taken the conversation over. Nothing was sent, and `messages.reply` doesn't retry it. Resolving the conversation releases both holds. WhatsApp templates sent with this SDK aren't held.
- `examples/reply.ts` treats it as one to call again later, not as a refusal.

## 0.1.3

- `messages.reply` answers in Website Chat conversations too, with a text or an image, whose caption is the text of the same message. `messages.listFiles` lists a Website Chat message's picture. The API does both since December 2026.
- A conversation has `accountId`, the account it is on, and `conversations.list` and `messages.list` take `accountId` to read one account's. Their `channel` takes `WEBSITE_CHAT`.
- On Website Chat, `participant.email` and `participant.phoneNumber` are what the visitor typed in the chat's form, and a message's `attachments` list its picture.
- `SendReplyResult.channel` can be `WEBSITE_CHAT`.

## 0.1.2

- The README names the copyright holder by its legal name, VECTORSCALE LABS PRIVATE LIMITED. The code is the same as in 0.1.1.

## 0.1.1

- `messages.reply` answers a customer in a WhatsApp, Instagram or Messenger conversation, with a text or a file. It takes an `idempotencyKey`, which makes it safe to repeat, so it is retried like a read. It waits for a file that takes longer to prepare, for as long as `mediaTimeoutMs` says.
- `messages.listFiles` lists a message's files, with links to download them.
- The types' comments and the README cover files on Messenger, which the API sends and lists since December 2026.
- `UnprocessableEntityError` for a 422. It is an `APIError`, as a 422 was before.

## 0.1.0

The first version.

- A client for every route of the Chatwise API: conversations, messages, WhatsApp templates, webhook endpoints, deliveries and event types.
- Lists you can iterate over or read page by page.
- Typed errors, timeouts, abort signals, and retries only where repeating a request is safe.
- `verifyWebhook`, which checks a webhook's signature and returns a typed event: messages received, sent, delivered, read and failed, and comments on Instagram posts.
