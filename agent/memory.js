import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

mkdirSync("data", { recursive: true });
const db = new DatabaseSync(`data/${process.env.PAYMENT_MODE || "mock"}.sqlite`);

db.exec(`
    CREATE TABLE IF NOT EXISTS agent_memory (
        chat_id TEXT PRIMARY KEY,
        memory TEXT NOT NULL
    )
`);

const read = db.prepare("SELECT memory FROM agent_memory WHERE chat_id = ?");
const write = db.prepare(`
    INSERT INTO agent_memory (chat_id, memory)
    VALUES (?, ?)
    ON CONFLICT(chat_id) DO UPDATE SET memory = excluded.memory
`);

export function loadMemory(chatId) {
    const row = read.get(chatId);
    return row ? JSON.parse(row.memory) : {
        history: [],
        state: {
            pedidoPendente: null,
            pedidoRegistrado: null
        }
    };
}

export function saveMemory(chatId, memory) {
    write.run(chatId, JSON.stringify(memory));
}
