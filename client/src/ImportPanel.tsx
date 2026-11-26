import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { CloseButton } from "./CloseButton";
import { Member, RatingTier, SearchResult, SearchStatus, Title, TitleError, TitleKind } from "@notas-app/gen-shared";
import { titleServiceClient } from "@notas-app/gen-client";
import { useI18n } from "./i18n";
import { downloadCsv, formatScore, KindInfo, kinds, loadAllTitles } from "./lib";
import { assignOwners, bestMatch, Candidate, Choice, createPacer, executeImport, findLocal, groupByTitle, ImportRow, Outcome, parseCsv, PlanItem, readRows, ReadProblem, TitleGroup, withRateRetry } from "./importer";
import { displayName, useProfiles } from "./profiles";

interface Props {
  titles: Title[];
  me: string;
  // Admins podem importar notas em nome de outros membros.
  isAdmin: boolean;
  // A categoria que estava aberta: linhas do arquivo sem categoria entram nela.
  defaultKind: KindInfo;
  // Categorias que aparecem nas abas (as opcionais só quando o admin liga).
  allowedKinds: TitleKind[];
  onImported: () => void;
  onClose: () => void;
}

type Step = "pick" | "matching" | "review" | "importing" | "done";

interface Entry {
  // Todas as linhas do mesmo título (num arquivo com várias pessoas, uma por pessoa); `row` é a primeira.
  rows: ImportRow[];
  row: ImportRow;
  kind: TitleKind;
  candidates: Candidate[];
  status: "existing" | "matched" | "review" | "none";
  existing?: Title;
  choice: Choice;
}

const maxFileBytes = 2 * 1024 * 1024;
const shownCandidates = 5;
const shownOwners = 4;

type MembersState = "off" | "loading" | "ready" | "failed";

const toCandidate = (result: SearchResult): Candidate => ({
  externalId: result.externalId,
  name: result.name,
  originalName: result.originalName,
  year: result.year,
  existingTitleId: result.existingTitleId,
  posterPath: result.posterPath,
  creator: result.creator,
});

// Valor do <select> de cada linha: "skip", "manual", "existing:<id>" ou "source:<posição na lista de resultados>".
function valueOf(entry: Entry): string {
  const { choice } = entry;
  if (choice.type === "existing") return `existing:${choice.titleId}`;
  if (choice.type === "source") return `source:${entry.candidates.indexOf(choice.candidate)}`;
  return choice.type;
}

const readableName = (candidate: Candidate) => [candidate.year > 0 ? `${candidate.name} (${candidate.year})` : candidate.name, candidate.creator].filter(Boolean).join(", ");

