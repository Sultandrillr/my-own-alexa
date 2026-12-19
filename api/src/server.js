// Dummy in-memory API for testing. No database, no Zigbee, no real classifier.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const lights = {
  living_room: { id: 'living_room', name: 'Living room', on: false, brightness: 100 },
  bedroom: { id: 'bedroom', name: 'Bedroom', on: false, brightness: 100 },
  hallway: { id: 'hallway', name: 'Hallway', on: false, brightness: 100 },
};
const events = [];

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('invalid json'));
      }
    });
  });
}

// Fake classifier: keyword matching on the transcript.
function classify(text) {
  const t = text.toLowerCase();
  const light = Object.values(lights).find((l) => t.includes(l.name.toLowerCase()));
  let intent = 'unknown';
  if (/\b(turn on|switch on|on)\b/.test(t)) intent = 'turn_on';
  if (/\b(turn off|switch off|off)\b/.test(t)) intent = 'turn_off';
  return { intent, target: light ? light.id : null, confidence: intent === 'unknown' ? 0 : 0.9 };
}

// Run a transcript through the classifier and apply it to the lights.
function runCommand(text) {
  const result = classify(text);
  let executed = false;
  if (result.target && result.intent !== 'unknown') {
    lights[result.target].on = result.intent === 'turn_on';
    executed = true;
  }
  return { transcript: text, ...result, executed };
}

// Speech-to-text via any OpenAI-compatible server (whisper.cpp server, faster-whisper-server, ...).
const STT_URL = process.env.STT_URL; // e.g. http://stt:8080/v1/audio/transcriptions
async function transcribe(wav) {
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'audio.wav');
  form.append('model', process.env.STT_MODEL || 'whisper-1');
  form.append('response_format', 'json');
  const res = await fetch(STT_URL, { method: 'POST', body: form });
  if (!res.ok) throw new Error(`stt failed: ${res.status}`);
  const { text } = await res.json();
  return (text || '').trim();
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean);
  const key = `${req.method} ${url.pathname}`;

  try {
    if (key === 'GET /health') return send(res, 200, { status: 'ok' });

    if (key === 'GET /v1/lights') return send(res, 200, Object.values(lights));

    if (parts[0] === 'v1' && parts[1] === 'lights' && parts[2]) {
      const light = lights[parts[2]];
      if (!light) return send(res, 404, { error: 'light not found' });
      if (req.method === 'GET' && !parts[3]) return send(res, 200, light);
      if (req.method === 'PUT' && parts[3] === 'state') {
        const body = await readJson(req);
        if (typeof body.on === 'boolean') light.on = body.on;
        if (typeof body.brightness === 'number') {
          light.brightness = Math.max(0, Math.min(100, body.brightness));
        }
        return send(res, 200, light);
      }
    }

    if (key === 'POST /v1/voice/command') {
      const { text } = await readJson(req);
      if (typeof text !== 'string') return send(res, 400, { error: 'text is required' });
      return send(res, 200, runCommand(text));
    }

    if (key === 'GET /v1/events') return send(res, 200, events);

    if (key === 'POST /v1/events') {
      const { device, type } = await readJson(req);
      if (!device || !type) return send(res, 400, { error: 'device and type are required' });
      const event = { device, type, at: new Date().toISOString() };
      events.push(event);
      return send(res, 201, event);
    }

    return send(res, 404, { error: 'not found' });
  } catch (err) {
    return send(res, 400, { error: err.message });
  }
}

const server = http.createServer(handle);

// --- Voice stream: ESP32 sends a JSON header, then binary PCM frames, then {"event":"end"} ---
const wss = new WebSocketServer({ noServer: true });
const RECORD_DIR = process.env.RECORD_DIR; // optional: save each stream as a .wav

function wavHeader(dataLength, sampleRate, channels, bits) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + dataLength, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE((sampleRate * channels * bits) / 8, 28);
  h.writeUInt16LE((channels * bits) / 8, 32);
  h.writeUInt16LE(bits, 34);
  h.write('data', 36);
  h.writeUInt32LE(dataLength, 40);
  return h;
}

