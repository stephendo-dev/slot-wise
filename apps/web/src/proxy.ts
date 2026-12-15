import { NextResponse, type NextRequest } from 'next/server';
import { apiRequestHeaders } from '@/lib/client-address';

// Runs before the /api rewrite in next.config.ts: the API receives the
// visitor's address with the shared secret, for its rate limits.
export function proxy(request: NextRequest) {
  return NextResponse.next({
    request: {
      headers: apiRequestHeaders(request.headers, process.env.PROXY_SECRET),
    },
  });
}

export const config = {
  matcher: '/api/:path*',
};
