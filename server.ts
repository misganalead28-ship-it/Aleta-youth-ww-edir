import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

const MAX_BASE64_LENGTH = 12 * 1024 * 1024; // ~9 MB binary file

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '15mb' }));

  app.post('/api/extract-receipt', async (req, res) => {
    try {
      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'Invalid request body.' });
        return;
      }

      const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
      const rawBase64 = typeof body.base64Data === 'string' ? body.base64Data.trim() : '';

      if (!ALLOWED_MIME_TYPES.has(rawMime)) {
        res.status(400).json({
          error: 'Unsupported receipt file type. Please upload PNG, JPG, WEBP, GIF, or PDF.',
        });
        return;
      }

      const normalizedMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
      const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');

      if (!cleanBase64 || cleanBase64.length > MAX_BASE64_LENGTH) {
        res.status(400).json({
          error: 'Receipt file is empty or exceeds the maximum supported size.',
        });
        return;
      }

      if (!/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
        res.status(400).json({ error: 'Invalid base64 receipt payload.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Automatic receipt extraction service is unavailable because GEMINI_API_KEY is not configured.',
        });
        return;
      }

      const prompt = [
        'You are a financial receipt parser for an Ethiopian community Edir using CBE, Coop Bank of Oromia, Telebirr, or CBE Birr receipts.',
        'Extract the following fields from the attached payment receipt image or PDF:',
        '1. amount: numeric payment amount in ETB / Birr (number only, no currency symbol or commas; e.g. 250 or 1000). Use 0 if unreadable.',
        '2. transactionId: the transaction reference / FT number / Ref No / Receipt No / Trx ID exactly as printed (e.g. FT24315ABC12 or B94K20112). Empty string if unreadable.',
        '3. payerName: the payer / sender / account holder name printed on the receipt (not the bank name). Empty string if unreadable.',
        '4. paymentDate: ISO date YYYY-MM-DD if visible on the receipt, else empty string.',
        '5. bankChannel: "CBE" if Commercial Bank of Ethiopia / CBE Birr, "Coop" if Cooperative Bank of Oromia / Coopay, else empty string.',
        'Return strictly valid JSON matching the schema.',
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: normalizedMime,
                data: cleanBase64,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              amount: {
                type: Type.NUMBER,
                description: 'Numeric ETB amount paid on the receipt, or 0 if not readable.',
              },
              transactionId: {
                type: Type.STRING,
                description: 'Transaction ID, FT number, or Reference number printed on the receipt.',
              },
              payerName: {
                type: Type.STRING,
                description: 'Payer or sender name printed on the receipt.',
              },
              paymentDate: {
                type: Type.STRING,
                description: 'Payment date formatted as YYYY-MM-DD if visible, else empty string.',
              },
              bankChannel: {
                type: Type.STRING,
                description: 'Detected bank channel: CBE, Coop, or empty string.',
              },
            },
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        res.status(502).json({
          error: 'Could not parse structured receipt details from the extraction service.',
        });
        return;
      }

      const amount =
        typeof parsed.amount === 'number' && Number.isFinite(parsed.amount) && parsed.amount > 0
          ? Math.round(parsed.amount * 100) / 100
          : undefined;
      const transactionId =
        typeof parsed.transactionId === 'string' && parsed.transactionId.trim()
          ? parsed.transactionId.trim()
          : undefined;
      const payerName =
        typeof parsed.payerName === 'string' && parsed.payerName.trim()
          ? parsed.payerName.trim()
          : undefined;
      const paymentDate =
        typeof parsed.paymentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.paymentDate.trim())
          ? parsed.paymentDate.trim()
          : undefined;
      const bankChannel =
        parsed.bankChannel === 'CBE' || parsed.bankChannel === 'Coop'
          ? parsed.bankChannel
          : undefined;

      res.json({
        amount,
        transactionId,
        payerName,
        paymentDate,
        bankChannel,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Receipt extraction request failed.';
      res.status(502).json({ error: message });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      plugins: hmrDisabled
        ? [
            {
              name: 'disable-vite-client-ws',
              enforce: 'post',
              transform(code, id) {
                const cleanId = id.split('?')[0].replace(/\\/g, '/');
                if (!cleanId.endsWith('/vite/dist/client/client.mjs')) {
                  return undefined;
                }
                return code
                  .replace(
                    'async connect(handlers) {',
                    'async connect() { return; }, async _disabledConnect(handlers) {',
                  )
                  .replace('await wsTransport.disconnect();', 'return;')
                  .replace('wsTransport.send(data);', 'return;');
              },
            },
          ]
        : [],
      server: hmrDisabled
        ? { middlewareMode: true, hmr: false, ws: false }
        : { middlewareMode: true, ws: { server: httpServer } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
