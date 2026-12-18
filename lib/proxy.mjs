import http from 'node:http';
import net from 'node:net';

import { PROXY_PORT, pickRoute, readLastVisited, readRoutes, writeLastVisited } from './state.mjs';

export const STATUS_PATH = '/__devproxy';
export const VERSION_HEADER = 'x-devproxy-version';

const PROXY_HOSTS = ['127.0.0.1', '::1'];
const UNAVAILABLE_ADDRESS_CODES = ['EADDRNOTAVAIL', 'EAFNOSUPPORT'];

const escapeHtml = (text) => {
  return String(text).replace(/[&<>"]/g, (character) => {
    return `&#${character.charCodeAt(0)};`;
  });
};

export const startProxy = (version) => {
  let lastVisitedName = readLastVisited();

  const renderStatus = (response) => {
    const rows = readRoutes().map((route) => {
      const url = `http://localhost:${PROXY_PORT}${route.base}`;

      return `<tr><td><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></td><td>${escapeHtml(route.name)}</td><td>:${route.port}</td></tr>`;
    });

    const body = rows.length > 0
      ? `<table cellpadding="6">${rows.join('')}</table>`
      : '<p>No apps running. Run <code>pnpm dev</code> in a Vite repo.</p>';

    response.writeHead(200, {
      'content-type': 'text/html',
      [VERSION_HEADER]: version,
    });
    response.end(`<!doctype html><title>devproxy</title><body style="font-family: system-ui; padding: 2rem"><h1>devproxy</h1>${body}</body>`);
  };

  const resolveRoute = (request) => {
    return pickRoute({
      url: request.url,
      routes: readRoutes(),
      lastVisitedName,
    });
  };

  const rememberVisit = (request, route) => {
    const isPageLoad = request.headers['sec-fetch-dest'] === 'document';

    if (isPageLoad && route.name !== lastVisitedName) {
      lastVisitedName = route.name;
      writeLastVisited(route.name);
    }
  };

  const handleRequest = (request, response) => {
    if (request.url === STATUS_PATH) {
      renderStatus(response);
      return;
    }

    const route = resolveRoute(request);

    if (!route) {
      renderStatus(response);
      return;
    }

    rememberVisit(request, route);

    const upstream = http.request(
      {
        host: 'localhost',
        port: route.port,
        method: request.method,
        path: request.url,
        headers: request.headers,
      },
      (upstreamResponse) => {
        response.writeHead(upstreamResponse.statusCode, upstreamResponse.headers);
        upstreamResponse.pipe(response);
      },
    );

    upstream.on('error', () => {
      if (!response.headersSent) {
        response.writeHead(502, { 'content-type': 'text/plain' });
      }
      response.end(`devproxy: ${route.name} is not responding. Is it still starting?`);
    });

    request.pipe(upstream);
  };

  const handleUpgrade = (request, socket, head) => {
    const route = resolveRoute(request);

    if (!route) {
      socket.destroy();
      return;
    }

    const upstream = net.connect({
      host: 'localhost',
      port: route.port,
    });

    upstream.on('connect', () => {
      const headerLines = [];

      for (let index = 0; index < request.rawHeaders.length; index += 2) {
        headerLines.push(`${request.rawHeaders[index]}: ${request.rawHeaders[index + 1]}`);
      }

      upstream.write(`${request.method} ${request.url} HTTP/${request.httpVersion}\r\n${headerLines.join('\r\n')}\r\n\r\n`);
      upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });

    upstream.on('error', () => {
      socket.destroy();
    });

    socket.on('error', () => {
      upstream.destroy();
    });
  };

  for (const host of PROXY_HOSTS) {
    const server = http.createServer(handleRequest);

    server.on('upgrade', handleUpgrade);

    server.on('error', (error) => {
      if (UNAVAILABLE_ADDRESS_CODES.includes(error.code)) {
        return;
      }

      console.error(`devproxy: cannot listen on ${host}:${PROXY_PORT}: ${error.message}`);
      process.exit(1);
    });

    server.listen(PROXY_PORT, host);
  }

  console.log(`${new Date().toISOString()} devproxy ${version} listening on http://localhost:${PROXY_PORT}`);
};
