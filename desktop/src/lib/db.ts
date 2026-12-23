import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";

let dbPromise: Promise<Database> | null = null;

export async function getDb(): Promise<Database> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const internals = (window as Window & { __TAURI_INTERNALS__?: { invoke?: unknown } })
        .__TAURI_INTERNALS__;
      if (!internals?.invoke) {
        throw new Error("Open this from the Vishwakarma window, not the browser tab.");
      }
      const connection = await invoke<string>("prepare_database");
      return Database.load(connection);
    })().catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

export async function selectAll<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const db = await getDb();
  return db.select<T[]>(sql, params);
}

export async function selectOne<T>(sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await selectAll<T>(sql, params);
  return rows[0] ?? null;
}

export async function run(sql: string, params: unknown[] = []): Promise<number> {
  const db = await getDb();
  const result = await db.execute(sql, params);
  return Number(result.lastInsertId ?? 0);
}

export async function closeDb() {
  if (!dbPromise) return;
  try {
    const db = await dbPromise;
    await db.close();
  } finally {
    dbPromise = null;
  }
}
