import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import { inspect } from 'node:util';
import { runInNewContext } from 'node:vm';
import { ChatwiseError, verifyWebhook, WebhookVerificationError, type WebhookHeaders } from '@chatwise/node';
import { problems, read, spec } from './support/spec.js';
import { thrown } from './support/fake-api.js';

interface Vector { name: string; secret: string; previousSecret?: string; headers: Record<string, string>; body: string }

/** The published examples and the recorded ones were made by the code that signs real deliveries. */
const { vectors } = JSON.parse(read('test/vectors/webhooks.json')) as { vectors: Vector[] };
const published = Object.entries(spec['x-webhook-signing-examples'] as Record<string, Vector | string>)
  .flatMap(([name, example]) => (typeof example === 'string' ? [] : [{ ...example, name: `the published example "${name}"` }]));

const lowercase = (headers: Record<string, string>) => Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
const at = ({ headers }: Vector, seconds = 0) => new Date((Number(headers['webhook-timestamp']) + seconds) * 1000);

const SECRET = `whsec_${Buffer.from('made-up-secret-for-tests-only-00').toString('base64')}`;
const OTHER_SECRET = `whsec_${Buffer.from('made-up-secret-for-tests-only-01').toString('base64')}`;
const BODY = '{"id":"evt_1","type":"message.received","timestamp":"2026-11-30T10:00:00.000Z","apiVersion":"2026-12-01","workspaceId":"42","data":{}}';
const ID = 'evt_1';

/** Standard Webhooks' signature, written from its text with Node's crypto, not with the SDK's code. */
function sign(body: string | Uint8Array, { id = ID, timestamp = Math.floor(Date.now() / 1000) as number | string, secret = SECRET } = {}) {
  const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
  const signed = Buffer.concat([Buffer.from(`${id}.${timestamp}.`), typeof body === 'string' ? Buffer.from(body, 'utf8') : body]);
  return `v1,${createHmac('sha256', key).update(signed).digest('base64')}`;
}

function signed(body: string | Uint8Array = BODY, options: Parameters<typeof sign>[1] = {}) {
  const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
  return { 'webhook-id': options.id ?? ID, 'webhook-timestamp': String(timestamp), 'webhook-signature': sign(body, { ...options, timestamp }) };
}

async function refusal(options: Partial<Parameters<typeof verifyWebhook>[0]>): Promise<string> {
  const error = await thrown(() => verifyWebhook({ payload: BODY, headers: signed(), secret: SECRET, ...options }));
  assert.ok(error instanceof WebhookVerificationError, `${error.name}: ${error.message}`);
  assert.ok(error instanceof ChatwiseError);
  assert.equal(error.name, 'WebhookVerificationError');
  return error.code;
}

