# Examples

Each file is a program of its own. The tests compile and run every one of them.

| File | What it does |
| --- | --- |
| [read-inbox.ts](./read-inbox.ts) | Reads the latest open conversations and their last messages. |
| [copy-messages.ts](./copy-messages.ts) | Copies new messages on a schedule. |
| [reply.ts](./reply.ts) | Answers a message with a text and a file, and says what to do when that fails. |
| [download-files.ts](./download-files.ts) | Downloads the files a customer sent. |
| [hand-over.ts](./hand-over.ts) | Hands a conversation to a person by pausing the AI on it, and resumes it. |
| [send-template.ts](./send-template.ts) | Finds an approved WhatsApp template and sends it. |
| [create-webhook-endpoint.ts](./create-webhook-endpoint.ts) | Creates a webhook endpoint and tests it. |
| [redeliver-failed.ts](./redeliver-failed.ts) | Sends failed deliveries again. |
| [express.ts](./express.ts) | Receives webhooks with Express. |
| [next-route.ts](./next-route.ts) | Receives webhooks with a Next.js route handler. |
| [hono.ts](./hono.ts) | Receives webhooks with Hono. |

To run one, with Node 22.18 or later:

```bash
npm install @chatwise/node
CHATWISE_API_KEY='your key' node read-inbox.ts
```
