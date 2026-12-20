import { conflict, problem } from './errors.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const defaultName = boardId => boardId === 'default' ? 'Whiteboard' : boardId;
const digest = (data) => createHash('sha256').update(data).digest('hex');

export class BoardStore {
  #db;
  constructor(root) {
    this.root = root;
    this.path = join(root, 'boards.sqlite');
  }

  // A connection, tool discovery or an empty read must not create board data.
  #database(create = false) {
    if (this.#db) return this.#db;
    if (!create && !existsSync(this.path)) return;
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(this.path);
    try {
      db.exec(`
        PRAGMA synchronous = FULL;
        CREATE TABLE IF NOT EXISTS boards (
          thread_id TEXT NOT NULL,
          board_id TEXT NOT NULL,
          name TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision > 0),
          snapshot TEXT NOT NULL,
          PRIMARY KEY (thread_id, board_id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS revisions (
          thread_id TEXT NOT NULL, board_id TEXT NOT NULL, revision INTEGER NOT NULL,
          name TEXT NOT NULL, snapshot TEXT NOT NULL,
          saved_at TEXT DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (thread_id, board_id, revision)
        ) STRICT;
        CREATE TRIGGER IF NOT EXISTS record_creation AFTER INSERT ON boards BEGIN
          INSERT INTO revisions (thread_id, board_id, revision, name, snapshot)
          VALUES (NEW.thread_id, NEW.board_id, NEW.revision, NEW.name, NEW.snapshot);
        END;
        CREATE TRIGGER IF NOT EXISTS record_edit AFTER UPDATE ON boards BEGIN
          INSERT INTO revisions (thread_id, board_id, revision, name, snapshot)
          VALUES (NEW.thread_id, NEW.board_id, NEW.revision, NEW.name, NEW.snapshot);
        END;
        -- Preserve boards created before history was introduced.
        INSERT OR IGNORE INTO revisions
          SELECT thread_id, board_id, revision, name, snapshot, NULL FROM boards;
      `);
    } catch (error) {
      db.close();
      throw error;
    }
    this.#db = db;
    return db;
  }

  close() {
    this.#db?.close();
    this.#db = undefined;
  }

  list(thread) {
    const boards = this.#database()?.prepare(`
      SELECT board_id AS boardId, name, revision FROM boards
      WHERE thread_id = ? ORDER BY name, board_id
    `).all(thread) ?? [];
    return { boards };
  }

  open(thread, boardId, name) {
    const db = this.#database(true);
    db.prepare(`INSERT INTO boards VALUES (?, ?, ?, 1, '{}')
      ON CONFLICT(thread_id, board_id) DO NOTHING`).run(thread, boardId, name ?? defaultName(boardId));
    return db.prepare(`SELECT board_id AS boardId, name, revision FROM boards
      WHERE thread_id = ? AND board_id = ?`).get(thread, boardId);
  }

  history(thread, boardId, before) {
    const revisions = this.#database()?.prepare(`
      SELECT name, revision, saved_at AS savedAt FROM revisions
      WHERE thread_id = ? AND board_id = ? AND revision < ?
      ORDER BY revision DESC LIMIT 50
    `).all(thread, boardId, before ?? Number.MAX_SAFE_INTEGER) ?? [];
    return { revisions };
  }

  currentRevision(thread, boardId) {
    return this.#database()?.prepare('SELECT revision FROM boards WHERE thread_id = ? AND board_id = ?')
      .get(thread, boardId)?.revision ?? 0;
  }

  read(thread, boardId, revision) {
    const row = this.#database()?.prepare(`
      SELECT name, revision, snapshot FROM revisions WHERE thread_id = ? AND board_id = ?
      AND (? IS NULL OR revision = ?) ORDER BY revision DESC LIMIT 1
    `).get(thread, boardId, revision ?? null, revision ?? null);
    if (!row) throw problem('BOARD_NOT_FOUND', 'Board not found in this conversation.',
      'Check board_list and the requested revision.', { boardId });
    return { boardId, name: row.name, revision: row.revision, snapshot: JSON.parse(row.snapshot) };
  }

  update(thread, { boardId, name, expectedRevision, snapshot, assets = [] }) {
    if ('session' in snapshot || Object.values(snapshot.store ?? {}).some((record) =>
      ['camera', 'instance', 'instance_page_state', 'pointer', 'instance_presence'].includes(record?.typeName))) {
      throw new Error('Save the document only. Camera and selection are local to the editor.');
    }
    const json = JSON.stringify(snapshot);
    if (Buffer.byteLength(json) > 4 * 1024 * 1024) throw new Error('Snapshot exceeds 4 MiB.');
    if (assets.length) {
      // Immutable files must be durable before committing references to them.
      const current = this.read(thread, boardId);
      if (current.revision !== expectedRevision) throw conflict(boardId, expectedRevision, current.revision);
      for (const asset of assets) this.putAsset(thread, { boardId, ...asset });
    }
    const db = this.#database(expectedRevision === 0);
    // Each compare-and-swap is one autocommitted statement. run() completes
    // the write (including the commit) before the revision can be returned.
    const result = expectedRevision === 0
      ? db.prepare(`
          INSERT INTO boards VALUES (?, ?, ?, 1, ?)
          ON CONFLICT(thread_id, board_id) DO NOTHING
        `).run(thread, boardId, name ?? defaultName(boardId), json)
      : db?.prepare(`
          UPDATE boards SET name = coalesce(?, name), snapshot = ?, revision = revision + 1
          WHERE thread_id = ? AND board_id = ? AND revision = ?
        `).run(name ?? null, json, thread, boardId, expectedRevision);
    if (!result?.changes) {
      const current = db?.prepare('SELECT revision FROM boards WHERE thread_id = ? AND board_id = ?').get(thread, boardId);
      throw conflict(boardId, expectedRevision, current?.revision ?? 0);
    }
    this.onRevision?.(thread, boardId, expectedRevision + 1);
    return { boardId, revision: expectedRevision + 1 };
  }

  #assetDirectory(thread, boardId) {
    const board = this.#database()?.prepare(
      'SELECT 1 FROM boards WHERE thread_id = ? AND board_id = ?'
    ).get(thread, boardId);
    if (!board) throw new Error('Board not found in this conversation.');
    // Never use caller-controlled identifiers as filesystem paths.
    return join(this.root, 'assets', digest(JSON.stringify([thread, boardId])));
  }

  putAsset(thread, { boardId, data, assetId: expected }) {
    const directory = this.#assetDirectory(thread, boardId);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const bytes = Buffer.from(data, 'base64');
    const assetId = digest(bytes);
    if (expected && assetId !== expected) throw new Error('Asset checksum mismatch.');
    const temporary = join(directory, randomUUID());
    try {
      writeFileSync(temporary, bytes, { mode: 0o600, flag: 'wx', flush: true });
      renameSync(temporary, join(directory, assetId));
    } finally {
      rmSync(temporary, { force: true });
    }
    return { assetId, size: bytes.length };
  }

  readAsset(thread, { boardId, assetId }) {
    if (!/^[0-9a-f]{64}$/.test(assetId)) throw new Error('Invalid asset ID.');
    const file = join(this.#assetDirectory(thread, boardId), assetId);
    if (!existsSync(file)) throw new Error('Asset not found on this board.');
    return { assetId, data: readFileSync(file, 'base64') };
  }
}
