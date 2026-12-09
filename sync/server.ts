import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import pg from 'pg';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';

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
  archived: boolean;
};
type Upload = { operationId: string; house: House };

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');
const pool = new pg.Pool({ connectionString: databaseUrl });
const issuer = process.env.REFLO_OIDC_ISSUER ?? 'http://127.0.0.1:8080/realms/reflo';
const jwks = createRemoteJWKSet(new URL(process.env.REFLO_OIDC_JWKS ?? `${issuer}/protocol/openid-connect/certs`));
const port = Number(process.env.PORT ?? 8787);
const bindHost = process.env.BIND_HOST ?? '127.0.0.1';
const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
const webOrigins = new Set((process.env.REFLO_WEB_ORIGINS ??
  'http://127.0.0.1:5173,http://127.0.0.1:4173').split(',').map((origin) => origin.trim()).filter(Boolean));
let dropResponse = process.env.REFLO_DROP_FIRST_UPLOAD_RESPONSE === '1';

await pool.query(`
  CREATE TABLE IF NOT EXISTS workspace_members (
    issuer text NOT NULL,
    subject text NOT NULL,
    workspace_id uuid NOT NULL,
    PRIMARY KEY (issuer, subject)
  );
  CREATE TABLE IF NOT EXISTS workspace_houses (
    workspace_id uuid NOT NULL,
    id text NOT NULL,
    document jsonb NOT NULL,
    PRIMARY KEY (workspace_id, id)
  );
  CREATE TABLE IF NOT EXISTS workspace_house_uploads (
    workspace_id uuid NOT NULL,
    operation_id text NOT NULL,
    document jsonb NOT NULL,
    revision integer NOT NULL,
    PRIMARY KEY (workspace_id, operation_id)
  );
`);
if (process.env.REFLO_LOCAL_FIXTURES === '1') {
  await pool.query(`
    INSERT INTO workspace_members VALUES
      ($1, '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
      ($1, '22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
    ON CONFLICT DO NOTHING
  `, [issuer]);
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function authorize(request: IncomingMessage) {
  const token = request.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) throw new HttpError(401, 'Sign in required');
  let subject: string | undefined;
  let emailVerified: boolean;
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer, audience: 'reflo-sync', algorithms: ['RS256'], requiredClaims: ['sub', 'exp'],
    });
    subject = payload.sub;
    emailVerified = payload.email_verified === true;
  } catch (error) {
    if (error instanceof errors.JWKSTimeout || error instanceof TypeError) {
      throw new HttpError(503, 'Sign-in provider unavailable');
    }
    throw new HttpError(401, 'Session expired or invalid');
  }
  if (!emailVerified) throw new HttpError(403, 'Email verification required');
  const { rows } = await pool.query<{ workspace_id: string }>(
    'SELECT workspace_id FROM workspace_members WHERE issuer = $1 AND subject = $2', [issuer, subject],
  );
  if (!rows[0] || !subject) throw new HttpError(403, 'Workspace invitation required');
  return { accountId: subject, workspaceId: rows[0].workspace_id };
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
  const { syncId, listId, longitude, latitude, name, listingUrl, notes, criteria, revision, archived = false } = value.house;
  if (!isId(syncId) || listId !== 'houses' || !inRange(longitude, -180, 180) ||
      !inRange(latitude, -90, 90) || typeof name !== 'string' || !name.trim() ||
      !(listingUrl === null || typeof listingUrl === 'string') || typeof notes !== 'string' ||
      !isObject(criteria) || !isRevision(revision) || typeof archived !== 'boolean' ||
      !Object.values(criteria).every((criterion) => criterion === null ||
        typeof criterion === 'string' || Number.isSafeInteger(criterion))) {
    throw new HttpError(400, 'Invalid house');
  }
  return { operationId: value.operationId, house: { syncId, listId, longitude, latitude, name,
    listingUrl, notes, criteria: criteria as House['criteria'], revision, archived } };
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

async function getHouse(client: pg.PoolClient, workspaceId: string, id: string) {
  const result = await client.query<{ document: House }>(
    'SELECT document FROM workspace_houses WHERE workspace_id = $1 AND id = $2', [workspaceId, id],
  );
  const house = result.rows[0]?.document;
  return house ? withArchiveDefault(house) : null;
}

function withArchiveDefault(house: House) {
  return { ...house, archived: house.archived === true };
}

async function upload(workspaceId: string, { operationId, house }: Upload) {
  return withWrite(async (client) => {
    const serialized = JSON.stringify(house);
    const receipt = await client.query<{ same: boolean; revision: number }>(
      `SELECT ('{"archived":false}'::jsonb || document) = $3::jsonb AS same, revision
       FROM workspace_house_uploads WHERE workspace_id = $1 AND operation_id = $2`,
      [workspaceId, operationId, serialized],
    );
    if (receipt.rows[0]) {
      if (!receipt.rows[0].same) throw new HttpError(400, 'Operation ID already used for a different edit');
      return { revision: receipt.rows[0].revision, committed: false } as const;
    }

    const server = await getHouse(client, workspaceId, house.syncId);
    if ((server?.revision ?? 0) !== house.revision) return { server } as const;
    const revision = house.revision + 1;
    await client.query(`
      INSERT INTO workspace_houses (workspace_id, id, document) VALUES ($1, $2, $3)
      ON CONFLICT (workspace_id, id) DO UPDATE SET document = excluded.document
    `, [workspaceId, house.syncId, JSON.stringify({ ...house, revision })]);
    await client.query('INSERT INTO workspace_house_uploads VALUES ($1, $2, $3, $4)', [workspaceId, operationId, serialized, revision]);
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
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        });
        response.end();
        return;
      }
    }
    if (request.method === 'HEAD' && request.url === '/health') {
      response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    if (!request.url?.startsWith('/api/')) throw new HttpError(404, 'Not found');
    const session = await authorize(request);
    const { workspaceId } = session;
    if (request.method === 'GET' && request.url === '/api/session') {
      json(response, 200, session);
      return;
    }
    if (request.method === 'GET' && request.url === '/api/houses') {
      const { rows } = await pool.query<{ document: House }>(
        'SELECT document FROM workspace_houses WHERE workspace_id = $1 ORDER BY id', [workspaceId],
      );
      json(response, 200, rows.map(({ document }) => withArchiveDefault(document)));
      return;
    }
    if (request.method === 'POST' && request.url === '/api/house-uploads') {
      const result = await upload(workspaceId, parseUpload(await readJson(request)));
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
        const house = await getHouse(client, workspaceId, noteRoute[1]);
        if (!house) throw new HttpError(404, 'House not found');
        if (house.revision !== revision) return { server: house } as const;
        const saved = { ...house, notes, revision: revision + 1 };
        await client.query('UPDATE workspace_houses SET document = $3 WHERE workspace_id = $1 AND id = $2',
          [workspaceId, house.syncId, JSON.stringify(saved)]);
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
