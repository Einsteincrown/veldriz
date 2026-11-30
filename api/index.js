import { handler } from '../src/server.js';

export default function vercelHandler(request, response) {
  // Vercel forwards the original API path in `route`; restore it for the shared router.
  const url = new URL(request.url, 'http://localhost');
  const route = url.searchParams.get('route');
  if (route === '/health' || route === '/v1' || route?.startsWith('/v1/')) {
    url.searchParams.delete('route');
    request.url = `${route}${url.searchParams.size ? `?${url.searchParams}` : ''}`;
  }
  return handler(request, response);
}
