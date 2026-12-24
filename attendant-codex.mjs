import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

const require = createRequire(import.meta.url);

export function createAttendantCodex() {
  let child;
  let startup;
  let sequence = 0;
  const pending = new Map();
  const turns = new Map();
  const home = resolve('data/attendant-codex');
  function write(value) {
    child.stdin.write(JSON.stringify(value) + '\n');
  }
  function rpc(method, params = {}) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Tempo esgotado no Codex App Server.'));
      }, 15000);
      pending.set(id, { resolve, reject, timer });
      write({ id, method, params });
    });
  }
  function start() {
    startup ??= (async () => {
      mkdirSync(home, { recursive: true });
      const options = ['app-server', '--listen', 'stdio://', '--disable', 'shell_tool', '--disable', 'apps',
        '-c', 'web_search=disabled', '-c', 'approval_policy=never', '-c', 'sandbox_mode=read-only'];
      const env = {};
      for (const key of ['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
        'HOMEDRIVE', 'HOMEPATH', 'TEMP', 'TMP', 'LANG', 'HOME']) if (process.env[key]) env[key] = process.env[key];
      env.CODEX_HOME = home;
      const configured = process.env.ATTENDANT_CODEX_BIN;
      const args = configured ? options : [require.resolve('@openai/codex/bin/codex.js'), ...options];
      const proc = spawn(configured || process.execPath, args,
        { cwd: home, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      child = proc;
      const stopped = () => {
        if (child !== proc) return;
        child = undefined;
        startup = undefined;
        for (const task of [...pending.values(), ...turns.values()]) {
          clearTimeout(task.timer);
          task.reject(new Error('Codex App Server indisponível. Confira a instalação do projeto e ATTENDANT_CODEX_BIN.'));
        }
        pending.clear();
        turns.clear();
      };
      proc.on('error', stopped);
      proc.stdin.on('error', stopped);
      proc.once('exit', stopped);
      createInterface({ input: proc.stdout }).on('line', line => {
        let event;
        try { event = JSON.parse(line); } catch { return; }
        if (event.id !== undefined && event.method) {
          write({ id: event.id, error: { code: -32601, message: 'Este atendente não executa ferramentas.' } });
          return;
        }
        const task = pending.get(event.id);
        if (task) {
          pending.delete(event.id);
          clearTimeout(task.timer);
          if (event.error) task.reject(new Error('O Codex App Server recusou a operação.'));
          else task.resolve(event.result);
        }
        const turn = turns.get(event.params?.threadId);
        if (!turn) return;
        if (event.method === 'item/completed' && event.params.item?.type === 'agentMessage') {
          turn.text = event.params.item.text;
        }
        if (event.method === 'turn/completed') {
          clearTimeout(turn.timer);
          turns.delete(event.params.threadId);
          if (event.params.turn.status === 'completed' && turn.text) turn.resolve(turn.text);
          else turn.reject(new Error('A resposta do atendente não foi concluída.'));
        }
      });
      await rpc('initialize', { clientInfo: { name: 'fof_donuts_attendant', title: 'Atendente FOF Donuts', version: '1.0.0' } });
      write({ method: 'initialized' });
    })();
    return startup;
  }
  return {
    async status() {
      await start();
      const { account } = await rpc('account/read', { refreshToken: false });
      return { connected: account?.type === 'chatgpt', plan: account?.planType };
    },
    async login() {
      await start();
      const { authUrl } = await rpc('account/login/start', { type: 'chatgpt' });
      const url = new URL(authUrl);
      if (url.protocol !== 'https:' || url.hostname !== 'auth.openai.com') throw new Error('Link de login inesperado.');
      return url.href;
    },
    async classify(input, instructions) {
      await start();
      const { thread } = await rpc('thread/start', {
        cwd: home, sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true,
        baseInstructions: instructions,
        model: process.env.ATTENDANT_CODEX_MODEL || 'gpt-6-luna'
      });
      const result = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          turns.delete(thread.id);
          reject(new Error('O atendente demorou para responder.'));
        }, 60000);
        turns.set(thread.id, { resolve, reject, timer, text: '' });
      });
      try {
        const [, reply] = await Promise.all([rpc('turn/start', {
          threadId: thread.id, effort: 'high', input: [{ type: 'text', text: JSON.stringify(input), text_elements: [] }]
        }), result]);
        return JSON.parse(reply.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
      } finally {
        const task = turns.get(thread.id);
        if (task) clearTimeout(task.timer);
        turns.delete(thread.id);
        rpc('thread/unsubscribe', { threadId: thread.id }).catch(() => {});
      }
    }
  };
}
