import { runAgent } from './agent/agent.js';
import { loadMemory, saveMemory } from './agent/memory.js';

export function createAttendant({ db, run = runAgent }) {
  db.exec(`CREATE TABLE IF NOT EXISTS attendant_chats (id TEXT PRIMARY KEY, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS attendant_messages (chat TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY(chat,id));
    CREATE TABLE IF NOT EXISTS attendant_chat_phones (chat TEXT PRIMARY KEY, phone TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS attendant_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ana_order_chats (order_id TEXT PRIMARY KEY, chat TEXT NOT NULL);`);
  const linkOrderChat = db.prepare('INSERT OR IGNORE INTO ana_order_chats (order_id, chat) VALUES (?, ?)');
  const received = db.prepare('INSERT OR IGNORE INTO attendant_messages VALUES (?,?)');
  const hasReceived = db.prepare('SELECT 1 FROM attendant_messages WHERE chat=? AND id=?');
  let active = false;
  const queues = new Map();
  let resetBarrier = Promise.resolve();

  function enqueue(chat, work) {
    const task = Promise.all([resetBarrier, queues.get(chat)]).then(work).finally(() => {
      if (queues.get(chat) === task) queues.delete(chat);
    });
    queues.set(chat, task);
    return task;
  }

  async function handle(message) {
    if (!active || message.cancelled?.()) return;
    const { chat, phone } = message;
    const fresh = (message.messages ?? [message]).filter(({ id }) => !hasReceived.get(chat, id));
    if (!fresh.length) return;
    const text = fresh.map(entry => entry.text).join('\n');
    if (phone) db.prepare('INSERT OR REPLACE INTO attendant_chat_phones VALUES (?, ?)').run(chat, phone);

    const memory = loadMemory(chat);
    let committed = false;
    const commit = () => {
      if (committed) return;
      committed = true;
      for (const { id } of fresh) received.run(chat, id);
    };

    let pixCode;
    try {
      const response = await run(text, memory.history, memory.state, {
        async sendImage(image, caption) {
          await message.image(image, caption);
          commit();
        },
        sendPix(code) {
          pixCode = code;
        },
        beforeMutation() {
          message.commit?.();
          commit();
        }
      });
      if (!active || message.cancelled?.()) return;
      await message.send(response);
      commit();
      memory.history.push(
        { role: 'user', content: text },
        { role: 'assistant', content: response }
      );
      if (pixCode) await message.send("```" + pixCode + "```");
    } finally {
      if (committed) {
        saveMemory(chat, memory);
        if (memory.state.pedidoRegistrado) linkOrderChat.run(memory.state.pedidoRegistrado, chat);
      }
    }
  }

  return {
    notify(chat, text, send) {
      return enqueue(chat, async () => {
        const memory = loadMemory(chat);
        if (!await send(chat, text)) return false;
        memory.history.push({ role: 'assistant', content: text });
        saveMemory(chat, memory);
        return true;
      });
    },
    get active() { return active; },
    get testNumber() {
      return db.prepare("SELECT value FROM attendant_settings WHERE key='test_number'").get()?.value ?? '';
    },
    resetConversation(phone, aliases = [phone], linkedChats = []) {
      const reset = Promise.allSettled([resetBarrier, ...queues.values()]).then(() => {
        db.prepare("INSERT OR REPLACE INTO attendant_settings VALUES ('test_number', ?)").run(phone);
        const deleted = db.prepare(`DELETE FROM attendant_chats WHERE id IN (
          SELECT chat FROM attendant_chat_phones WHERE phone IN (SELECT value FROM json_each(?))
        ) OR id IN (SELECT value FROM json_each(?))`)
          .run(JSON.stringify(aliases), JSON.stringify([...aliases.map(alias => alias + '@s.whatsapp.net'), ...linkedChats])).changes;
        const deletedMemory = db.prepare(`DELETE FROM agent_memory WHERE chat_id IN (
          SELECT chat FROM attendant_chat_phones WHERE phone IN (SELECT value FROM json_each(?))
        ) OR chat_id IN (SELECT value FROM json_each(?))`)
          .run(JSON.stringify(aliases), JSON.stringify([...aliases.map(alias => alias + '@s.whatsapp.net'), ...linkedChats])).changes;
        return { deleted: deleted + deletedMemory };
      });
      resetBarrier = reset.catch(() => {});
      return reset;
    },
    setActive(value) { active = value; },
    reply(message) {
      if (!active) return;
      const { chat } = message;
      const arrivedAt = message.arrivedAt ?? Date.now();
      return enqueue(chat, () => handle({ ...message, arrivedAt }).catch(async error => {
        if (message.cancelled?.()) return;
        console.warn('Atendente WhatsApp:', error.status ?? error.name);
        if (active) await message.send('Não consegui finalizar essa etapa. Tente novamente ou fale com a loja.').catch(() => {});
      }));
    }
  };
}
