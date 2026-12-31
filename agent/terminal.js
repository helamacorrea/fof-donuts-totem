import readline from "node:readline/promises";
import { runAgent } from "./agent.js";
import { loadMemory, saveMemory } from "./memory.js";

const terminal = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

const chatId = "terminal-teste";
const memory = loadMemory(chatId);
const { history, state } = memory;

try {
    while (true) {
        const message = await terminal.question("Você: ");

        if (message === "sair") break;

        const response = await runAgent(message, history, state);

        console.log("Ana:", response);

        history.push(
            { role: "user", content: message },
            { role: "assistant", content: response }
        );

        saveMemory(chatId, memory);
    }
} finally {
    terminal.close();
}
