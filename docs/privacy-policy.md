# Couch Critics: Privacy Policy

Last updated: November 26, 2026

Couch Critics is a free, independent Root App that lets the members of a community rate movies, series, games, books, anime and songs, and plan movie or game nights together. Português logo abaixo.

## What the app stores

Couch Critics stores, in the database of the community where it is installed (hosted by the Root platform):

- the scores and comments that members write, and the emoji reactions they give to other people's ratings;
- when an app admin imports ratings in a member's name (for example from a spreadsheet the member kept before), the rating is saved as that member's, together with the Root user ID of the admin who imported it. It is shown as "imported by" that admin, and the member can edit or delete it like any other rating;
- who added each title, and the "want to watch / watching / watched" status each member sets;
- the nights that members plan: name, date and time, the title options, each member's vote and each member's attendance answer (going, maybe or not going);
- a copy of the cover images of the titles, downloaded from the services below (it holds no personal data);
- the data-source keys that the community's admins paste in the app's Settings (TMDB, OMDb and IGDB/Twitch). Once saved, the keys are never shown again;
- only if an admin turns on the optional backup: the name of the GitHub repository and the GitHub access token that the admin pastes in the app's Settings. The token is never shown again.

Scores, comments, reactions, watch status, votes and attendance answers are visible to every member of that community. Votes in a night are public: everyone can see who voted for what.

## Who can see it

Only the community where the app is installed, and the Root platform that hosts it. The developer of the app does not receive, collect or have access to a community's data. If a community admin turns on the optional backup, a copy of the data is also stored in the GitHub repository that admin chose (see below).

## Third-party services

To search for titles, the app's server sends the search text and title IDs to TMDB, OMDb and IGDB (through Twitch). These services have their own privacy policies. If the admins turn on the optional categories, the server also sends the search text and title IDs to Open Library (books), AniList (anime, including the episode list) and MusicBrainz (songs). Covers are downloaded by the app's server from the image servers of these services and kept in the community's database, so members' devices get them from the app and do not contact the image servers. If the server cannot get a cover, a member's device may try the image server directly, which can then see that device's IP address.

When someone imports a spreadsheet of ratings, the file is read on that person's own device; only the ratings they confirm are sent to the app. A member can only import their own ratings; app admins can also import other members' ratings. So that an admin can choose whose ratings they are importing, the app asks Root for the community's member list (user IDs and nicknames) when an admin opens the import screen, and checks it again when saving. The list is not stored.

This product uses the TMDB API but is not endorsed or certified by TMDB.

## Optional backup to GitHub

The backup is off by default. If a community admin turns it on in the Settings, then once a day the app's server sends a copy of the community's data to a **private** GitHub repository that the admin owns, using a GitHub token the admin created. The copy has the titles, scores, comments, reactions, watch statuses, nights, votes and answers, together with the members' Root user IDs. It does not include the data-source keys, the GitHub token, the list of admins or the covers. The app refuses to back up to a public repository.

The copy goes straight from the app's server to GitHub: the developer of the app does not receive it. GitHub (a service of GitHub, Inc., in the United States) has its own privacy policy, and the admin is responsible for who has access to the repository. GitHub keeps earlier versions of the file in the repository's history, so something deleted in the app stays in older versions of the backup until the admin deletes the repository or rewrites its history. An admin can turn the backup off at any time in the Settings, which deletes the saved repository address and token from the app. An admin can also restore the backup, but only into an app that has no data.

## Notifications

When a night is decided, ends in a tie, or is about to start (about one hour before), the app uses Root's notification feature to notify the members who answered "going" or "maybe" (and the person who created the night, when a tie needs their decision). When a night opens or closes, the app also uses Root's community activity indicator. The app does not read or post messages in channels, and it does not need any Root permission for this.

## What the app does not do

No advertising, no analytics and no tracking. It does not sell or share data, and it does not create profiles of people.

## Deleting data

A title and its scores are deleted when the person who added it, or an app admin, removes it. A member can remove their own scores and comments at any time. To ask for a correction or deletion that the app does not allow, message MalphasW on Root. When a community uninstalls the app, the app stops having access to that community's data. The data is stored by Root, and what happens to it after that is governed by Root's own terms and policies. Copies in a backup repository chosen by an admin (see Optional backup to GitHub) are not deleted automatically: ask the community admin.

## Changes

If this policy changes, the date above changes with it.

## Contact

Root user: MalphasW (send a message on Root).

---

# Couch Critics: Política de Privacidade

Última atualização: 26 de novembro de 2026

O Couch Critics é um app gratuito e independente do Root em que os membros de uma comunidade dão nota a filmes, séries, jogos, livros, animes e músicas e combinam juntos noites de filme ou jogo.

## O que o app guarda

O Couch Critics guarda, no banco de dados da comunidade onde está instalado (hospedado pela plataforma Root):

