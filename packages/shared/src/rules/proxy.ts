/**
 * How long a server behind nginx keeps an idle connection. It must outlast nginx's
 * 60 s, or nginx reuses a connection just as the server closes it and answers 502.
 */
export const UPSTREAM_KEEP_ALIVE_MS = 65_000;

/**
 * Connections a server holds while its event loop is busy. Node's default of 511
 * overflowed in a reconnect storm, and the proxy saw resets. The kernel caps it at
 * `somaxconn`, 4096 in a container.
 */
export const LISTEN_BACKLOG = 4096;
