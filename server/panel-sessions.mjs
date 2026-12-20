import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const secret = () => randomBytes(32).toString('base64url');
const digest = key => createHash('sha256').update(key).digest('hex');
const lifetime = 30 * 24 * 60 * 60 * 1000;

// Keep recovery state separate from board content. A restored browser needs
// the same origin, its own opaque credential and the original panel path.
export function panelSessions(directory) {
  if (directory) mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(directory ? join(directory, 'panel-sessions.sqlite') : ':memory:');
  db.exec(`
    CREATE TABLE IF NOT EXISTS listener (
      id INTEGER PRIMARY KEY CHECK (id = 1), port INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY, path TEXT NOT NULL, thread TEXT NOT NULL,
      boardId TEXT NOT NULL, expires INTEGER NOT NULL
    ) STRICT;
  `);
  const tickets = new Map();
  const prune = () => db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
  prune();
  return {
    port: db.prepare('SELECT port FROM listener').get()?.port ?? 0,
    rememberPort(port) {
      db.prepare('INSERT OR REPLACE INTO listener VALUES (1, ?)').run(port);
    },
    issue(thread, boardId) {
      const ticket = secret();
      const path = '/board/' + randomBytes(12).toString('hex');
      tickets.set(ticket, { path, thread, boardId, expires: Date.now() + 120000 });
      return path + '#' + ticket;
    },
    authenticate(path, key) {
      const now = Date.now();
      const launch = tickets.get(key);
      if (launch) {
        if (launch.path !== path || launch.expires <= now) return;
        tickets.delete(key);
        const resume = secret();
        db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?)').run(
          digest(resume), path, launch.thread, launch.boardId, now + lifetime);
        return { path, thread: launch.thread, boardId: launch.boardId, resume };
      }
      // The browser cannot assign a conversation. Only the original server
      // grant determines the thread, including after a process restart.
      const row = db.prepare(`UPDATE sessions SET expires = ?
        WHERE hash = ? AND path = ? AND expires > ? RETURNING thread, boardId`)
        .get(now + lifetime, digest(key), path, now);
      if (row) return { path, ...row, resume: key };
    },
    cleanup() {
      for (const [key, ticket] of tickets) if (ticket.expires <= Date.now()) tickets.delete(key);
      prune();
    },
    close() { db.close(); },
  };
}
