import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

// Development-only sign-in for `npm run dev`. Visit /dev/signin?as=alice (or bob, carol, ...)
// to act as different people and test groups locally. Production uses Cloudflare Access.
const COOKIE = '__dev_user';
const HEADER = 'x-dev-user';
const NAME = /^[a-z0-9_-]{1,32}$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const LOCAL_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const SIGN_IN = '/dev/signin';
const SIGN_OUT = '/dev/signout';

export function devAuth(): Plugin {
  return {
    name: 'marvel-dev-auth',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        removeHeader(request, HEADER);
        let url: URL;
        try {
          url = new URL(request.url ?? '/', 'http://localhost');
        } catch {
          return next();
        }
        const authPath = url.pathname === SIGN_IN || url.pathname === SIGN_OUT;
        const host = (request.headers.host ?? '')
          .replace(/:\d+$/, '')
          .replace(/^\[|\]$/g, '')
          .toLowerCase();
        const local =
          LOCAL_HOSTS.has(host) && LOCAL_ADDRESSES.has(request.socket.remoteAddress ?? '');
        if (!local) return authPath ? end(response, 403) : next();

        if (authPath) {
          if (request.method !== 'GET') return end(response, 405);
          const signIn = url.pathname === SIGN_IN;
          const name = url.searchParams.get('as') ?? '';
          if (signIn && !NAME.test(name)) return end(response, 400);
          response.statusCode = 302;
          response.setHeader('Cache-Control', 'no-store');
          response.setHeader('Location', safeReturn(url.searchParams.get('return_to')));
          response.setHeader(
            'Set-Cookie',
            `${COOKIE}=${signIn ? name : ''}; Path=/; HttpOnly; SameSite=Lax${signIn ? '' : '; Max-Age=0'}`,
          );
          return response.end();
        }

        const name = readCookie(request.headers.cookie, COOKIE);
        if (name && NAME.test(name)) setHeader(request, HEADER, name);
        next();
      });
    },
  };
}

function readCookie(header: string | undefined, name: string) {
  for (const part of (header ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return null;
}

function safeReturn(value: string | null) {
  if (!value?.startsWith('/') || value.startsWith('//')) return '/';
  try {
    const url = new URL(value, 'http://localhost');
    if (url.origin !== 'http://localhost' || url.pathname.startsWith('/dev/')) return '/';
    return url.pathname + url.search + url.hash;
  } catch {
    return '/';
  }
}

function removeHeader(request: IncomingMessage, name: string) {
  delete request.headers[name];
  for (let index = request.rawHeaders.length - 2; index >= 0; index -= 2) {
    if (request.rawHeaders[index]?.toLowerCase() === name) request.rawHeaders.splice(index, 2);
  }
}

function setHeader(request: IncomingMessage, name: string, value: string) {
  removeHeader(request, name);
  request.headers[name] = value;
  request.rawHeaders.push(name, value);
}

function end(response: ServerResponse, status: number) {
  response.statusCode = status;
  response.setHeader('Cache-Control', 'no-store');
  response.end();
}
