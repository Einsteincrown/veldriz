import { handler } from '../src/server.js';

export default function vercelHandler(request, response) {
  // vercel.json rewrites /health and /v1/* to /api/health and /api/v1/*.
  // Restore the application route so the same router serves local and hosted traffic.
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/api/health' || url.pathname === '/api/v1' || url.pathname.startsWith('/api/v1/')) {
    url.pathname = url.pathname.slice('/api'.length);
    request.url = `${url.pathname}${url.search}`;
  }
  return handler(request, response);
}
