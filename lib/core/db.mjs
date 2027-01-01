const txState = new WeakMap();
const stmtCaches = new WeakMap();
const MAX_CACHED_STATEMENTS = 256;

function getCache(db) {
  let cache = stmtCaches.get(db);
  if (!cache) {
    cache = new Map();
    stmtCaches.set(db, cache);
  }
  return cache;
}

function getTx(db) {
  let state = txState.get(db);
  if (!state) {
    state = { depth: 0, seq: 0 };
    txState.set(db, state);
  }
  return state;
}

export function createDbHelpers(db) {
  const cache = getCache(db);
  const state = getTx(db);

  function stmt(sql) {
    let prepared = cache.get(sql);
    if (!prepared) {
      if (cache.size >= MAX_CACHED_STATEMENTS) cache.clear();
      prepared = db.prepare(sql);
      cache.set(sql, prepared);
    }
    return prepared;
  }

  const get = (sql, ...args) => stmt(sql).get(...args);
  const all = (sql, ...args) => stmt(sql).all(...args);
  const run = (sql, ...args) => stmt(sql).run(...args);

  function atomic(fn) {
    if (state.depth > 0) {
      const savepoint = `sp_${++state.seq}`;
      db.exec(`SAVEPOINT ${savepoint}`);
      state.depth++;
      try {
        const result = fn();
        db.exec(`RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (err) {
        db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}`);
        throw err;
      } finally {
        state.depth--;
      }
    }
    db.exec('BEGIN IMMEDIATE');
    state.depth++;
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    } finally {
      state.depth--;
    }
  }

  return { get, all, run, atomic };
}
