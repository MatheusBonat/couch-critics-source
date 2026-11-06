import { Client, RootServerException, rootServer } from "@rootsdk/server-app";
import {
  BackupGetRequest,
  BackupProblem,
  BackupRestoreRequest,
  BackupRestoreResponse,
  BackupResult,
  BackupRunRequest,
  BackupSaveRequest,
  BackupStatus,
  TitleError,
} from "@notas-app/gen-shared";
import { BackupServiceBase } from "@notas-app/gen-server";
import { adminState } from "./access";
import { warnAdmins } from "./communityLog";
import { GithubError, GithubProblem, blobSha, checkRepo, findFile, parseRepo, parseToken, putFile, readFile } from "./githubApi";
import { SnapshotError, buildSnapshot, isEmptyApp, parseBackup, restoreBackup, snapshotTuning } from "./backupSnapshot";
import { deleteSetting, getSetting, setSetting, settingKeys } from "./settingsRepository";
import { trace, traceError } from "./startupLog";

// Backup diário dos dados do app para um repositório PRIVADO do GitHub escolhido pelo admin (versão 2.7.0).
export const backupTuning = {
  // Um backup por dia. O arquivo só é gravado se algo mudou.
  intervalMs: 24 * 60 * 60 * 1000,
  // De quanto em quanto tempo o servidor confere se já está na hora, e quanto espera para o primeiro conferir depois de ligar.
  checkEveryMs: 10 * 60 * 1000,
  firstCheckMs: 2 * 60 * 1000,
  // Depois de uma falha, tenta de novo só depois de 1 hora.
  retryAfterFailureMs: 60 * 60 * 1000,
  // O servidor também confere quando alguém usa o app (se o Root deixou o servidor parado, o relógio dele não andou), no máximo
  // uma vez a cada 5 minutos.
  nudgeEveryMs: 5 * 60 * 1000,
  // Sem backup bom há mais que isto, o aviso aparece para os admins.
  staleAfterMs: 36 * 60 * 60 * 1000,
  folder: "backups",
  // Se os dados de agora ocupam menos que esta fração da cópia que já está no repositório (e a cópia tem pelo menos
  // `shrinkMinRemoteBytes`), o backup NÃO a substitui: provavelmente os dados se perderam. O admin pode confirmar na tela.
  shrinkRatio: 0.5,
  shrinkMinRemoteBytes: 10_000,
};

// A cópia nova é muito menor que a do repositório: não substitui sem o admin confirmar.
class ShrinkError extends Error {}

// Só para testes: o relógio do servidor.
export const backupClock = { now: () => Date.now() };

function fail(code: TitleError, message: string): never {
  throw new RootServerException(code, `${code}|${message}`);
}

const problemOf: Record<GithubProblem, BackupProblem> = {
  invalid_token: BackupProblem.INVALID_TOKEN,
  no_access: BackupProblem.NO_ACCESS,
  repo_public: BackupProblem.REPO_PUBLIC,
  moved: BackupProblem.MOVED,
  rate_limited: BackupProblem.RATE_LIMITED,
  unavailable: BackupProblem.UNAVAILABLE,
  too_large: BackupProblem.TOO_LARGE,
  verify_failed: BackupProblem.VERIFY_FAILED,
  conflict: BackupProblem.UNAVAILABLE,
};

// Problemas que o admin precisa resolver (o resto costuma passar sozinho). Esses vão também para o log do app.
const needsAdmin = new Set<BackupProblem>([BackupProblem.INVALID_TOKEN, BackupProblem.NO_ACCESS, BackupProblem.REPO_PUBLIC, BackupProblem.MOVED, BackupProblem.TOO_LARGE, BackupProblem.SHRINK]);

interface Config {
  repo: string;
  token: string;
}

async function readConfig(): Promise<Config | null> {
  const repo = await getSetting(settingKeys.backupRepo);
  const token = await getSetting(settingKeys.backupToken);
  return repo && token ? { repo, token } : null;
}

async function number(key: string): Promise<number> {
  const value = Number(await getSetting(key));
  return Number.isFinite(value) ? value : 0;
}

function problemFrom(error: unknown): BackupProblem {
  if (error instanceof GithubError) return problemOf[error.problem];
  if (error instanceof SnapshotError && error.code === "too_large") return BackupProblem.TOO_LARGE;
  if (error instanceof ShrinkError) return BackupProblem.SHRINK;
  return BackupProblem.INTERNAL;
}

