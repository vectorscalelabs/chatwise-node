// Never run: `npm run typecheck` and the package check compile it. It is how the types must behave.
import type { IncomingMessage } from 'node:http';
import {
  APIError, Chatwise, RateLimitError, verifyWebhook, WebhookVerificationError,
  type Category, type CommentReceivedEventData, type Conversation, type ConversationAssigneeChangedEventData,
  type ConversationCategoryChangedEventData, type ConversationCreatedEventData, type ConversationPriorityChangedEventData, type ConversationResolvedEventData, type FetchLike, type GetConversationContextResult,
  type KnownWebhookEventType, type ListInstagramPostsResult, type Message, type MessageEventData, type MessageFailedEventData, type MessageFile,
  type MessageReceivedEvent, type Page, type PagePromise, type PauseConversationAiParams, type PauseConversationAiResult, type ReactToMessageResult,
  type ReplyMedia, type ResumeConversationAiResult, type SendReplyParams, type SendReplyResult, type TeamMember, type UnknownWebhookEvent,
  type UpdateConversationContextResult, type WebhookEndpoint, type WebhookEvent, type WebhookEventType, type WebhookHeaders, type WhatsappTemplate,
  type WhatsappTemplateComponent,
} from '@chatwise/node';

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
const same = <A, B>(_is: Same<A, B>) => {};

export function client(): Chatwise {
  new Chatwise();
  new Chatwise({});
  new Chatwise({ apiKey: process.env.CHATWISE_API_KEY, baseUrl: undefined, timeoutMs: 1000, maxRetries: 0, fetch });
  // @ts-expect-error: a typo
  new Chatwise({ apikey: 'x' });
  // @ts-expect-error: the key is nowhere on the client
  void new Chatwise().apiKey;
  const own: FetchLike = async (url, init) => fetch(url, init);
  return new Chatwise({ fetch: own });
}

export async function lists(chatwise: Chatwise) {
  const list = chatwise.conversations.list({ channel: 'WHATSAPP', status: undefined, from: new Date(), limit: 10 }, { signal: AbortSignal.timeout(10) });
  same<typeof list, PagePromise<Conversation>>(true);
  const page = await list;
  same<typeof page, Page<Conversation>>(true);
  same<typeof page.nextCursor, string | null>(true);
  for await (const conversation of list) same<typeof conversation, Conversation>(true);
  for await (const one of list.pages()) same<typeof one, Page<Conversation>>(true);
  const all = await Promise.all([list, chatwise.messages.list(), chatwise.whatsappTemplates.list({ sendable: true })]);
  same<typeof all, [Page<Conversation>, Page<Message>, Page<WhatsappTemplate>]>(true);
  const endpoints = await chatwise.webhookEndpoints.list();
  same<typeof endpoints, WebhookEndpoint[]>(true);

  // @ts-expect-error: ids are strings
  await chatwise.conversations.get(1234);
  // Every channel, and an account, since the API filters by them (December 2026).
  chatwise.conversations.list({ channel: 'WEBSITE_CHAT', accountId: '11' });
  chatwise.messages.list({ channel: 'MESSENGER', accountId: '11' });
  // @ts-expect-error: not a channel
  chatwise.conversations.list({ channel: 'EMAIL' });
  // @ts-expect-error: ids are strings
  chatwise.conversations.list({ accountId: 11 });
  // @ts-expect-error: a typo
  chatwise.conversations.list({ chanel: 'WHATSAPP' });
  // @ts-expect-error: a typo
  await chatwise.conversations.get('1', { timeout: 10 });
}

export async function conversations(chatwise: Chatwise) {
  const conversation = await chatwise.conversations.get('1234');
  same<typeof conversation.id, string>(true);
  same<typeof conversation.lastMessageAt, string | null>(true);
  // A channel added later is a string too.
  const channel: string = conversation.channel;
  switch (conversation.channel) {
    case 'WHATSAPP':
    case 'WEBSITE_CHAT':
      return channel;
    default:
      return conversation.channel.toLowerCase();
  }
}

