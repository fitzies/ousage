import { execFileSync, spawn } from 'node:child_process';
import { createServer, connect } from 'node:net';
import { fileURLToPath } from 'node:url';

// Expo's --host selects a connection mode, not a bind address. Keep Metro
// on loopback and forward TCP on the Tailscale interface, including WebSockets.
const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const port = readPort('FORGE_EXPO_PORT', 8085);
const metroPort = readPort('FORGE_METRO_PORT', 18085);
if (port === metroPort) throw new Error('Expo and Metro ports must differ.');
const tailscaleIp = execFileSync('tailscale', ['ip', '-4'], { encoding: 'utf8' }).trim();
if (!/^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(tailscaleIp)) {
  throw new Error('No Tailscale IPv4 address found. Connect Forge to Tailscale first.');
}

// Fail on an occupied port instead of allowing Expo to silently choose another.
const probe = createServer();
await listen(probe, metroPort, 'localhost');
await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));

const sockets = new Set();
const proxy = createServer(client => {
  const upstream = connect({ host: 'localhost', port: metroPort });
  for (const socket of [client, upstream]) {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => { client.destroy(); upstream.destroy(); });
  }
  client.on('close', () => upstream.destroy());
  upstream.on('close', () => client.destroy());
  client.pipe(upstream).pipe(client);
});
await listen(proxy, port, tailscaleIp);

const publicUrl = `http://${tailscaleIp}:${port}`;
const cli = fileURLToPath(new URL('../node_modules/expo/bin/cli', import.meta.url));
const child = spawn(process.execPath, [cli, 'start', '--localhost', '--go', '--port', String(metroPort)], {
  cwd: projectRoot,
  stdio: 'inherit',
  env: {
    ...process.env,
    // Expo otherwise tries to install GUI DevTools on headless Linux.
    EXPO_UNSTABLE_HEADLESS: '1',
    EXPO_NO_DEPENDENCY_VALIDATION: '0',
    EXPO_PACKAGER_PROXY_URL: publicUrl,
  },
});
console.log(`Tailscale forwarding: ${publicUrl} -> Metro loopback port ${metroPort}`);
console.log(`Expo Go: exp://${tailscaleIp}:${port}`);

let stopping = false;
function stop(signal = 'SIGTERM') {
  if (stopping) return;
  stopping = true;
  proxy.close();
  for (const socket of sockets) socket.destroy();
  child.kill(signal);
  const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
  timeout.unref();
}
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop());
proxy.on('error', error => { console.error(error.message); process.exitCode = 1; stop(); });
child.on('error', error => { console.error(error.message); process.exitCode = 1; stop(); });
child.on('exit', code => {
  stop();
  process.exitCode = process.exitCode || code || 0;
});

function readPort(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1024 || value > 65535) {
    throw new Error(`${name} must be an integer between 1024 and 65535.`);
  }
  return value;
}

function listen(server, serverPort, host) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(serverPort, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
}
