import { appendFileSync } from 'node:fs';
import makeWASocket, { Browsers, BufferJSON, DEFAULT_CONNECTION_CONFIG, DisconnectReason, initAuthCreds, proto } from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { createResponseTiming } from './whatsapp-response-timing.mjs';

function logConnection(event, fields) {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), event, ...fields });
  try {
    appendFileSync('data/whatsapp-connection.jsonl', line + '\n');
  } catch {
    console.warn(line);
  }
}

export function createWhatsAppConnection(db, onMessage, {
  makeSocket = makeWASocket, log = logConnection, isActive = () => true
} = {}) {
  db.exec("CREATE TABLE IF NOT EXISTS whatsapp_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const find = db.prepare('SELECT value FROM whatsapp_state WHERE key = ?');
  const write = db.prepare('INSERT OR REPLACE INTO whatsapp_state VALUES (?, ?)');
  const remove = db.prepare('DELETE FROM whatsapp_state WHERE key = ?');
  const get = key => {
    const row = find.get(key);
    return row && JSON.parse(row.value, BufferJSON.reviver);
  };
  const set = (key, value) => value == null ? remove.run(key) : write.run(key, JSON.stringify(value, BufferJSON.replacer));
  let socket;
  let status = 'disconnected';
  let qr = null;
  let reconnect;
  let reconnects = 0;
  let connectionMessage = '';
  let group = get('courierGroup') ?? null;
  let responseMode = get('responseMode') ?? 'immediate';
  const timing = createResponseTiming({
    mode: () => responseMode,
    available: current => socket === current && status === 'connected' && isActive(),
    lastInbound(chat, now) {
      const key = 'lastInbound:' + chat;
      const previous = get(key);
      set(key, now);
      return previous;
    },
    onMessage,
    log
  });

  function start() {
    if (socket) return;
    clearTimeout(reconnect);
    status = 'connecting';
    qr = null;
    const creds = get('creds') ?? initAuthCreds();
    log('connecting', { paired: !!creds.me, registered: !!creds.registered, attempt: reconnects + 1 });
    const auth = { creds, keys: {
      async get(type, ids) {
        const values = {};
        for (const id of ids) {
          const value = get('key:' + type + ':' + id);
          if (value) values[id] = type === 'app-state-sync-key'
            ? proto.Message.AppStateSyncKeyData.fromObject(value) : value;
        }
        return values;
      },
      async set(data) {
        db.exec('BEGIN IMMEDIATE');
        try {
          for (const [type, entries] of Object.entries(data)) {
            for (const [id, value] of Object.entries(entries)) set('key:' + type + ':' + id, value);
          }
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      }
    } };
    let current;
    try {
      current = makeSocket({ auth, browser: Browsers.windows('Chrome'), syncFullHistory: false,
        markOnlineOnConnect: false, logger: DEFAULT_CONNECTION_CONFIG.logger.child({}, { level: 'silent' }) });
    } catch {
      status = 'error';
      connectionMessage = 'Não foi possível iniciar a conexão com o WhatsApp.';
      log('start_failed', {});
      throw new Error(connectionMessage);
    }
    socket = current;
    current.ev.on('creds.update', update => {
      if (socket === current) {
        Object.assign(creds, update);
        set('creds', creds);
      }
    });
    current.ev.on('messages.upsert', ({ type, messages }) => {
      if (socket !== current || status !== 'connected' || type !== 'notify') return;
      for (const message of messages) {
        const chat = message.key.remoteJid;
        const id = message.key.id;
        const text = (message.message?.conversation ?? message.message?.extendedTextMessage?.text)?.trim();
        if (message.key.fromMe || !id || !chat || !/@(?:s\.whatsapp\.net|lid)$/.test(chat) ||
          !text || Date.now() / 1000 - Number(message.messageTimestamp) > 120) continue;
        timing.receive(current, {
          phone: [chat, message.key.remoteJidAlt].find(jid => jid?.endsWith('@s.whatsapp.net'))?.split('@')[0],
          chat, id, key: message.key, name: (message.pushName || 'Cliente').slice(0, 60),
          text: text.slice(0, 2000)
        });
      }
    });
    current.ev.on('connection.update', update => {
      if (socket !== current) return;
      if (update.qr) {
        qr = update.qr;
        connectionMessage = 'Leia o QR Code em Aparelhos conectados no WhatsApp.';
        log('qr_ready', {});
      }
      if (update.isNewLogin) {
        qr = null;
        connectionMessage = 'QR reconhecido. Concluindo o pareamento…';
        log('pairing_accepted', { paired: !!creds.me, registered: !!creds.registered });
      }
      if (update.passkeyRequired) {
        qr = null;
        connectionMessage = 'O WhatsApp pediu uma chave de acesso. Esta versão do Baileys não conclui esse tipo de pareamento.';
        log('passkey_required', {});
      }
      if (update.connection === 'open') {
        qr = null;
        status = 'connected';
        connectionMessage = '';
        reconnects = 0;
        log('connected', {});
      }
      if (update.connection !== 'close') return;
      const code = update.lastDisconnect?.error?.output?.statusCode;
      const paired = !!creds.me;
      log('disconnected', { code: Number.isInteger(code) ? code : null, paired, registered: !!creds.registered });
      timing.cancel();
      socket = undefined;
      qr = null;
      status = 'disconnected';
      if (code === DisconnectReason.loggedOut) {
        db.exec("DELETE FROM whatsapp_state WHERE key = 'creds' OR key LIKE 'key:%'");
        connectionMessage = 'O WhatsApp encerrou a sessão. Conecte novamente para gerar outro QR.';
      } else if (code === DisconnectReason.connectionReplaced) {
        connectionMessage = 'Outra conexão substituiu esta sessão do WhatsApp.';
      } else if (paired && reconnects < 3 &&
        [DisconnectReason.restartRequired, DisconnectReason.connectionClosed, DisconnectReason.connectionLost,
          DisconnectReason.unavailableService].includes(code)) {
        reconnects++;
        status = 'connecting';
        connectionMessage = 'Reconectando para concluir o vínculo com o WhatsApp…';
        log('reconnecting', { code, attempt: reconnects + 1 });
        reconnect = setTimeout(() => {
          try { start(); } catch { /* start already reports the error */ }
        }, code === DisconnectReason.restartRequired ? 0 : 3000);
        reconnect.unref();
      } else if (!connectionMessage.includes('chave de acesso')) {
        connectionMessage = Number.isInteger(code)
          ? 'Conexão encerrada pelo WhatsApp (código ' + code + '). Tente conectar novamente.'
          : 'Conexão encerrada sem código. Tente conectar novamente.';
      }
    });
  }

  async function groups() {
    if (status !== 'connected') return [];
    const joined = await socket.groupFetchAllParticipating();
    return Object.values(joined).map(({ id, subject }) => ({ id, name: subject }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  return {
    get connectionStatus() { return status; },
    get hasSavedSession() { return !!get('creds')?.me; },
    async linkedChat(phone) {
      return socket?.signalRepository?.lidMapping?.getLIDForPN(phone + '@s.whatsapp.net');
    },
    start() {
      if (!socket && status !== 'connecting') {
        reconnects = 0;
        connectionMessage = '';
        start();
      }
    },
    pause() {
      clearTimeout(reconnect);
      timing.cancel();
      const current = socket;
      socket = undefined;
      qr = null;
      status = 'disconnected';
      connectionMessage = '';
      log('paused', {});
      current?.end();
    },
    disconnect() {
      this.pause();
      db.exec("DELETE FROM whatsapp_state WHERE key = 'creds' OR key LIKE 'key:%'");
    },
    cancelResponses: () => timing.cancel(),
    resetResponseTiming(chats) {
      timing.cancel(chats);
      for (const chat of chats) set('lastInbound:' + chat, null);
    },
    setResponseMode(mode) {
      set('responseMode', mode);
      responseMode = mode;
    },
    async status() {
      return { status, connectionMessage, qr: qr ? await QRCode.toDataURL(qr, { margin: 2, width: 300 }) : null, group, responseMode, hasSavedSession: this.hasSavedSession };
    },
    groups,
    async sendCustomer(chat, text) {
      if (status !== 'connected' || !/^\d+@(?:s\.whatsapp\.net|lid)$/.test(chat)) return false;
      await socket.sendMessage(chat, { text });
      return true;
    },
    async sendCourier(order) {
      if (status !== 'connected' || !group) return false;
      await socket.sendMessage(group.id, {
        text: `Entrega FOF Donuts\nCliente: ${order.customer}\nEndereço: ${order.address}`
      });
      return true;
    },
    async chooseGroup(id) {
      const match = id && (await groups()).find(item => item.id === id);
      if (id && !match) return false;
      group = match || null;
      set('courierGroup', group);
      return true;
    }
  };
}