// O arquivo fica na pasta "backups", com o identificador da comunidade no nome: um repositório pode guardar mais de uma
// comunidade sem uma sobrescrever a outra.
async function remoteFile(): Promise<string> {
  const community = await rootServer.community.communities.get();
  const id = String(community.communityId).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
  if (id === "") throw new Error("The community has no usable identifier.");
  return `${id}.json`;
}

export class BackupService extends BackupServiceBase {
  private running: Promise<void> | null = null;
  private restoring = false;
  private lastResult: BackupResult = BackupResult.UNSPECIFIED;
  private timer: ReturnType<typeof setInterval> | null = null;
  private first: ReturnType<typeof setTimeout> | null = null;
  private lastNudge = 0;

  // ---------- agendamento ----------

  startScheduler(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), backupTuning.checkEveryMs);
    this.first = setTimeout(() => void this.tick(), backupTuning.firstCheckMs);
    this.timer.unref?.();
    this.first.unref?.();
  }

  stopScheduler(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.first) clearTimeout(this.first);
    this.timer = null;
    this.first = null;
  }

  // Chamado quando alguém usa o app: confere se está na hora, no máximo de tempos em tempos.
  nudge(): void {
    const now = backupClock.now();
    if (now - this.lastNudge < backupTuning.nudgeEveryMs) return;
    this.lastNudge = now;
    void this.tick();
  }

  // Só para testes: espera o backup que está rodando terminar.
  async whenIdle(): Promise<void> {
    while (this.running) await this.running;
  }

  busy(): boolean {
    return this.running !== null || this.restoring;
  }

  async tick(): Promise<void> {
    try {
      if (this.busy()) return;
      if (!(await readConfig())) return;

      // App vazio (recém-instalado, ou os dados se perderam): não há o que guardar, e gravar por cima apagaria o backup bom.
      if (await isEmptyApp()) return;

      const now = backupClock.now();
      const lastOk = await number(settingKeys.backupLastOkAt);
      const lastAttempt = await number(settingKeys.backupLastAttemptAt);

      if (lastOk > 0 && now - lastOk > backupTuning.staleAfterMs) {
        void warnAdmins("backup-stale", "The Couch Critics backup to GitHub has not worked for a while. Open the app Settings to see why.", now);
      }

      if (lastOk > 0 && now - lastOk < backupTuning.intervalMs) return;
      if (lastAttempt > lastOk && now - lastAttempt < backupTuning.retryAfterFailureMs) return;

      this.start();
    } catch (error) {
      traceError("backup: falha ao conferir se está na hora", error);
    }
  }

  // ---------- backup ----------

  // Começa um backup em segundo plano (um só por vez). A tela acompanha pelo Get.
  private start(replace = false): void {
    if (this.busy()) return;
    this.running = this.execute(replace)
      .then((result) => {
        this.lastResult = result;
      })
      .catch((error) => traceError("backup: erro inesperado", error))
      .finally(() => {
        this.running = null;
      });
  }

  private async execute(replace: boolean): Promise<BackupResult> {
    const config = await readConfig();
    if (!config) return BackupResult.FAILED;

    const now = backupClock.now();
    await setSetting(settingKeys.backupLastAttemptAt, String(now));

    try {
      await checkRepo(config.repo, config.token);

      // App vazio: não grava (apagaria por cima o backup que pode ser a única cópia). A tela oferece a restauração.
      if (await isEmptyApp()) {
        await this.recordProblem(BackupProblem.NONE);
        return BackupResult.UNCHANGED;
      }

      const snapshot = await buildSnapshot();
      const local = blobSha(snapshot.content);
      const name = await remoteFile();
      const path = `${backupTuning.folder}/${name}`;

      let remote = await findFile(config.repo, config.token, backupTuning.folder, name);
      let changed = false;

      if (remote?.sha !== local) {
        // Os dados encolheram muito em relação à cópia do repositório: só o admin, confirmando na tela, pode substituí-la.
        if (!replace && remote && remote.size >= backupTuning.shrinkMinRemoteBytes && snapshot.content.length < remote.size * backupTuning.shrinkRatio) {
          throw new ShrinkError("The data is much smaller than the copy in the repository.");
        }
        const message = `Backup ${new Date(now).toISOString().slice(0, 16)}Z: ${snapshot.counts.titles} titles, ${snapshot.counts.ratings} ratings`;
        let saved: string;
        try {
          saved = await putFile(config.repo, config.token, path, snapshot.content, message, remote?.sha ?? null);
        } catch (error) {
          if (!(error instanceof GithubError) || error.problem !== "conflict") throw error;
          // Alguém mexeu no arquivo entre a leitura e o envio: lê de novo e tenta uma vez mais.
          remote = await findFile(config.repo, config.token, backupTuning.folder, name);
          saved = remote?.sha === local ? local : await putFile(config.repo, config.token, path, snapshot.content, message, remote?.sha ?? null);
        }
        if (saved !== local) throw new GithubError("verify_failed", "GitHub kept a different file than the one sent.");
        changed = true;
      }

      await setSetting(settingKeys.backupLastOkAt, String(now));
      await setSetting(settingKeys.backupLastBytes, String(snapshot.content.length));
      if (changed) await setSetting(settingKeys.backupLastChangedAt, String(now));
      await this.recordProblem(BackupProblem.NONE);
      trace(`backup: ok (${changed ? "gravado" : "sem mudanças"}, ${snapshot.content.length} bytes)`);
      return changed ? BackupResult.BACKED_UP : BackupResult.UNCHANGED;
    } catch (error) {
      const problem = problemFrom(error);
      if (problem === BackupProblem.INTERNAL) traceError("backup: falhou", error);
      else trace(`backup: falhou (${BackupProblem[problem]})`);
      await this.recordProblem(problem);
      if (needsAdmin.has(problem)) void warnAdmins(`backup-problem-${problem}`, `The Couch Critics backup to GitHub failed (${BackupProblem[problem]}). Open the app Settings to fix it.`, now);
      return BackupResult.FAILED;
    }
  }

  private async recordProblem(problem: BackupProblem): Promise<void> {
    if (problem === BackupProblem.NONE) await deleteSetting(settingKeys.backupLastProblem);
    else await setSetting(settingKeys.backupLastProblem, String(problem));
  }

  // ---------- estado mostrado ao admin ----------

  private async status(isAdmin: boolean, override: Partial<BackupStatus> = {}): Promise<BackupStatus> {
    const base: BackupStatus = {
      isAdmin,
      configured: false,
      repo: "",
      filePath: "",
      lastOkAt: 0,
      lastAttemptAt: 0,
      lastChangedAt: 0,
      problem: BackupProblem.NONE,
      lastBytes: 0,
      appIsEmpty: false,
      result: BackupResult.UNSPECIFIED,
      running: false,
    };
    if (!isAdmin) return base;

    const config = await readConfig();
    let filePath = "";
    if (config) {
      try {
        filePath = `${backupTuning.folder}/${await remoteFile()}`;
      } catch {
        filePath = "";
      }
    }

    const running = this.busy();
    return {
      ...base,
      configured: config !== null,
      repo: config?.repo ?? "",
      filePath,
      lastOkAt: await number(settingKeys.backupLastOkAt),
      lastAttemptAt: await number(settingKeys.backupLastAttemptAt),
      lastChangedAt: await number(settingKeys.backupLastChangedAt),
      problem: ((await number(settingKeys.backupLastProblem)) as BackupProblem) || BackupProblem.NONE,
      lastBytes: await number(settingKeys.backupLastBytes),
      appIsEmpty: await isEmptyApp(),
      // O resultado do último backup vale enquanto nada novo rodou; durante um backup, ainda não há resultado.
      result: running ? BackupResult.UNSPECIFIED : this.lastResult,
      running,
      ...override,
    };
  }

  private async requireAdmin(client: Client): Promise<void> {
    const state = await adminState(client.userId);
    if (!state.isAdmin) fail(TitleError.NOT_ADMIN, "Only admins can manage the backup.");
  }

  // ---------- chamadas da tela ----------

  async get(_request: BackupGetRequest, client: Client): Promise<BackupStatus> {
    const admin = (await adminState(client.userId)).isAdmin;
    return this.status(admin);
  }

  async save(request: BackupSaveRequest, client: Client): Promise<BackupStatus> {
    await this.requireAdmin(client);
    if (this.busy()) fail(TitleError.BACKUP_BUSY, "A backup is running. Try again in a moment.");

    if (request.remove) {
      for (const key of [
        settingKeys.backupRepo,
        settingKeys.backupToken,
        settingKeys.backupLastOkAt,
        settingKeys.backupLastAttemptAt,
        settingKeys.backupLastChangedAt,
        settingKeys.backupLastProblem,
        settingKeys.backupLastBytes,
      ]) {
        await deleteSetting(key);
      }
      this.lastResult = BackupResult.UNSPECIFIED;
      return this.status(true);
    }

    const repo = parseRepo(request.repo);
    if (repo === "") fail(TitleError.BACKUP_INVALID_REPO, "That does not look like a GitHub repository (owner/name).");

    let token: string;
    if (request.token !== undefined) {
      token = parseToken(request.token);
      if (token === "") fail(TitleError.BACKUP_INVALID_TOKEN_FORMAT, "That does not look like a GitHub token.");
    } else {
      const saved = await getSetting(settingKeys.backupToken);
      if (!saved) fail(TitleError.BACKUP_INVALID_TOKEN_FORMAT, "Paste the GitHub token.");
      token = saved;
    }

    // Confere agora que o token enxerga o repositório e que ele é privado. Se não for, nada é salvo.
    try {
      await checkRepo(repo, token);
    } catch (error) {
      return this.status(true, { result: BackupResult.FAILED, problem: problemFrom(error) });
    }

    await setSetting(settingKeys.backupRepo, repo);
    await setSetting(settingKeys.backupToken, token);
    // Destino novo: o histórico do destino anterior não vale mais.
    for (const key of [settingKeys.backupLastOkAt, settingKeys.backupLastAttemptAt, settingKeys.backupLastChangedAt, settingKeys.backupLastProblem, settingKeys.backupLastBytes]) {
      await deleteSetting(key);
    }
    this.lastResult = BackupResult.UNSPECIFIED;

    // O primeiro backup roda já: é ele que prova que o token também pode gravar.
    this.start();
    return this.status(true);
  }

  async runNow(request: BackupRunRequest, client: Client): Promise<BackupStatus> {
    await this.requireAdmin(client);
    if (!(await readConfig())) fail(TitleError.BACKUP_NOT_CONFIGURED, "The backup is not set up yet.");

    this.start(request.replace === true);
    return this.status(true);
  }

  async restore(_request: BackupRestoreRequest, client: Client): Promise<BackupRestoreResponse> {
    await this.requireAdmin(client);
    const config = await readConfig();
    if (!config) fail(TitleError.BACKUP_NOT_CONFIGURED, "The backup is not set up yet.");
    if (this.busy()) fail(TitleError.BACKUP_BUSY, "A backup is running. Try again in a moment.");

    this.restoring = true;
    try {
      if (!(await isEmptyApp())) fail(TitleError.BACKUP_NOT_EMPTY, "The app already has data, so it cannot be restored.");

      let content: Buffer | null;
      try {
        await checkRepo(config.repo, config.token);
        content = await readFile(config.repo, config.token, `${backupTuning.folder}/${await remoteFile()}`, snapshotTuning.maxBytes);
      } catch (error) {
        return { status: await this.status(true, { result: BackupResult.FAILED, problem: problemFrom(error) }), titles: 0, ratings: 0, nights: 0 };
      }
      if (content === null) fail(TitleError.BACKUP_FILE_NOT_FOUND, "There is no backup of this community in the repository.");

      let counts;
      try {
        counts = await restoreBackup(parseBackup(content.toString("utf8")));
      } catch (error) {
        if (error instanceof SnapshotError) {
          if (error.code === "not_empty") fail(TitleError.BACKUP_NOT_EMPTY, "The app already has data, so it cannot be restored.");
          fail(TitleError.BACKUP_FILE_INVALID, error.message);
        }
        throw error;
      }

      trace(`backup: restaurado (${counts.titles} títulos, ${counts.ratings} notas, ${counts.nights} noites)`, true);
      this.broadcastRestored({}, "all");
      return { status: await this.status(true), ...counts };
    } finally {
      this.restoring = false;
    }
  }
}

export const backupService = new BackupService();
