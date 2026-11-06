import { createHash } from "crypto";
import { BytesResponse, readBounded } from "./providers/http";

// Cliente mínimo da API do GitHub, só para o backup. O destino é sempre https://api.github.com: o dono e o nome do repositório
// são conferidos antes e nada que o usuário digite vira esquema, host ou porta. Redirecionamento nunca é seguido (um
// repositório movido pede para trocar o endereço salvo), toda chamada tem prazo e teto de bytes, e o token só vai no cabeçalho
// Authorization: nunca em endereço, mensagem de erro ou log.

export type GithubProblem = "invalid_token" | "no_access" | "repo_public" | "moved" | "rate_limited" | "unavailable" | "too_large" | "verify_failed" | "conflict";

export class GithubError extends Error {
  constructor(
    public readonly problem: GithubProblem,
    message: string,
  ) {
    super(message);
    this.name = "GithubError";
  }
}

export const githubTuning = {
  userAgent: "CouchCritics-Backup",
  // Prazos de cada chamada: a leitura é rápida, o envio e a leitura do arquivo inteiro podem levar mais.
  readTimeoutMs: 20_000,
  transferTimeoutMs: 90_000,
  // Respostas de metadados (JSON) nunca passam disto.
  maxJsonBytes: 2_000_000,
};

const host = "https://api.github.com";
const ownerPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const namePattern = /^[A-Za-z0-9._-]{1,100}$/;
const tokenPattern = /^[A-Za-z0-9_]{20,255}$/;

// "dono/nome", com ou sem o endereço do GitHub na frente. Vazio quando não parece um repositório do GitHub.
export function parseRepo(input: string): string {
  let text = input.trim();
  text = text.replace(/^https:\/\/(www\.)?github\.com\//i, "").replace(/\/+$/, "").replace(/\.git$/i, "");

  const parts = text.split("/");
  if (parts.length !== 2) return "";
  const [owner, name] = parts;
  if (!ownerPattern.test(owner) || !namePattern.test(name) || name === "." || name === "..") return "";
  return `${owner}/${name}`;
}

export function parseToken(input: string): string {
  const token = input.trim();
  return tokenPattern.test(token) ? token : "";
}

// O mesmo identificador que o Git dá ao conteúdo do arquivo: serve para saber se o arquivo no GitHub já é igual ao de agora
// sem baixá-lo, e para conferir que o GitHub guardou o que foi enviado.
export function blobSha(content: Buffer): string {
  return createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");
}

type GithubFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal; redirect: "manual" },
) => Promise<BytesResponse>;

let fetchImpl: GithubFetch = (url, init) => fetch(url, init) as unknown as Promise<BytesResponse>;

// Só para testes: troca o fetch real por um simulado.
export function setGithubFetchForTests(replacement: GithubFetch | null): void {
  fetchImpl = replacement ?? ((url, init) => fetch(url, init) as unknown as Promise<BytesResponse>);
}

function classify(response: BytesResponse, text: string): GithubProblem {
  const status = response.status;
  if ([301, 302, 303, 307, 308].includes(status)) return "moved";
  if (status === 401) return "invalid_token";
  if (status === 429) return "rate_limited";
  if (status === 403) {
    const limited = response.headers.get("x-ratelimit-remaining") === "0" || response.headers.get("retry-after") !== null || /rate limit|abuse/i.test(text);
    return limited ? "rate_limited" : "no_access";
  }
  if (status === 404) return "no_access";
  if (status === 409 || status === 422) return "conflict";
  if (status === 413) return "too_large";
  return "unavailable";
}

interface CallOptions {
  accept?: string;
  body?: string;
  timeoutMs: number;
  maxBytes: number;
}

