import { useEffect, useId, useState } from "react";
import { UserProfile } from "@rootsdk/client-app";
import { Episode, EpisodeListResponse, SearchStatus, Title, TitleKind } from "@notas-app/gen-shared";
import { titleServiceClient, TitleServiceClientEvent } from "@notas-app/gen-client";
import { RatingForm } from "./RatingEditor";
import { VoteList } from "./VoteList";
import { useI18n } from "./i18n";
import { averageOf, episodeName, episodeOutsideRating, errorMessage, formatAirDate, formatScore, ratingLabel, ratingModeOf } from "./lib";

interface Props {
  title: Title;
  me: string;
  isAdmin: boolean;
  profiles: Map<string, UserProfile>;
  onTitleChanged: (title: Title) => void;
  onError: (message: string) => void;
}

const keyOf = (episode: Episode) => `${episode.season}:${episode.number}`;

// Uma nota nova chegou. Episódio de número 0 é a temporada inteira: atualiza o resumo dela e a média na lista de temporadas;
// os outros trocam o episódio na lista.
function withEpisode(current: EpisodeListResponse | null, updated: Episode): EpisodeListResponse | null {
  if (!current) return current;

  if (updated.number === 0) {
    const average = averageOf(updated.ratings);
    const seasons = current.seasons.map((item) => (item.number === updated.season ? { ...item, rated: updated.ratings.length, avg: average ?? 0 } : item));
    return { ...current, seasons, seasonSummary: current.season === updated.season ? updated : current.seasonSummary };
  }

  if (current.season !== updated.season) return current;
  return { ...current, episodes: current.episodes.map((episode) => (episode.number === updated.number ? updated : episode)) };
}