describe('verifyWebhook with requests the API signed', () => {
  assert.ok(vectors.length >= 19 && published.length >= 2);
  assert.deepEqual(Object.keys(spec.webhooks).filter((type) => !vectors.some(({ headers }) => headers['X-Chatwise-Event'] === type)), []);

  for (const vector of [...vectors, ...published]) {
    const { name, secret, previousSecret, headers, body } = vector;

    it(`accepts ${name}`, () => {
      const event = verifyWebhook({ payload: body, headers: lowercase(headers), secret, now: at(vector) });
      assert.deepEqual(event, JSON.parse(body));
      assert.equal(event.id, headers['webhook-id']);
      assert.equal(event.type, headers['X-Chatwise-Event']);
      const schema = spec.webhooks[event.type]?.post.requestBody.content['application/json'].schema;
      if (schema) assert.equal(problems(schema, event), null);
      for (const payload of [Buffer.from(body), new TextEncoder().encode(body)]) {
        assert.deepEqual(verifyWebhook({ payload, headers: lowercase(headers), secret, now: at(vector) }), event);
      }
    });

    it(`refuses ${name} when anything is changed`, async () => {
      const request = { payload: body, headers: lowercase(headers), secret, now: at(vector) };
      const bytes = Buffer.from(body);
      for (const index of [0, 1, Math.floor(bytes.length / 2), bytes.length - 1]) {
        const tampered = Buffer.from(bytes);
        tampered[index]! ^= 1;
        assert.equal(await refusal({ ...request, payload: tampered }), 'signature_mismatch');
      }
      for (const payload of [`${body} `, `${body}\n`, ` ${body}`, body.slice(0, -1), JSON.stringify(JSON.parse(body), null, 1), '']) {
        assert.equal(await refusal({ ...request, payload }), 'signature_mismatch');
      }
      const { 'webhook-id': id, 'webhook-timestamp': timestamp } = request.headers as { [name: string]: string };
      assert.equal(await refusal({ ...request, headers: { ...request.headers, 'webhook-id': `${id}0` } }), 'signature_mismatch');
      assert.equal(await refusal({ ...request, headers: { ...request.headers, 'webhook-timestamp': String(Number(timestamp) + 1) } }), 'signature_mismatch');
      assert.equal(await refusal({ ...request, secret: `whsec_${Buffer.alloc(32, 7).toString('base64')}` }), 'signature_mismatch');
    });

    if (previousSecret) {
      it(`accepts ${name} with either secret`, () => {
        for (const one of [secret, previousSecret, [previousSecret, secret], [OTHER_SECRET, secret]]) {
          assert.equal(verifyWebhook({ payload: body, headers: lowercase(headers), secret: one, now: at(vector) }).id, headers['webhook-id']);
        }
      });
    }
  }
});

