import { setTimeout as wait } from 'node:timers/promises';

const day = 24 * 60 * 60 * 1000;
const randomSeconds = (min, max, random) => 1000 * (min + Math.floor(random() * (max - min + 1)));

export function createResponseTiming({ mode, lastInbound, available, onMessage, log,
  now = Date.now, random = Math.random, delay = wait }) {
  const sequences = new Map();

  async function signal(operation) {
    try {
      await operation();
    } catch {
      log('response_signal_failed', {});
    }
  }

  async function process(sequence, milliseconds) {
    const { chat, socket, controller } = sequence;
    const current = () => !controller.signal.aborted && available(socket);
    const presence = state => signal(() => socket.sendPresenceUpdate(state, chat));
    const options = { signal: controller.signal };
    let typing = false;
    let typingRefresh;
    async function stopTyping() {
      clearInterval(typingRefresh);
      if (!typing) return;
      typing = false;
      await presence('paused');
    }
    try {
      await delay(milliseconds, undefined, options);
      if (!current()) return;
      sequence.read = true;
      await signal(() => socket.readMessages(sequence.pending.map(message => message.key)));
      while (current() && sequence.pending.length) {
        const messages = sequence.pending.splice(0);
        const draft = new AbortController();
        sequence.draft = draft;
        const draftSignal = AbortSignal.any([options.signal, draft.signal]);
        const commit = () => {
          draftSignal.throwIfAborted();
          if (!current()) throw new Error('Atendimento pausado.');
          sequence.draft = null;
        };
        let remainingTyping = 12000;
        const startTyping = async () => {
          if (typing || !current()) return;
          typing = true;
          typingRefresh = setInterval(() => {
            if (current()) void presence('composing');
          }, 8000);
          typingRefresh.unref();
          await presence('composing');
        };
        if (sequence.mode === 'immediate') await startTyping();
        const type = async wording => {
          if (!current()) throw new Error('Atendimento pausado.');
          if (sequence.mode === 'humanized' && remainingTyping > 0) {
            await startTyping();
            const words = wording.trim().split(/\s+/).length;
            const duration = Math.min(remainingTyping, Math.max(400, words * 300));
            remainingTyping -= duration;
            await delay(duration, undefined, { signal: sequence.draft ? draftSignal : options.signal });
          }
        };
        const send = async (payload, wording) => {
          await type(wording);
          commit();
          await socket.sendMessage(chat, payload);
        };
        if (!current()) return;
        try {
          await onMessage({
            ...messages.at(-1),
            messages,
            commit,
            async prepareEffect(wording) {
              await type(wording);
              remainingTyping = 0;
            },
            cancelled: () => !current() || draft.signal.aborted,
            send: text => send({ text }, text),
            image: (image, caption) => send({ image, caption }, caption ?? '')
          });
        } catch (error) {
          if (!draft.signal.aborted) throw error;
        } finally {
          sequence.draft = null;
        }
        if (draft.signal.aborted && current()) sequence.pending.unshift(...messages);
        await stopTyping();
      }
    } finally {
      if (sequences.get(chat) === sequence) sequences.delete(chat);
      await stopTyping();
    }
  }

  return {
    receive(socket, message) {
      if (!available(socket)) return;
      const { chat, id } = message;
      let sequence = sequences.get(chat);
      if (sequence?.ids.has(id)) return;
      const arrivedAt = now();
      const previous = lastInbound(chat, arrivedAt);
      if (sequence) {
        sequence.ids.add(id);
        sequence.pending.push({ ...message, arrivedAt });
        if (sequence.read) void signal(() => socket.readMessages([message.key]));
        sequence.draft?.abort();
        return;
      }
      sequence = {
        chat, socket, mode: mode(), controller: new AbortController(), read: false,
        pending: [{ ...message, arrivedAt }], ids: new Set([id])
      };
      sequences.set(chat, sequence);
      const first = previous == null || arrivedAt - previous >= day;
      const milliseconds = sequence.mode === 'immediate' ? randomSeconds(1, 5, random)
        : first ? randomSeconds(60, 300, random) : randomSeconds(10, 60, random);
      void process(sequence, milliseconds).catch(error => {
        if (error.name !== 'AbortError') log('response_failed', {});
      });
    },
    cancel(chats = sequences.keys()) {
      for (const chat of chats) {
        sequences.get(chat)?.controller.abort();
        sequences.delete(chat);
      }
    }
  };
}