// Episódios de uma série do TMDB: a lista por temporada, a nota do IMDb (ou a do TMDB, quando o IMDb
// não tem) e a nota de cada membro por episódio.
export function EpisodesPanel({ title, me, isAdmin, profiles, onTitleChanged, onError }: Props) {
  const { t, lang } = useI18n();
  const id = useId();

  const [open, setOpen] = useState(false);
  const [season, setSeason] = useState(0);
  const [data, setData] = useState<EpisodeListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [openEpisode, setOpenEpisode] = useState<string | null>(null);
  // Anime tem uma lista só, sem temporadas: o episódio aparece como "E5" e, sem nome na fonte, como "Episódio 5".
  const isAnime = title.kind === TitleKind.ANIME;
  // Um jeito só de avaliar: quem deu nota geral não avalia temporada nem episódio; quem avalia por temporada não avalia episódio
  // (nem nota geral à mão); quem avalia por episódio não avalia temporada.
  const mode = ratingModeOf(title, me);

  const [loadingMore, setLoadingMore] = useState(false);

  const load = (wanted: number) => {
    setLoading(true);
    setFailed(false);
    titleServiceClient
      .listEpisodes({ titleId: title.id, season: wanted, afterNumber: 0 })
      .then((response) => {
        setData(response);
        setSeason(response.season);
        setOpenEpisode(null);
      })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  };

  // Temporada com muitas notas vem em páginas (o Root limita cada mensagem a 256 KiB): "Mostrar mais" pede a próxima.
  const loadMore = () => {
    if (!data || !data.hasMore || loadingMore) return;
    setLoadingMore(true);
    titleServiceClient
      .listEpisodes({ titleId: title.id, season: data.season, afterNumber: data.nextAfterNumber })
      .then((response) => {
        setData((current) => {
          if (!current || current.season !== response.season) return current;
          const known = new Set(current.episodes.map((episode) => episode.number));
          return { ...current, episodes: [...current.episodes, ...response.episodes.filter((episode) => !known.has(episode.number))], hasMore: response.hasMore, nextAfterNumber: response.nextAfterNumber };
        });
      })
      .catch((error) => onError(errorMessage(error, t)))
      .finally(() => setLoadingMore(false));
  };

  useEffect(() => {
    if (open && data === null && !loading) load(season);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Notas de outros membros chegam em tempo real.
  useEffect(() => {
    if (!open) return;

    const onEpisodeUpdated = (event: { titleId: number; episode?: Episode }) => {
      const updated = event.episode;
      if (event.titleId !== title.id || !updated) return;

      setData((current) => withEpisode(current, updated));
    };

    titleServiceClient.on(TitleServiceClientEvent.EpisodeUpdated, onEpisodeUpdated);
    return () => {
      titleServiceClient.off(TitleServiceClientEvent.EpisodeUpdated, onEpisodeUpdated);
    };
  }, [open, title.id]);

  const replaceEpisode = (updated: Episode) => setData((current) => withEpisode(current, updated));

  // Moderação: o admin apaga o texto do comentário de outra pessoa neste episódio; a nota fica.
  const removeComment = async (episode: Episode, userId: string) => {
    try {
      const response = await titleServiceClient.removeComment({ titleId: title.id, userId, season: episode.season, number: episode.number });
      if (response.episode) replaceEpisode(response.episode);
      if (response.title) onTitleChanged(response.title);
    } catch (error) {
      onError(errorMessage(error, t));
    }
  };

  // Reagir à nota de outra pessoa neste episódio (clicar de novo no mesmo emoji tira a reação).
  const react = async (episode: Episode, ratingUserId: string, emoji: string) => {
    try {
      const response = await titleServiceClient.react({ titleId: title.id, season: episode.season, number: episode.number, ratingUserId, emoji });
      if (response.episode) replaceEpisode(response.episode);
      if (response.title) onTitleChanged(response.title);
    } catch (error) {
      onError(errorMessage(error, t));
    }
  };

  const statusMessage =
    data === null
      ? null
      : data.status === SearchStatus.NOT_AVAILABLE
        ? t.episodes.notAvailable
        : data.status === SearchStatus.NOT_CONFIGURED
          ? t.episodes.notConfigured
          : data.status === SearchStatus.INVALID_KEY
            ? t.episodes.invalidKey
            : data.status === SearchStatus.RATE_LIMITED
              ? t.episodes.rateLimited
              : data.status === SearchStatus.UNAVAILABLE
                ? t.episodes.unavailable
                : null;

  // Uma linha da lista: um episódio ou, com número 0, a temporada inteira (a nota geral da temporada).
  const renderRow = (episode: Episode) => {
    const isSeason = episode.number === 0;
    const key = keyOf(episode);
    const expanded = openEpisode === key;
    const avg = averageOf(episode.ratings);
    const mine = episode.ratings.find((rating) => rating.userId === me);
    const outside = isSeason ? null : episodeOutsideRating(episode);
    const aired = isSeason ? "" : formatAirDate(episode.airDate, t.locale);
    const bodyId = `${id}-${key.replace(":", "-")}`;
    // O que está impedindo a nota nova nesta linha (o texto explica o que remover antes).
    const blockedMessage = isSeason
      ? mode === "general"
        ? t.ratingMode.generalBlocksSeason
        : mode === "episodes"
          ? t.ratingMode.episodesBlockSeason
          : null
      : mode === "general"
        ? t.ratingMode.generalBlocksEpisode
        : mode === "seasons"
          ? t.ratingMode.seasonsBlockEpisode
          : null;

    return (
      <li key={key} className={isSeason ? "episode season-row" : "episode"}>
        <button type="button" className="episode-head" aria-expanded={expanded} aria-controls={bodyId} onClick={() => setOpenEpisode(expanded ? null : key)}>
          <span className="episode-code">
            {isSeason ? t.episodes.seasonCode(episode.season) : isAnime ? t.episodes.animeCode(episode.number) : t.episodes.code(episode.season, episode.number)}
          </span>

          <span className="episode-main">
            <span className="episode-name">{isSeason ? t.episodes.seasonRating(episode.season) : episodeName(episode, lang) || t.episodes.animeName(episode.number)}</span>
            {aired && <span className="episode-meta">{aired}</span>}
          </span>

          <span className="episode-outside">
            {outside &&
              (outside.source === "imdb" ? (
                <span className="outside">
                  {t.imdbLabel} {formatScore(outside.value, t.locale)}
                </span>
              ) : (
                <span className="outside outside-alt" title={t.episodes.tmdbTitle(formatScore(outside.value, t.locale), episode.tmdbVotes)}>
                  {t.episodes.tmdbLabel} {formatScore(outside.value, t.locale)}
                </span>
              ))}
          </span>

          <span className="episode-side">
            <span className="episode-avg">{avg === null ? t.noRatings : `${formatScore(avg, t.locale)}, ${t.ratingCount(episode.ratings.length)}`}</span>
            {(mine || !blockedMessage) && <span className={mine ? "mine" : "mine mine-empty"}>{mine ? t.yourRatingValue(ratingLabel(mine, t)) : t.rate}</span>}
          </span>
        </button>

        {expanded && (
          <div className="episode-body" id={bodyId}>
            {isSeason && <p className="muted season-hint">{t.episodes.seasonHint}</p>}

            {episode.ratings.length > 0 && (
              <VoteList
                ratings={episode.ratings}
                me={me}
                profiles={profiles}
                onRemoveComment={isAdmin ? (userId) => removeComment(episode, userId) : undefined}
                onReact={(ratingUserId, emoji) => react(episode, ratingUserId, emoji)}
              />
            )}

            {blockedMessage && !mine ? (
              <p className="muted rating-blocked" role="note">
                {blockedMessage}
              </p>
            ) : (
              <>
                {blockedMessage && <p className="muted rating-blocked" role="note">{blockedMessage}</p>}
                <RatingForm
                  key={mine ? `${mine.score}-${mine.tier}-${mine.comment}-${mine.spoiler}` : "new"}
                  mine={mine}
                  onError={onError}
                  save={async (input) => {
                    const response = await titleServiceClient.rateEpisode({
                      titleId: title.id,
                      season: episode.season,
                      number: episode.number,
                      ...input,
                    });
                    if (response.episode) replaceEpisode(response.episode);
                    if (response.title) onTitleChanged(response.title);
                  }}
                  clear={async () => {
                    const response = await titleServiceClient.clearEpisodeRating({
                      titleId: title.id,
                      season: episode.season,
                      number: episode.number,
                    });
                    if (response.episode) replaceEpisode(response.episode);
                    if (response.title) onTitleChanged(response.title);
                  }}
                />
              </>
            )}
          </div>
        )}
      </li>
    );
  };

  if (!open) {
    return (
      <div className="episodes-closed">
        <button type="button" className="button-outline" aria-expanded={false} onClick={() => setOpen(true)}>
          {isAnime ? t.episodes.open : t.episodes.openSeries}
        </button>
      </div>
    );
  }

  return (
    <section className="episodes" aria-labelledby={`${id}-title`}>
      <div className="episodes-head">
        <h3 id={`${id}-title`} className="episodes-title">
          {t.episodes.list}
        </h3>
        <button type="button" className="button-quiet" aria-expanded onClick={() => setOpen(false)}>
          {t.episodes.close}
        </button>
      </div>

      {title.episodesRated > 0 && <p className="muted">{t.episodes.average(formatScore(title.episodesAvg, t.locale), title.episodesRated)}</p>}

      {/* Quem avalia por episódio já vê o aviso no começo do título; os outros dois jeitos explicam aqui o que fica desativado. */}
      {(mode === "general" || (mode === "seasons" && !isAnime)) && (
        <p className="muted rating-mode-hint" role="note">
          {mode === "general" ? (isAnime ? t.ratingMode.hintGeneralAnime : t.ratingMode.hintGeneral) : t.ratingMode.hintSeasons}
        </p>
      )}

      {data && data.seasons.length > (isAnime ? 1 : 0) && (
        <div className="field season-field">
          <label htmlFor={`${id}-season`}>{isAnime ? t.episodes.rangeLabel : t.episodes.seasonLabel}</label>
          <select id={`${id}-season`} className="input" value={season} disabled={loading} onChange={(event) => load(Number(event.target.value))}>
            {data.seasons.map((item, index) => {
              // Anime: cada "temporada" é uma faixa de episódios; o início é a soma das faixas anteriores.
              const from = data.seasons.slice(0, index).reduce((sum, previous) => sum + previous.episodeCount, 0) + 1;
              return (
                <option key={item.number} value={item.number}>
                  {isAnime
                    ? t.episodes.animeRange(from, from + item.episodeCount - 1)
                    : t.episodes.seasonOption(item.number, item.episodeCount) + (item.rated > 0 ? ` · ${t.episodes.seasonOptionRated(formatScore(item.avg, t.locale))}` : "")}
                </option>
              );
            })}
          </select>
        </div>
      )}

      {loading && (
        <ul className="episode-list" aria-hidden="true">
          {[0, 1, 2].map((item) => (
            <li key={item} className="episode episode-skeleton">
              <span className="skeleton skeleton-name" />
            </li>
          ))}
        </ul>
      )}

      {!loading && failed && (
        <div className="empty empty-compact">
          <p>{t.episodes.unavailable}</p>
          <button type="button" className="button-outline" onClick={() => load(season)}>
            {t.tryAgain}
          </button>
        </div>
      )}

      {!loading && !failed && statusMessage && (
        <div className="empty empty-compact">
          <p>{statusMessage}</p>
          {(data?.status === SearchStatus.UNAVAILABLE || data?.status === SearchStatus.RATE_LIMITED) && (
            <button type="button" className="button-outline" onClick={() => load(season)}>
              {t.tryAgain}
            </button>
          )}
        </div>
      )}

      {!loading && !failed && data && !statusMessage && data.episodes.length === 0 && <p className="muted">{t.episodes.empty}</p>}

      {!loading && !failed && data && !statusMessage && !isAnime && data.seasonSummary && (
        <ul className="episode-list season-rating-list" aria-label={t.episodes.seasonRating(data.season)}>
          {renderRow(data.seasonSummary)}
        </ul>
      )}

      {!loading && !failed && data && !statusMessage && data.episodes.length > 0 && <ul className="episode-list">{data.episodes.map((episode) => renderRow(episode))}</ul>}

      {!loading && !failed && data && data.hasMore && (
        <div className="show-more">
          <button type="button" className="button-outline" disabled={loadingMore} onClick={loadMore}>
            {t.episodes.showMore}
          </button>
        </div>
      )}
    </section>
  );
}
