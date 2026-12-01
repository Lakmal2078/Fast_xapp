// Shared synthetic D1 mock backed by node:sqlite (in-memory, test-only).
// Mirrors Cloudflare D1 semantics: prepare(sql) is directly executable
// (first/all/run) as well as bindable via bind(...args). batch() is atomic.
export function createSqliteD1(sqlite) {
  const stmt = (sql, args) => ({
    sql,
    args,
    bind: (...more) => stmt(sql, more),
    async first(col) {
      const row = sqlite.prepare(sql).get(...args);
      if (!row) return null;
      return col ? row[col] : row;
    },
    async all() {
      return { results: sqlite.prepare(sql).all(...args) };
    },
    async run() {
      const info = sqlite.prepare(sql).run(...args);
      return { success: true, meta: { changes: Number(info.changes) } };
    },
  });

  return {
    prepare: (sql) => stmt(sql, []),
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map(({ sql, args }) => {
          const info = sqlite.prepare(sql).run(...args);
          return { success: true, meta: { changes: Number(info.changes) } };
        });
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}