export async function aiPause(chatwise: Chatwise, minutes: number | null) {
  const conversation = await chatwise.conversations.get('1234');
  same<[typeof conversation.aiPaused, typeof conversation.aiPausedUntil], [boolean, string | null]>(true);
  const paused = await chatwise.conversations.pauseAi('1234', { minutes }, { maxRetries: 0 });
  same<typeof paused, PauseConversationAiResult>(true);
  same<PauseConversationAiParams, { minutes: number | null }>(true);
  await chatwise.conversations.pauseAi('1234', { minutes: null });
  const resumed = await chatwise.conversations.resumeAi('1234', { signal: AbortSignal.timeout(10) });
  same<typeof resumed, ResumeConversationAiResult>(true);
  // The same, so that one function can take either.
  const either: PauseConversationAiResult = resumed;
  same<typeof either.aiPausedUntil, string | null>(true);
  // @ts-expect-error: how long has to be said, or null until someone resumes it
  await chatwise.conversations.pauseAi('1234', {});
  // @ts-expect-error: undefined isn't null
  await chatwise.conversations.pauseAi('1234', { minutes: undefined });
  // @ts-expect-error: a number of minutes, not a string
  await chatwise.conversations.pauseAi('1234', { minutes: '60' });
  // @ts-expect-error: a typo
  await chatwise.conversations.pauseAi('1234', { minute: 60 });
  // @ts-expect-error: ids are strings
  await chatwise.conversations.resumeAi(1234);
  // @ts-expect-error: resuming takes no body
  await chatwise.conversations.resumeAi('1234', { minutes: null });
  return paused.aiPaused && either.conversationId;
}

