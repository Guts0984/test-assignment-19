import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface WebServer {
  readonly host: string;
  readonly url: (path: string) => string;
  /** Paths requested, with their headers. */
  readonly hits: { path: string; headers: IncomingMessage['headers'] }[];
  readonly close: () => void;
}

/** A website under the attacker's control, for link preview tests. */
export const startWebServer = async (
  handle: (path: string, response: ServerResponse) => void,
  port = 0,
): Promise<WebServer> => {
  const hits: WebServer['hits'] = [];
  const server = createServer((request, response) => {
    hits.push({ path: request.url ?? '', headers: request.headers });
    handle(request.url ?? '', response);
  });
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    host,
    url: (path) => `http://${host}${path}`,
    hits,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
};

export const html = (response: ServerResponse, body: string): void => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(body);
};
