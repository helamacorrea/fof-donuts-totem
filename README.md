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

## Diagnóstico de pagamentos

Os eventos ficam em `data/sandbox-payments.jsonl` ou `data/mock-payments.jsonl`. Filtre pelo `attemptId` para acompanhar uma tentativa. Compare o recebimento da simulação (`simulation_requested`), a resposta da API (`provider_request` com `operation: simulate`), as consultas (`operation: poll`) e a confirmação gravada (`status_observed`). Os horários são em UTC. `durationMs` mede o tempo da chamada externa e `providerUpdatedAt` mostra o horário informado pelo Mercado Pago, quando disponível. Em falhas temporárias, `retryAt` registra quando a próxima consulta está prevista.
