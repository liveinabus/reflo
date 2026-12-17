export type Account = {
  username: string;
  name: string | null;
  email: string | null;
  emailVerified: boolean;
  workspaceAccess: 'active' | 'waiting' | 'revoked';
  operator: boolean;
};

export type House = {
  syncId: string;
  name: string;
  longitude: number;
  latitude: number;
  listingUrl: string | null;
  notes: string;
  criteria: Record<string, string | number | null>;
  revision: number;
  archived: boolean;
};

export type HouseEdit = Pick<House, 'name' | 'listingUrl' | 'notes' | 'revision'> & {
  visitStatus: string | null;
  accessScore: number | null;
};

export type PinLocation = Pick<House, 'longitude' | 'latitude'>;
export type HousePlacement = PinLocation & Pick<House, 'syncId'>;

export type Tester = {
  id: string;
  username: string;
  email?: string;
  verified: boolean;
  access: boolean | null;
};

const base = (import.meta.env.VITE_REFLO_API_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(public readonly status: number, message: string, public readonly server?: House, public readonly code?: string) {
    super(message);
  }
}

export function createApi(getToken: (rejected?: string) => Promise<string>) {
  async function request<T>(path: string, body?: unknown, signal?: AbortSignal, method = body === undefined ? 'GET' : 'PATCH'): Promise<T> {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const send = (token: string) => fetch(base + path, {
      method,
      headers: body === undefined
        ? { Authorization: 'Bearer ' + token }
        : { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: payload,
      signal,
    });
    const token = await getToken();
    let response = await send(token);
    if (response.status === 401) response = await send(await getToken(token));
    const data = await response.json();
    if (!response.ok) {
      throw new ApiError(response.status, data.error || 'Request failed.', data.server, data.code);
    }
    return data as T;
  }

  return {
    account: (signal?: AbortSignal) => request<Account>('/api/account', undefined, signal),
    houses: (signal?: AbortSignal) => request<House[]>('/api/houses', undefined, signal),
    createHouse: (pin: HousePlacement, details: Omit<HouseEdit, 'revision'>) =>
      request<House>('/api/houses', { ...pin, ...details }, undefined, 'POST'),
    moveHouse: (id: string, point: PinLocation, revision: number) =>
      request<House>(`/api/houses/${encodeURIComponent(id)}/position`, { ...point, revision }),
    saveHouse: (id: string, details: HouseEdit) =>
      request<House>(`/api/houses/${encodeURIComponent(id)}`, details),
    findTesters: (search: string, signal?: AbortSignal) =>
      request<Tester[]>('/api/admin/testers?' + new URLSearchParams({ search }), undefined, signal),
    changeAccess: (id: string, active: boolean) =>
      request<{ active: boolean }>(`/api/admin/testers/${encodeURIComponent(id)}/access`, { active }),
  };
}

export type Api = ReturnType<typeof createApi>;
