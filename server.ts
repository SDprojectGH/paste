import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';

interface ClipboardItem {
  text: string;
  time: string;
}

interface ClipboardData {
  latest: ClipboardItem;
  history: ClipboardItem[];
}

const DATA_FILE = path.resolve(process.cwd(), 'data.json');
const PORT = Number(process.env.PORT) || 3000;

function formatNow(): string {
  return new Date().toISOString();
}

function getDefaultData(): ClipboardData {
  return {
    latest: {
      text: 'Welcome to Liquid Glass. Paste your text here to instantly sync it across all your devices.',
      time: formatNow(),
    },
    history: [],
  };
}

function readCurrentData(): ClipboardData {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const content = fs.readFileSync(DATA_FILE, 'utf-8');
      if (content.trim().length > 0) {
        const parsed = JSON.parse(content) as Partial<ClipboardData>;
        if (parsed && parsed.latest && typeof parsed.latest.text === 'string' && Array.isArray(parsed.history)) {
          return {
            latest: parsed.latest,
            history: parsed.history,
          };
        }
      }
    }
  } catch (err) {
    console.error('Error reading data.json:', err);
  }
  return getDefaultData();
}

function writeData(data: ClipboardData): void {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

// Simple mutex queue to serialize file operations (equivalent to PHP flock LOCK_EX)
let writeQueue: Promise<void> = Promise.resolve();
function withWriteLock<T>(fn: () => T): Promise<T> {
  const next = writeQueue.then(() => fn());
  writeQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function startServer() {
  const app = express();

  type RawBodyRequest = Request & { rawBody?: string; jsonSyntaxError?: boolean };

  const captureRawBody = (req: Request, _res: Response, buf: Buffer) => {
    (req as RawBodyRequest).rawBody = buf.toString('utf8');
  };

  app.use(express.json({ limit: '10mb', verify: captureRawBody }));
  app.use(express.urlencoded({ extended: true, limit: '10mb', verify: captureRawBody }));
  app.use(express.text({ type: 'text/plain', limit: '10mb', verify: captureRawBody }));
  app.use(express.raw({ type: 'application/octet-stream', limit: '10mb', verify: captureRawBody }));

  // Handle malformed JSON: let unified /api routes attempt relaxed multiline JSON repair (for iOS Shortcuts)
  app.use((err: Error & { status?: number; type?: string }, req: Request, res: Response, next: express.NextFunction) => {
    if (err.type === 'entity.too.large' || err.status === 413) {
      res.status(413).json({ success: false, error: 'Payload too large (max 10MB).' });
      return;
    }
    if (err instanceof SyntaxError && 'status' in err && err.status === 400) {
      const p = req.path;
      if (p === '/api.php' || p === '/paste/api.php' || p === '/api' || p === '/paste/api') {
        (req as RawBodyRequest).jsonSyntaxError = true;
        next();
        return;
      }
      res.status(400).json({ success: false, error: 'Invalid JSON payload.' });
      return;
    }
    if (req.path.includes('api')) {
      res.status(err.status || 400).json({ success: false, error: err.message || 'Bad request.' });
      return;
    }
    next(err);
  });

  // CORS headers matching fetch.php / save.php / api.php
  app.use((req: Request, res: Response, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method === 'OPTIONS') {
      res.status(200).end();
      return;
    }
    next();
  });

  // Ensure manifest.json is served with application/manifest+json (required by Samsung Internet)
  app.use((req: Request, res: Response, next) => {
    if (req.path.endsWith('/manifest.json') || req.path === '/manifest.json') {
      res.type('application/manifest+json');
    }
    next();
  });

  // Redirect /paste -> /paste/ so relative ./ paths resolve inside the subfolder
  app.get('/paste', (_req: Request, res: Response) => {
    res.redirect(301, '/paste/');
  });

  // fetch.php equivalent endpoint (root & /paste/ subfolder)
  const handleFetch = (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    const data = readCurrentData();
    res.json(data);
  };

  app.get(['/fetch.php', '/paste/fetch.php', '/api/fetch', '/paste/api/fetch'], handleFetch);

  // save.php equivalent endpoint (root & /paste/ subfolder)
  const handleSave = async (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');

    try {
      const result = await withWriteLock(() => {
        const input = (req.body || {}) as {
          action?: string;
          time?: string;
          text?: string;
        };
        const action = input.action ?? null;
        const data = readCurrentData();

        // Handle Clear History Action
        if (action === 'clear_history') {
          data.history = [];
          writeData(data);
          return {
            success: true,
            message: 'History cleared successfully.',
            latest: data.latest,
            history: [],
          };
        }

        // Handle Delete Individual History Item
        if (action === 'delete_item') {
          const targetTime = input.time ?? null;
          if (!targetTime) {
            return {
              success: false,
              error: 'Target item timestamp is missing.',
            };
          }

          data.history = data.history.filter((item) => item.time !== targetTime);
          writeData(data);

          return {
            success: true,
            message: 'Item deleted from history.',
            latest: data.latest,
            history: data.history,
          };
        }

        // Default Paste Action: Save Text
        const rawText = input.text ?? null;
        if (rawText === null || rawText === undefined) {
          return {
            success: false,
            error: 'No text content provided.',
          };
        }

        const text = String(rawText).trim();
        if (text === '') {
          return {
            success: false,
            error: 'Text content cannot be empty.',
          };
        }

        // Prevent duplicate saves (if text is identical to current latest)
        if (data.latest.text === text) {
          return {
            success: true,
            message: 'Text is identical to the current clipboard. No update needed.',
            latest: data.latest,
            history: data.history,
          };
        }

        // Archive the current latest to history
        if (data.latest.text && data.latest.text.length > 0) {
          const pushToHistory = !(data.history.length > 0 && data.history[0].text === data.latest.text);
          if (pushToHistory) {
            data.history.unshift(data.latest);
            if (data.history.length > 30) {
              data.history.pop();
            }
          }
        }

        // Set new latest text
        data.latest = {
          text,
          time: formatNow(),
        };

        writeData(data);

        return {
          success: true,
          latest: data.latest,
          history: data.history,
        };
      });

      res.json(result);
    } catch (err) {
      console.error('Save error:', err);
      res.status(500).json({
        success: false,
        error: 'Could not save to data storage. Please try again.',
      });
    }
  };

  app.post(['/save.php', '/paste/save.php', '/api/save', '/paste/api/save'], handleSave);

  // Unified single-URL API endpoint (root & /paste/ subfolder): GET to fetch, POST/PUT to paste
  const wantsPlainTextResponse = (req: Request): boolean => {
    const format = String(req.query.format ?? '').toLowerCase();
    const rawFlag = req.query.raw;
    const acceptHeader = String(req.headers.accept ?? '').toLowerCase();
    return (
      format === 'text' ||
      format === 'txt' ||
      format === 'plain' ||
      rawFlag === '1' ||
      rawFlag === 'true' ||
      (acceptHeader.includes('text/plain') && !acceptHeader.includes('application/json'))
    );
  };

  const MAX_API_BYTES = 10 * 1024 * 1024;

  const stripUtf8Bom = (str: string): string => (str.startsWith('\uFEFF') ? str.slice(1) : str);

  // Safely escape raw control characters inside JSON string literals (handles multiline iOS Shortcuts JSON)
  const escapeControlCharsInJsonStrings = (raw: string): string => {
    let out = '';
    let inString = false;
    let escaped = false;

    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      const code = raw.charCodeAt(i);

      if (inString) {
        if (escaped) {
          out += ch;
          escaped = false;
          continue;
        }
        if (ch === '\\') {
          out += ch;
          escaped = true;
          continue;
        }
        if (ch === '"') {
          out += ch;
          inString = false;
          continue;
        }
        if (code === 0x0a) {
          out += '\\n';
          continue;
        }
        if (code === 0x0d) {
          out += '\\r';
          continue;
        }
        if (code === 0x09) {
          out += '\\t';
          continue;
        }
        if (code < 0x20) {
          out += `\\u${code.toString(16).padStart(4, '0')}`;
          continue;
        }
        out += ch;
      } else {
        if (ch === '"') inString = true;
        out += ch;
      }
    }
    return out;
  };

  const decodeJsonRelaxed = (raw: string): { ok: boolean; value: unknown } => {
    const clean = stripUtf8Bom(raw);
    try {
      return { ok: true, value: JSON.parse(clean) };
    } catch {
      try {
        return { ok: true, value: JSON.parse(escapeControlCharsInJsonStrings(clean)) };
      } catch {
        return { ok: false, value: null };
      }
    }
  };

  const isJsonContainerStart = (raw: string): boolean => {
    const trimmed = stripUtf8Bom(raw).trimStart();
    return trimmed.startsWith('{') || trimmed.startsWith('[');
  };

  const extractFromJson = (decoded: unknown): { action: unknown; rawText: unknown; targetTime: unknown } => {
    if (decoded !== null && typeof decoded === 'object') {
      if (Array.isArray(decoded)) {
        if (decoded.length === 0) return { action: null, rawText: null, targetTime: null };
        return { action: null, rawText: JSON.stringify(decoded, null, 2), targetTime: null };
      }

      const obj = decoded as Record<string, unknown>;
      const keys = Object.keys(obj);
      if (keys.length === 0) {
        return { action: null, rawText: null, targetTime: null };
      }

      const hasAction = Object.prototype.hasOwnProperty.call(obj, 'action');
      const hasText = Object.prototype.hasOwnProperty.call(obj, 'text');
      const action = hasAction ? obj.action : null;
      const targetTime = Object.prototype.hasOwnProperty.call(obj, 'time') ? obj.time : null;

      if (hasText || hasAction) {
        let rawText: unknown = hasText ? obj.text : null;
        if (rawText !== null && typeof rawText === 'object') {
          rawText = JSON.stringify(rawText, null, 2);
        }
        return { action, rawText, targetTime };
      }

      // Valid arbitrary JSON object without "text" or "action": store pretty-printed JSON
      return { action: null, rawText: JSON.stringify(obj, null, 2), targetTime: null };
    }

    if (typeof decoded === 'string') {
      return { action: null, rawText: decoded, targetTime: null };
    }

    return { action: null, rawText: null, targetTime: null };
  };

  const applyApiMutation = async (
    res: Response,
    plain: boolean,
    action: unknown,
    rawText: unknown,
    targetTime: unknown
  ) => {
    try {
      const outcome = await withWriteLock(() => {
        if (action !== null && typeof action !== 'string') {
          return { status: 400, body: { success: false, error: 'Invalid action parameter.' } };
        }

        const data = readCurrentData();

        if (action === 'clear_history') {
          data.history = [];
          writeData(data);
          return {
            status: 200,
            body: {
              success: true,
              message: 'History cleared successfully.',
              latest: data.latest,
              history: [],
            },
          };
        }

        if (action === 'delete_item') {
          if (typeof targetTime !== 'string' || targetTime.trim() === '') {
            return { status: 400, body: { success: false, error: 'Target item timestamp is missing.' } };
          }
          data.history = data.history.filter((item) => item.time !== targetTime);
          writeData(data);
          return {
            status: 200,
            body: {
              success: true,
              message: 'Item deleted from history.',
              latest: data.latest,
              history: data.history,
            },
          };
        }

        if (action !== null && action !== 'save') {
          return { status: 400, body: { success: false, error: 'Unsupported action.' } };
        }

        if (rawText === null || rawText === undefined) {
          return { status: 400, body: { success: false, error: 'No text content provided.' } };
        }

        if (typeof rawText !== 'string') {
          return { status: 400, body: { success: false, error: 'Text content must be a string.' } };
        }

        if (Buffer.byteLength(rawText, 'utf8') > MAX_API_BYTES) {
          return { status: 413, body: { success: false, error: 'Payload too large (max 10MB).' } };
        }

        const text = rawText.replace(/\r\n?/g, '\n').trim();
        if (text === '') {
          return { status: 400, body: { success: false, error: 'Text content cannot be empty.' } };
        }

        if (data.latest.text === text) {
          return {
            status: 200,
            body: {
              success: true,
              message: 'Text is identical to the current clipboard. No update needed.',
              latest: data.latest,
              history: data.history,
            },
          };
        }

        if (data.latest.text && data.latest.text.length > 0) {
          const pushToHistory = !(data.history.length > 0 && data.history[0].text === data.latest.text);
          if (pushToHistory) {
            data.history.unshift(data.latest);
            if (data.history.length > 30) {
              data.history.pop();
            }
          }
        }

        data.latest = {
          text,
          time: formatNow(),
        };

        writeData(data);

        return {
          status: 200,
          body: {
            success: true,
            latest: data.latest,
            history: data.history,
          },
        };
      });

      if (plain && outcome.status === 200 && outcome.body.success && 'latest' in outcome.body && outcome.body.latest) {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.status(200).send(outcome.body.latest.text);
        return;
      }

      res.status(outcome.status).json(outcome.body);
    } catch (err) {
      console.error('API error:', err);
      res.status(500).json({
        success: false,
        error: 'Could not save to data storage. Please try again.',
      });
    }
  };

  const handleApi = async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    const plain = wantsPlainTextResponse(req);
    const hasQueryText = Object.prototype.hasOwnProperty.call(req.query, 'text');

    if (req.method === 'GET' && hasQueryText) {
      res.status(405).json({
        success: false,
        error: 'Method not allowed. Use POST to send or replace text.',
      });
      return;
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      const data = readCurrentData();
      if (plain) {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.status(200).send(data.latest.text);
        return;
      }
      res.status(200).json({
        success: true,
        latest: data.latest,
        history: data.history,
      });
      return;
    }

    if (req.method === 'POST') {
      let action: unknown = null;
      let rawText: unknown = null;
      let targetTime: unknown = null;
      const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
      const rawReq = req as RawBodyRequest;
      const rawBody =
        typeof rawReq.rawBody === 'string'
          ? rawReq.rawBody
          : Buffer.isBuffer(req.body)
          ? req.body.toString('utf8')
          : '';

      if (contentType.includes('application/json')) {
        if (!rawReq.jsonSyntaxError && req.body !== null && typeof req.body === 'object') {
          ({ action, rawText, targetTime } = extractFromJson(req.body));
        } else {
          const decoded = decodeJsonRelaxed(rawBody);
          if (!decoded.ok || decoded.value === null || typeof decoded.value !== 'object') {
            res.status(400).json({ success: false, error: 'Invalid JSON payload.' });
            return;
          }
          ({ action, rawText, targetTime } = extractFromJson(decoded.value));
        }
      } else if (contentType.includes('text/plain')) {
        rawText = stripUtf8Bom(typeof req.body === 'string' ? req.body : rawBody);
      } else if (contentType.includes('application/x-www-form-urlencoded')) {
        const input =
          req.body && typeof req.body === 'object' && !Array.isArray(req.body)
            ? (req.body as Record<string, unknown>)
            : null;
        if (
          input &&
          (Object.prototype.hasOwnProperty.call(input, 'text') ||
            Object.prototype.hasOwnProperty.call(input, 'action'))
        ) {
          action = input.action ?? null;
          rawText = Object.prototype.hasOwnProperty.call(input, 'text') ? input.text : null;
          targetTime = input.time ?? null;
        } else if (isJsonContainerStart(rawBody)) {
          const decoded = decodeJsonRelaxed(rawBody);
          if (decoded.ok && decoded.value !== null && typeof decoded.value === 'object') {
            ({ action, rawText, targetTime } = extractFromJson(decoded.value));
          } else if (rawBody !== '') {
            rawText = stripUtf8Bom(rawBody);
          }
        } else if (rawBody !== '') {
          rawText = stripUtf8Bom(rawBody);
        }
      } else if (typeof req.body === 'string') {
        if (isJsonContainerStart(req.body)) {
          const decoded = decodeJsonRelaxed(req.body);
          if (decoded.ok && decoded.value !== null && typeof decoded.value === 'object') {
            ({ action, rawText, targetTime } = extractFromJson(decoded.value));
          } else {
            rawText = stripUtf8Bom(req.body);
          }
        } else {
          rawText = stripUtf8Bom(req.body);
        }
      } else if (isJsonContainerStart(rawBody)) {
        const decoded = decodeJsonRelaxed(rawBody);
        if (decoded.ok && decoded.value !== null && typeof decoded.value === 'object') {
          ({ action, rawText, targetTime } = extractFromJson(decoded.value));
        } else if (rawBody !== '') {
          rawText = stripUtf8Bom(rawBody);
        }
      } else if (rawBody !== '') {
        rawText = stripUtf8Bom(rawBody);
      }

      if (action === null && rawText === null && hasQueryText) {
        rawText = req.query.text;
      }

      await applyApiMutation(res, plain, action, rawText, targetTime);
      return;
    }

    res.status(405).json({
      success: false,
      error: 'Method not allowed. Use GET to fetch or POST to send text.',
    });
  };

  app.all(['/api.php', '/paste/api.php', '/api', '/paste/api'], handleApi);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use('/paste', vite.middlewares);
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use('/paste', express.static(distDir));
    app.use(express.static(distDir));
    app.get(['/paste/*', '*'], (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Liquid Glass server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