export async function inboxActions(chatwise: Chatwise, latest: Message | undefined) {
  await chatwise.conversations.setStatus('1234', { status: 'resolved', expectedLatestMessageId: latest?.id ?? null });
  await chatwise.conversations.setStatus('1234', { status: 'open' }, { maxRetries: 0 });
  // @ts-expect-error: what to set it to has to be said
  await chatwise.conversations.setStatus('1234', { expectedLatestMessageId: '5680' });
  // @ts-expect-error: not a status
  await chatwise.conversations.setStatus('1234', { status: 'closed' });
  const { assignee } = await chatwise.conversations.assign('1234', { assigneeId: '77' });
  same<typeof assignee, { id: string; name: string } | null>(true);
  // @ts-expect-error: ids are strings
  await chatwise.conversations.assign('1234', { assigneeId: 77 });
  await chatwise.conversations.markRead('1234');
  await chatwise.conversations.markRead('1234', {}, { signal: AbortSignal.timeout(10) });
  const read = await chatwise.conversations.markRead('1234', { throughMessageId: '5678' });
  same<typeof read.lastReadMessageId, string | null>(true);

  const context = await chatwise.conversations.getContext('1234');
  same<typeof context.text, string | null>(true);
  // The same, so that one function can take either.
  const either: GetConversationContextResult = await chatwise.conversations.updateContext('1234', { text: null, expectedRevision: context.revision });
  same<UpdateConversationContextResult, typeof either>(true);
  // @ts-expect-error: a change needs the revision it was read at
  await chatwise.conversations.updateContext('1234', { text: 'Order 1042.' });
  // @ts-expect-error: undefined isn't null, which clears it
  await chatwise.conversations.updateContext('1234', { text: undefined, expectedRevision: 3 });

  const customer = await chatwise.conversations.getCustomer('1234');
  same<typeof customer.category, { id: string; name: string } | null>(true);
  const categories = await chatwise.categories.list();
  same<typeof categories, Category[]>(true);
  const members = await chatwise.teamMembers.list();
  same<typeof members, TeamMember[]>(true);

  const metrics = await chatwise.inboxMetrics.get({ from: new Date(), to: '2026-11-08T00:00:00Z', channel: 'WEBSITE_CHAT', groupBy: 'assignee' });
  same<typeof metrics.groups[number]['id'], string | null>(true);
  // @ts-expect-error: a range has to be said
  await chatwise.inboxMetrics.get({ from: new Date() });
  // @ts-expect-error: not something to group by
  await chatwise.inboxMetrics.get({ from: new Date(), to: new Date(), groupBy: 'status' });

  const reaction = await chatwise.messages.react('1234', '5678', { emoji: '' }, { idempotencyKey: 'react-5678-1', maxRetries: 1 });
  same<typeof reaction, ReactToMessageResult>(true);
  // @ts-expect-error: without a key a repeat would send it twice
  await chatwise.messages.react('1234', '5678', { emoji: '👍' });
  // @ts-expect-error: other options don't stand in for a key
  await chatwise.messages.react('1234', '5678', { emoji: '👍' }, { maxRetries: 1 });
  // @ts-expect-error: only a reply waits for a file
  await chatwise.messages.react('1234', '5678', { emoji: '👍' }, { idempotencyKey: 'react-5678-1', mediaTimeoutMs: 0 });

  // `nextPage` is a number, and can be passed back as it is.
  const page: ListInstagramPostsResult = await chatwise.automations.listInstagramPosts({ limit: 50 });
  if (page.nextPage !== null) await chatwise.automations.listInstagramPosts({ page: page.nextPage, accountId: '12' });
  await chatwise.automations.listInstagramPosts({ page: '2' });
  // @ts-expect-error: account ids are strings
  await chatwise.automations.listInstagramPosts({ accountId: 12 });
  const { rule } = await chatwise.automations.getCommentToDm({ accountId: '12' });
  await chatwise.automations.saveCommentToDm({ postId: null, accountId: '12', expectedRevision: rule?.revision ?? null, settings: { name: null, isActive: false } });
  // @ts-expect-error: a new rule's revision is null, which has to be said
  await chatwise.automations.saveCommentToDm({ postId: '17900000000000003', settings: { isActive: true } });
  // @ts-expect-error: not a trigger
  await chatwise.automations.saveCommentToDm({ postId: null, expectedRevision: null, settings: { triggerType: 'mentions' } });
  return customer.name ?? metrics.totalConversations;
}

export async function sending(chatwise: Chatwise) {
  const byId = await chatwise.messages.send({ to: '12025550147', templateId: '1' });
  same<typeof byId.from, string>(true);
  await chatwise.messages.send({ to: '12025550147', templateId: '1', channel: 'WHATSAPP', from: undefined });
  // @ts-expect-error: without a template the API sends nothing (TEMPLATE_ID_REQUIRED)
  await chatwise.messages.send({ to: '12025550147' });
  // @ts-expect-error: on another channel the API sends nothing (CHANNEL_NOT_SUPPORTED)
  await chatwise.messages.send({ to: '12025550147', templateId: '1', channel: 'INSTAGRAM' });
  const sent = await chatwise.whatsappTemplates.send({
    phoneNumber: '12025550147', templateName: 'order_ready',
    templateComponents: [
      { type: 'header', parameters: [{ type: 'image', image: { link: 'https://example.com/a.png' } }] },
      { type: 'body', parameters: [{ type: 'currency', currency: { fallbackValue: '$12.50', code: 'USD', amount1000: 12500 } }] },
      { type: 'header', parameters: [{ type: 'document', document: { id: '1', filename: 'invoice.pdf' } }] },
      { type: 'header', parameters: [{ type: 'video', video: { link: 'https://example.com/a.mp4', id: undefined } }] },
      { type: 'button', subType: 'url', index: 0, parameters: [{ type: 'text', text: 'a-1042' }] },
      { type: 'button', subType: 'quick_reply', index: 1, parameters: [{ type: 'payload', payload: 'yes' }] },
      { type: 'button', subType: 'copy_code', index: 2, parameters: [{ type: 'coupon_code', couponCode: 'SAVE10' }] },
    ],
  });
  same<typeof sent.from, string>(true);
  // @ts-expect-error: a header takes no currency
  await chatwise.whatsappTemplates.send({ phoneNumber: '1', templateName: 'a', templateComponents: [{ type: 'header', parameters: [{ type: 'currency' }] }] });
  await chatwise.whatsappTemplates.create({
    name: 'code', language: 'en_US', category: 'AUTHENTICATION', authentication: { codeExpirationMinutes: 10 },
  }, { idempotencyKey: 'code-v1', maxRetries: 1 });
  // @ts-expect-error: an authentication template has no components
  await chatwise.whatsappTemplates.create({ name: 'code', language: 'en_US', category: 'AUTHENTICATION', components: { body: { text: 'x' } } });
  // @ts-expect-error: a send has no idempotency key
  await chatwise.whatsappTemplates.send({ phoneNumber: '1', templateName: 'a' }, { idempotencyKey: 'x' });
}

