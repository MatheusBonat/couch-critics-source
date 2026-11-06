import { useEffect, useId, useRef, useState } from "react";
import { BackupProblem, BackupResult, BackupStatus } from "@notas-app/gen-shared";
import { backupServiceClient } from "@notas-app/gen-client";
import { useI18n } from "./i18n";
import { errorMessage, retryRead } from "./lib";
import { backupState, formatBytes, formatWhen, isStale, problemText } from "./backup";

type Busy = "save" | "run" | "restore" | "remove" | null;

// Backup diário para um repositório privado do GitHub (só para admins). A tela só mostra e pede; quem faz o backup, e quem
// guarda o token, é o servidor: o token nunca volta para cá.
export function BackupPanel() {
  const { t } = useI18n();
  const id = useId();

  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [repo, setRepo] = useState("");
  const [token, setToken] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // O que o GitHub recusou numa ação desta tela (repositório público, token errado...): no Save, nada foi salvo; na restauração,
  // nada foi restaurado. O motivo aparece acima dos botões, onde o admin está olhando.
  const [rejection, setRejection] = useState<BackupProblem | null>(null);
  const [confirmingRestore, setConfirmingRestore] = useState(false);
  const [confirmingReplace, setConfirmingReplace] = useState(false);
  // Uma ação desta tela começou um backup: quando ele terminar, o resultado aparece como aviso.
  const waiting = useRef(false);

  const refresh = async () => {
    try {
      setStatus(await backupServiceClient.get({}));
    } catch {
      // Falha passageira ao ler: a tela segue com o que já mostra e o próximo ciclo tenta de novo.
    }
  };

  useEffect(() => {
    retryRead(() => backupServiceClient.get({}))
      .then(setStatus)
      .catch(() => undefined);
  }, []);

  // O repositório salvo aparece no campo (o token nunca aparece).
  useEffect(() => {
    if (status?.configured) setRepo(status.repo);
  }, [status?.configured, status?.repo]);

  // Enquanto um backup roda, confere a cada 2 segundos. Quando termina, mostra o que aconteceu.
  const running = status?.running ?? false;
  useEffect(() => {
    if (!running) return;
    const timer = window.setTimeout(() => void refresh(), 2000);
    return () => window.clearTimeout(timer);
  }, [running, status]);

  useEffect(() => {
    if (!status || status.running || !waiting.current) return;
    waiting.current = false;
    if (status.result === BackupResult.BACKED_UP) setNotice(t.backup.resultBackedUp);
    else if (status.result === BackupResult.UNCHANGED) setNotice(status.appIsEmpty ? t.backup.resultEmpty : t.backup.resultUnchanged);
  }, [status, t]);

  // Roda uma ação e cuida do "ocupado", do erro e do aviso.
  const act = async (kind: Exclude<Busy, null>, run: () => Promise<void>) => {
    setBusy(kind);
    setFailure(null);
    setNotice(null);
    setRejection(null);
    try {
      await run();
    } catch (error) {
      setFailure({ error });
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    act("save", async () => {
      const next = await backupServiceClient.save({ repo, token: token.trim() === "" ? undefined : token, remove: false });
      if (next.result === BackupResult.FAILED) {
        setRejection(next.problem);
        return;
      }
      setToken("");
      setStatus(next);
      waiting.current = true;
    });

  // `replace` só vale depois de o admin confirmar na tela que os dados menores são de propósito.
  const runNow = (replace = false) =>
    act("run", async () => {
      setConfirmingReplace(false);
      setStatus(await backupServiceClient.runNow({ replace }));
      waiting.current = true;
    });

  const remove = () =>
    act("remove", async () => {
      setStatus(await backupServiceClient.save({ repo: "", remove: true }));
      setRepo("");
      setToken("");
    });

  const restore = () =>
    act("restore", async () => {
      const response = await backupServiceClient.restore({});
      setConfirmingRestore(false);
      if (response.status && response.status.result === BackupResult.FAILED && response.status.problem !== BackupProblem.NONE) {
        setRejection(response.status.problem);
        return;
      }
      if (response.status) setStatus(response.status);
      setNotice(t.backup.restored(response.titles, response.ratings));
    });

  const now = Date.now();
  const configured = status?.configured ?? false;
  const state = status ? backupState(status, now) : "off";
  const stateText = { off: t.backup.stateOff, running: t.backup.stateRunning, warn: t.backup.stateWarn, wait: t.backup.stateWait, ok: t.backup.stateOk }[state];
  const stateClass = state === "ok" ? "ok" : state === "warn" ? "warn" : "off";
  const locale = t.locale;
  const problem = status && !status.running ? status.problem : BackupProblem.NONE;

  // Salvar precisa do repositório e, na primeira vez (ou ao trocar de repositório), de um token. Repositório igual e token
  // vazio não tem o que salvar.
  const canSave = busy === null && !running && repo.trim() !== "" && (token.trim() !== "" || (configured && repo.trim() !== status?.repo));

  const form = (
    <form
      className="key-pair"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) void save();
      }}
    >
      <div className="field">
        <label htmlFor={`${id}-repo`}>{t.backup.repoLabel}</label>
        <input
          id={`${id}-repo`}
          className="input"
          type="text"
          autoComplete="off"
          spellCheck={false}
          placeholder={t.backup.repoPlaceholder}
          value={repo}
          onChange={(event) => setRepo(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-token`}>{t.backup.tokenLabel}</label>
        <input
          id={`${id}-token`}
          className="input"
          type={shown ? "text" : "password"}
          autoComplete="off"
          spellCheck={false}
          placeholder={configured ? t.backup.tokenNew : ""}
          value={token}
          onChange={(event) => setToken(event.target.value)}
        />
      </div>
      <div className="key-actions">
        <button type="button" className="button-quiet" onClick={() => setShown((current) => !current)}>
          {shown ? t.settings.hide : t.settings.show}
        </button>
        <button type="submit" className="button-primary" disabled={!canSave}>
          {busy === "save" ? t.backup.saving : t.backup.save}
        </button>
      </div>
    </form>
  );

  return (
    <div className="key-field backup">
      <div className="key-head">
        <span className="key-name">{t.backup.title}</span>
        <span className={`key-status key-status-${stateClass}`}>{stateText}</span>
      </div>
      <p className="muted key-help">{t.backup.help}</p>

      {status && configured && (
        <>
          <p className="muted">
            <code>{status.repo}</code>
            {" · "}
            {status.lastOkAt > 0 ? t.backup.lastOk(formatWhen(status.lastOkAt, locale), formatBytes(status.lastBytes, locale)) : t.backup.never}
          </p>

          {problem !== BackupProblem.NONE && (
            <p className="status-banner" role="alert">
              {problemText(problem, t)}
            </p>
          )}
          {problem === BackupProblem.SHRINK &&
            (confirmingReplace ? (
              <div className="status-banner status-note" role="alertdialog" aria-label={t.backup.replaceButton}>
                <p>{t.backup.replaceAsk}</p>
                <div className="key-actions">
                  <button type="button" className="button-primary" disabled={busy !== null || running} onClick={() => void runNow(true)}>
                    {t.backup.replaceConfirm}
                  </button>
                  <button type="button" className="button-quiet" disabled={busy !== null} onClick={() => setConfirmingReplace(false)}>
                    {t.backup.cancel}
                  </button>
                </div>
              </div>
            ) : (
              <div className="key-actions">
                <button type="button" className="button-quiet" disabled={busy !== null || running} onClick={() => setConfirmingReplace(true)}>
                  {t.backup.replaceButton}
                </button>
              </div>
            ))}
          {problem === BackupProblem.NONE && isStale(status, now) && (
            <p className="status-banner" role="alert">
              {t.backup.stale(formatWhen(status.lastOkAt, locale))}
            </p>
          )}
        </>
      )}

      {running && (
        <p className="muted" role="status">
          {t.backup.running}
        </p>
      )}
      {notice && (
        <p className="muted" role="status">
          {notice}
        </p>
      )}
      {rejection !== null && rejection !== BackupProblem.NONE && (
        <p className="status-banner" role="alert">
          {problemText(rejection, t)}
        </p>
      )}
      {failure && (
        <p className="status-banner" role="alert">
          {errorMessage(failure.error, t)}
        </p>
      )}

      {configured ? (
        <>
          <div className="key-actions">
            <button type="button" className="button-primary" disabled={busy !== null || running} onClick={() => void runNow()}>
              {busy === "run" || running ? t.backup.running : t.backup.runNow}
            </button>
          </div>
          <details className="howto">
            <summary>{t.backup.changeSummary}</summary>
            {form}
          </details>
        </>
      ) : (
        form
      )}

      {status && configured && status.appIsEmpty && (
        <div className="backup-restore">
          <span className="key-name">{t.backup.restoreTitle}</span>
          <p className="muted">{t.backup.restoreHelp}</p>
          {confirmingRestore ? (
            <div className="status-banner status-note" role="alertdialog" aria-label={t.backup.restoreTitle}>
              <p>{t.backup.restoreAsk(status.repo)}</p>
              <div className="key-actions">
                <button type="button" className="button-primary" disabled={busy !== null} onClick={() => void restore()}>
                  {busy === "restore" ? t.backup.restoring : t.backup.restoreConfirm}
                </button>
                <button type="button" className="button-quiet" disabled={busy !== null} onClick={() => setConfirmingRestore(false)}>
                  {t.backup.cancel}
                </button>
              </div>
            </div>
          ) : (
            <div className="key-actions">
              <button type="button" className="button-quiet" disabled={busy !== null || running} onClick={() => setConfirmingRestore(true)}>
                {t.backup.restoreButton}
              </button>
            </div>
          )}
        </div>
      )}

      {configured && (
        <>
          <button type="button" className="button-quiet key-remove" disabled={busy !== null || running} onClick={() => void remove()}>
            {t.backup.remove}
          </button>
          <p className="muted key-help">{t.backup.removeNote}</p>
        </>
      )}

      <details className="howto">
        <summary>{t.backup.howTo}</summary>
        <ol>
          {t.backup.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </details>
      <p className="muted key-help">{t.backup.privacy}</p>
    </div>
  );
}
