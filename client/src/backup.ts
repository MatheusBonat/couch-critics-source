import { BackupProblem, BackupStatus } from "@notas-app/gen-shared";
import type { Dictionary } from "./i18n";

// Regras da tela do backup para o GitHub, sem React: o que mostrar em cada estado.

// Sem backup bom há mais que isto, a tela avisa (o servidor tenta uma vez por dia).
export const staleAfterMs = 36 * 60 * 60 * 1000;

export type BackupState = "off" | "running" | "warn" | "wait" | "ok";

// Um estado só para o selo do cabeçalho: desligado, fazendo backup, precisa de atenção (problema ou backup velho demais),
// esperando o primeiro backup, ou tudo certo.
export function backupState(status: BackupStatus, now: number): BackupState {
  if (!status.configured) return "off";
  if (status.running) return "running";
  if (status.problem !== BackupProblem.NONE) return "warn";
  if (status.lastOkAt === 0) return "wait";
  return isStale(status, now) ? "warn" : "ok";
}

export function isStale(status: BackupStatus, now: number): boolean {
  return status.configured && status.lastOkAt > 0 && now - status.lastOkAt > staleAfterMs;
}

// O texto do problema, em linguagem de gente e dizendo o que fazer. Vazio quando não há problema.
export function problemText(problem: BackupProblem, t: Dictionary): string {
  const texts = t.backup.problems;
  switch (problem) {
    case BackupProblem.NONE:
      return "";
    case BackupProblem.INVALID_TOKEN:
      return texts.invalidToken;
    case BackupProblem.NO_ACCESS:
      return texts.noAccess;
    case BackupProblem.REPO_PUBLIC:
      return texts.repoPublic;
    case BackupProblem.MOVED:
      return texts.moved;
    case BackupProblem.RATE_LIMITED:
      return texts.rateLimited;
    case BackupProblem.UNAVAILABLE:
      return texts.unavailable;
    case BackupProblem.TOO_LARGE:
      return texts.tooLarge;
    case BackupProblem.VERIFY_FAILED:
      return texts.verifyFailed;
    case BackupProblem.SHRINK:
      return texts.shrink;
    default:
      return texts.internal;
  }
}

export function formatBytes(bytes: number, locale: string): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toLocaleString(locale, { maximumFractionDigits: 0 })} KB`;
  return `${(kb / 1024).toLocaleString(locale, { maximumFractionDigits: 1 })} MB`;
}

export function formatWhen(ms: number, locale: string): string {
  return new Date(ms).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}