export async function replies(chatwise: Chatwise, text: string | undefined, media: ReplyMedia, either: SendReplyParams) {
  const idempotencyKey = 'reply-1042';
  const sent = await chatwise.messages.reply('1234', { text: 'Yes.' }, { idempotencyKey });
  same<typeof sent, SendReplyResult>(true);
  await chatwise.messages.reply('1234', { media: { url: 'https://example.com/a.pdf', fileName: undefined } }, { idempotencyKey, mediaTimeoutMs: 0, timeoutMs: 1000, maxRetries: 0 });
  await chatwise.messages.reply('1234', text === undefined ? { media } : { text }, { idempotencyKey, signal: AbortSignal.timeout(10), mediaTimeoutMs: undefined });
  await chatwise.messages.reply('1234', { text: 'Yes.', media: undefined }, { idempotencyKey });
  await chatwise.messages.reply('1234', either, { idempotencyKey });
  // @ts-expect-error: without a key a repeat would send it twice
  await chatwise.messages.reply('1234', { text: 'Yes.' });
  // @ts-expect-error: undefined is no key
  await chatwise.messages.reply('1234', { text: 'Yes.' }, { idempotencyKey: undefined });
  // @ts-expect-error: a reply is one message
  await chatwise.messages.reply('1234', { text: 'Yes.', media }, { idempotencyKey });
  const both = { text: 'Yes.', media };
  // @ts-expect-error: not from a variable either
  await chatwise.messages.reply('1234', both, { idempotencyKey });
  // @ts-expect-error: other options don't stand in for a key
  await chatwise.messages.reply('1234', { text: 'Yes.' }, { maxRetries: 1 });
  // @ts-expect-error: neither a text nor a file
  await chatwise.messages.reply('1234', {}, { idempotencyKey });
  // @ts-expect-error: maybe neither
  await chatwise.messages.reply('1234', { text }, { idempotencyKey });
  // @ts-expect-error: a file needs an address
  await chatwise.messages.reply('1234', { media: { fileName: 'a.pdf' } }, { idempotencyKey });
  // @ts-expect-error: a typo
  await chatwise.messages.reply('1234', { media: { url: 'https://example.com/a.pdf', filename: 'a.pdf' } }, { idempotencyKey });
  // @ts-expect-error: only a reply waits for a file
  await chatwise.messages.get('1234', '5678', { mediaTimeoutMs: 1000 });

  const files = await chatwise.messages.listFiles('1234', '5678');
  same<typeof files, MessageFile[]>(true);
  for (const file of files) {
    // @ts-expect-error: there is no link yet, or none any more
    await fetch(file.url);
    if (file.url !== null) await fetch(file.url);
    same<typeof file.size, number | null>(true);
    if (file.type === 'document' && file.status === 'available') return file.name;
  }
  return sent.sentAt;
}

