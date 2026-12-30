// The Worker creates and updates its own tables. Cloudflare's automatic builds do not list
// D1 among their default permissions, so relying on the build to do it could break the
// one-click deploy.
import init from "../../migrations/0001_init.sql";
import allergies from "../../migrations/0002_allergies.sql";
import { isDemo, type Env } from "./env.ts";
import { purgeDemo } from "./store.ts";

const MIGRATIONS = [init, allergies];

const statements = (sql: string) =>
  sql.replace(/^\s*--.*$/gm, "").split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean);

let ready: WeakMap<D1Database, Promise<void>> = new WeakMap();

async function version(db: D1Database): Promise<number> {
  try {
    return (await db.prepare("SELECT MAX(version) AS v FROM schema_version").first<{ v: number | null }>())?.v ?? 0;
  } catch (error) {
    if (/no such table/i.test(String(error))) return 0;
    throw error;
  }
}

async function migrate(env: Env, db: D1Database): Promise<void> {
  for (let next = (await version(db)) + 1; next <= MIGRATIONS.length; next++) {
    try {
      await db.batch([
        db.prepare("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY)"),
        db.prepare("INSERT INTO schema_version (version) VALUES (?)").bind(next),
        ...statements(MIGRATIONS[next - 1]!).map((s) => db.prepare(s)),
      ]);
    } catch (error) {
      // Two visitors can arrive at once on a new site. The version row lets only one win.
      if ((await version(db)) < next) throw error;
    }
  }
  // Going live clears out anything left over from the demo.
  if (!isDemo(env)) await purgeDemo(db);
}

/** Runs once each time Cloudflare starts a copy of the Worker. */
export function prepareDatabase(env: Env, db: D1Database): Promise<void> {
  let done = ready.get(db);
  if (!done) {
    done = migrate(env, db);
    ready.set(db, done);
    done.catch(() => ready.delete(db));
  }
  return done;
}

export const forgetPrepared = () => { ready = new WeakMap(); };