// Faz a chamada e devolve o corpo. Qualquer status que não seja 200 ou 201 vira um GithubError já classificado.
async function call(method: "GET" | "PUT", path: string, token: string, options: CallOptions): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: options.accept ?? "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": githubTuning.userAgent,
    };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";

    let response: BytesResponse;
    try {
      response = await fetchImpl(`${host}${path}`, { method, headers, body: options.body, signal: controller.signal, redirect: "manual" });
    } catch {
      throw new GithubError("unavailable", "GitHub did not answer in time.");
    }

    let body: Buffer | null;
    try {
      body = await readBounded(response, options.maxBytes);
    } catch {
      throw new GithubError("unavailable", "GitHub did not finish answering.");
    }

    if (response.status === 200 || response.status === 201) {
      if (body === null) throw new GithubError("too_large", "The answer from GitHub is too large.");
      return body;
    }

    // O corpo de um erro só serve para separar "limite de uso" de "sem permissão" e nunca é repassado adiante.
    throw new GithubError(classify(response, body ? body.toString("utf8", 0, 2000) : ""), `GitHub answered with status ${response.status}.`);
  } finally {
    clearTimeout(timer);
  }
}

function json(buffer: Buffer): unknown {
  try {
    return JSON.parse(buffer.toString("utf8"));
  } catch {
    throw new GithubError("unavailable", "GitHub sent an answer that is not valid JSON.");
  }
}

function filePath(repo: string, file: string): string {
  return `/repos/${repo}/contents/${file.split("/").map(encodeURIComponent).join("/")}`;
}

// Confere que o repositório existe, que o token o enxerga e que ele é PRIVADO. Isso não prova que o token pode gravar (com token
// de escopo fino, a permissão mostrada é a da conta): quem prova é o primeiro envio.
export async function checkRepo(repo: string, token: string): Promise<void> {
  const data = json(await call("GET", `/repos/${repo}`, token, { timeoutMs: githubTuning.readTimeoutMs, maxBytes: githubTuning.maxJsonBytes })) as { private?: unknown; archived?: unknown; disabled?: unknown };
  if (data.private !== true) throw new GithubError("repo_public", "The repository is not private.");
  if (data.archived === true || data.disabled === true) throw new GithubError("no_access", "The repository is archived or disabled.");
}

// O arquivo de backup dentro da pasta (a listagem de pasta não tem limite de tamanho de arquivo). Pasta inexistente, ou
// repositório recém-criado e vazio, devolvem null.
export async function findFile(repo: string, token: string, folder: string, name: string): Promise<{ sha: string; size: number } | null> {
  let listing: Buffer;
  try {
    listing = await call("GET", filePath(repo, folder), token, { timeoutMs: githubTuning.readTimeoutMs, maxBytes: githubTuning.maxJsonBytes });
  } catch (error) {
    // O repositório já foi conferido: 404 aqui quer dizer que a pasta ainda não existe.
    if (error instanceof GithubError && error.problem === "no_access") return null;
    throw error;
  }

  const items = json(listing);
  if (!Array.isArray(items)) return null;
  const entry = items.find((item: { name?: unknown; type?: unknown }) => item && item.name === name && item.type === "file") as { sha?: unknown; size?: unknown } | undefined;
  if (!entry || typeof entry.sha !== "string") return null;
  return { sha: entry.sha, size: typeof entry.size === "number" ? entry.size : 0 };
}

// Grava (cria ou atualiza) o arquivo. Com `sha`, o GitHub só aceita se o arquivo ainda for aquele (outra gravação no meio dá
// "conflict"). Devolve o identificador do conteúdo que o GitHub guardou.
export async function putFile(repo: string, token: string, file: string, content: Buffer, message: string, sha: string | null): Promise<string> {
  const body: Record<string, string> = { message, content: content.toString("base64") };
  if (sha) body.sha = sha;

  const answer = json(await call("PUT", filePath(repo, file), token, { body: JSON.stringify(body), timeoutMs: githubTuning.transferTimeoutMs, maxBytes: githubTuning.maxJsonBytes })) as {
    content?: { sha?: unknown };
  };
  const saved = answer.content?.sha;
  return typeof saved === "string" ? saved : "";
}

// Baixa o arquivo inteiro (o formato "raw" da própria API: nada de endereço de download, que fica em outro host e leva um
// token temporário). null quando o arquivo não existe, e too_large quando passa do teto.
export async function readFile(repo: string, token: string, file: string, maxBytes: number): Promise<Buffer | null> {
  try {
    return await call("GET", filePath(repo, file), token, { accept: "application/vnd.github.raw+json", timeoutMs: githubTuning.transferTimeoutMs, maxBytes });
  } catch (error) {
    if (error instanceof GithubError && error.problem === "no_access") return null;
    throw error;
  }
}
