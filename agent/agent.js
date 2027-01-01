import { getClient } from './openai.js';
import { tools, executeTool, discoverSkills } from "./tools.js";

async function processStream(stream) {
    for await (const event of stream) {

        if (event.type === "response.completed") {
            const output = event.response.output;

            return {
                output,
                text: output
                    .filter(item => item.type === "message")
                    .flatMap(item => item.content)
                    .filter(item => item.type === "output_text")
                    .map(item => item.text)
                    .join(""),

                toolCalls: output.filter(
                    item => item.type === "function_call"
                )
            };
        }
    }

    throw new Error("Resposta não concluída");
}

export async function runAgent(message, history = [], state = {}, context = {}) {

    const skills = await discoverSkills();

    const instructions = `
        Você é a Ana, atendente da FOF Donuts.
        Carregue a skill atendimento antes de responder ao cliente.
        Carregue outras skills conforme necessário.

        Skills disponíveis:
        ${skills}
    `;

    const messages = [
        ...history,
        {
            role: "developer",
            content: "Estado persistido desta conversa: " + JSON.stringify(state)
        },
        { role: "user", content: message }
    ];

    for (let i = 0; i < 10; i++) {

        const client = await getClient();

        const stream = await client.responses.create({
            model: process.env.MODEL,
            instructions,
            input: messages,
            tools,
            store: false,
            stream: true
        });

        const response = await processStream(stream);

        messages.push(...response.output);

        if (!response.toolCalls.length) {
            return response.text;
        }

        for (const call of response.toolCalls) {

            const args = JSON.parse(call.arguments);

            if (call.name === "loadSkill") {
                console.log("📚 Skill:", args.name);
            } else {
                console.log("🔧 Tool:", call.name, JSON.stringify(args, null, 2));
            }

            let result;

            try {
                result = await executeTool(call, state, context);
            } catch (error) {
                console.error("❌", error.message);

                result = {
                    success: false,
                    error: error.message
                };
            }

            if (!["loadSkill", "consultarCatalogo"].includes(call.name)) {
                console.log(
                    "📦 Resultado:",
                    JSON.stringify(result, null, 2)
                );
            }
            
            messages.push({
                type: "function_call_output",
                call_id: call.call_id,
                output: JSON.stringify(result)
            });
        }
    }

    throw new Error("Limite de iterações atingido");
}