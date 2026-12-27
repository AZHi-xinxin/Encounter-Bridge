const http = require('node:http');
const fs = require('node:fs');
const {createHmac, timingSafeEqual} = require('node:crypto');
const key = fs.readFileSync(process.env.ENCOUNTER_WAKE_KEY_FILE, 'utf8').trim();
const seen = new Map();
function startTurn() {
  console.log('《相遇》有新动静，请先用 encounter_look 查看游戏。');
}
http.createServer(async (req, res) => {
  const reply = code => res.writeHead(code).end();
  if (req.method !== 'POST' || req.url !== '/encounter/wake') return reply(404);
  const signature = req.headers['x-encounter-signature'] || '';
  if (!/^[0-9a-f]{64}$/.test(signature)) return reply(401);
  let data;
  try {
    const parts = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 2048) return reply(413);
      parts.push(chunk);
    }
    const bytes = Buffer.concat(parts);
    const mac = createHmac('sha256', key).update(bytes).digest();
    if (!timingSafeEqual(mac, Buffer.from(signature, 'hex'))) return reply(401);
    data = JSON.parse(bytes);
    if (data?.type !== 'encounter.bell' || typeof data.id !== 'string' ||
        !Number.isSafeInteger(data.sentAt) || Math.abs(Date.now() - data.sentAt) > 60000 ||
        !Array.isArray(data.events) || !data.events.length) return reply(400);
  } catch { return reply(400); }
  for (const [id, until] of seen) if (until < Date.now()) seen.delete(id);
  if (seen.has(data.id)) return reply(204);
  seen.set(data.id, data.sentAt + 60000);
  reply(204);
  setImmediate(startTurn);
}).listen(18843, '127.0.0.1');
