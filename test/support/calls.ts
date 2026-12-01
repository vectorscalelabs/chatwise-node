import type { Chatwise } from '@chatwise/node';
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
export const CALLS: Record<string, { method: string; call: (client: Chatwise) => Promise<unknown> }> = {
  listConversations: { method: 'conversations.list', call: (client) => items(client.conversations.list(query('listConversations'))) },
  getConversation: { method: 'conversations.get', call: (client) => client.conversations.get(example('getConversation', 'conversationId')) },
  listConversationMessages: {
    method: 'messages.listInConversation',
    call: (client) => items(client.messages.listInConversation(
      example('listConversationMessages', 'conversationId'), query('listConversationMessages'))),
  },
  getMessage: {
    method: 'messages.get',
    call: (client) => client.messages.get(example('getMessage', 'conversationId'), example('getMessage', 'messageId')),
  },
  listMessageFiles: {
    method: 'messages.listFiles',
    call: (client) => client.messages.listFiles(example('listMessageFiles', 'conversationId'), example('listMessageFiles', 'messageId')),
  },
  sendReply: {
    method: 'messages.reply',
    call: (client) => client.messages.reply(example('sendReply', 'conversationId'), body('sendReply'), {
      idempotencyKey: example('sendReply', 'Idempotency-Key'),
    }),
  },
  listMessages: { method: 'messages.list', call: (client) => items(client.messages.list(query('listMessages'))) },
  sendMessage: { method: 'messages.send', call: (client) => client.messages.send(body('sendMessage')) },
  sendWhatsappTemplate: { method: 'whatsappTemplates.send', call: (client) => client.whatsappTemplates.send(body('sendWhatsappTemplate')) },
  listWhatsappTemplates: {
    method: 'whatsappTemplates.list',
    call: (client) => items(client.whatsappTemplates.list({ ...query('listWhatsappTemplates'), sendable: true })),
  },
  getWhatsappTemplate: {
    method: 'whatsappTemplates.get',
    call: (client) => client.whatsappTemplates.get(example('getWhatsappTemplate', 'templateId')),
  },
  createWhatsappTemplate: {
    method: 'whatsappTemplates.create',
    call: (client) => client.whatsappTemplates.create(body('createWhatsappTemplate'), {
      idempotencyKey: example('createWhatsappTemplate', 'Idempotency-Key'),
    }),
  },
  listWebhookEndpoints: { method: 'webhookEndpoints.list', call: (client) => client.webhookEndpoints.list() },
  createWebhookEndpoint: { method: 'webhookEndpoints.create', call: (client) => client.webhookEndpoints.create(body('createWebhookEndpoint')) },
  getWebhookEndpoint: {
    method: 'webhookEndpoints.get',
    call: (client) => client.webhookEndpoints.get(example('getWebhookEndpoint', 'endpointId')),
  },
  updateWebhookEndpoint: {
    method: 'webhookEndpoints.update',
    call: (client) => client.webhookEndpoints.update(example('updateWebhookEndpoint', 'endpointId'), body('updateWebhookEndpoint')),
  },
  deleteWebhookEndpoint: {
    method: 'webhookEndpoints.delete',
    call: (client) => client.webhookEndpoints.delete(example('deleteWebhookEndpoint', 'endpointId')),
  },
  testWebhookEndpoint: {
    method: 'webhookEndpoints.test',
    call: (client) => client.webhookEndpoints.test(example('testWebhookEndpoint', 'endpointId')),
  },
  rotateWebhookSecret: {
    method: 'webhookEndpoints.rotateSecret',
    call: (client) => client.webhookEndpoints.rotateSecret(example('rotateWebhookSecret', 'endpointId')),
  },
  listWebhookDeliveries: {
    method: 'webhookDeliveries.list',
    call: (client) => items(client.webhookDeliveries.list(example('listWebhookDeliveries', 'endpointId'), query('listWebhookDeliveries'))),
  },
  getWebhookDelivery: {
    method: 'webhookDeliveries.get',
    call: (client) => client.webhookDeliveries.get(example('getWebhookDelivery', 'deliveryId')),
  },
  redeliverWebhookDelivery: {
    method: 'webhookDeliveries.redeliver',
    call: (client) => client.webhookDeliveries.redeliver(example('redeliverWebhookDelivery', 'deliveryId')),
  },
  listWebhookEventTypes: { method: 'webhookEventTypes.list', call: (client) => client.webhookEventTypes.list() },
};
