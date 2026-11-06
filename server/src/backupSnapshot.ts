import type { Knex } from "knex";
import { knex } from "./db";
import { getSetting, settingKeys } from "./settingsRepository";

// O arquivo de backup: um JSON com as tabelas do app, uma linha por registro (o Git mostra só as linhas que mudaram).
//
// O que NÃO entra, de propósito:
//  - as chaves e tokens guardados em `settings` (TMDB, OMDb, IGDB, o token do próprio backup) e quem é admin: só entra a lista
//    de categorias ligadas;
//  - as capas: são baixadas de novo pelo servidor quando alguém abre o título.
// Nenhuma data de "quando o backup foi feito" nem a versão do app ficam dentro do arquivo (a data vai na mensagem do commit): assim,
// sem mudança nos dados, o arquivo é idêntico byte a byte ao anterior e o backup é pulado, mesmo depois de o app ser atualizado.

export const backupFormat = "couch-critics-backup";
export const backupFormatVersion = 1;

// Todas as tabelas de dados do app, na ordem em que são gravadas. Um teste confere que toda tabela do banco está aqui ou na
// lista de excluídas: tabela nova obriga a decidir se entra no backup.
export const backupTables = [
  "titles",
  "ratings",
  "seasons",
  "episodes",
  "season_ratings",
  "episode_ratings",
  "reactions",
  "watch_status",
  "nights",
  "night_options",
  "night_votes",
  "night_rsvps",
] as const;

export const tablesLeftOut = ["settings", "covers"] as const;

export type BackupTable = (typeof backupTables)[number];
type Row = Record<string, string | number | null>;

export const snapshotTuning = {
  // Teto do arquivo. Passando disso o backup falha com "grande demais" em vez de estourar a memória do servidor.
  maxBytes: 30_000_000,
  // Teto de linhas aceitas ao restaurar.
  maxRows: 2_000_000,
};

export class SnapshotError extends Error {
  constructor(
    public readonly code: "too_large" | "invalid" | "not_empty",
    message: string,
  ) {
    super(message);
    this.name = "SnapshotError";
  }
}

interface Column {
  name: string;
  pk: number;
}

async function columnsOf(db: Knex | Knex.Transaction, table: string): Promise<Column[]> {
  const rows = (await db.raw(`PRAGMA table_info(${table})`)) as { name: string; pk: number }[];
  return rows.map((row) => ({ name: row.name, pk: row.pk }));
}

// Quantos registros há em cada tabela do backup.
export async function countRows(db: Knex | Knex.Transaction = knex): Promise<Record<BackupTable, number>> {
  const counts = {} as Record<BackupTable, number>;
  for (const table of backupTables) {
    const row = (await db(table).count({ n: "*" }))[0] as { n: number | string };
    counts[table] = Number(row.n);
  }
  return counts;
}

// O app não tem nada que valha restaurar por cima: nenhuma linha em nenhuma tabela do backup.
export async function isEmptyApp(db: Knex | Knex.Transaction = knex): Promise<boolean> {
  const counts = await countRows(db);
  return backupTables.every((table) => counts[table] === 0);
}

export interface Snapshot {
  content: Buffer;
  counts: Record<BackupTable, number>;
}

// Monta o arquivo. Tudo é lido numa transação só, para o arquivo mostrar um instante coerente (o banco tem uma conexão e
// as gravações dos membros esperam alguns milissegundos).
export async function buildSnapshot(): Promise<Snapshot> {
  return knex.transaction(async (trx) => {
    const lines: string[] = [];
    const counts = {} as Record<BackupTable, number>;
    let bytes = 0;

    const add = (line: string) => {
      bytes += Buffer.byteLength(line) + 1;
      if (bytes > snapshotTuning.maxBytes) throw new SnapshotError("too_large", "The backup file would be too large.");
      lines.push(line);
    };

    const kinds = (await getSetting(settingKeys.enabledKinds, trx)) ?? "";
    add("{");
    add(`"format": ${JSON.stringify(backupFormat)},`);
    add(`"formatVersion": ${backupFormatVersion},`);
    add(`"settings": ${JSON.stringify({ enabled_kinds: kinds })},`);
    add('"tables": {');

    for (const [index, table] of backupTables.entries()) {
      const columns = await columnsOf(trx, table);
      // Ordem pela chave primária: o mesmo conteúdo sempre gera o mesmo arquivo.
      const keys = columns.filter((column) => column.pk > 0).sort((a, b) => a.pk - b.pk).map((column) => column.name);
      const query = trx<Row>(table).select("*");
      for (const key of keys) query.orderBy(key, "asc");
      const rows = await query;
      counts[table] = rows.length;

      add(`${JSON.stringify(table)}: [`);
      rows.forEach((row, rowIndex) => add(JSON.stringify(row) + (rowIndex < rows.length - 1 ? "," : "")));
      add(`]${index < backupTables.length - 1 ? "," : ""}`);
    }

    add("}");
    add("}");
    return { content: Buffer.from(lines.join("\n") + "\n", "utf8"), counts };
  });
}

