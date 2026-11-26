import { rootServer } from "@rootsdk/server-app";

// Os membros da comunidade, para o admin importar notas em nome deles. A lista não é guardada no banco: fica na memória por
// pouco tempo, porque uma importação confere o dono de cada nota (centenas de vezes em poucos minutos).
export const memberTuning = {
  cacheMs: 60 * 1000,
  // Prazo da resposta do Root: sem isto, uma chamada travada prenderia todas as importações seguintes.
  timeoutMs: 10 * 1000,
  // Quem não está na lista guardada pode ter acabado de entrar: a lista é pedida de novo, mas não a cada linha.
  refetchAfterMs: 10 * 1000,
  // Teto da lista que vai para a tela (o Root limita cada mensagem a 256 KiB).
  maxListed: 1000,
  maxNickname: 64,
};

// Só para testes: o relógio do servidor.
export const memberClock = { now: () => Date.now() };

export interface CommunityPerson {
  userId: string;
  nickname: string;
}

// O Root não respondeu com a lista: quem chama não pode gravar nada em nome de ninguém.
export class MembersUnavailableError extends Error {}

let cache: { at: number; people: Map<string, string> } | null = null;
let loading: Promise<Map<string, string>> | null = null;

export function resetMembersCache(): void {
  cache = null;
  loading = null;
}

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Root did not answer in time.")), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

async function askRoot(): Promise<Map<string, string>> {
  try {
    const list = await withDeadline(rootServer.community.communityMembers.listAll(), memberTuning.timeoutMs);
    if (!Array.isArray(list)) throw new Error("The member list is not a list.");
    const people = new Map<string, string>();
    for (const member of list) {
      const userId = String(member?.userId ?? "");
      if (userId !== "") people.set(userId, String(member.nickname ?? "").slice(0, memberTuning.maxNickname));
    }
    cache = { at: memberClock.now(), people };
    return people;
  } catch (error) {
    throw new MembersUnavailableError(error instanceof Error ? error.message : String(error));
  }
}

// Um pedido de cada vez ao Root. O "finally" fica fora de askRoot para rodar sempre depois de `loading` ser guardado.
function fetchMembers(): Promise<Map<string, string>> {
  if (!loading) {
    loading = askRoot().finally(() => {
      loading = null;
    });
  }
  return loading;
}

async function members(maxAgeMs: number): Promise<Map<string, string>> {
  if (cache && memberClock.now() - cache.at < maxAgeMs) return cache.people;
  return fetchMembers();
}

export async function listMembers(): Promise<CommunityPerson[]> {
  const people = await members(memberTuning.refetchAfterMs);
  return [...people.entries()]
    .map(([userId, nickname]) => ({ userId, nickname }))
    .sort((a, b) => a.nickname.localeCompare(b.nickname) || a.userId.localeCompare(b.userId))
    .slice(0, memberTuning.maxListed);
}

// A pessoa é membro da comunidade agora? Qualquer falha ao perguntar ao Root vira erro (nunca "sim").
export async function isMember(userId: string): Promise<boolean> {
  if (userId === "") return false;
  if ((await members(memberTuning.cacheMs)).has(userId)) return true;
  return (await members(memberTuning.refetchAfterMs)).has(userId);
}
