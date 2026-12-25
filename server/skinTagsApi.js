/**
 * Dev-only endpoint that saves a library skin's tags beside it:
 * POST /api/skin-tags?skin=/wardrobe/skins/NAME.png  (JSON body) → public/wardrobe/skins/NAME.tags.json
 * GET  /api/skin-tags → which library skins have saved tags, and whether each was edited or checked
 *
 * The dev server listens on the network, so this only accepts requests from this computer,
 * only JSON (a cross-site page can't send that without a CORS preflight the server never
 * approves), and only writes a .tags.json next to a skin that already exists.
 */
const fs = require('fs');
const path = require('path');
const { parse: parseUrl } = require('url');

const MAX_BODY = 32 * 1024;
const SKIN_PATH = /^\/wardrobe\/skins\/([A-Za-z0-9_.\-]+)\.png$/;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function reply(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

/** Same shape check as parseTags in src/styler/skinTags.ts. */
function isTagsFile(data) {
  return (
    data &&
    data.format === 'blockygotchi-skin-tags' &&
    data.version === 1 &&
    typeof data.fingerprint === 'string' &&
    data.fingerprint.length <= 32 &&
    typeof data.edited === 'boolean' &&
    (data.checked === undefined || typeof data.checked === 'boolean') &&
    data.legend &&
    typeof data.legend === 'object' &&
    Array.isArray(data.rows) &&
    data.rows.length === 64 &&
    data.rows.every((row) => typeof row === 'string' && row.length === 64)
  );
}

/** `{ "/wardrobe/skins/NAME.png": { edited, checked } }` for every skin with a tags file. */
function listTags(skinsDir) {
  const out = {};
  let files = [];
  try {
    files = fs.readdirSync(skinsDir).filter((f) => f.endsWith('.tags.json'));
  } catch {
    return out;
  }
  for (const file of files) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(skinsDir, file), 'utf8'));
      if (!isTagsFile(data)) continue;
      out[`/wardrobe/skins/${file.slice(0, -'.tags.json'.length)}.png`] = { edited: data.edited, checked: data.checked === true };
    } catch {
      // Skip a file that can't be read.
    }
  }
  return out;
}

function createSkinTagsHandler(publicDir) {
  return (req, res, next) => {
    const { pathname, query } = parseUrl(req.url || '', true);
    if (pathname !== '/api/skin-tags') return next();
    if (!LOOPBACK.has(req.socket.remoteAddress)) return reply(res, 403, { error: 'Only from this computer' });
    if (req.method === 'GET') return reply(res, 200, listTags(path.join(publicDir, 'wardrobe', 'skins')));
    if (req.method !== 'POST') return reply(res, 405, { error: 'GET or POST only' });
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
      return reply(res, 415, { error: 'JSON only' });
    }
    const match = SKIN_PATH.exec(String(query.skin || ''));
    if (!match) return reply(res, 400, { error: 'Not a library skin' });
    const skinsDir = path.join(publicDir, 'wardrobe', 'skins');
    if (!fs.existsSync(path.join(skinsDir, `${match[1]}.png`))) return reply(res, 404, { error: 'No such skin' });

    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reply(res, 413, { error: 'Too large' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (res.writableEnded) return;
      let data;
      try {
        data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return reply(res, 400, { error: 'Bad JSON' });
      }
      if (!isTagsFile(data)) return reply(res, 400, { error: 'Not a tags file' });
      const file = `${match[1]}.tags.json`;
      fs.writeFile(path.join(skinsDir, file), `${JSON.stringify(data, null, 2)}\n`, (err) => {
        if (err) return reply(res, 500, { error: 'Could not save' });
        reply(res, 200, { ok: true, path: `/wardrobe/skins/${file}` });
      });
    });
  };
}

module.exports = { createSkinTagsHandler, isTagsFile };