function invalid(message: string): never {
  throw new SnapshotError("invalid", message);
}

export interface ParsedBackup {
  tables: Map<BackupTable, Row[]>;
  enabledKinds: string;
}

// Confere o arquivo antes de tocar no banco. Só entram tabelas conhecidas, linhas simples (texto, número ou nulo) e um formato
// que este app entende. As colunas são conferidas contra o banco na hora de gravar.
export function parseBackup(text: string): ParsedBackup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return invalid("The file is not valid JSON.");
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) return invalid("The file is not a backup.");
  const file = data as { format?: unknown; formatVersion?: unknown; tables?: unknown; settings?: unknown };
  if (file.format !== backupFormat) return invalid("The file is not a Couch Critics backup.");
  if (file.formatVersion !== backupFormatVersion) return invalid("This backup was made by a different version of the app.");
  if (!file.tables || typeof file.tables !== "object" || Array.isArray(file.tables)) return invalid("The backup has no tables.");

  const known = new Set<string>(backupTables);
  const tables = new Map<BackupTable, Row[]>();
  let total = 0;

  for (const [name, value] of Object.entries(file.tables as Record<string, unknown>)) {
    if (!known.has(name)) return invalid(`The backup has an unknown table (${name.slice(0, 40)}).`);
    if (!Array.isArray(value)) return invalid(`The table ${name} is not a list.`);
    total += value.length;
    if (total > snapshotTuning.maxRows) return invalid("The backup has too many rows.");

    for (const row of value) {
      if (!row || typeof row !== "object" || Array.isArray(row)) return invalid(`The table ${name} has a row that is not an object.`);
      for (const cell of Object.values(row as Record<string, unknown>)) {
        if (cell !== null && typeof cell !== "string" && typeof cell !== "number") return invalid(`The table ${name} has a value of an unexpected type.`);
      }
    }
    tables.set(name as BackupTable, value as Row[]);
  }

  const settings = file.settings as { enabled_kinds?: unknown } | undefined;
  const kinds = typeof settings?.enabled_kinds === "string" && /^(\d+(,\d+)*)?$/.test(settings.enabled_kinds) ? settings.enabled_kinds : "";
  return { tables, enabledKinds: kinds };
}

export interface RestoreCounts {
  titles: number;
  ratings: number;
  nights: number;
}

// Grava o backup num app VAZIO, tudo ou nada. A conferência de "está vazio" acontece dentro da mesma transação das gravações
// (o banco tem uma conexão só), então nenhum membro consegue gravar no meio. Restaurar por cima de dados existentes é
// recusado: os identificadores dos títulos poderiam se misturar e ligar notas ao título errado.
export async function restoreBackup(backup: ParsedBackup): Promise<RestoreCounts> {
  return knex.transaction(async (trx) => {
    if (!(await isEmptyApp(trx))) throw new SnapshotError("not_empty", "The app already has data.");

    for (const table of backupTables) {
      const rows = backup.tables.get(table) ?? [];
      if (rows.length === 0) continue;

      const columns = new Set((await columnsOf(trx, table)).map((column) => column.name));
      for (const row of rows) {
        for (const key of Object.keys(row)) {
          if (!columns.has(key)) return invalid(`The table ${table} has an unknown column (${key.slice(0, 40)}).`);
        }
      }

      // Poucas linhas por vez: cada valor é uma variável do SQLite, que aceita no mínimo 999 por comando.
      const width = Math.max(1, ...rows.map((row) => Object.keys(row).length));
      const chunk = Math.max(1, Math.min(100, Math.floor(900 / width)));
      for (let start = 0; start < rows.length; start += chunk) {
        try {
          await trx(table).insert(rows.slice(start, start + chunk));
        } catch {
          return invalid(`The table ${table} has rows that the app cannot store.`);
        }
      }
    }

    if (backup.enabledKinds !== "") {
      await trx("settings").insert({ key: settingKeys.enabledKinds, value: backup.enabledKinds }).onConflict("key").merge();
    }

    const counts = await countRows(trx);
    return { titles: counts.titles, ratings: counts.ratings, nights: counts.nights };
  });
}