export function components(): WhatsappTemplateComponent[] {
  return [
    // @ts-expect-error: an image needs a link or an id
    { type: 'header', parameters: [{ type: 'image', image: {} }] },
    // @ts-expect-error: undefined is neither
    { type: 'header', parameters: [{ type: 'video', video: { link: undefined } }] },
    // @ts-expect-error: a file name is neither
    { type: 'header', parameters: [{ type: 'document', document: { filename: 'invoice.pdf' } }] },
    // @ts-expect-error: a URL button takes text
    { type: 'button', subType: 'url', index: 0, parameters: [{ type: 'payload', payload: 'yes' }] },
    // @ts-expect-error: a quick reply takes a payload
    { type: 'button', subType: 'quick_reply', index: 0, parameters: [{ type: 'text', text: 'yes' }] },
    // @ts-expect-error: a copy code button takes a coupon code
    { type: 'button', subType: 'copy_code', index: 0, parameters: [{ type: 'text', text: 'SAVE10' }] },
  ];
}

export async function endpoints(chatwise: Chatwise) {
  const created = await chatwise.webhookEndpoints.create({ name: 'a', url: 'https://example.com', events: ['message.received', 'a.newer.event'] });
  same<typeof created.signingSecret, string>(true);
  const endpoint = await chatwise.webhookEndpoints.get(created.id);
  // @ts-expect-error: a secret is returned only once
  void endpoint.signingSecret;
  for (const { health } of [endpoint, created, ...await chatwise.webhookEndpoints.list()]) {
    same<typeof health.backoffUntil, string | null>(true);
    // @ts-expect-error: it is a time, and null when Chatwise isn't waiting
    void health.backoffUntil.length;
  }
  // What was read can be sent back.
  await chatwise.webhookEndpoints.update(endpoint.id, { events: [...endpoint.events, 'message.sent'], accountIds: endpoint.accountIds, status: 'PAUSED' });
  const type: WebhookEventType = 'message.received' satisfies KnownWebhookEventType;
  const { payload, eventType, attemptLog } = await chatwise.webhookDeliveries.get('wd_1');
  same<typeof payload, Record<string, unknown> | null>(true);
  for (const { run, attemptNumber } of attemptLog) same<[typeof run, typeof attemptNumber], [number, number]>(true);
  return [type, eventType === 'message.received'];
}

