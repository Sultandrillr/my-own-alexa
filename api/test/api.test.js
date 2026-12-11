const test = require('node:test');
const assert = require('node:assert');
const server = require('../src/server');

let base;
test.before(async () => {
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://localhost:${server.address().port}`;
});
test.after(() => server.close());

const json = (path, method = 'GET', body) =>
  fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, body: await r.json() }));

test('health', async () => {
  const r = await json('/health');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.status, 'ok');
});

test('list lights', async () => {
  const r = await json('/v1/lights');
  assert.strictEqual(r.body.length, 3);
});

test('set light state', async () => {
  const r = await json('/v1/lights/bedroom/state', 'PUT', { on: true, brightness: 40 });
  assert.strictEqual(r.body.on, true);
  assert.strictEqual(r.body.brightness, 40);
});

test('unknown light is 404', async () => {
  const r = await json('/v1/lights/nope');
  assert.strictEqual(r.status, 404);
});

test('voice command turns a light on', async () => {
  const r = await json('/v1/voice/command', 'POST', { text: 'Turn on the hallway' });
  assert.strictEqual(r.body.intent, 'turn_on');
  assert.strictEqual(r.body.target, 'hallway');
  assert.strictEqual(r.body.executed, true);
  const light = await json('/v1/lights/hallway');
  assert.strictEqual(light.body.on, true);
});

test('voice command with gibberish is not executed', async () => {
  const r = await json('/v1/voice/command', 'POST', { text: 'banana' });
  assert.strictEqual(r.body.executed, false);
});

test('post and list events', async () => {
  const post = await json('/v1/events', 'POST', { device: 'esp32-hall', type: 'motion' });
  assert.strictEqual(post.status, 201);
  const list = await json('/v1/events');
  assert.strictEqual(list.body.length, 1);
});

test('voice stream counts received audio', async () => {
  const { WebSocket } = require('ws');
  const ws = new WebSocket(base.replace('http', 'ws') + '/v1/voice/stream');
  await new Promise((resolve) => ws.on('open', resolve));
  const reply = new Promise((resolve) => ws.on('message', (d) => resolve(JSON.parse(d.toString()))));
  ws.send(JSON.stringify({ device: 'test-mic', sampleRate: 16000, bits: 16, channels: 1 }));
  ws.send(Buffer.alloc(3200)); // 0.1 s of 16 kHz 16-bit mono
  ws.send(JSON.stringify({ event: 'end' }));
  const summary = await reply;
  ws.close();
  assert.strictEqual(summary.bytes, 3200);
  assert.strictEqual(summary.frames, 1);
  assert.strictEqual(summary.seconds, 0.1);
});
