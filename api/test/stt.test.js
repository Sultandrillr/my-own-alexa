const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { WebSocket } = require('ws');

// Fake OpenAI-compatible STT server that always hears the same thing.
const stt = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ text: ' Turn on the bedroom ' }));
  });
});

let server;
let base;
test.before(async () => {
  await new Promise((resolve) => stt.listen(0, resolve));
  process.env.STT_URL = `http://localhost:${stt.address().port}/v1/audio/transcriptions`;
  server = require('../src/server');
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://localhost:${server.address().port}`;
});
test.after(() => {
  server.close();
  stt.close();
});

test('voice stream is transcribed and executed', async () => {
  const ws = new WebSocket(base.replace('http', 'ws') + '/v1/voice/stream');
  await new Promise((resolve) => ws.on('open', resolve));
  const msgs = [];
  const done = new Promise((resolve) =>
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      msgs.push(m);
      if (m.event === 'command') resolve();
    })
  );
  ws.send(JSON.stringify({ device: 'test-mic', sampleRate: 16000, bits: 16, channels: 1 }));
  ws.send(Buffer.alloc(3200));
  ws.send(JSON.stringify({ event: 'end' }));
  await done;
  ws.close();
  const cmd = msgs.find((m) => m.event === 'command');
  assert.strictEqual(cmd.transcript, 'Turn on the bedroom');
  assert.strictEqual(cmd.intent, 'turn_on');
  assert.strictEqual(cmd.target, 'bedroom');
  assert.strictEqual(cmd.executed, true);
});
