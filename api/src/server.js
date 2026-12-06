// Dummy in-memory API for testing. No database, no Zigbee, no real classifier.
const http = require('http');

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
      const result = classify(text);
      let executed = false;
      if (result.target && result.intent !== 'unknown') {
        lights[result.target].on = result.intent === 'turn_on';
        executed = true;
      }
      return send(res, 200, { transcript: text, ...result, executed });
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

if (require.main === module) {
  const port = process.env.PORT || 3000;
  server.listen(port, () => console.log(`API listening on ${port}`));
}

module.exports = server;
