import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const host = process.env.HOST && process.env.HOST !== '0.0.0.0' ? process.env.HOST : '127.0.0.1';
const address = new URL('http://localhost');
address.hostname = host;
address.port = process.env.PORT || '3000';
const totem = address.href;
const admin = new URL('/admin', address).href;

async function waitForTotem() {
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const response = await fetch(totem, { signal: AbortSignal.timeout(750) });
      if (response.ok && (await response.text()).includes('<title>Fof Donuts</title>')) return true;
    } catch {
      // The server may still be starting.
    }
    await sleep(500);
  }
  return false;
}

if (await waitForTotem()) {
  const launch = `
    $roots = @($env:ProgramFiles, [Environment]::GetEnvironmentVariable('ProgramFiles(x86)'), $env:LOCALAPPDATA) | Where-Object { $_ }
    $browser = foreach ($root in $roots) {
      foreach ($relative in @('Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe')) {
        $path = Join-Path $root $relative
        if (Test-Path -LiteralPath $path) { $path }
      }
    }
    if ($browser) {
      $browserPath = @($browser)[0]
      Start-Process -FilePath $browserPath -ArgumentList @('--new-window', $env:FOF_TOTEM_URL, $env:FOF_ADMIN_URL)
    } else {
      Start-Process $env:FOF_TOTEM_URL
      Start-Process $env:FOF_ADMIN_URL
    }
  `;
  const browser = spawn('powershell.exe', ['-NoProfile', '-Command', launch], {
    env: { ...process.env, FOF_TOTEM_URL: totem, FOF_ADMIN_URL: admin },
    stdio: 'inherit', windowsHide: true
  });
  browser.on('error', () => console.warn('Não foi possível abrir o navegador automaticamente.'));
}
