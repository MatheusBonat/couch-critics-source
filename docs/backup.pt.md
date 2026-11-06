# Couch Critics: backup no GitHub

O Couch Critics pode guardar uma cópia de tudo o que a sua comunidade avaliou num **repositório privado do GitHub que é seu**, uma vez por dia, sozinho. Se o app for reinstalado ou perder os dados, você traz tudo de volta com um clique. Este guia é para os admins da comunidade.

O backup vem **desligado**. Nada sai da sua comunidade até um admin configurar.

---

## O que é guardado e o que não é

| Guardado | Não guardado |
|---|---|
| Títulos, notas, comentários, reações | As chaves de API (TMDB, OMDb, IGDB) |
| Temporadas, episódios e notas de episódio | O próprio token do GitHub |
| "Quero ver / vendo / já vi" | Quem são os admins do app |
| Party Nights, votos e respostas | As capas (são baixadas de novo) |
| Quais categorias opcionais estão ligadas | |

A cópia é um arquivo de texto (`backups/<id da comunidade>.json`) com um registro por linha. Ele tem as notas e os comentários dos membros junto com o ID deles no Root, então **o repositório precisa ser privado**. O Couch Critics confere isso toda vez e se recusa a salvar num repositório público.

---

## Como configurar (uns 5 minutos)

1. No github.com, crie um **repositório novo** e escolha **Private**. Pode ficar vazio: não precisa de README. Qualquer nome serve, por exemplo `neo-suun-backup`.
2. Abra <https://github.com/settings/personal-access-tokens/new> (Settings, Developer settings, Fine-grained tokens, Generate new token).
3. Dê um nome ao token e escolha o prazo. O GitHub permite até 1 ano: **anote um lembrete para trocar o token antes de vencer**.
4. Em **Repository access**, escolha **Only select repositories** e marque **só o repositório do backup**.
5. Em **Repository permissions**, deixe **Contents** como **Read and write**. O resto fica como está.
6. Clique em **Generate token** e copie o texto (começa com `github_pat_`).
7. No Couch Critics, abra **Configurações**, ache **Backup no GitHub**, digite o repositório como `dono/nome` (colar o endereço do GitHub também funciona), cole o token e clique em **Salvar e fazer backup agora**.

Não poste o token em chat nem em print. Depois de salvo, ele nunca volta a aparecer.

O app confere o repositório e faz o primeiro backup na hora. Quando dá certo, o estado mostra **Ligado** e a hora do último backup. Depois disso o app faz um backup por dia. O arquivo no GitHub só é atualizado quando algo mudou, então os dias parados não acrescentam nada.

---

## Se algo der errado

A tela de Configurações mostra o que aconteceu e o que fazer:

| Mensagem | O que significa |
|---|---|
| O GitHub não aceitou o token | O token está errado, vencido ou foi revogado. Crie um novo (passos 2 a 6) e cole. |
| O GitHub não achou o repositório, ou o token não pode gravar nele | Confira o nome e se o token foi criado para **este** repositório com **Contents: Read and write**. |
| Este repositório é público | Deixe-o privado: no GitHub abra o repositório, Settings, Danger Zone, Change visibility. |
| O repositório foi renomeado ou movido | Digite o nome novo no campo do repositório. |
| Os dados do app estão bem menores que a cópia do GitHub | O app manteve a cópia boa e **não** a substituiu (isso protege você se os dados se perderam). Se você perdeu dados: apague os poucos títulos que entraram depois da perda, para o app ficar vazio, e use **Restaurar**. Se os dados estão menores de propósito, toque em **Substituir o backup mesmo assim** e confirme. |
| O GitHub está limitando as consultas / não foi possível falar com o GitHub | Nada a fazer: o app tenta de novo mais tarde (cerca de 1 hora depois de uma falha). |

Se nenhum backup der certo por um dia e meio, o estado muda para **Precisa de atenção**. Você pode sempre tocar em **Fazer backup agora**.

---

## Restaurar

Se o app perdeu os dados (por exemplo, foi removido e instalado de novo), configure o backup de novo com o mesmo repositório e um token, e use **Restaurar do backup** na mesma seção. O botão só aparece enquanto o app está **vazio**: restaurar por cima de dados existentes poderia ligar notas ao título errado, então não é permitido. A restauração traz de volta tudo o que está no arquivo, para todos os membros, e não dá para desfazer.

Se um membro adicionar um título antes de você restaurar, o app deixa de estar vazio. Nesse caso o backup **não** sobrescreve a cópia boa (ele percebe que os dados estão bem menores e mantém a cópia), então apague esses poucos títulos primeiro e depois restaure.

A restauração lê o arquivo **desta comunidade** (`backups/<id da comunidade>.json`). O backup de outra comunidade não é usado.

---

## Desligar

Toque em **Desligar o backup**. O endereço do repositório e o token são apagados do app. Os arquivos que já estão no GitHub continuam lá.

---

## Notas de privacidade

- **O Git guarda o histórico.** Todo dia em que o arquivo muda, o GitHub guarda também a versão antiga. Se um membro pedir para apagar algo, apagar no app não remove das versões anteriores no GitHub. Para apagar de verdade, apague o repositório (ou reescreva o histórico) e comece outro.
- **O token só alcança aquele repositório**, com a única permissão de que precisa. Se desconfiar que vazou, apague-o no GitHub (Settings, Developer settings) e crie outro.
- Quem você adicionar como colaborador do repositório consegue ler o backup. Mantenha o repositório só para você.
- O Couch Critics envia o arquivo direto do servidor do app para o GitHub. O desenvolvedor do app nunca o recebe.
