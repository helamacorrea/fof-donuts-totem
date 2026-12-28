import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";

const skillsDir = new URL("./skills/", import.meta.url);

const itemsSchema = {
  type: "array",
  items: {
    type: "object",
    properties: {
      id: { type: "string" },
      quantity: { type: "integer" },
      nutella: { type: "boolean" },
      without: {
        type: "array",
        items: { type: "string" }
      },
      selections: {
        type: "array",
        items: {
          type: "array",
          items: { type: "string" }
        }
      }
    },
    required: [
      "id", "quantity", "nutella",
      "without", "selections"
    ],
    additionalProperties: false
  }
};

export const tools = [
  {
    type: "function",
    name: "loadSkill",
    description: "Carrega as instruções completas de uma skill.",
    parameters: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Nome da skill disponível"
        }
      },
      required: ["name"],
      additionalProperties: false
    }
  },
  {
    type: "function",
    name: "consultarCatalogo",
    description: "Consulta produtos, preços e opções disponíveis.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false
    }
  },
  {
    type: "function",
    name: "enviarCardapio",
    description: "Obtém a imagem atual do cardápio.",
    parameters: {
      type: "object",
      properties: {
        categoria: {
          type: "string",
          enum: ["donuts", "xis"]
        }
      },
      required: ["categoria"],
      additionalProperties: false
    }
  },
  {
    type: "function",
    name: "calcularPedido",
    description: "Calcula o total real do pedido, incluindo entrega.",
    parameters: {
      type: "object",
      properties: {
        items: itemsSchema,
        fulfillment: {
          type: "string",
          enum: ["delivery", "pickup"]
        }
      },
      required: ["items", "fulfillment"],
      additionalProperties: false
    }
  },
  {
    type: "function",
    name: "criarPedido",
    description: "Registra o pedido orçado após confirmação explícita do cliente.",
    parameters: {
      type: "object",
      properties: {
        customer: { type: "string" },
        address: {
          type: "string",
          description: "Endereço completo ou vazio para retirada."
        },
        paymentMethod: {
          type: "string",
          enum: ["pix", "pickup"]
        }
      },
      required: ["customer", "address", "paymentMethod"],
      additionalProperties: false
    }
  },
  {
    type: "function",
    name: "consultarPedido",
    description: "Consulta o estado atual do pedido registrado e seu pagamento.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false
    }
  },
  {
    type: "function",
    name: "alterarPedido",
    description: "Solicita à cozinha alterações no pedido registrado.",
    parameters: {
      type: "object",
      properties: {
        kind: {
            type: "string",
            enum: ["change", "pickup", "balcao"],
            description: `
                change: alterar produtos ou endereço.
                pickup: solicitar retirada à cozinha.
                balcao: converter pedido aguardando Pix para
                retirada com pagamento no balcão, após
                confirmação do cliente.
            `
        },
        message: {
          type: "string",
          description: "Descrição das alterações solicitadas pelo cliente."
        },
        items: {
          ...itemsSchema,
          description: "Lista completa dos produtos após a alteração."
        },
        address: {
          type: "string",
          description: "Novo endereço informado pelo cliente. Omita este campo quando não houver alteração de endereço ou quando o pedido for para retirada."
        }
      },
      required: ["kind", "message"],
      additionalProperties: false,
      strict: false
    }
  },
  {
      type: "function",
      name: "cancelarPedido",
      description: "Cancela um pedido pendente ou solicita cancelamento à cozinha.",
      parameters: {
          type: "object",
          properties: {
              message: {
                  type: "string",
                  description: "Motivo do cancelamento."
              }
          },
          required: ["message"],
          additionalProperties: false
      }
  }
];

export async function discoverSkills() {
  const folders = await fs.readdir(skillsDir, {
    withFileTypes: true
  });

  const skills = [];

  for (const folder of folders) {
    if (!folder.isDirectory()) continue;

    const content = await loadSkill(folder.name);

    const description = content.match(
      /^description:\s*(.+)$/m
    )?.[1];

    skills.push(`${folder.name}: ${description}`);
  }

  return skills.join("\n");
}

async function loadSkill(name) {
  if (!/^[a-z0-9-]+$/.test(name)) {
    throw new Error("Nome de skill inválido");
  }

  const file = new URL(`${name}/SKILL.md`, skillsDir);

  return fs.readFile(file, "utf8");
}

export async function executeTool(call) {
  const args = JSON.parse(call.arguments);

  switch (call.name) {
    case "loadSkill":
      return loadSkill(args.name);

    case "consultarCatalogo":
      return consultarCatalogo();

    case "enviarCardapio":
      return enviarCardapio(args.categoria);

    case "calcularPedido":
      return calcularPedido(
        args.items,
        args.fulfillment
      );
    case "criarPedido":
      return criarPedido(
        args.customer,
        args.address,
        args.paymentMethod
      );
    case "cancelarPedido":
        return cancelarPedido(args.message);

    case "consultarPedido":
      return consultarPedido();

    case "alterarPedido":
        return alterarPedido(args);

    default:
      throw new Error("Ferramenta desconhecida");
  }
}


