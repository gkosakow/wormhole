import http from 'node:http';
import net from 'node:net';

import { PROXY_PORT, appPath, isService, pickRoute, readAppRoutes, readLastVisited, readRoutes, writeLastVisited } from './state.mjs';

export const STATUS_PATH = '/__wormhole';
export const VERSION_HEADER = 'x-wormhole-version';

const PROXY_HOSTS = ['127.0.0.1', '::1'];
const UNAVAILABLE_ADDRESS_CODES = ['EADDRNOTAVAIL', 'EAFNOSUPPORT'];

const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]'];
const IDLE_EXIT_MS = 5 * 60 * 1000;
const IDLE_CHECK_MS = 30 * 1000;

const hasApps = () => {
  return readRoutes().some((route) => {
    return !isService(route);
  });
};

const exitWhenIdle = () => {
  let idleSince = Date.now();

  setInterval(() => {
    if (hasApps()) {
      idleSince = Date.now();
      return;
    }

    if (Date.now() - idleSince >= IDLE_EXIT_MS) {
      console.log(`${new Date().toISOString()} no apps for ${IDLE_EXIT_MS / 60000} minutes, stopping`);
      process.exit(0);
    }
  }, IDLE_CHECK_MS);
};

const hostnameOf = (value) => {
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname;
  } catch {
    return null;
  }
};

export const hasLocalHost = (headers) => {
  return LOCAL_HOSTNAMES.includes(hostnameOf(headers.host ?? ''));
};

export const hasLocalOrigin = (headers) => {
  return !headers.origin || LOCAL_HOSTNAMES.includes(hostnameOf(headers.origin));
};

const escapeHtml = (text) => {
  return String(text).replace(/[&<>"]/g, (character) => {
    return `&#${character.charCodeAt(0)};`;
  });
};

export const startProxy = (version) => {
  let lastVisitedName = readLastVisited();

  const renderStatus = (response) => {
    const rows = readAppRoutes().map((route) => {
      const url = `http://localhost:${PROXY_PORT}${appPath(route.base)}`;

      return `<tr><td><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></td><td>${escapeHtml(route.name)}</td><td>:${route.port}</td></tr>`;
    });

    const body = rows.length > 0
      ? `<table cellpadding="6">${rows.join('')}</table>`
      : '<p>No apps running. Run <code>pnpm dev</code> in a Vite repo.</p>';

    response.writeHead(200, {
      'content-type': 'text/html',
      [VERSION_HEADER]: version,
    });
    response.end(`<!doctype html><title>wormhole</title><body style="font-family: system-ui; padding: 2rem"><h1>wormhole</h1>${body}</body>`);
  };

  const resolveRoute = (request) => {
    return pickRoute({
      url: request.url,
      routes: readAppRoutes(),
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
    if (!hasLocalHost(request.headers)) {
      response.writeHead(403, { 'content-type': 'text/plain' });
      response.end('wormhole: only localhost requests are allowed');
      return;
    }

    if (request.url === STATUS_PATH) {
      renderStatus(response);
      return;
    }

    const route = resolveRoute(request);

    if (!route) {
      renderStatus(response);
      return;
    }

    const requestUrl = new URL(request.url, 'http://localhost');
    const isBaseWithoutSlash = route.base !== '/' && requestUrl.pathname === route.base;

    if (isBaseWithoutSlash) {
      response.writeHead(302, { location: `${appPath(route.base)}${requestUrl.search}` });
      response.end();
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
      if (response.headersSent) {
        response.destroy();
        return;
      }

      response.writeHead(502, { 'content-type': 'text/plain' });
      response.end(`wormhole: ${route.name} is not responding. Is it still starting?`);
    });

    response.on('close', () => {
      upstream.destroy();
    });

    request.pipe(upstream);
  };

  const safeRequest = (request, response) => {
    try {
      handleRequest(request, response);
    } catch {
      if (!response.headersSent) {
        response.writeHead(400, { 'content-type': 'text/plain' });
      }

      response.end('wormhole: bad request');
    }
  };

  const safeUpgrade = (request, socket, head) => {
    try {
      handleUpgrade(request, socket, head);
    } catch {
      socket.destroy();
    }
  };

  const handleUpgrade = (request, socket, head) => {
    const isAllowed = hasLocalHost(request.headers) && hasLocalOrigin(request.headers);
    const route = isAllowed ? resolveRoute(request) : null;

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
    const server = http.createServer(safeRequest);

    server.on('upgrade', safeUpgrade);

    server.on('error', (error) => {
      if (UNAVAILABLE_ADDRESS_CODES.includes(error.code)) {
        return;
      }

      console.error(`wormhole: cannot listen on ${host}:${PROXY_PORT}: ${error.message}`);
      process.exit(1);
    });

    server.listen(PROXY_PORT, host);
  }

  console.log(`${new Date().toISOString()} wormhole ${version} listening on http://localhost:${PROXY_PORT}`);
  exitWhenIdle();
};