- as notas e os comentários que os membros escrevem, e as reações com emoji que dão às notas dos outros;
- quando um admin do app importa notas em nome de um membro (por exemplo, de uma planilha que ele já tinha), a nota é salva como sendo desse membro, junto com o ID no Root do admin que importou. Ela aparece como "importada por" esse admin, e o membro pode editar ou apagar como qualquer outra nota;
- quem adicionou cada título e o estado "quero ver / vendo / já vi" que cada membro marca;
- as noites que os membros combinam: nome, data e hora, as opções de título, o voto de cada membro e a resposta de presença de cada membro (vou, talvez ou não vou);
- uma cópia das capas dos títulos, baixadas dos serviços abaixo (não contém dados pessoais);
- as chaves das fontes de dados que os admins da comunidade colam nas Configurações do app (TMDB, OMDb e IGDB/Twitch). Depois de salvas, as chaves nunca voltam a aparecer na tela;
- somente se um admin ligar o backup opcional: o nome do repositório do GitHub e o token de acesso do GitHub que o admin cola nas Configurações do app. O token nunca volta a aparecer na tela.

As notas, os comentários, as reações, o estado dos títulos, os votos e as respostas de presença são visíveis para todos os membros dessa comunidade. Os votos de uma noite são abertos: todo mundo vê quem votou em quê.

## Quem pode ver

Somente a comunidade onde o app está instalado e a plataforma Root, que o hospeda. O desenvolvedor do app não recebe, não coleta e não tem acesso aos dados de uma comunidade. Se um admin da comunidade ligar o backup opcional, uma cópia dos dados também fica guardada no repositório do GitHub que esse admin escolheu (veja abaixo).

## Serviços de terceiros

Para buscar títulos, o servidor do app envia o texto da busca e os IDs dos títulos ao TMDB, ao OMDb e ao IGDB (pela Twitch). Esses serviços têm as próprias políticas de privacidade. Se os admins ligarem as categorias opcionais, o servidor também envia o texto da busca e os IDs dos títulos à Open Library (livros), à AniList (animes, inclusive a lista de episódios) e à MusicBrainz (músicas). As capas são baixadas pelo servidor do app, nos servidores de imagens desses serviços, e guardadas no banco de dados da comunidade; assim, os aparelhos dos membros recebem as capas pelo app e não acessam os servidores de imagens. Se o servidor não conseguir uma capa, o aparelho do membro pode tentar o servidor de imagens diretamente, que então pode ver o endereço IP desse aparelho.

Quando alguém importa uma planilha de notas, o arquivo é lido no próprio aparelho dessa pessoa; só as notas que ela confirmar são enviadas ao app. Um membro só importa as próprias notas; os admins do app também podem importar as notas de outros membros. Para o admin escolher de quem são as notas, o app pede ao Root a lista de membros da comunidade (IDs e apelidos) quando um admin abre a tela de importação, e confere de novo na hora de gravar. A lista não é guardada.

Este produto usa a API do TMDB, mas não é apoiado nem certificado pelo TMDB.

## Backup opcional no GitHub

O backup vem desligado. Se um admin da comunidade ligar nas Configurações, uma vez por dia o servidor do app envia uma cópia dos dados da comunidade para um repositório **privado** do GitHub que é do admin, usando um token do GitHub que o admin criou. A cópia tem os títulos, notas, comentários, reações, estados dos títulos, noites, votos e respostas, junto com o ID dos membros no Root. Ela não inclui as chaves das fontes de dados, o token do GitHub, a lista de admins nem as capas. O app se recusa a fazer backup num repositório público.

A cópia vai direto do servidor do app para o GitHub: o desenvolvedor do app não a recebe. O GitHub (serviço da GitHub, Inc., nos Estados Unidos) tem a própria política de privacidade, e o admin é responsável por quem tem acesso ao repositório. O GitHub guarda as versões anteriores do arquivo no histórico do repositório, então algo apagado no app continua nas versões antigas do backup até o admin apagar o repositório ou reescrever o histórico. O admin pode desligar o backup quando quiser nas Configurações, o que apaga do app o endereço do repositório e o token salvos. O admin também pode restaurar o backup, mas só num app que não tem dados.

## Notificações

Quando uma noite é decidida, termina em empate ou está perto de começar (cerca de uma hora antes), o app usa as notificações do Root para avisar os membros que responderam "vou" ou "talvez" (e quem criou a noite, quando um empate precisa da decisão dessa pessoa). Quando uma noite abre ou fecha, o app também usa o indicador de atividade da comunidade do Root. O app não lê nem publica mensagens em canais e não precisa de nenhuma permissão do Root para isso.

## O que o app não faz

Não há anúncios, análise de uso nem rastreamento. O app não vende nem compartilha dados e não cria perfis de pessoas.

## Exclusão de dados

Um título e as suas notas são apagados quando quem o adicionou, ou um admin do app, o remove. Cada membro pode remover as próprias notas e comentários quando quiser. Para pedir uma correção ou exclusão que o app não permite, mande uma mensagem para MalphasW no Root. Quando uma comunidade desinstala o app, o app deixa de ter acesso aos dados dela. Os dados ficam guardados no Root, e o que acontece com eles depois disso segue os termos e as políticas do próprio Root. As cópias num repositório de backup escolhido por um admin (veja Backup opcional no GitHub) não são apagadas automaticamente: fale com o admin da comunidade.

## Mudanças

Se esta política mudar, a data acima muda junto.

## Contato

Usuário no Root: MalphasW (envie uma mensagem no Root).
