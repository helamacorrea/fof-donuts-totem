import readline from "node:readline/promises";
import { runAgent } from "./agent.js";

const terminal = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

const history = [];

try {
    while (true) {
        const message = await terminal.question("Você: ");

        if (message === "sair") break;

        const response = await runAgent(message, history);

        console.log("Ana:", response);

        history.push(
            { role: "user", content: message },
            { role: "assistant", content: response }
        );
    }
} finally {
    terminal.close();
}