async function api(path, body) {
  const response = await fetch(
    `${process.env.ORDER_API_URL}${path}`,
    {
      method: body ? "POST" : "GET",
      headers: {
        "Authorization": `Bearer ${process.env.ORDER_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: body ? JSON.stringify(body) : undefined
    }
  );

  if (!response.ok) {
    const error = await response.text();

    throw new Error(`API ${response.status}: ${error}`);
  }

  return response;
}

async function consultarCatalogo() {
  const response = await api("/catalog");

  return response.json();
}

async function enviarCardapio(categoria) {
  if (!["donuts", "xis"].includes(categoria)) {
    throw new Error("Categoria inválida");
  }

  const response = await api(`/menus/${categoria}.png`);

  const image = Buffer.from(await response.arrayBuffer());

  await fs.writeFile(`cardapio-${categoria}.png`, image);

  return {
    success: true,
    categoria,
    arquivo: `cardapio-${categoria}.png`
  };
}

let pedidoPendente = null;
let pedidoRegistrado = null;

async function calcularPedido(items, fulfillment) {
  const response = await api("/orders/quote", {
    items,
    fulfillment
  });

  const quote = await response.json();

  pedidoPendente = {
    requestId: randomUUID(),
    items,
    fulfillment,
    expectedCents: quote.cents
  };

  return quote;
}

async function criarPedido(customer, address, paymentMethod) {
  if (!pedidoPendente) {
    return { error: "Calcule o pedido primeiro." };
  }

  if (pedidoPendente.fulfillment === "delivery") {
    if (!address || paymentMethod !== "pix") {
      return {
        error: "Entrega exige endereço e pagamento Pix."
      };
    }
  }

  const response = await api("/orders", {
    ...pedidoPendente,
    channel: "whatsapp",
    customer,
    address,
    paymentMethod
  });

  const result = await response.json();

  pedidoRegistrado = pedidoPendente.requestId;

  return result;
}

async function consultarPedido() {
  if (!pedidoRegistrado) {
    return {
      error: "Nenhum pedido registrado nesta sessão."
    };
  }

  const response = await api(
    `/orders/whatsapp/${pedidoRegistrado}`
  );

  return response.json();
}

async function solicitarAlteracao(body) {
    if (!pedidoRegistrado) {
        return { error: "Nenhum pedido registrado nesta sessão." };
    }

    if (body.address === "" || body.address === null) {
        delete body.address;
    }

    const response = await api(
        `/orders/whatsapp/${pedidoRegistrado}/request`,
        body
    );

    const result = await response.json();

    return {
        ...result,
        status: "aguardando_aprovacao",
        requiresKitchenApproval: true
    };
}

async function cancelarPedido(message) {
    const pedido = await consultarPedido();

    if (pedido.error) return pedido;

    if (pedido.canceled) {
        return { canceled: true };
    }

    if (pedido.paid) {
        return {
            error: "Pedido já pago. Encaminhe para atendimento humano."
        };
    }

    if (!pedido.confirmed) {
        const response = await api(
            `/orders/whatsapp/${pedido.id}/cancel`,
            {}
        );

        return response.json();
    }

    return solicitarAlteracao({
        kind: "cancel",
        message
    });
}

async function substituirPedido(pedido, items, address) {
    const response = await api("/orders/quote", {
        items,
        fulfillment: pedido.fulfillment
    });

    const quote = await response.json();

    const replacement = await api(
        `/orders/whatsapp/${pedido.id}/replace`,
        {
            requestId: randomUUID(),
            customer: pedido.customer,
            items,
            fulfillment: pedido.fulfillment,
            paymentMethod: "pix",
            expectedCents: quote.cents,
            address: address ?? pedido.address
        }
    );

    const result = await replacement.json();

    pedidoRegistrado = result.id;

    return {
        success: true,
        status: "alterado",
        requiresKitchenApproval: false,
        pixChanged: result.pixCode !== pedido.pixCode,
        pedido: result
    };
}

async function mudarParaBalcao(pedido) {
    const response = await api(
        `/orders/whatsapp/${pedido.id}/pickup`,
        {}
    );

    const result = await response.json();

    pedidoRegistrado = result.id;

    return {
        success: true,
        status: "confirmado",
        requiresKitchenApproval: false,
        pedido: result
    };
}

async function alterarPedido(args) {
    const pedido = await consultarPedido();

    if (pedido.error) return pedido;

    if (pedido.canceled) {
        return { error: "Pedido cancelado." };
    }

    if (pedido.confirmed) {
        return solicitarAlteracao(args);
    }

    if (pedido.paymentMethod !== "pix" || pedido.paid) {
        return { error: "Confira o estado do pedido com a loja." };
    }

    if (args.kind === "pickup") {
        return {
            error: "Para mudar para retirada, confirme se o cliente aceita pagar no balcão."
        };
    }

    if (args.kind === "balcao") {
        return mudarParaBalcao(pedido);
    }

    if (args.kind === "change") {
        if (!args.items?.length) {
            return {
                error: "Informe a lista completa dos produtos."
            };
        }

        return substituirPedido(
            pedido,
            args.items,
            args.address || undefined
        );
    }

    return { error: "Alteração não suportada." };
}