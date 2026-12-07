import type { Chatwise, RequestOptions } from '@chatwise/node';
import { operation } from './spec.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Turns a list into its first page's items, so that every call returns what `data` holds. */
const items = async (list: PromiseLike<{ data: unknown }>) => (await list).data;

const example = (operationId: string, name: string): string =>
  operation(operationId).parameters.find((parameter) => parameter.name === name)?.example;
const body = (operationId: string): any => operation(operationId).bodyExample;
const query = (operationId: string): any => Object.fromEntries(
  operation(operationId).parameters.filter((parameter) => parameter.in === 'query' && parameter.example !== undefined)
    .map(({ name, example: value }) => [name, value]));

/**
 * The client's method for each operation of the spec, called with the spec's own example. A test fails
 * when the spec has an operation that isn't here.
 */
export const CALLS: Record<string, { method: string; call: (client: Chatwise, options?: RequestOptions) => Promise<unknown> }> = {
  listConversations: { method: 'conversations.list', call: (client, options) => items(client.conversations.list(query('listConversations'), options)) },
  getConversation: { method: 'conversations.get', call: (client, options) => client.conversations.get(example('getConversation', 'conversationId'), options) },
  pauseConversationAi: {
    method: 'conversations.pauseAi',
    call: (client, options) => client.conversations.pauseAi(example('pauseConversationAi', 'conversationId'), body('pauseConversationAi'), options),
  },
  resumeConversationAi: {
    method: 'conversations.resumeAi',
    call: (client, options) => client.conversations.resumeAi(example('resumeConversationAi', 'conversationId'), options),
  },
  getConversationCustomer: {
    method: 'conversations.getCustomer',
    call: (client, options) => client.conversations.getCustomer(example('getConversationCustomer', 'conversationId'), options),
  },
  setConversationStatus: {
    method: 'conversations.setStatus',
    call: (client, options) => client.conversations.setStatus(example('setConversationStatus', 'conversationId'), body('setConversationStatus'), options),
  },
  assignConversation: {
    method: 'conversations.assign',
    call: (client, options) => client.conversations.assign(example('assignConversation', 'conversationId'), body('assignConversation'), options),
  },
  markConversationRead: {
    method: 'conversations.markRead',
    call: (client, options) => client.conversations.markRead(example('markConversationRead', 'conversationId'), body('markConversationRead'), options),
  },
  getConversationContext: {
    method: 'conversations.getContext',
    call: (client, options) => client.conversations.getContext(example('getConversationContext', 'conversationId'), options),
  },
  updateConversationContext: {
    method: 'conversations.updateContext',
    call: (client, options) =>
      client.conversations.updateContext(example('updateConversationContext', 'conversationId'), body('updateConversationContext'), options),
  },
  listConversationMessages: {
    method: 'messages.listInConversation',
    call: (client, options) => items(client.messages.listInConversation(
      example('listConversationMessages', 'conversationId'), query('listConversationMessages'), options)),
  },
  getMessage: {
    method: 'messages.get',
    call: (client, options) => client.messages.get(example('getMessage', 'conversationId'), example('getMessage', 'messageId'), options),
  },
  listMessageFiles: {
    method: 'messages.listFiles',
    call: (client, options) => client.messages.listFiles(example('listMessageFiles', 'conversationId'), example('listMessageFiles', 'messageId'), options),
  },
  sendReply: {
    method: 'messages.reply',
    call: (client, options) => client.messages.reply(example('sendReply', 'conversationId'), body('sendReply'), {
      idempotencyKey: example('sendReply', 'Idempotency-Key'), ...options,
    }),
  },
  reactToMessage: {
    method: 'messages.react',
    call: (client, options) => client.messages.react(example('reactToMessage', 'conversationId'), example('reactToMessage', 'messageId'), body('reactToMessage'), {
      idempotencyKey: example('reactToMessage', 'Idempotency-Key'), ...options,
    }),
  },
  listMessages: { method: 'messages.list', call: (client, options) => items(client.messages.list(query('listMessages'), options)) },
  sendMessage: { method: 'messages.send', call: (client, options) => client.messages.send(body('sendMessage'), options) },
  sendWhatsappTemplate: { method: 'whatsappTemplates.send', call: (client, options) => client.whatsappTemplates.send(body('sendWhatsappTemplate'), options) },
  listWhatsappTemplates: {
    method: 'whatsappTemplates.list',
    call: (client, options) => items(client.whatsappTemplates.list({ ...query('listWhatsappTemplates'), sendable: true }, options)),
  },
  getWhatsappTemplate: {
    method: 'whatsappTemplates.get',
    call: (client, options) => client.whatsappTemplates.get(example('getWhatsappTemplate', 'templateId'), options),
  },
  createWhatsappTemplate: {
    method: 'whatsappTemplates.create',
    call: (client, options) => client.whatsappTemplates.create(body('createWhatsappTemplate'), {
      idempotencyKey: example('createWhatsappTemplate', 'Idempotency-Key'), ...options,
    }),
  },
  getInboxMetrics: { method: 'inboxMetrics.get', call: (client, options) => client.inboxMetrics.get(query('getInboxMetrics'), options) },
  listCategories: { method: 'categories.list', call: (client, options) => client.categories.list(options) },
  listTeamMembers: { method: 'teamMembers.list', call: (client, options) => client.teamMembers.list(options) },
  listInstagramPosts: {
    method: 'automations.listInstagramPosts',
    call: (client, options) => client.automations.listInstagramPosts(query('listInstagramPosts'), options),
  },
  getCommentToDmRule: {
    method: 'automations.getCommentToDm',
    call: (client, options) => client.automations.getCommentToDm(query('getCommentToDmRule'), options),
  },
  saveCommentToDmRule: {
    method: 'automations.saveCommentToDm',
    call: (client, options) => client.automations.saveCommentToDm(body('saveCommentToDmRule'), options),
  },
  listWebhookEndpoints: { method: 'webhookEndpoints.list', call: (client, options) => client.webhookEndpoints.list(options) },
  createWebhookEndpoint: { method: 'webhookEndpoints.create', call: (client, options) => client.webhookEndpoints.create(body('createWebhookEndpoint'), options) },
  getWebhookEndpoint: {
    method: 'webhookEndpoints.get',
    call: (client, options) => client.webhookEndpoints.get(example('getWebhookEndpoint', 'endpointId'), options),
  },
  updateWebhookEndpoint: {
    method: 'webhookEndpoints.update',
    call: (client, options) => client.webhookEndpoints.update(example('updateWebhookEndpoint', 'endpointId'), body('updateWebhookEndpoint'), options),
  },
  deleteWebhookEndpoint: {
    method: 'webhookEndpoints.delete',
    call: (client, options) => client.webhookEndpoints.delete(example('deleteWebhookEndpoint', 'endpointId'), options),
  },
  testWebhookEndpoint: {
    method: 'webhookEndpoints.test',
    call: (client, options) => client.webhookEndpoints.test(example('testWebhookEndpoint', 'endpointId'), options),
  },
  rotateWebhookSecret: {
    method: 'webhookEndpoints.rotateSecret',
    call: (client, options) => client.webhookEndpoints.rotateSecret(example('rotateWebhookSecret', 'endpointId'), options),
  },
  listWebhookDeliveries: {
    method: 'webhookDeliveries.list',
    call: (client, options) => items(client.webhookDeliveries.list(example('listWebhookDeliveries', 'endpointId'), query('listWebhookDeliveries'), options)),
  },
  getWebhookDelivery: {
    method: 'webhookDeliveries.get',
    call: (client, options) => client.webhookDeliveries.get(example('getWebhookDelivery', 'deliveryId'), options),
  },
  redeliverWebhookDelivery: {
    method: 'webhookDeliveries.redeliver',
    call: (client, options) => client.webhookDeliveries.redeliver(example('redeliverWebhookDelivery', 'deliveryId'), options),
  },
  listWebhookEventTypes: { method: 'webhookEventTypes.list', call: (client, options) => client.webhookEventTypes.list(options) },
};
