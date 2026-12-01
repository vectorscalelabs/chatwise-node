# Changelog

What changed in each version of `@chatwise/node`. Versions follow [semantic versioning](https://semver.org): before 1.0.0 a minor version can change what your code has to do, and says so here.

## 0.1.0

The first version.

- A client for every route of the Chatwise API: conversations, messages, WhatsApp templates, webhook endpoints, deliveries and event types.
- Lists you can iterate over or read page by page.
- Typed errors, timeouts, abort signals, and retries only where repeating a request is safe.
- `verifyWebhook`, which checks a webhook's signature and returns a typed event: messages received, sent, delivered, read and failed, and comments on Instagram posts.