// Importa as notas de um arquivo CSV: lê, decide de quem é cada nota, casa cada título com um da busca (para trazer a capa),
// mostra o que foi achado para conferir e então importa uma linha por vez. Cada um importa as próprias notas; um admin também
// importa em nome de outros membros (o servidor confere), e essas notas ficam marcadas como importadas.
export function ImportPanel({ titles, me, isAdmin, defaultKind, allowedKinds, onImported, onClose }: Props) {
  const { t, lang } = useI18n();
  const stop = useRef(false);
  const known = useRef<Title[]>(titles);
  const ratedNow = useRef(new Set<string>());
  // Todas as chamadas da importação passam por aqui: o Root recusa mais de 10 por segundo.
  const pace = useRef(createPacer());
  const call = <T,>(request: () => Promise<T>) =>
    withRateRetry(async () => {
      await pace.current();
      return request();
    });

  const [step, setStep] = useState<Step>("pick");
  const [text, setText] = useState("");
  const [read, setRead] = useState<{ rows: ImportRow[]; byOwner?: boolean; problem?: ReadProblem } | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [membersState, setMembersState] = useState<MembersState>(isAdmin ? "loading" : "off");
  // Para quem vão as notas de um arquivo que não diz de quem são. Volta para "eu" a cada arquivo lido, de propósito.
  const [target, setTarget] = useState(me);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [overwrite, setOverwrite] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [fileError, setFileError] = useState(false);

  const loadMembers = () => {
    setMembersState("loading");
    call(() => titleServiceClient.listMembers({}))
      .then((response) => {
        setMembers(response.members);
        setMembersState("ready");
      })
      .catch(() => {
        setMembers(null);
        setMembersState("failed");
      });
  };

  useEffect(() => {
    if (isAdmin) loadMembers();
    else {
      setMembers(null);
      setMembersState("off");
    }
  }, [isAdmin]);

  const memberIds = useMemo(() => (members ?? []).map((member) => member.userId), [members]);
  const profiles = useProfiles(memberIds);
  const nameOf = (userId: string) => {
    if (userId === me) return t.youTitle;
    const nickname = members?.find((member) => member.userId === userId)?.nickname;
    return displayName(profiles, userId, nickname || t.member);
  };

  // Só um admin com a lista de membros em mãos importa para os outros.
  const memberSet = useMemo(() => (members ? new Set(memberIds) : null), [members, memberIds]);
  const byOwner = read?.byOwner === true;
  const assigned = useMemo(
    () => (read && !read.problem ? assignOwners(read.rows, { byOwner: read.byOwner === true, me, members: memberSet, target }) : []),
    [read, me, memberSet, target],
  );

  const analyze = (content: string) => {
    const result = readRows(parseCsv(content));
    // Categoria que não está nas abas (ou desligada nas Configurações) não pode receber título.
    for (const row of result.rows) {
      if (!row.error && !allowedKinds.includes(row.kind ?? defaultKind.kind)) row.error = "off";
    }
    setRead(result);
    setTarget(me);
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setFileError(false);
    if (file.size > maxFileBytes) {
      setFileError(true);
      return;
    }
    const content = await file.text();
    setText(content);
    analyze(content);
  };

  const usable = assigned.filter((row) => !row.error);
  const broken = assigned.filter((row) => row.error);

  // Quantas notas de cada pessoa vão ser importadas, e se alguma não é de quem está usando.
  const ownerCounts = new Map<string, number>();
  for (const row of usable) {
    if (!row.titleOnly) ownerCounts.set(row.owner, (ownerCounts.get(row.owner) ?? 0) + 1);
  }
  const forOthers = [...ownerCounts.keys()].some((owner) => owner !== me);
  const importingForText = !forOthers ? "" : ownerCounts.size === 1 ? t.importer.importingFor(nameOf([...ownerCounts.keys()][0])) : t.importer.importingForMany(ownerCounts.size);

  const downloadExample = () =>
    downloadCsv("couch-critics-import-example.csv", "title,year,category,score,comment\r\nParasite,2019,movie,9.5,Great\r\nHollow Knight,2017,game,10,\r\n");

  // Casa cada linha com um título: primeiro com o que a comunidade já tem; se não houver, com a busca.
  const match = async () => {
    stop.current = false;
    setStep("matching");
    setSearchFailed(false);

    const groups: TitleGroup[] = groupByTitle(usable, defaultKind.kind);
    setProgress({ done: 0, total: groups.length });

    const result: Entry[] = [];
    let failed = false;

    for (const group of groups) {
      if (stop.current) break;

      const { kind, rows } = group;
      const row = rows[0];
      const local = findLocal(known.current, kind, row);

      if (local) {
        result.push({ rows, row, kind, candidates: [], status: "existing", existing: local, choice: { type: "existing", titleId: local.id } });
      } else {
        let candidates: Candidate[] = [];
        try {
          const response = await call(() => titleServiceClient.search({ kind, query: row.name, language: lang }));
          if (response.status === SearchStatus.OK) candidates = response.results.map(toCandidate);
          else failed = true;
        } catch {
          failed = true;
        }

        const best = bestMatch(row, candidates);
        const choice: Choice =
          best?.confident === true
            ? best.candidate.existingTitleId > 0
              ? { type: "existing", titleId: best.candidate.existingTitleId }
              : { type: "source", candidate: best.candidate }
            : { type: "manual" };

        // O melhor palpite vai para o começo da lista, para aparecer primeiro na escolha.
        const ordered = best ? [best.candidate, ...candidates.filter((item) => item !== best.candidate)] : candidates;
        result.push({ rows, row, kind, candidates: ordered, status: best ? (best.confident ? "matched" : "review") : "none", choice });
      }

      setProgress((current) => ({ ...current, done: current.done + 1 }));
    }

    if (stop.current) {
      setStep("pick");
      return;
    }
    setSearchFailed(failed);
    setEntries(result);
    setStep("review");
  };

  const choose = (index: number, value: string) => {
    setEntries((current) =>
      current.map((entry, position) => {
        if (position !== index) return entry;

        let choice: Choice = { type: "manual" };
        if (value === "skip") choice = { type: "skip" };
        else if (value.startsWith("existing:")) choice = { type: "existing", titleId: Number(value.slice(9)) };
        else if (value.startsWith("source:")) choice = { type: "source", candidate: entry.candidates[Number(value.slice(7))] };
        return { ...entry, choice };
      }),
    );
  };

  const chosenRows = entries.filter((entry) => entry.choice.type !== "skip").flatMap((entry) => entry.rows);
  const importable = chosenRows.length;
  const titleOnlyCount = chosenRows.filter((row) => row.titleOnly).length;

  const run = async () => {
    stop.current = false;
    ratedNow.current = new Set();
    const plan: PlanItem[] = entries.flatMap((entry) => entry.rows.map((row) => ({ row, kind: entry.kind, choice: entry.choice })));

    setStep("importing");
    setProgress({ done: 0, total: plan.length });

    const result = await executeImport(
      plan,
      { overwrite, shouldStop: () => stop.current },
      {
        addFromSource: async (kind, externalId) => {
          const response = await call(() => titleServiceClient.addFromSource({ kind, externalId }));
          if (!response.title) throw new Error("0|empty");
          return response.title;
        },
        create: async (kind, name, year) => {
          const response = await call(() => titleServiceClient.create({ kind, name, year }));
          if (!response.title) throw new Error("0|empty");
          return response.title;
        },
        rate: async (titleId, row) => {
          const rating = { titleId, score: row.score, comment: row.comment, tier: row.tier, spoiler: row.spoiler };
          // A própria nota sem data no arquivo segue o caminho de sempre. A de outra pessoa, ou a própria restaurada com a data
          // original, vai pela chamada de admin (o servidor confere quem pede e para quem é).
          if (!memberSet || (row.owner === me && row.ratedAt === 0)) {
            await call(() => titleServiceClient.rate(rating));
          } else {
            const response = await call(() => titleServiceClient.rateFor({ ...rating, userId: row.owner, overwrite, ratedAt: row.ratedAt }));
            if (response.kept) return "kept";
          }
          ratedNow.current.add(`${titleId}:${row.owner}`);
        },
        alreadyRated: (titleId, owner) =>
          ratedNow.current.has(`${titleId}:${owner}`) || (known.current.find((title) => title.id === titleId)?.ratings.some((rating) => rating.userId === owner) ?? false),
        reload: async () => {
          known.current = await loadAllTitles((beforeId) => call(() => titleServiceClient.list({ beforeId })));
          return known.current;
        },
      },
      (done, total) => setProgress({ done, total }),
    );

    setOutcomes(result);
    setStep("done");
    onImported();
  };

  const count = (status: Outcome["status"]) => outcomes.filter((outcome) => outcome.status === status).length;
  const failures = outcomes.filter((outcome) => outcome.status === "failed");

  const reasonOf = (outcome: Outcome) => {
    // As mensagens de "um jeito só de avaliar" falam com "você": para a nota de outra pessoa o texto é outro.
    if (outcome.row.owner !== me && outcome.code === TitleError.RATING_BLOCKED_BY_SEASONS) return t.importer.otherRatesBySeason;
    if (outcome.row.owner !== me && outcome.code === TitleError.RATING_BLOCKED_BY_EPISODES) return t.importer.otherRatesByEpisode;
    return (outcome.code !== undefined && t.errors[outcome.code]) || t.genericError;
  };

  // De quem é a linha, para os avisos. Vazio quando é de quem está usando.
  const ownerLabel = (row: ImportRow) => {
    const owner = row.owner || row.userId;
    if (owner === "" || owner === me) return "";
    return memberSet?.has(owner) ? nameOf(owner) : row.member || t.member;
  };
  const lineName = (row: ImportRow) => [row.name, ownerLabel(row)].filter(Boolean).join(", ");

  const scoreText = (row: ImportRow) =>
    row.titleOnly ? t.importer.noScore : row.tier === RatingTier.PEAK ? t.tiers.peak : row.tier === RatingTier.ROCK_BOTTOM ? t.tiers.rockBottom : formatScore(row.score, t.locale);

  // O que cada linha da conferência vai gravar: a nota (quando é só a minha) ou a nota de cada pessoa.
  const entryScores = (entry: Entry) => {
    if (entry.rows.every((row) => row.titleOnly || row.owner === me)) return entry.rows.map(scoreText).join(", ");
    const shown = entry.rows.slice(0, shownOwners).map((row) => `${nameOf(row.owner)}: ${scoreText(row)}`);
    if (entry.rows.length > shownOwners) shown.push(`+${entry.rows.length - shownOwners}`);
    return shown.join(", ");
  };

  return (
    <section
      className="panel importer"
      aria-labelledby="import-title"
      onKeyDown={(event) => {
        if (event.key === "Escape" && step !== "importing" && step !== "matching") onClose();
      }}
    >
      <div className="panel-bar">
        <h2 id="import-title" className="panel-title">
          {isAdmin ? t.importer.titleAdmin : t.importer.title}
        </h2>
        <CloseButton label={t.importer.close} disabled={step === "importing"} onClick={onClose} />
      </div>

      {step === "pick" && (
        <div className="import-body">
          <p>{t.importer.intro}</p>
          <p className="muted">{t.importer.columns}</p>
          {isAdmin && <p className="muted">{t.importer.adminIntro}</p>}
          {membersState === "failed" && (
            <div className="status-banner" role="alert">
              <p>{t.importer.membersFailed}</p>
              <button type="button" className="button-quiet" onClick={loadMembers}>
                {t.importer.membersRetry}
              </button>
            </div>
          )}
          <p className="muted">{t.importer.defaultKind(t.kinds[defaultKind.key].tab)}</p>

          <div className="actions">
            <label className="button-outline file-button">
              {t.importer.chooseFile}
              <input type="file" accept=".csv,.txt,text/csv,text/plain" className="visually-hidden" onChange={(event) => void onFile(event)} />
            </label>
            <button type="button" className="button-quiet" onClick={downloadExample}>
              {t.importer.example}
            </button>
          </div>

          {fileError && (
            <p className="status-banner" role="alert">
              {t.genericError}
            </p>
          )}

          <div className="field">
            <label htmlFor="import-text">{t.importer.orPaste}</label>
            <textarea id="import-text" className="input" rows={5} placeholder={t.importer.pastePlaceholder} value={text} onChange={(event) => setText(event.target.value)} />
          </div>

          <div className="actions">
            <button type="button" className="button-outline" disabled={text.trim() === ""} onClick={() => analyze(text)}>
              {t.importer.read}
            </button>
          </div>

          {read?.problem && (
            <p className="status-banner" role="alert">
              {read.problem === "empty" ? t.importer.problems.empty : read.problem === "no-title" ? t.importer.problems.noTitle : t.importer.problems.noScore}
            </p>
          )}

          {read && !read.problem && (
            <>
              <p role="status">{t.importer.readSummary(usable.filter((row) => !row.titleOnly).length, broken.length)}</p>
              {usable.some((row) => row.titleOnly) && <p className="muted">{t.importer.titlesToo(usable.filter((row) => row.titleOnly).length)}</p>}
              {broken.length > 0 && (
                <ul className="import-problems">
                  {broken.slice(0, 8).map((row) => (
                    <li key={row.line}>{t.importer.rowProblem(row.line, lineName(row), t.importer.reasons[row.error ?? ""] ?? t.genericError)}</li>
                  ))}
                  {broken.length > 8 && <li>…</li>}
                </ul>
              )}
              {byOwner && forOthers && (
                <div className="status-banner status-note">
                  <p>{t.importer.fileOwners(ownerCounts.size)}</p>
                  <p>{[...ownerCounts.entries()].map(([owner, count]) => `${nameOf(owner)}: ${count}`).join(" · ")}</p>
                </div>
              )}
              {byOwner && !memberSet && broken.some((row) => row.error === "notmine") && <p className="status-banner status-note">{t.importer.onlyMine}</p>}

              {!byOwner && memberSet && (
                <div className="field">
                  <label htmlFor="import-owner">{t.importer.forLabel}</label>
                  <select id="import-owner" className="input" value={target} onChange={(event) => setTarget(event.target.value)}>
                    <option value={me}>{t.importer.forMe}</option>
                    {(members ?? [])
                      .filter((member) => member.userId !== me)
                      .map((member) => (
                        <option key={member.userId} value={member.userId}>
                          {nameOf(member.userId)}
                        </option>
                      ))}
                  </select>
                  {target !== me && <p className="status-banner status-note">{t.importer.forOtherNote(nameOf(target))}</p>}
                </div>
              )}

              {membersState === "loading" && (
                <p className="muted" role="status">
                  {t.importer.membersLoading}
                </p>
              )}

              {usable.length > 0 && (
                <>
                  <p className="muted">{t.importer.matchNote}</p>
                  <div className="actions">
                    <button type="button" className="button-primary" disabled={membersState === "loading"} onClick={() => void match()}>
                      {t.importer.matchStart}
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {step === "matching" && (
        <div className="import-body">
          <p role="status" aria-live="polite">
            {t.importer.matching(progress.done, progress.total)}
          </p>
          <progress className="import-progress" max={progress.total} value={progress.done} />
          <div className="actions">
            <button type="button" className="button-quiet" onClick={() => (stop.current = true)}>
              {t.importer.cancel}
            </button>
          </div>
        </div>
      )}

      {step === "review" && (
        <div className="import-body">
          <h3 className="stats-heading">{t.importer.review}</h3>
          {importingForText && <p className="status-banner status-note">{importingForText}</p>}
          <p className="muted">{t.importer.reviewHint}</p>
          {searchFailed && (
            <p className="status-banner" role="status">
              {t.importer.searchFailed}
            </p>
          )}

          <ul className="import-list">
            {entries.map((entry, index) => {
              const kindKey = kinds.find((item) => item.kind === entry.kind)?.key ?? defaultKind.key;
              return (
                <li key={entry.row.line} className="import-row">
                  <div className="import-main">
                    <span className="import-name">
                      {entry.row.name}
                      {entry.row.year > 0 ? ` (${entry.row.year})` : ""}
                    </span>
                    <span className="muted import-meta">
                      {[
                        t.kinds[kindKey].tab,
                        entryScores(entry),
                        entry.rows.some((row) => row.notes.includes("comment")) ? t.importer.reasons.comment : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>

                  <span className={`import-status import-status-${entry.status}`}>{t.importer.status[entry.status]}</span>

                  <select
                    className="input import-choice"
                    aria-label={entry.row.name}
                    value={valueOf(entry)}
                    onChange={(event) => choose(index, event.target.value)}
                  >
                    {entry.existing && <option value={`existing:${entry.existing.id}`}>{t.importer.optionExisting(entry.existing.name)}</option>}
                    {entry.candidates.slice(0, shownCandidates).map((candidate, position) =>
                      candidate.existingTitleId > 0 ? (
                        <option key={candidate.externalId} value={`existing:${candidate.existingTitleId}`}>
                          {t.importer.optionExisting(readableName(candidate))}
                        </option>
                      ) : (
                        <option key={candidate.externalId} value={`source:${position}`}>
                          {readableName(candidate)}
                        </option>
                      ),
                    )}
                    <option value="manual">{t.importer.optionManual}</option>
                    <option value="skip">{t.importer.optionSkip}</option>
                  </select>
                </li>
              );
            })}
          </ul>

          <label className="check">
            <input type="checkbox" checked={overwrite} onChange={(event) => setOverwrite(event.target.checked)} />
            {forOthers ? t.importer.overwriteOthers : t.importer.overwrite}
          </label>

          <div className="actions">
            <button type="button" className="button-primary" disabled={importable === 0} onClick={() => void run()}>
              {t.importer.importN(importable - titleOnlyCount)}
              {titleOnlyCount > 0 ? ` ${t.importer.plusTitles(titleOnlyCount)}` : ""}
            </button>
            <button type="button" className="button-quiet" onClick={() => setStep("pick")}>
              {t.cancel}
            </button>
          </div>
        </div>
      )}

      {step === "importing" && (
        <div className="import-body">
          <p role="status" aria-live="polite">
            {t.importer.importing(progress.done, progress.total)}
          </p>
          <progress className="import-progress" max={progress.total} value={progress.done} />
          <div className="actions">
            <button type="button" className="button-quiet" onClick={() => (stop.current = true)}>
              {t.importer.stop}
            </button>
          </div>
        </div>
      )}

      {step === "done" && (
        <div className="import-body">
          <h3 className="stats-heading">{t.importer.done}</h3>
          <ul className="import-summary">
            <li>
              {t.importer.imported}: <strong>{count("imported")}</strong>
            </li>
            {count("kept") > 0 && (
              <li>
                {forOthers ? t.importer.keptAny : t.importer.kept}: <strong>{count("kept")}</strong>
              </li>
            )}
            {count("title") > 0 && (
              <li>
                {t.importer.titlesAdded}: <strong>{count("title")}</strong>
              </li>
            )}
            {count("skipped") > 0 && (
              <li>
                {t.importer.skipped}: <strong>{count("skipped")}</strong>
              </li>
            )}
            {failures.length > 0 && (
              <li>
                {t.importer.failed}: <strong>{failures.length}</strong>
              </li>
            )}
          </ul>

          {failures.length > 0 && (
            <>
              <h3 className="stats-heading">{t.importer.failures}</h3>
              <ul className="import-problems">
                {failures.slice(0, 10).map((outcome) => (
                  <li key={outcome.row.line}>{t.importer.rowProblem(outcome.row.line, lineName(outcome.row), reasonOf(outcome))}</li>
                ))}
              </ul>
            </>
          )}

          <div className="actions">
            <button
              type="button"
              className="button-outline"
              onClick={() => {
                setRead(null);
                setText("");
                setEntries([]);
                setOutcomes([]);
                setTarget(me);
                setStep("pick");
              }}
            >
              {t.importer.again}
            </button>
            <button type="button" className="button-quiet" onClick={onClose}>
              {t.importer.close}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
