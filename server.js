require('dotenv').config();
const express = require('express');
const redis = require('redis');
const { nanoid } = require('nanoid');
const path = require('path');

const app = express();

// Use the PORT provided by the hosting service, or 3000 locally
const PORT = process.env.PORT || 3000;

// Initialize Redis Client
const client = redis.createClient({
    url: process.env.REDIS_URL
});

client.on('error', (err) => console.error('Redis Client Error:', err));

// Connect to Redis before starting the server
async function startServer() {
    try {
        await client.connect();
        console.log('✅ Connected to Redis');

        app.listen(PORT, () => {
            console.log(`🚀 Server running on http://localhost:${PORT}`);
        });
    } catch (err) {
        console.error('❌ Failed to connect to Redis:', err);
        process.exit(1); // Stop the app if database is missing
    }
}

// Middleware
app.use(express.json());
app.use(express.static('public'));

// Bot Filter Helper
const isBot = (ua) => {
    const bots = [/bot/i, /spider/i, /facebookexternalhit/i, /slackbot/i, /discordbot/i, /whatsapp/i];
    return bots.some(pattern => pattern.test(ua));
};

// --- ROUTES ---

// 1. Health Check (To keep the server awake)
app.get('/health', (req, res) => res.status(200).send('OK'));

// 2. Generate Link
app.post('/api/generate', async (req, res) => {
    try {
        const { url } = req.body;
        if (!url) return res.status(400).json({ error: 'URL is required' });

        const id = nanoid(10);
        // Set expiry to 48 hours (172800 seconds) so old unused links auto-delete
        await client.set(`link:${id}`, url, { EX: 172800 });

        const protocol = req.headers['x-forwarded-proto'] || req.protocol;
        const host = req.get('host');
        
        res.json({ link: `${protocol}://${host}/go/${id}` });
    } catch (err) {
        res.status(500).json({ error: 'Server error generating link' });
    }
});

// 3. The Redirector
app.get('/go/:id', async (req, res) => {
    try {
        // Prevent bots/previews from consuming the link
        if (isBot(req.headers['user-agent'] || '')) {
            return res.status(200).send("Preview mode: Link preserved.");
        }

        const id = req.params.id;
        const key = `link:${id}`;

        // GETDEL is atomic: retrieves and deletes in one step
        const targetUrl = await client.getDel(key);

        if (targetUrl) {
            // 307 Temporary Redirect: Ensures browsers don't cache the result
            return res.redirect(307, targetUrl);
        } else {
            return res.status(410).sendFile(path.join(__dirname, 'public', 'expired.html'));
        }
    } catch (err) {
        console.error(err);
        res.status(500).send("Internal Server Error");
    }
});

startServer();