describe('verifyWebhook', () => {
  it('accepts a request signed now', () => {
    assert.deepEqual(verifyWebhook({ payload: BODY, headers: signed(), secret: SECRET }), JSON.parse(BODY));
  });

  it('accepts a secret with white space around it, as read from a file', () => {
    assert.equal(verifyWebhook({ payload: BODY, headers: signed(), secret: ` ${SECRET}\n` }).id, ID);
  });

  it('reads Headers, Node\'s headers and names in any case', () => {
    const headers = signed();
    const upper = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toUpperCase(), value]));
    const inArrays = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, [value]]));
    for (const form of [headers, upper, inArrays, new Headers(headers), { ...headers, host: 'example.com', cookie: undefined, 'set-cookie': ['a', 'b'] }] as WebhookHeaders[]) {
      assert.equal(verifyWebhook({ payload: BODY, headers: form, secret: SECRET }).id, ID);
    }
  });

  it('verifies a body that is a part of a larger buffer', () => {
    const whole = Buffer.from(`xxx${BODY}yyy`);
    assert.equal(verifyWebhook({ payload: whole.subarray(3, 3 + BODY.length), headers: signed(), secret: SECRET }).id, ID);
  });

  it('takes bytes of any kind, also from another realm, as test runners and sandboxes have them', () => {
    const bytes = Buffer.from(BODY);
    const shared = new Uint8Array(new SharedArrayBuffer(bytes.length));
    shared.set(bytes);
    // A view of a part of something larger: only the part is the body.
    const part = new Uint8Array([1, 2, ...bytes, 3]).subarray(2, bytes.length + 2);
    class OwnBytes extends Uint8Array {}
    for (const payload of [bytes, new Uint8Array(bytes), shared, part, new OwnBytes(bytes), runInNewContext('Uint8Array.from(bytes)', { bytes: [...bytes] }) as Uint8Array]) {
      assert.equal(verifyWebhook({ payload, headers: signed(), secret: SECRET }).id, 'evt_1');
      const changed = Uint8Array.from(payload);
      changed[10]! ^= 1;
      assert.throws(() => verifyWebhook({ payload: changed, headers: signed(), secret: SECRET }), { code: 'signature_mismatch' });
    }
  });

  it('verifies bytes that are not UTF-8 as they are', () => {
    const payload = Buffer.concat([Buffer.from('{"id":"1","type":"a","data":"'), Buffer.from([0xff, 0xfe]), Buffer.from('"}')]);
    assert.equal(verifyWebhook({ payload, headers: signed(payload), secret: SECRET }).id, '1');
  });

  it('accepts the largest body Chatwise sends', () => {
    const body = JSON.stringify({ id: ID, type: 'message.received', data: 'é'.repeat(130_000) });
    assert.equal(verifyWebhook({ payload: body, headers: signed(body), secret: SECRET }).id, ID);
  });

  describe('the time', () => {
    const timestamp = 1_796_040_000;
    const headers = signed(BODY, { timestamp });
    const refused = (seconds: number, toleranceSeconds?: number) =>
      refusal({ headers, now: new Date((timestamp + seconds) * 1000), toleranceSeconds });
    const accepted = (seconds: number, toleranceSeconds?: number) =>
      assert.equal(verifyWebhook({ payload: BODY, headers, secret: SECRET, now: new Date((timestamp + seconds) * 1000), toleranceSeconds }).id, ID);

    it('can be five minutes off', async () => {
      accepted(0);
      accepted(300);
      accepted(-300);
      assert.equal(await refused(301), 'timestamp_too_old');
      assert.equal(await refused(300.001), 'timestamp_too_old');
      assert.equal(await refused(-301), 'timestamp_too_new');
      assert.equal(await refused(86_400 * 365), 'timestamp_too_old');
    });

    it('can be as far off as toleranceSeconds', async () => {
      accepted(3600, 3600);
      accepted(0, 0);
      assert.equal(await refused(11, 10), 'timestamp_too_old');
      assert.equal(await refused(-1, 0), 'timestamp_too_new');
    });

    it('is now unless it is given', async () => {
      const seconds = Math.floor(Date.now() / 1000);
      assert.equal(await refusal({ headers: signed(BODY, { timestamp: seconds + 400 }) }), 'timestamp_too_new');
      assert.equal(await refusal({ headers: signed(BODY, { timestamp: seconds - 400 }) }), 'timestamp_too_old');
    });

    for (const value of ['', ' ', 'now', '-1', '+1796040000', '1796040000.5', '1.7e9', '0x6b0d3a80', '1796040000 ', 'NaN', 'Infinity', '1'.repeat(13), '१७९६०४००००']) {
      it(`cannot be ${JSON.stringify(value)}`, async () => {
        const code = await refusal({ headers: signed(BODY, { timestamp: value }), now: new Date(timestamp * 1000), toleranceSeconds: Number.MAX_SAFE_INTEGER });
        assert.equal(code, value ? 'malformed_header' : 'missing_header');
      });
    }

    it('in milliseconds is refused', async () => {
      assert.equal(await refusal({ headers: signed(BODY, { timestamp: Date.now() }) }), 'malformed_header');
    });
  });

  describe('the signatures', () => {
    const headers = signed();
    const good = headers['webhook-signature'];
    const bad = sign(BODY, { secret: OTHER_SECRET });
    const withSignature = (signature: string) => ({ headers: { ...headers, 'webhook-signature': signature } });

    for (const [name, value] of [
      ['the only one', good], ['first of two', `${good} ${bad}`], ['second of two', `${bad} ${good}`], ['twice', `${good} ${good}`],
      ['after one of another version', `v1a,${'A'.repeat(86)}== ${good}`], ['before one of another version', `${good} v2,abc`],
      ['with more spaces', `  ${good}   ${bad} `], ['after ones that are not signatures', `garbage , v1, v1 ${good}`], ['the last of many', `${`${bad} `.repeat(50)}${good}`],
    ] as const) {
      it(`are accepted with a match ${name}`, () => {
        assert.equal(verifyWebhook({ payload: BODY, secret: SECRET, ...withSignature(value) }).id, ID);
      });
    }

    for (const [name, value, code] of [
      ['one for another secret', bad, 'signature_mismatch'],
      ['two for other secrets', `${bad} ${bad}`, 'signature_mismatch'],
      ['one without its version', good.slice(3), 'malformed_header'],
      ['a match of another version', good.replace('v1,', 'v2,'), 'malformed_header'],
      ['a match labelled v1a', good.replace('v1,', 'v1a,'), 'malformed_header'],
      ['an uppercase version', good.replace('v1,', 'V1,'), 'malformed_header'],
      ['a match without padding', good.replace(/=+$/, ''), 'malformed_header'],
      ['a match with more after it', `${good}AAAA`, 'malformed_header'],
      ['half of it', good.slice(0, 20), 'malformed_header'],
      ['an empty one', 'v1,', 'malformed_header'],
      ['spaces', '   ', 'malformed_header'],
      ['commas between', `${bad},${good}`, 'malformed_header'],
      ['hexadecimal', `v1,${Buffer.from(good.slice(3), 'base64').toString('hex')}`, 'malformed_header'],
      ['other base64 letters that decode the same', good.slice(0, -2) + String.fromCharCode(good.charCodeAt(good.length - 2) + 1) + '=', 'signature_mismatch'],
    ] as const) {
      it(`are refused with ${name}`, async () => {
        const found = await refusal(withSignature(value));
        // The last one may not be a base64 letter at all.
        assert.ok(found === code || (name.startsWith('other base64') && found === 'malformed_header'), found);
      });
    }

    it('cannot be made for another id, time or body and moved here', async () => {
      const timestamp = headers['webhook-timestamp'];
      assert.equal(await refusal(withSignature(sign(BODY, { id: 'evt_2', timestamp }))), 'signature_mismatch');
      assert.equal(await refusal(withSignature(sign(BODY, { timestamp: Number(timestamp) - 1 }))), 'signature_mismatch');
      assert.equal(await refusal(withSignature(sign(`${BODY} `, { timestamp }))), 'signature_mismatch');
    });
  });

  describe('the headers', () => {
    for (const name of ['webhook-id', 'webhook-timestamp', 'webhook-signature']) {
      it(`must have ${name}, once`, async () => {
        const headers: Record<string, string> = signed();
        const { [name]: value, ...others } = headers;
        assert.equal(await refusal({ headers: others }), 'missing_header');
        assert.equal(await refusal({ headers: new Headers(others) }), 'missing_header');
        assert.equal(await refusal({ headers: { ...headers, [name]: '' } }), 'missing_header');
        assert.equal(await refusal({ headers: { ...headers, [name]: undefined } }), 'missing_header');
        assert.equal(await refusal({ headers: { ...headers, [name]: [value!, value!] } }), 'malformed_header');
        assert.equal(await refusal({ headers: { ...headers, [name]: [] } }), 'malformed_header');
      });
    }

    it('cannot come from an object\'s prototype', async () => {
      assert.equal(await refusal({ headers: Object.create(signed()) as WebhookHeaders }), 'missing_header');
    });
  });

  describe('the event', () => {
    for (const body of ['', 'null', '[]', '"text"', '42', '{}', '{"id":"1"}', '{"type":"a"}', '{"id":1,"type":"a"}', '{"id":"1","type":null}', '{"id":', 'id=1&type=a']) {
      it(`cannot be ${JSON.stringify(body)}, even signed`, async () => {
        assert.equal(await refusal({ payload: body, headers: signed(body) }), 'invalid_payload');
      });
    }

    it('can be one this version does not know, and have fields it does not know', () => {
      const body = '{"id":"1","type":"something.new","extra":{"a":[1]},"data":{"b":null}}';
      assert.deepEqual(verifyWebhook({ payload: body, headers: signed(body), secret: SECRET }), JSON.parse(body));
    });
  });

  // Answering 400 to these would make Chatwise give up on good deliveries, so they are no WebhookVerificationError.
  describe('mistakes of the receiver', () => {
    const mistake = async (options: Record<string, unknown>) => {
      const error = await thrown(() => verifyWebhook({ payload: BODY, headers: signed(), secret: SECRET, ...options } as never));
      assert.ok(error instanceof ChatwiseError && !(error instanceof WebhookVerificationError), error.name);
      return error.message;
    };

    for (const secret of [undefined, '', ' \n', null, 42, {}, [], [''], [undefined], [SECRET, undefined]]) {
      it(`no secret: ${JSON.stringify(secret)}`, async () => assert.match(await mistake({ secret }), /^No webhook signing secret/));
    }

    for (const secret of ['whsec_', SECRET.slice(6), 'secret', `WHSEC_${SECRET.slice(6)}`, `${SECRET}\n=`, `${SECRET}!`, SECRET.slice(0, -1),
      `whsec_${Buffer.alloc(23, 1).toString('base64')}`, `whsec_${Buffer.alloc(65, 1).toString('base64')}`, 'whsec_____', 'not a secret at all']) {
      it(`a secret that is not valid: ${JSON.stringify(secret)}`, async () => {
        const message = await mistake({ secret });
        assert.match(message, /signing secret/);
        if (typeof secret === 'string' && secret.length > 10) assert.ok(!message.includes(secret.slice(6, 16)));
      });
    }

    for (const payload of [JSON.parse(BODY) as unknown, undefined, null, 42, [], new ArrayBuffer(8), new DataView(new ArrayBuffer(8)), new Uint16Array(4), Object.create(Uint8Array.prototype),
      { [Symbol.toStringTag]: 'Uint8Array', length: 1, 0: 1 }]) {
      it(`a payload that is not the raw body: ${inspect(payload).slice(0, 20)}`, async () => assert.match(await mistake({ payload }), /raw request body/));
    }

    it('bytes that still have to be wrapped', async () => {
      for (const payload of [new ArrayBuffer(8), new SharedArrayBuffer(8), runInNewContext('new ArrayBuffer(8)')]) {
        assert.match(await mistake({ payload }), /Of an ArrayBuffer, pass `new Uint8Array\(payload\)`/);
      }
    });

    for (const options of [undefined, null, BODY, 42]) {
      it(`no options: ${JSON.stringify(options)?.slice(0, 10)}`, async () => {
        const error = await thrown(() => verifyWebhook(options as never));
        assert.ok(error instanceof ChatwiseError && !(error instanceof WebhookVerificationError), error.name);
        assert.match(error.message, /^Pass verifyWebhook an object/);
      });
    }

    it('no headers', async () => {
      assert.match(await mistake({ headers: undefined }), /headers/);
      assert.match(await mistake({ headers: null }), /headers/);
    });

    it('a tolerance or time that is none', async () => {
      for (const toleranceSeconds of [NaN, Infinity, -1, '300']) assert.match(await mistake({ toleranceSeconds }), /^toleranceSeconds/);
      for (const now of [new Date(NaN), 1796040000, '2026-11-30', null]) assert.match(await mistake({ now }), /^now/);
    });
  });

  it('does not repeat the secret, the body or a signature in its errors', async () => {
    const payload = BODY.replace('"data":{}', '"data":{"text":"private words"}');
    const error = await thrown(() => verifyWebhook({ payload, headers: signed(), secret: SECRET }));
    const shown = `${inspect(error, { showHidden: true })}${JSON.stringify(error)}`;
    for (const part of [SECRET.slice(6), 'private words', sign(payload).slice(3), signed()['webhook-signature'].slice(3)]) assert.ok(!shown.includes(part));
  });

  it('compares in constant time', () => {
    const source = read('src/webhooks.ts');
    assert.match(source, /timingSafeEqual\(candidate, expected\)/);
    assert.ok(!/(candidate|expected|signature)\w* ?===|===? ?(candidate|expected|signature)/.test(source));
  });
});
