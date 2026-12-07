import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import pg from 'pg';

type House = {
  syncId: string;
  listId: 'houses';
  longitude: number;
  latitude: number;
  name: string;
  listingUrl: string | null;
  notes: string;
  criteria: Record<string, string | number | null>;
  revision: number;
};
type Upload = { operationId: string; house: House };

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');
const pool = new pg.Pool({ connectionString: databaseUrl });
const port = Number(process.env.PORT ?? 8787);
const bindHost = process.env.BIND_HOST ?? '127.0.0.1';
const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
const webOrigins = new Set((process.env.REFLO_WEB_ORIGINS ??
  'http://127.0.0.1:5173,http://127.0.0.1:4173').split(',').map((origin) => origin.trim()).filter(Boolean));
let dropResponse = process.env.REFLO_DROP_FIRST_UPLOAD_RESPONSE === '1';

await pool.query(`
  CREATE TABLE IF NOT EXISTS houses (
    id text PRIMARY KEY,
    document jsonb NOT NULL
  );
  CREATE TABLE IF NOT EXISTS house_uploads (
    operation_id text PRIMARY KEY,
    document jsonb NOT NULL,
    revision integer NOT NULL
  );
`);

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
}
function isRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}
function parseUpload(value: unknown): Upload {
  if (!isObject(value) || !isId(value.operationId) || !isObject(value.house)) {
    throw new HttpError(400, 'Invalid upload');
  }
  const { syncId, listId, longitude, latitude, name, listingUrl, notes, criteria, revision } = value.house;
  if (!isId(syncId) || listId !== 'houses' || !inRange(longitude, -180, 180) ||
      !inRange(latitude, -90, 90) || typeof name !== 'string' || !name.trim() ||
      !(listingUrl === null || typeof listingUrl === 'string') || typeof notes !== 'string' ||
      !isObject(criteria) || !isRevision(revision) ||
      !Object.values(criteria).every((criterion) => criterion === null ||
        typeof criterion === 'string' || Number.isSafeInteger(criterion))) {
    throw new HttpError(400, 'Invalid house');
  }
  return { operationId: value.operationId, house: { syncId, listId, longitude, latitude, name,
    listingUrl, notes, criteria: criteria as House['criteria'], revision } };
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new HttpError(415, 'Use application/json');
  }
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 256 * 1024) throw new HttpError(413, 'Request is too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

async function withWrite<T>(write: (client: pg.PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize writes in this single workspace, including creates without a row to lock.
    await client.query('SELECT pg_advisory_xact_lock(8787)');
    const result = await write(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function getHouse(client: pg.PoolClient, id: string) {
  const result = await client.query<{ document: House }>('SELECT document FROM houses WHERE id = $1', [id]);
  return result.rows[0]?.document ?? null;
}

async function upload({ operationId, house }: Upload) {
  return withWrite(async (client) => {
    const serialized = JSON.stringify(house);
    const receipt = await client.query<{ same: boolean; revision: number }>(
      'SELECT document = $2::jsonb AS same, revision FROM house_uploads WHERE operation_id = $1',
      [operationId, serialized],
    );
    if (receipt.rows[0]) {
      if (!receipt.rows[0].same) throw new HttpError(400, 'Operation ID already used for a different edit');
      return { revision: receipt.rows[0].revision, committed: false } as const;
    }

    const server = await getHouse(client, house.syncId);
    if ((server?.revision ?? 0) !== house.revision) return { server } as const;
    const revision = house.revision + 1;
    await client.query(`
      INSERT INTO houses (id, document) VALUES ($1, $2)
      ON CONFLICT (id) DO UPDATE SET document = excluded.document
    `, [house.syncId, JSON.stringify({ ...house, revision })]);
    await client.query('INSERT INTO house_uploads VALUES ($1, $2, $3)', [operationId, serialized, revision]);
    return { revision, committed: true } as const;
  });
}

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

createServer(async (request, response) => {
  try {
    if (!hosts.includes(request.headers.host ?? '')) {
      throw new HttpError(403, 'Use the local Reflo address');
    }
    response.setHeader('Vary', 'Origin');
    const origin = request.headers.origin;
    if (origin) {
      if (!webOrigins.has(origin)) throw new HttpError(403, 'Web origin is not allowed');
      response.setHeader('Access-Control-Allow-Origin', origin);
      if (request.method === 'OPTIONS' && request.url?.startsWith('/api/')) {
        response.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET, POST, PATCH',
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        response.end();
        return;
      }
    }
    if (request.method === 'HEAD' && request.url === '/api/houses') {
      response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    if (request.method === 'GET' && request.url === '/api/houses') {
      const { rows } = await pool.query<{ document: House }>('SELECT document FROM houses ORDER BY id');
      json(response, 200, rows.map(({ document }) => document));
      return;
    }
    if (request.method === 'POST' && request.url === '/api/house-uploads') {
      const result = await upload(parseUpload(await readJson(request)));
      if ('server' in result) {
        json(response, 409, { server: result.server });
      } else if (result.committed && dropResponse) {
        dropResponse = false;
        response.destroy();
      } else {
        json(response, 200, { revision: result.revision });
      }
      return;
    }
    const noteRoute = request.url?.match(/^\/api\/houses\/([a-f0-9]{32})\/note$/);
    if (request.method === 'PATCH' && noteRoute) {
      const body = await readJson(request);
      if (!isObject(body) || typeof body.notes !== 'string' || !isRevision(body.revision)) {
        throw new HttpError(400, 'Invalid note edit');
      }
      const { notes, revision } = body;
      const result = await withWrite(async (client) => {
        const house = await getHouse(client, noteRoute[1]);
        if (!house) throw new HttpError(404, 'House not found');
        if (house.revision !== revision) return { server: house } as const;
        const saved = { ...house, notes, revision: revision + 1 };
        await client.query('UPDATE houses SET document = $2 WHERE id = $1', [house.syncId, JSON.stringify(saved)]);
        return { saved } as const;
      });
      if ('server' in result) json(response, 409, { server: result.server });
      else json(response, 200, result.saved);
      return;
    }
    throw new HttpError(404, 'Not found');
  } catch (error) {
    if (error instanceof HttpError) json(response, error.status, { error: error.message });
    else {
      console.error(error);
      json(response, 500, { error: 'Local sync failed' });
    }
  }
}).listen(port, bindHost, () => console.log(`Reflo sync listening on ${bindHost}:${port}`));
