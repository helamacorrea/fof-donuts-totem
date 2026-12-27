# Totem Fof Donuts

Versão interna para um totem e uma Point virtual. Use Node.js 22.16 ou superior.

```powershell
git clone https://github.com/helamacorrea/fof-donuts-totem.git
cd fof-donuts-totem
npm install
npm start
```

Abra o endereço informado pelo servidor e acrescente `/admin` em outra aba para abrir o painel da loja. Sem um `.env`, o modo padrão é **Simulação local**, na porta 3000. Escolha um produto, informe o nome, envie uma cobrança e use os botões de simulação para aprovar, recusar ou expirar. Um pedido pago entra em **Em preparo** e pode ser marcado como **Entregue** diretamente.

No Windows, clique duas vezes em **Iniciar Totem.bat** para rodar `npm start` e abrir as abas do totem e do painel. Na primeira execução, ele cria o atalho **Totem Fof Donuts** com ícone na mesma pasta.

O totem tem abas para xis, hambúrgueres, donuts, batatas e bebidas. O preço dos donuts é aplicado automaticamente pela quantidade de sabores no carrinho, em grupos de até quatro. Em **Produtos**, a equipe pode pausar um produto. O totem atualiza o cardápio durante a navegação e o backend impede gerar cobranças para itens pausados.

## Testar com o Mercado Pago

