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
  ALTER TABLE workspace_members ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
  CREATE TABLE IF NOT EXISTS reflo_operators (
    issuer text NOT NULL,
    subject text NOT NULL,
    PRIMARY KEY (issuer, subject)
  );
  CREATE TABLE IF NOT EXISTS workspace_access_changes (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    issuer text NOT NULL,
    subject text NOT NULL,
    operator_subject text NOT NULL,
    active boolean NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT now()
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
    INSERT INTO workspace_members (issuer, subject, workspace_id) VALUES
      ($1, '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
      ($1, '22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
    ON CONFLICT DO NOTHING
  `, [issuer]);
}

class HttpError extends Error {
  status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function authenticate(request: IncomingMessage) {
  const token = request.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) throw new HttpError(401, 'Sign in required');
  try {
    const { payload } = await jwtVerify<{ email_verified?: unknown; preferred_username?: unknown; email?: unknown; name?: unknown }>(token, jwks, {
      issuer, audience: 'reflo-sync', algorithms: ['RS256'], requiredClaims: ['sub', 'exp'],
    });
    if (!payload.sub) throw new Error('Missing subject');
    return { ...payload, sub: payload.sub };
  } catch (error) {
    if (error instanceof errors.JWKSTimeout || error instanceof TypeError) {
      throw new HttpError(503, 'Sign-in provider unavailable');
    }
    throw new HttpError(401, 'Session expired or invalid');
  }
}

async function authorize(request: IncomingMessage) {
  const { sub: subject, email_verified: emailVerified } = await authenticate(request);
  if (emailVerified !== true) throw new HttpError(403, 'Email verification required');
  const { rows } = await pool.query<{ workspace_id: string }>(
    'SELECT workspace_id FROM workspace_members WHERE issuer = $1 AND subject = $2 AND active', [issuer, subject],
  );
  if (!rows[0]) throw new HttpError(403, 'Workspace invitation required');
  return { accountId: subject, workspaceId: rows[0].workspace_id };
}


async function isOperator(subject: string, emailVerified: unknown) {
  if (emailVerified !== true) return false;
  const result = await pool.query(
    'SELECT 1 FROM reflo_operators WHERE issuer = $1 AND subject = $2', [issuer, subject],
  );
  return Boolean(result.rowCount);
}

async function account(request: IncomingMessage) {
  const identity = await authenticate(request);
  const { rows } = await pool.query<{ active: boolean }>(
    'SELECT active FROM workspace_members WHERE issuer = $1 AND subject = $2', [issuer, identity.sub],
  );
  return {
    username: typeof identity.preferred_username === 'string' ? identity.preferred_username : identity.sub,
    name: typeof identity.name === 'string' ? identity.name : null,
    email: typeof identity.email === 'string' ? identity.email : null,
    emailVerified: identity.email_verified === true,
    workspaceAccess: rows[0] ? rows[0].active ? 'active' : 'revoked' : 'waiting',
    operator: await isOperator(identity.sub, identity.email_verified),
  };
}

type DirectoryUser = { id: string; username: string; email?: string; emailVerified?: boolean };
const directoryOrigin = process.env.REFLO_DIRECTORY_ORIGIN;
const directorySecret = process.env.REFLO_DIRECTORY_SECRET;

async function directoryUsers<T>(suffix: string): Promise<T> {
  if (!directoryOrigin || !directorySecret) throw new HttpError(503, 'Tester directory unavailable');
  try {
    const realm = encodeURIComponent(new URL(issuer).pathname.split('/').at(-1) ?? '');
    const token = await fetch(new URL(`/realms/${realm}/protocol/openid-connect/token`, directoryOrigin), {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials', client_id: 'reflo-directory', client_secret: directorySecret,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!token.ok) throw new Error('Directory authentication failed');
    const { access_token } = await token.json() as { access_token: string };
    const result = await fetch(new URL(`/admin/realms/${realm}/users${suffix}`, directoryOrigin), {
      headers: { Authorization: `Bearer ${access_token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (result.status === 404) throw new HttpError(404, 'Tester not found');
    if (!result.ok) throw new Error('Directory search failed');
    return await result.json() as T;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, 'Tester directory unavailable');
  }
}

async function admin(request: IncomingMessage, response: ServerResponse, url: URL) {
  const identity = await authenticate(request);
  if (!await isOperator(identity.sub, identity.email_verified)) {
    throw new HttpError(403, 'Operator role required');
  }
  if (request.method === 'GET' && url.pathname === '/api/admin/testers') {
    const search = url.searchParams.get('search')?.trim() ?? '';
    if (!search || search.length > 200) throw new HttpError(400, 'Enter a username or email');
    const params = new URLSearchParams({ [search.includes('@') ? 'email' : 'username']: search, exact: 'true', max: '20' });
    const users = await directoryUsers<DirectoryUser[]>(`?${params}`);
    const { rows } = await pool.query<{ subject: string; active: boolean }>(
      'SELECT subject, active FROM workspace_members WHERE issuer = $1 AND subject = ANY($2::text[])',
      [issuer, users.map(({ id }) => id)],
    );
    json(response, 200, users.map(({ id, username, email, emailVerified }) => ({
      id, username, email, verified: emailVerified === true,
      access: rows.find(({ subject }) => subject === id)?.active ?? null,
    })));
    return;
  }
  const route = url.pathname.match(/^\/api\/admin\/testers\/([a-f0-9-]{36})\/access$/i);
  if (request.method === 'PATCH' && route) {
    const subject = route[1];
    const body = await readJson(request);
    if (!isObject(body) || typeof body.active !== 'boolean') throw new HttpError(400, 'Choose grant or revoke');
    const { active } = body;
    if (active && (await directoryUsers<DirectoryUser>(`/${subject}`)).emailVerified !== true) {
      throw new HttpError(403, 'Verify the tester email before granting access');
    }
    await withWrite(async (client) => {
      const current = await client.query<{ active: boolean }>(
        'SELECT active FROM workspace_members WHERE issuer = $1 AND subject = $2', [issuer, subject],
      );
      const previous = current.rows[0]?.active;
      if (previous === undefined && !active) throw new HttpError(404, 'Workspace access has not been granted');
      if (previous === active) return;
      await client.query(`
        INSERT INTO workspace_members (issuer, subject, workspace_id, active)
        VALUES ($1, $2, gen_random_uuid(), $3)
        ON CONFLICT (issuer, subject) DO UPDATE SET active = excluded.active
      `, [issuer, subject, active]);
      await client.query(`
        INSERT INTO workspace_access_changes (issuer, subject, operator_subject, active)
        VALUES ($1, $2, $3, $4)
      `, [issuer, subject, identity.sub, active]);
    });
    json(response, 200, { active });
    return;
  }
  throw new HttpError(404, 'Not found');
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

function parseHouseDetails(body: Record<string, unknown>, existingCriteria: House['criteria']) {
  const { name, listingUrl, notes, visitStatus, accessScore } = body;
  if (typeof name !== 'string' || !name.trim() || typeof notes !== 'string' ||
      (listingUrl !== null && typeof listingUrl !== 'string') ||
      (visitStatus !== null && !['shortlisted', 'to-visit', 'visited', 'ruled-out'].some(id => id === visitStatus)) ||
      (accessScore !== null && !isRevision(accessScore)) ||
      (typeof accessScore === 'number' && accessScore > 10)) {
    throw new HttpError(400, 'Check the house name, visit status, and access-road score. Scores must be whole numbers from 0 to 10 or blank.', 'house_validation');
  }
  const link = listingUrl?.trim() || null;
  if (link) {
    const url = URL.parse(link);
    if (!url || !['http:', 'https:'].includes(url.protocol) || !url.hostname) {
      throw new HttpError(400, 'Enter a full listing URL beginning with https:// or http://.', 'house_validation');
    }
  }
  const criteria: House['criteria'] = { ...existingCriteria, accessScore: accessScore as number | null };
  if (typeof visitStatus === 'string') criteria.visitStatus = visitStatus;
  else delete criteria.visitStatus;
  return { name: name.trim(), listingUrl: link, notes, criteria };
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
    // Serialize writes and access changes, including creates without a row to lock.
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

async function requireActive(client: pg.PoolClient, accountId: string) {
  const membership = await client.query(
    'SELECT 1 FROM workspace_members WHERE issuer = $1 AND subject = $2 AND active', [issuer, accountId],
  );
  if (!membership.rowCount) throw new HttpError(403, 'Workspace invitation required');
}

async function upload(workspaceId: string, accountId: string, { operationId, house }: Upload) {
  return withWrite(async (client) => {
    await requireActive(client, accountId);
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
    if (request.method === 'GET' && request.url === '/api/account') {
      json(response, 200, await account(request));
      return;
    }
    if (request.url.startsWith('/api/admin/')) {
      await admin(request, response, new URL(request.url, 'http://127.0.0.1'));
      return;
    }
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
    const creating = request.url === '/api/houses';
    if (request.method === 'POST' && (creating || request.url === '/api/house-uploads')) {
      const body = await readJson(request);
      let change: Upload;
      if (creating) {
        if (!isObject(body) || !isId(body.syncId) || !inRange(body.longitude, -180, 180) ||
            !inRange(body.latitude, -90, 90)) throw new HttpError(400, 'Choose a valid point on the map and try again.', 'house_validation');
        change = {
          operationId: body.syncId,
          house: {
            syncId: body.syncId, listId: 'houses', longitude: body.longitude, latitude: body.latitude,
            archived: false, revision: 0, ...parseHouseDetails(body, {}),
          },
        };
      } else {
        change = parseUpload(body);
      }
      const result = await upload(workspaceId, session.accountId, change);
      if ('server' in result) {
        json(response, 409, { server: result.server });
      } else if (result.committed && dropResponse) {
        dropResponse = false;
        response.destroy();
      } else {
        json(response, 200, creating ? { ...change.house, revision: result.revision } : { revision: result.revision });
      }
      return;
    }
    const houseRoute = request.url?.match(/^\/api\/houses\/([a-f0-9]{32})(\/(?:note|position))?$/);
    if (request.method === 'PATCH' && houseRoute) {
      const body = await readJson(request);
      if (!isObject(body) || !isRevision(body.revision)) {
        throw new HttpError(400, 'Invalid note edit');
      }
      const { notes, revision, longitude, latitude } = body;
      const moving = houseRoute[2] === '/position';
      if (moving && (!inRange(longitude, -180, 180) || !inRange(latitude, -90, 90))) {
        throw new HttpError(400, 'Invalid pin location');
      }
      if (!moving && typeof notes !== 'string') throw new HttpError(400, 'Invalid note edit');
      const result = await withWrite(async (client) => {
        await requireActive(client, session.accountId);
        const house = await getHouse(client, workspaceId, houseRoute[1]);
        if (!house) throw new HttpError(404, 'House not found');
        if (house.revision !== revision) return { server: house } as const;
        if (moving && house.archived) throw new HttpError(400, 'Restore the house before moving its pin');
        const fields = moving ? { longitude, latitude } : houseRoute[2] ? { notes } : parseHouseDetails(body, house.criteria);
        const saved = { ...house, ...fields, revision: revision + 1 };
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
    if (error instanceof HttpError) json(response, error.status, { error: error.message, code: error.code });
    else {
      console.error(error);
      json(response, 500, { error: 'Local sync failed' });
    }
  }
}).listen(port, bindHost, () => console.log(`Reflo sync listening on ${bindHost}:${port}`));
