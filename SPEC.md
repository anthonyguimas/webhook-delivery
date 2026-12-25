# Webhook Delivery Service: especificação

## Objetivo

Serviço que recebe eventos por uma API e os entrega, por HTTP, nas URLs cadastradas pelos clientes. Se o destino falhar, tenta de novo sem perder o evento e sem travar as outras entregas.

É um projeto de portfólio. O código precisa ser simples de ler, testado e fácil de explicar em entrevista.

## Como trabalhar neste projeto

- Faça uma etapa por vez. No fim de cada uma, rode os testes, resuma o que mudou e espere minha aprovação.
- Antes de cada etapa, mostre um plano curto e explique as decisões importantes. Quero entender o código, não só recebê-lo.
- Se algo aqui estiver ambíguo ou parecer errado, pergunte antes de implementar.
- Não adicione bibliotecas nem recursos fora da etapa atual sem me perguntar.
- Código, commits e README em inglês. Conversa comigo em português.
- Commits pequenos, um por mudança lógica.
- Consulte a documentação atual das bibliotecas antes de usá-las, em vez de confiar na memória.

## Stack

- Node.js LTS e TypeScript em modo `strict`
- NestJS
- BullMQ e Redis
- PostgreSQL (escolha do ORM na etapa 1: compare as opções e me deixe decidir)
- Docker Compose
- Jest e GitHub Actions

## Arquitetura

Dois processos no mesmo repositório, compartilhando os módulos:

- **API:** recebe os eventos e gerencia os destinos.
- **Worker:** publica as entregas pendentes na fila e faz os envios.

Fluxo:

1. `POST /events` grava, na mesma transação, o evento e uma entrega `pending` por destino ativo inscrito naquele tipo. Responde `202` sem falar com o Redis.
2. O publicador, no worker, busca as entregas `pending` que já venceram e as coloca na fila.
3. O consumidor envia a requisição e grava a tentativa.
4. Em caso de falha, agenda a próxima tentativa ou marca a entrega como `failed`.

O PostgreSQL é a fonte da verdade, e o Redis só transporta o trabalho. Se o Redis cair ou perder os dados, as entregas continuam no banco e voltam para a fila. Esse é o padrão transactional outbox, com a tabela `deliveries` no papel de outbox.

## Modelo de dados

**endpoints**: `id`, `url`, `event_types` (lista), `secret` (criptografado), `is_active`, `created_at`

**events**: `id`, `type`, `payload` (JSON), `idempotency_key` (única), `created_at`

**deliveries**: `id`, `event_id`, `endpoint_id`, `status`, `attempt_count`, `next_attempt_at`, `locked_until`, `created_at`, `updated_at`
- Única por `event_id` + `endpoint_id`
- Índice para buscar as pendentes por `status` e `next_attempt_at`

**delivery_attempts**: `id`, `delivery_id`, `attempt_number`, `status_code`, `error`, `duration_ms`, `created_at`

Status da entrega: `pending` → `processing` → `succeeded`, `pending` (nova tentativa) ou `failed`.

## API

| Método | Rota | Função |
| --- | --- | --- |
| `POST` | `/endpoints` | Cadastra um destino e devolve o `secret` uma única vez |
| `GET` | `/endpoints` | Lista os destinos, sem o `secret` |
| `PATCH` | `/endpoints/:id` | Altera URL, tipos de evento ou ativação |
| `POST` | `/events` | Recebe um evento e responde `202` |
| `GET` | `/events/:id` | Mostra o evento e a situação das entregas |
| `GET` | `/deliveries?status=failed` | Lista as entregas, com paginação |
| `POST` | `/deliveries/:id/retry` | Reenvia uma entrega que falhou |
| `GET` | `/health` | Verifica a API, o PostgreSQL e o Redis |

`POST /events` aceita o cabeçalho `Idempotency-Key`:
- mesma chave e mesmo conteúdo: devolve o evento original, sem criar outro
- mesma chave e conteúdo diferente: responde `409`

## Regras de entrega

- **Sucesso:** qualquer resposta `2xx`.
- **Tentar de novo:** erro de rede, timeout, `408`, `429` e `5xx`.
- **Falha definitiva:** as outras respostas, incluindo redirecionamentos, que não são seguidos.
- **Timeout:** 10 segundos por tentativa.
- **Tentativas:** até 6 no total, com espera de cerca de 10 s, 30 s, 2 min, 10 min e 1 h, mais uma variação aleatória (jitter). Valores configuráveis.
- **Agendamento:** a espera fica em `next_attempt_at`, no banco. Não use também as retentativas automáticas do BullMQ, para não haver dois controles.
- **Worker interrompido:** uma entrega parada em `processing` com `locked_until` vencido volta para `pending`.
- **Corpo:** JSON com `id` e `type` do evento, `created_at` em ISO 8601 e `data` com o payload original.
- **Garantia:** pelo menos uma vez. O destino pode receber repetido, por isso o cabeçalho `Webhook-Id` tem o mesmo valor em todas as tentativas.

## Segurança

- **Autenticação:** API key em todas as rotas, menos `/health`. Guarde só o hash da chave.
- **Assinatura:** HMAC-SHA256 de `id.timestamp.corpo`, enviada em `Webhook-Signature`, junto com `Webhook-Id` e `Webhook-Timestamp`. Assine exatamente os bytes enviados.
- **SSRF:** aceite só `http` e `https` e bloqueie IPs privados, de loopback, link-local e de metadados de nuvem, em IPv4 e IPv6. Valide o IP resolvido no momento da conexão, não só no cadastro, porque o DNS pode mudar.
- **Desenvolvimento local:** uma variável de ambiente, desligada por padrão, libera destinos locais para testes.
- **Logs:** nunca registre `secret`, API key ou o payload completo.

## Etapas

### 1. Base
- Projeto NestJS com API e worker, Docker Compose, migrations e configuração validada na inicialização
- Rotas de cadastro e listagem de destinos, `POST /events` e `GET /events/:id`
- Publicador, fila e um envio simples, sem novas tentativas
- **Pronto quando:** `docker compose up` sobe tudo e um evento chega a um servidor de teste local

### 2. Confiabilidade
- Novas tentativas, timeout, idempotência, recuperação de entregas travadas, listagem e reenvio de falhas
- **Pronto quando:** um destino que falha duas vezes recebe o evento na terceira, e desligar o Redis durante o uso não perde eventos

### 3. Segurança
- API key, assinatura HMAC e proteção contra SSRF
- **Pronto quando:** há testes para chave inválida, assinatura correta e cada faixa de IP bloqueada

### 4. Qualidade
- Testes de integração com PostgreSQL e Redis reais
- GitHub Actions com lint, checagem de tipos e testes
- README em inglês, com diagrama, como rodar, decisões e limitações
- **Pronto quando:** o CI passa e alguém consegue rodar o projeto só com o README

### 5. Extras (só depois das etapas 1 a 4)
- Limite de envios por destino, para um cliente lento não atrasar os outros
- Métricas de fila, latência e falhas
- Teste de carga, com os números reais e a máquina usada no README

## Testes que não podem faltar

- Dois publicadores rodando ao mesmo tempo não enviam a mesma entrega duas vezes
- Duas requisições simultâneas com a mesma `Idempotency-Key` criam um evento só
- O worker cai no meio de um envio e a entrega é retomada
- `404` não gera nova tentativa, e `503` gera
- Um destino fora do ar não impede a entrega para os outros

## Fora do escopo

Interface web, cadastro de usuários, vários clientes com dados separados, Kubernetes e garantia de ordem entre eventos.