// Level meter over 16-bit little-endian PCM, so we can tell real audio from silence/noise.
function newLevel() {
  return { peak: 0, sumSq: 0, n: 0 };
}
function addLevel(level, buf) {
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const s = buf.readInt16LE(i);
    const a = Math.abs(s);
    if (a > level.peak) level.peak = a;
    level.sumSq += s * s;
    level.n += 1;
  }
}
const dbfs = (v) => (v > 0 ? Number((20 * Math.log10(v / 32768)).toFixed(1)) : -Infinity);
function describeLevel(level) {
  const rms = level.n ? Math.sqrt(level.sumSq / level.n) : 0;
  return { peak: level.peak, rms: Math.round(rms), peak_db: dbfs(level.peak), rms_db: dbfs(rms) };
}

wss.on('connection', (ws) => {
  let meta = null;
  let chunks = [];
  let bytes = 0;
  let frames = 0;
  let level = newLevel();
  let tick = newLevel(); // level since the last progress log line
  console.log('voice: client connected');

  const finish = async () => {
    if (!meta) return;
    const { sampleRate, bits, channels, device } = meta;
    const pcm = chunks;
    const wanted = RECORD_DIR || STT_URL;
    const seconds = bytes / ((sampleRate * bits * channels) / 8);
    const stats = describeLevel(level);
    const summary = { event: 'received', device, frames, bytes, seconds: Number(seconds.toFixed(2)), ...stats };
    if (bits !== 16) summary.note = `levels assume 16-bit audio, got ${bits}-bit`;
    else if (stats.peak === 0) summary.note = 'all zeros: mic not producing data (check SD wiring / L/R pin)';
    else if (stats.peak >= 32767) summary.note = 'clipping: lower the shift in the firmware';
    else if (stats.peak < 300) summary.note = 'very quiet: raise gain (smaller shift in the firmware)';
    console.log('voice: stream ended', summary);
    const wav = wanted && bytes > 0
      ? Buffer.concat([wavHeader(bytes, sampleRate, channels, bits), ...pcm])
      : null;
    meta = null;
    chunks = [];
    bytes = 0;
    frames = 0;
    level = newLevel();
    tick = newLevel();
    if (RECORD_DIR && wav) {
      fs.mkdirSync(RECORD_DIR, { recursive: true });
      const file = path.join(RECORD_DIR, `${device}-${Date.now()}.wav`);
      fs.writeFileSync(file, wav);
      summary.file = file;
    }
    const reply = (msg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));
    reply(summary);
    if (STT_URL && wav) {
      try {
        const text = await transcribe(wav);
        console.log('voice: transcript', JSON.stringify(text));
        reply({ event: 'command', ...runCommand(text) });
      } catch (err) {
        console.error('voice:', err.message);
        reply({ event: 'error', error: err.message });
      }
    }
  };

  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      if (!meta) return;
      bytes += data.length;
      frames += 1;
      if (RECORD_DIR || STT_URL) chunks.push(Buffer.from(data));
      addLevel(level, data);
      addLevel(tick, data);
      if (frames % 31 === 0) {
        const t = describeLevel(tick);
        console.log(`voice: ${meta.device} ${frames} frames, ${bytes} bytes, peak ${t.peak_db} dBFS, rms ${t.rms_db} dBFS`);
        tick = newLevel();
      }
      return;
    }
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return ws.send(JSON.stringify({ error: 'invalid json' }));
    }
    if (msg.event === 'end') return finish();
    meta = {
      device: msg.device || 'unknown',
      sampleRate: msg.sampleRate || 16000,
      bits: msg.bits || 16,
      channels: msg.channels || 1,
    };
    console.log('voice: stream started', meta);
  });

  ws.on('close', () => {
    finish();
    console.log('voice: client disconnected');
  });
});

server.on('upgrade', (req, socket, head) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname !== '/v1/voice/stream') return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  server.listen(port, () => console.log(`API listening on ${port}`));
}

module.exports = server;