1. Em [Suas integrações](https://www.mercadopago.com.br/developers/panel/app), confirme que a conta tem uma aplicação do produto **Mercado Pago Point**. Crie a aplicação se ela ainda não existir.
2. Abra **Credenciais de teste** dessa aplicação e copie o **Access Token de teste**. O aplicativo usa esse token no backend.
3. Copie `.env.example` para `.env`, selecione `PAYMENT_MODE=sandbox` e preencha `MP_ACCESS_TOKEN` localmente. Use `MP_TERMINAL_ID=NEWLAND_N950__SBX0000001` para o dispositivo virtual documentado. Reinicie o servidor após salvar.
4. Repita o fluxo no totem. Os botões de simulação disparam os eventos do sandbox. O backend consulta a Orders API a cada três segundos durante o pagamento e aumenta o intervalo após erros temporários. Essa validação por polling usa somente conexões de saída e pode ser executada sem túnel ou webhook.

Os modos `mock`, `sandbox` e `production` têm bancos SQLite separados na pasta `data/`. Se o servidor reiniciar, ele retoma as cobranças pendentes do modo ativo. Uma cobrança em conferência bloqueia uma nova tentativa até que o resultado seja verificado.

## Usar a Point física

Ative as credenciais de produção da aplicação Point em **Suas integrações**. Configure `MP_PRODUCTION_ACCESS_TOKEN` e `MP_PRODUCTION_TERMINAL_ID` no `.env` local, com a credencial da conta real e o ID do terminal associado à loja e ao caixa em modo PDV. Depois, selecione `PAYMENT_MODE=production` e reinicie. Nesse modo, a opção de simular resultados fica indisponível.

O modo de produção usa `data/production.sqlite`. Alterações locais do catálogo feitas nos modos de teste também ficam nos respectivos bancos. A consulta de status neste projeto continua por polling. Consulte a [lista de requisitos de produção do Mercado Pago](https://www.mercadopago.com.br/developers/pt/docs/mp-point/go-to-production), que inclui configurar webhooks.

Por padrão, o servidor escuta apenas em `127.0.0.1`. Para acessar o painel de outro dispositivo no mesmo Wi-Fi, configure `HOST=0.0.0.0` e uma `ADMIN_PASSWORD` exclusiva de pelo menos 12 caracteres no `.env`. Reinicie o servidor e abra `http://IP-DO-COMPUTADOR:3000/admin`, ajustando a porta à sua configuração. O acesso usa HTTP e é destinado a uma rede local confiável. A implantação ainda precisa configurar a Point física. A função `applyProviderOrder` concentra a atualização de pagamento para a futura integração de webhooks.

[Criar aplicação Point](https://www.mercadopago.com.br/developers/pt/docs/mp-point/create-application) · [Testar com terminal virtual](https://www.mercadopago.com.br/developers/pt/docs/mp-point/integration-test)

## Lançar pedidos pelo sistema de WhatsApp

A documentação interativa fica em `http://127.0.0.1:3000/api-docs` no computador do totem. Para experimentar o envio, use o modo `mock`.

O servidor de WhatsApp deve chamar `POST http://127.0.0.1:3000/api/integration/orders` no mesmo computador. Use a porta configurada no `.env` e envie `Content-Type: application/json` e `Authorization: Bearer <ORDER_API_KEY>`. Configure a mesma chave no ambiente privado dos dois servidores. Para gerar uma chave em outra instalação, execute `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` e salve em `ORDER_API_KEY` no `.env` do totem.

```json
{
  "requestId": "c6bff9ea-910b-4fdf-b79e-a3140931526a",
  "customer": "Maria",
  "dining": "takeaway",
  "method": "credit",
  "items": [{ "id": "x-salada", "quantity": 1 }]
}
```

Gere um UUID novo por pedido e reutilize o mesmo ID com o mesmo conteúdo ao repetir uma chamada após falha de conexão. O catálogo em `GET /api/catalog` fornece os IDs dos itens. O servidor calcula o total. Para produtos com grupos de opções, passe `selections` como uma lista de listas de nomes, na ordem dos grupos. O fluxo também aceita `without` para retirar ingredientes e `nutella: true` nos donuts compatíveis.

Informe `credit`, `debit` ou `pix` para colocar a cobrança na fila da Point. Use `cash` somente após receber em dinheiro, pois o pedido entra em preparo imediatamente. A resposta inclui o ID do pedido e o status inicial do pagamento. A confirmação chega pelo fluxo normal do painel.

## Atendente IA no WhatsApp

No computador do totem, rode `npm install` para instalar as dependências, incluindo o Codex CLI local. Rode `npm start` e abra **Painel da loja → Atendente IA**. Conecte o WhatsApp pelo QR Code de **Aparelhos conectados**, depois use **Conectar ChatGPT → Abrir login do ChatGPT**. O login abre no navegador e fica separado da conta que o Codex já usa para desenvolvimento. Nos próximos inícios, o totem restaura o vínculo salvo do Baileys e verifica a sessão do Codex. O atendimento volta automaticamente quando as conexões e a integração estão disponíveis, salvo se tiver sido pausado no painel. A aba **Em preparo** indica quando alguma parte está desconectada ou pausada.

Deixe `ATTENDANT_CODEX_BIN` vazio no `.env` para usar o Codex CLI instalado pelo projeto. Preencha a variável apenas para indicar um executável alternativo.

Para Pix no WhatsApp, configure uma integração de QR Code do Mercado Pago e o ID externo de um caixa associado à loja. Em produção, use `MP_WHATSAPP_PIX_ACCESS_TOKEN` e `MP_WHATSAPP_QR_POS_ID`. Em sandbox, use `MP_WHATSAPP_PIX_TEST_ACCESS_TOKEN` e `MP_WHATSAPP_QR_TEST_POS_ID`. A API de QR dinâmico gera o Pix Copia e Cola sem pedir e-mail ao cliente. O modo mock aceita pedidos de retirada pela API e não cria Pix no Mercado Pago.

Os pedidos pelo WhatsApp aparecem em **Atendente IA** enquanto aguardam pagamento. Após a compensação do Pix, o pedido entra automaticamente em **Em preparo**. A entrega em Farroupilha soma R$ 10,00. Um pedido com pagamento na retirada entra em preparo quando a loja registra o recebimento. Selecione o grupo de motoboys na aba e use **🏍️ Enviar** no cartão de entrega aprovado.

Use a chave Bearer da integração nas rotas abaixo. O atendimento usa essas mesmas rotas.

- `GET /api/integration/catalog` retorna somente produtos disponíveis e inclui as opções para montar cada item.
- `GET /api/integration/menus/donuts.png` e `GET /api/integration/menus/xis.png` geram imagens do catálogo ativo.
- `POST /api/integration/orders/quote` recebe `items` e `fulfillment` (`pickup` ou `delivery`) e calcula o preço.
- `POST /api/integration/orders` com `channel: "whatsapp"` recebe `requestId`, `customer`, `items`, `fulfillment` e `paymentMethod` (`pix` ou `pickup`). Para entrega, envie também `address` com a cidade de Farroupilha. Envie `expectedCents` do orçamento para que uma mudança de preço bloqueie o envio.
- `GET /api/integration/orders/whatsapp/{requestId}` consulta o estado do pedido. Se um Pix de retirada ainda está pendente, `POST /api/integration/orders/whatsapp/{requestId}/pickup` cancela o Pix antes de mudar para pagamento no balcão.

### Validação da nova Ana

Rode `npm run ana` para conversar com a Ana usando o GPT-6 Luna. Se ainda não houver uma sessão do ChatGPT, o terminal abrirá o navegador para você entrar e autorizar o uso do seu plano. A sessão é guardada na pasta `.fof-donuts-ana` do perfil local e renovada quando necessário. Digite `/sair` para encerrar.

Deixe `ATTENDANT_RESPONSES_ACCESS_TOKEN` vazio para usar o login automático. Se informar uma credencial nessa variável, o terminal a usa diretamente. `ATTENDANT_RESPONSES_MODEL` permite selecionar outro modelo disponível para a conta.

O terminal usa o mesmo `runAgent` do WhatsApp e guarda a conversa em memória. Para consultar catálogo, cardápio e orçamento, deixe o totem rodando localmente com `ORDER_API_KEY` configurada. É possível preparar resumos de pedidos no terminal. O registro de pedidos e as cobranças ficam bloqueados nesse canal de teste.

Leia `agent/agent.js` a partir de `runAgent` para acompanhar um turno. Escreva os procedimentos em `agent/skills/<nome>/SKILL.md`, com `name` igual ao nome da pasta e `description` em uma linha no cabeçalho. O modelo recebe o catálogo das skills e carrega o conteúdo quando chama `load_skill`.

O adaptador em `agent/whatsapp-attendant.js` expõe a interface usada pelo servidor para receber mensagens, ativar e pausar o atendimento, compor avisos e limpar conversas. Para a integração em homologação, instancie o adaptador com `db`, `localApi`, `requestResponse` e `model`.

Use uma cópia do SQLite e um número de teste na homologação. O adaptador lê históricos e carrinhos legados e grava o estado da conversa no formato v2. Preserve uma cópia do banco anterior à primeira execução para poder voltar ao atendente legado. Valide o envio de cardápios, a revisão e confirmação em mensagens distintas, a consulta de pedidos, o Pix em sandbox e o cancelamento de respostas quando chegam novas mensagens.

O login atual do painel usa o Codex App Server. Para validar o uso direto da assinatura, use o fluxo oficial [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source), confirme a elegibilidade da implantação e autorize os escopos da Responses API. Injete um provedor de token autorizado com `createResponsesRequester({ getAccessToken })` e confirme o acesso ao modelo com uma resposta completa em homologação. O cliente OAuth deve gerenciar a renovação das credenciais.

## Diagnóstico de pagamentos

Os eventos ficam em `data/sandbox-payments.jsonl` ou `data/mock-payments.jsonl`. Filtre pelo `attemptId` para acompanhar uma tentativa. Compare o recebimento da simulação (`simulation_requested`), a resposta da API (`provider_request` com `operation: simulate`), as consultas (`operation: poll`) e a confirmação gravada (`status_observed`). Os horários são em UTC. `durationMs` mede o tempo da chamada externa e `providerUpdatedAt` mostra o horário informado pelo Mercado Pago, quando disponível. Em falhas temporárias, `retryAt` registra quando a próxima consulta está prevista.
