import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MockKimaiTimesheet {
  id: number;
  project: { id: number; name: string; customer: { id: number; name: string; currency: string } };
  activity: { id: number; name: string };
  begin: string;
  end: string | null;
  duration: number;
  description: string;
  rate: number;
  hourlyRate: number;
  billable: boolean;
  exported: boolean;
  tags: string[];
}

export interface StartedKimaiTestServer {
  readonly baseUrl: string;
  readonly bearerToken: string;
  readonly legacyUser: string;
  readonly legacyToken: string;
  readonly timesheets: MockKimaiTimesheet[];
  readonly requests: Array<{ readonly method: string; readonly path: string }>;
  readonly close: () => Promise<void>;
}

export async function startIsolatedKimaiTestServer(): Promise<StartedKimaiTestServer> {
  const bearerToken = 'kimai_live_token_9f8e7d6c5b4a';
  const legacyUser = 'dev-consultant';
  const legacyToken = 'legacy_kimai_secret_1234';
  const requests: Array<{ readonly method: string; readonly path: string }> = [];

  const customers = [
    {
      id: 11,
      name: 'Real Client GmbH',
      company: 'Real Client GmbH',
      email: 'billing@real-client.example',
      currency: 'EUR',
      hourlyRate: 140,
      color: '#206bc4',
      visible: true,
      comment: 'Primary enterprise client',
    },
  ];

  const projects = [
    {
      id: 21,
      customer: 11,
      name: 'Platform Migration',
      orderNumber: 'PO-2026-88',
      hourlyRate: 150,
      timeBudget: 3600 * 40,
      budget: 6000,
      color: '#2fb344',
      visible: true,
      comment: '',
    },
  ];

  const activities = [
    {
      id: 31,
      project: null,
      name: 'Backend Engineering',
      hourlyRate: null,
      billable: true,
      color: '#4263eb',
      visible: true,
      comment: '',
    },
  ];

  let nextId = 500;
  const timesheets: MockKimaiTimesheet[] = [
    {
      id: 500,
      project: { id: 21, name: 'Platform Migration', customer: { id: 11, name: 'Real Client GmbH', currency: 'EUR' } },
      activity: { id: 31, name: 'Backend Engineering' },
      begin: '2026-12-22T09:00:00+00:00',
      end: '2026-12-22T11:30:00+00:00',
      duration: 9000,
      description: 'Migrated PostgreSQL connection pool',
      rate: 375,
      hourlyRate: 150,
      billable: true,
      exported: false,
      tags: ['backend'],
    },
  ];

  const readJson = async (req: http.IncomingMessage): Promise<Record<string, unknown>> => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  };

  let baseUrl = '';
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', baseUrl || 'http://127.0.0.1');
    const method = (req.method || 'GET').toUpperCase();
    requests.push({ method, path: `${url.pathname}${url.search}` });

    const sendJson = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };

    const authHeader = req.headers.authorization;
    const xUser = req.headers['x-auth-user'];
    const xToken = req.headers['x-auth-token'];

    const authedBearer = authHeader === `Bearer ${bearerToken}`;
    const authedLegacy = xUser === legacyUser && xToken === legacyToken;
    if (!authedBearer && !authedLegacy) {
      sendJson(401, { message: 'Authentication required (invalid Kimai token).' });
      return;
    }

    if (method === 'GET' && url.pathname === '/api/version') {
      sendJson(200, { version: '2.25.0', semver: '2.25.0', copyright: 'Kimai' });
      return;
    }

    if (method === 'GET' && url.pathname === '/api/users/me') {
      sendJson(200, { id: 7, username: legacyUser, alias: 'Elena Consultant', enabled: true });
      return;
    }

    if (method === 'GET' && url.pathname === '/api/customers') {
      sendJson(200, customers);
      return;
    }
    if (method === 'POST' && url.pathname === '/api/customers') {
      const body = await readJson(req);
      const created = {
        id: ++nextId,
        name: String(body.name || 'New Customer'),
        company: String(body.company || ''),
        email: String(body.email || ''),
        currency: String(body.currency || 'USD'),
        hourlyRate: 120,
        color: String(body.color || '#206bc4'),
        visible: true,
        comment: String(body.comment || ''),
      };
      customers.push(created);
      sendJson(200, created);
      return;
    }

    if (method === 'GET' && url.pathname === '/api/projects') {
      sendJson(200, projects);
      return;
    }
    if (method === 'GET' && url.pathname === '/api/activities') {
      sendJson(200, activities);
      return;
    }

    if (method === 'GET' && url.pathname === '/api/timesheets/active') {
      sendJson(200, timesheets.filter((t) => t.end === null));
      return;
    }

    if (method === 'GET' && url.pathname === '/api/timesheets') {
      let list = [...timesheets];
      if (url.searchParams.get('exported') === '0') {
        list = list.filter((t) => !t.exported);
      }
      if (url.searchParams.get('billable') === '1') {
        list = list.filter((t) => t.billable);
      }
      sendJson(200, list);
      return;
    }

    if (method === 'POST' && url.pathname === '/api/timesheets') {
      const body = await readJson(req);
      const id = ++nextId;
      const begin = typeof body.begin === 'string' ? body.begin : new Date().toISOString();
      const end = typeof body.end === 'string' && body.end.trim() ? body.end : null;
      const duration = end
        ? Math.max(60, Math.round((Date.parse(end) - Date.parse(begin)) / 1000) || 3600)
        : 0;
      const hourlyRate = typeof body.hourlyRate === 'number' ? body.hourlyRate : 150;
      const created: MockKimaiTimesheet = {
        id,
        project: {
          id: Number(body.project) || 21,
          name: 'Platform Migration',
          customer: { id: 11, name: 'Real Client GmbH', currency: 'EUR' },
        },
        activity: { id: Number(body.activity) || 31, name: 'Backend Engineering' },
        begin,
        end,
        duration,
        description: typeof body.description === 'string' ? body.description : '',
        rate: Math.round((duration / 3600) * hourlyRate * 100) / 100,
        hourlyRate,
        billable: body.billable !== false,
        exported: body.exported === true,
        tags:
          typeof body.tags === 'string' && body.tags.trim()
            ? body.tags.split(',').map((s) => s.trim()).filter(Boolean)
            : [],
      };
      timesheets.unshift(created);
      sendJson(200, created);
      return;
    }

    const stopMatch = /^\/api\/timesheets\/(\d+)\/stop$/u.exec(url.pathname);
    if (stopMatch && method === 'PATCH') {
      const id = Number.parseInt(stopMatch[1]!, 10);
      const found = timesheets.find((t) => t.id === id);
      if (!found) {
        sendJson(404, { message: 'Timesheet not found' });
        return;
      }
      found.end = new Date(Date.parse(found.begin) + 1800 * 1000).toISOString();
      found.duration = 1800;
      found.rate = Math.round((found.duration / 3600) * found.hourlyRate * 100) / 100;
      sendJson(200, found);
      return;
    }

    const itemMatch = /^\/api\/timesheets\/(\d+)$/u.exec(url.pathname);
    if (itemMatch) {
      const id = Number.parseInt(itemMatch[1]!, 10);
      const idx = timesheets.findIndex((t) => t.id === id);
      if (idx === -1) {
        sendJson(404, { message: 'Timesheet not found' });
        return;
      }
      if (method === 'PATCH') {
        const body = await readJson(req);
        const target = timesheets[idx]!;
        if (typeof body.description === 'string') target.description = body.description;
        if (typeof body.exported === 'boolean') target.exported = body.exported;
        if (typeof body.billable === 'boolean') target.billable = body.billable;
        sendJson(200, target);
        return;
      }
      if (method === 'DELETE') {
        timesheets.splice(idx, 1);
        res.writeHead(204);
        res.end();
        return;
      }
    }

    sendJson(404, { message: `Unhandled: ${method} ${url.pathname}` });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    bearerToken,
    legacyUser,
    legacyToken,
    timesheets,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
