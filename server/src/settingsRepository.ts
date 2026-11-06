import type { Knex } from "knex";
import { knex } from "./db";

const settingsTable = "settings";

// Chaves de API e outros ajustes do app, guardados no banco da própria comunidade.
export const settingKeys = {
  tmdbToken: "tmdb_token",
  omdbKey: "omdb_key",
  igdbClientId: "igdb_client_id",
  igdbClientSecret: "igdb_client_secret",
  claimedAdmin: "claimed_admin",
  // Categorias opcionais ligadas pelo admin (livros, animes, músicas), como "4,5".
  enabledKinds: "enabled_kinds",
  // Backup para o GitHub (versão 2.7.0): o repositório, o token e o resultado das últimas tentativas.
  backupRepo: "backup_repo",
  backupToken: "backup_token",
  backupLastOkAt: "backup_last_ok_at",
  backupLastAttemptAt: "backup_last_attempt_at",
  backupLastChangedAt: "backup_last_changed_at",
  backupLastProblem: "backup_last_problem",
  backupLastBytes: "backup_last_bytes",
} as const;

export async function getSetting(key: string, db: Knex | Knex.Transaction = knex): Promise<string | null> {
  const row = await db<{ key: string; value: string }>(settingsTable).where({ key }).first();
  return row ? row.value : null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await knex(settingsTable).insert({ key, value }).onConflict("key").merge();
}

export async function deleteSetting(key: string): Promise<void> {
  await knex(settingsTable).where({ key }).del();
}

export async function initializeSettings(): Promise<void> {
  if (!(await knex.schema.hasTable(settingsTable))) {
    await knex.schema.createTable(settingsTable, (table) => {
      table.text("key").primary();
      table.text("value").notNullable();
    });
  }
}
