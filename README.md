# Totem Fof Donuts

Versão interna para um totem e uma Point virtual. Use Node.js 22.16 ou superior.

```powershell
git clone https://github.com/helamacorrea/fof-donuts-totem.git
cd fof-donuts-totem
npm install
npm start
```

O `npm start` abre o painel da loja em uma janela desktop e, com dois monitores em modo estendido, abre o totem em tela cheia no outro monitor. Sem um `.env`, o modo padrão é **Simulação local**, na porta 3000. Escolha um produto, informe o nome, envie uma cobrança e use os botões de simulação para aprovar, recusar ou expirar. Um pedido pago entra em **Em preparo** e pode ser marcado como **Entregue** diretamente.

No Windows, o atalho **Iniciar Totem.bat** roda `npm start` e cria o atalho **Totem Fof Donuts** na primeira execução. No menu **Totem** do painel, use **Identificar monitores** e escolha o **Monitor do painel** e o **Monitor do totem**. A escolha é salva em `data/desktop-displays.json`. Com uma única tela, use **Prévia do totem em janela**. Se o monitor do totem sumir, o painel continua acessível e o totem volta para a tela configurada quando ela for reconectada. Fechar o painel encerra o aplicativo e o servidor local.

Para rodar só o servidor e abrir as telas no navegador, use `npm run start:web`. Abra o endereço informado para o totem e acrescente `/admin` para o painel.

O painel aberto pelo Electron faz login automático quando se conecta ao servidor pelo endereço local do próprio computador. Use esse modo em um computador com acesso restrito à equipe. Nos navegadores que entram com senha, a sessão vale por sete dias a partir do login e continua válida se o servidor reiniciar. Use **Sair** para encerrar a sessão desse navegador.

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

No computador do totem, rode `npm install` e `npm start`. Abra **Painel da loja → Atendente IA** e conecte o WhatsApp pelo QR Code de **Aparelhos conectados**. No card **ChatGPT**, clique em **Conectar ChatGPT**, abra o link e autorize o uso do plano no navegador do totem. Use **Verificar conexão** e **Ativar atendente**. Ao reiniciar, o servidor restaura o vínculo do WhatsApp e verifica a sessão do ChatGPT. As respostas voltam conforme as preferências salvas e a configuração da integração.

Para Pix no WhatsApp, configure uma integração de QR Code do Mercado Pago e o ID externo de um caixa associado à loja. Em produção, use `MP_WHATSAPP_PIX_ACCESS_TOKEN` e `MP_WHATSAPP_QR_POS_ID`. Em sandbox, use `MP_WHATSAPP_PIX_TEST_ACCESS_TOKEN` e `MP_WHATSAPP_QR_TEST_POS_ID`. A API de QR dinâmico gera o Pix Copia e Cola sem pedir e-mail ao cliente. O modo mock aceita pedidos de retirada pela API e não cria Pix no Mercado Pago.

O Pix do totem usa essa mesma configuração de QR dinâmico e funciona com o atendente do WhatsApp desativado. O QR aparece na tela do totem e a cobrança tem validade de cinco minutos. O cliente pode trocar a forma de pagamento após o Mercado Pago confirmar o cancelamento ou a expiração do Pix. Crédito e débito no totem e Pix do pedido manual usam a Point. O modo mock exibe um QR demonstrativo sem valor.

Os pedidos pelo WhatsApp aparecem em **Atendente IA** enquanto aguardam pagamento. Após a compensação do Pix, o pedido entra automaticamente em **Em preparo**. A entrega em Farroupilha soma R$ 10,00. Um pedido com pagamento na retirada entra em preparo quando a loja registra o recebimento. Selecione o grupo de motoboys na aba e use **🏍️ Enviar** no cartão de entrega aprovado.

Use a chave Bearer da integração nas rotas abaixo. O atendimento usa essas mesmas rotas.

- `GET /api/integration/catalog` retorna somente produtos disponíveis e inclui as opções para montar cada item.
- `GET /api/integration/menus/donuts.png` e `GET /api/integration/menus/xis.png` geram imagens do catálogo ativo.
- `POST /api/integration/orders/quote` recebe `items` e `fulfillment` (`pickup` ou `delivery`) e calcula o preço.
- `POST /api/integration/orders` com `channel: "whatsapp"` recebe `requestId`, `customer`, `items`, `fulfillment` e `paymentMethod` (`pix` ou `pickup`). Para entrega, envie também `address` com a cidade de Farroupilha. Envie `expectedCents` do orçamento para que uma mudança de preço bloqueie o envio.
- `GET /api/integration/orders/whatsapp/{requestId}` consulta o estado do pedido. Se um Pix de retirada ainda está pendente, `POST /api/integration/orders/whatsapp/{requestId}/pickup` cancela o Pix antes de mudar para pagamento no balcão.

### Arquitetura da Ana

- `agent/auth.js` usa o OAuth do ChatGPT para o painel e o terminal. A sessão compartilhada fica em `~/.ana-auth/credentials.json` no perfil do usuário do totem. `agent/openai.js` usa o token dessa sessão na Responses API.
- `agent/agent.js` passa as instruções, o histórico e o estado do atendimento ao modelo definido em `MODEL`. O mesmo loop executa as ferramentas solicitadas e devolve seus resultados ao modelo.
- `agent/tools.js` executa as ferramentas e descobre as skills em `agent/skills/<nome>/SKILL.md`. O catálogo de skills usa o nome da pasta e a linha `description` do arquivo. A ferramenta `loadSkill` carrega o conteúdo quando o modelo solicita. As ferramentas comerciais usam `ORDER_API_URL`, por exemplo `http://127.0.0.1:3000/api/integration`, e `ORDER_API_KEY`. Ajuste a porta à configuração do totem.
- `agent/memory.js` grava o histórico e o estado do pedido por conversa na tabela `agent_memory` do SQLite selecionado por `PAYMENT_MODE`. Sem essa variável, usa `data/mock.sqlite`.
- `whatsapp.mjs` mantém a conexão Baileys. `whatsapp-response-timing.mjs` agrupa mensagens e controla os atrasos e a digitação. `whatsapp-attendant.mjs` chama a Ana com a memória da conversa, envia cardápios e manda o Pix original em uma mensagem separada após a resposta. Os avisos do backend entram no histórico pela mesma fila do atendimento.

### Terminal

Com o `.env` configurado, rode `npm run ana`. O terminal usa o mesmo agente, a mesma sessão OAuth e o identificador de memória `terminal-teste`. Se não houver sessão salva, a primeira interação abre o login no navegador. Os cardápios solicitados viram arquivos PNG locais. Digite `sair` para encerrar.

As ferramentas comerciais do terminal usam a API definida em `ORDER_API_URL`. Para testar pedidos e pagamentos sem operar na loja, aponte essa variável para um totem em mock ou sandbox.

## Diagnóstico de pagamentos

Os eventos ficam em `data/sandbox-payments.jsonl` ou `data/mock-payments.jsonl`. Filtre pelo `attemptId` para acompanhar uma tentativa. Compare o recebimento da simulação (`simulation_requested`), a resposta da API (`provider_request` com `operation: simulate`), as consultas (`operation: poll`) e a confirmação gravada (`status_observed`). Os horários são em UTC. `durationMs` mede o tempo da chamada externa e `providerUpdatedAt` mostra o horário informado pelo Mercado Pago, quando disponível. Em falhas temporárias, `retryAt` registra quando a próxima consulta está prevista.
