const express = require('express');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const { createClient } = require('redis');
const client = require('prom-client');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const REDIS_HOST = process.env.REDIS_HOST || 'localhost';
const REDIS_PORT = process.env.REDIS_PORT || 6379;
const INDEX_KEY = 'snippets:index';

// Redis client (non-fatal so /health returns 503 instead of crashing the pod)
const redis = createClient({ url: `redis://${REDIS_HOST}:${REDIS_PORT}` });
redis.on('connect', () => console.log(`Redis connecting: ${REDIS_HOST}:${REDIS_PORT}`));
redis.on('ready', () => console.log(`Redis ready: ${REDIS_HOST}:${REDIS_PORT}`));
redis.on('reconnecting', () => console.warn(`Redis reconnecting: ${REDIS_HOST}:${REDIS_PORT}`));
redis.on('end', () => console.warn('Redis connection closed'));
redis.on('error', (err) => console.error(`Redis error: ${err.message}`));
redis.connect().catch((err) => console.error(`Redis initial connection failed: ${err.message}`));

// Prometheus metrics
client.collectDefaultMetrics();
const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total HTTP requests',
  labelNames: ['method', 'route', 'status']
});
const snippetsCreatedTotal = new client.Counter({
  name: 'snippets_created_total',
  help: 'Total snippets created'
});

app.use((req, res, next) => {
  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    httpRequestsTotal.inc({ method: req.method, route: req.path, status: res.statusCode });
    console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${durationMs.toFixed(1)}ms pod=${os.hostname()}`);
  });
  next();
});

// --- DevOps / Observability Routes ---

app.get('/health', async (req, res) => {
  try {
    await redis.ping();
    res.status(200).json({ status: 'ok', redis: 'connected', pod: os.hostname() });
  } catch {
    res.status(503).json({ status: 'unhealthy', redis: 'disconnected', pod: os.hostname() });
  }
});

app.get('/stress', (req, res) => {
  const iterations = parseInt(req.query.n, 10) || 200000;
  const startedAt = Date.now();
  crypto.pbkdf2Sync('stress-test', 'salt', iterations, 64, 'sha512');
  console.log(`Stress test completed: iterations=${iterations} duration=${Date.now() - startedAt}ms pod=${os.hostname()}`);
  res.json({ status: 'stressed', pod: os.hostname() });
});

app.get('/metrics', async (req, res) => {
  res.set('Content-Type', client.register.contentType);
  res.end(await client.register.metrics());
});

// --- Snippet Vault CRUD API ---

// Create snippet (with optional TTL in seconds)
app.post('/api/snippets', async (req, res) => {
  try {
    const { title, language = 'text', content, ttl } = req.body;
    if (!title || !content) {
      return res.status(400).json({ error: 'title and content are required' });
    }

    const id = crypto.randomBytes(4).toString('hex');
    const snippet = { id, title, language, content, createdAt: new Date().toISOString() };
    const options = ttl && Number(ttl) > 0 ? { EX: Number(ttl) } : {};

    await redis.set(`snippet:${id}`, JSON.stringify(snippet), options);
    await redis.zAdd(INDEX_KEY, { score: Date.now(), value: id });
    snippetsCreatedTotal.inc();
    console.log(`Snippet created: id=${id} ttl=${ttl || 0} pod=${os.hostname()}`);

    res.status(201).json({ ...snippet, pod: os.hostname() });
  } catch (err) {
    console.error(`Snippet create failed: ${err.message}`);
    res.status(503).json({ error: 'Database unavailable' });
  }
});

// List active snippets (auto-cleans expired IDs from index)
app.get('/api/snippets', async (req, res) => {
  try {
    const ids = await redis.zRange(INDEX_KEY, 0, -1, { REV: true });
    const snippets = [];

    for (const id of ids) {
      const raw = await redis.get(`snippet:${id}`);
      if (raw) {
        const ttl = await redis.ttl(`snippet:${id}`);
        snippets.push({ ...JSON.parse(raw), ttl });
      } else {
        await redis.zRem(INDEX_KEY, id);
      }
    }

    res.json({ pod: os.hostname(), snippets });
  } catch {
    res.status(503).json({ error: 'Database unavailable' });
  }
});

// Get single snippet
app.get('/api/snippets/:id', async (req, res) => {
  try {
    const raw = await redis.get(`snippet:${req.params.id}`);
    if (!raw) return res.status(404).json({ error: 'Snippet not found or expired' });
    const ttl = await redis.ttl(`snippet:${req.params.id}`);
    res.json({ ...JSON.parse(raw), ttl, pod: os.hostname() });
  } catch {
    res.status(503).json({ error: 'Database unavailable' });
  }
});

// Delete snippet
app.delete('/api/snippets/:id', async (req, res) => {
  try {
    await redis.del(`snippet:${req.params.id}`);
    await redis.zRem(INDEX_KEY, req.params.id);
    console.log(`Snippet deleted: id=${req.params.id} pod=${os.hostname()}`);
    res.json({ deleted: req.params.id, pod: os.hostname() });
  } catch (err) {
    console.error(`Snippet delete failed: id=${req.params.id} error=${err.message}`);
    res.status(503).json({ error: 'Database unavailable' });
  }
});

app.listen(PORT, () => console.log(`Snippet Vault running on port=${PORT} pod=${os.hostname()} redis=${REDIS_HOST}:${REDIS_PORT}`));