# Changelog

What changed in each version of `@chatwise/node`. Versions follow [semantic versioning](https://semver.org): before 1.0.0 a minor version can change what your code has to do, and says so here.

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