export function handle(event: WebhookEvent): string {
  const always: string = `${event.id} ${event.type} ${event.timestamp} ${event.workspaceId}`;
  if (event.type === 'message.received') {
    same<typeof event, MessageReceivedEvent>(true);
    return event.data.message.text ?? event.data.conversation.participant.name ?? event.data.account?.id ?? '';
  }
  switch (event.type) {
    case 'message.sent':
    case 'message.delivered':
    case 'message.read':
      same<typeof event.data, MessageEventData>(true);
      // @ts-expect-error: only a message that failed has an error
      void event.data.error;
      return event.data.message.id;
    case 'message.failed': {
      same<typeof event.data, MessageFailedEventData>(true);
      const { error, message, conversation, account } = event.data;
      same<typeof error, { code: string | null; title: string | null; details: string | null } | null>(true);
      // @ts-expect-error: the channel may have given no reason
      void error.code;
      // What handles any message's data takes a failed one's too.
      const any: MessageEventData = event.data;
      return `${any.message.id} ${message.id} ${conversation.id} ${account?.channel ?? ''} ${error?.title ?? error?.code ?? error?.details ?? ''}`;
    }
    case 'comment.received': {
      same<typeof event.data, CommentReceivedEventData>(true);
      const { comment, post, account } = event.data;
      same<typeof comment, { id: string; text: string; parentCommentId: string | null; author: { id: string; username: string | null }; createdAt: string }>(true);
      same<typeof post, { id: string; type: string; caption: string | null }>(true);
      same<typeof account, { id: string; channel: 'INSTAGRAM' } | null>(true);
      // @ts-expect-error: the account may have been disconnected
      void account.id;
      // @ts-expect-error: a comment is not a message
      void event.data.message;
      return comment.parentCommentId ?? comment.author.username ?? post.caption ?? '';
    }
    case 'conversation.created': {
      same<typeof event.data, ConversationCreatedEventData>(true);
      const { conversation, startedBy, account } = event.data;
      same<typeof conversation, Conversation>(true);
      const starter: string = startedBy;
      switch (startedBy) {
        case 'customer':
        case 'workspace':
          break;
        default:
          // Open: a newer API can say someone else started it.
          void (startedBy satisfies string);
      }
      // @ts-expect-error: the account may have been disconnected
      void account.id;
      // @ts-expect-error: a conversation that started has no change
      void event.data.change;
      return `${conversation.id} ${starter}`;
    }
    case 'conversation.resolved':
    case 'conversation.reopened': {
      same<typeof event.data, ConversationResolvedEventData>(true);
      const { conversation, change, account } = event.data;
      // Events about a conversation are prepared after these fields existed, so they always have them.
      same<typeof conversation, Conversation>(true);
      same<typeof change.field, 'status'>(true);
      // @ts-expect-error: the account may have been disconnected
      void account.id;
      return `${conversation.id} ${change.from} ${change.to} ${change.reason ?? ''} ${conversation.assignee?.name ?? ''}`;
    }
    case 'conversation.assignee_changed': {
      same<typeof event.data, ConversationAssigneeChangedEventData>(true);
      const { change } = event.data;
      // @ts-expect-error: it may have been unassigned
      void change.to.id;
      return change.to?.name ?? change.from?.name ?? '';
    }
    case 'conversation.category_changed': {
      same<typeof event.data, ConversationCategoryChangedEventData>(true);
      const { change } = event.data;
      return `${change.to?.id ?? ''} ${change.source ?? ''}`;
    }
    case 'conversation.priority_changed': {
      same<typeof event.data, ConversationPriorityChangedEventData>(true);
      const { change, conversation } = event.data;
      same<typeof change.to, Conversation['priority']>(true);
      return `${change.from ?? ''} ${change.to ?? ''} ${conversation.priority ?? ''}`;
    }
    case 'webhook.test':
      return event.data.endpointId;
    default: {
      same<typeof event, UnknownWebhookEvent>(true);
      same<typeof event.data, unknown>(true);
      // @ts-expect-error: never all of them, so that a new event can't be forgotten
      event satisfies never;
      return (event.type as string) === 'a.newer.event' ? event.type : always;
    }
  }
}

export function receive(request: IncomingMessage, web: Request, body: Buffer): WebhookEvent {
  const secret = process.env.CHATWISE_WEBHOOK_SECRET;
  verifyWebhook({ payload: body, headers: request.headers, secret });
  verifyWebhook({ payload: 'text', headers: web.headers, secret: [secret!, 'whsec_x'], toleranceSeconds: 60 });
  verifyWebhook({ payload: new Uint8Array(), headers: { 'webhook-id': 'x' }, secret });
  const headers: WebhookHeaders = new Map<string, string>([['a', 'b']]) as unknown as Headers;
  // @ts-expect-error: a parsed body
  verifyWebhook({ payload: { id: 'evt_1' }, headers, secret });
  // @ts-expect-error: the secret can't be forgotten
  verifyWebhook({ payload: body, headers });
  return verifyWebhook({ payload: body, headers, secret });
}

export function errors(error: unknown) {
  if (error instanceof RateLimitError) return error.retryAfterMs?.toFixed();
  if (error instanceof APIError) return `${error.status} ${error.code ?? ''} ${error.errorId ?? ''} ${error.fieldErrors.map(({ path, message }) => path + message).join()}`;
  if (error instanceof WebhookVerificationError) return error.code === 'signature_mismatch' ? 'x' : error.code;
  return undefined;
}
