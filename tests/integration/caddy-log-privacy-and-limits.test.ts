import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);

const CADDY_IMAGE = 'caddy:2.10.2-alpine@sha256:4c6e91c6ed0e2fa03efd5b44747b625fec79bc9cd06ac5235a779726618e530d';

type HttpsCallResult = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
};

function callLocalHttps(options: {
  port: number;
  hostHeader: string;
  caCert: Buffer;
  method: 'GET' | 'POST';
  path: string;
  headers?: Record<string, string>;
  body?: Buffer;
}): Promise<HttpsCallResult> {
  return new Promise((resolve, reject) => {
    const agent = new HttpsAgent({ ca: options.caCert, servername: options.hostHeader });
    const req = httpsRequest(
      {
        hostname: '127.0.0.1',
        port: options.port,
        method: options.method,
        path: options.path,
        agent,
        headers: {
          Host: options.hostHeader,
          ...(options.body ? { 'Content-Length': String(options.body.byteLength) } : {}),
          ...options.headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

describe('PH3 Caddy log privacy, HSTS, and 256KB vs 16MB request body limits', () => {
  it(
    'validates Caddyfile and Caddyfile.vps with caddy:2.10.2-alpine, strips IPs/queries/secrets from access.log, sets HSTS, rejects >256KB ordinary POSTs with 413, and passes >256KB media uploads through',
    async () => {
      const repoRoot = process.cwd();
      const suffix = randomBytes(4).toString('hex');
      const networkName = `kaida-ph3-caddy-net-${suffix}`;
      const upstreamContainer = `kaida-ph3-upstream-${suffix}`;
      const caddyContainer = `kaida-ph3-caddy-${suffix}`;
      const workDir = await mkdtemp(path.join(tmpdir(), `kaida-ph3-caddy-${suffix}-`));
      const logsDir = path.join(workDir, 'logs');
      const publicPhotosDir = path.join(workDir, 'public-photos');
      await mkdir(logsDir, { recursive: true });
      await mkdir(publicPhotosDir, { recursive: true });

      try {
        // 1. Both shipped Caddyfile configs must validate cleanly on the pinned Caddy 2.10.2 image.
        await execFileAsync('docker', [
          'run', '--rm',
          '-v', `${path.join(repoRoot, 'ops', 'deployment', 'Caddyfile')}:/etc/caddy/Caddyfile:ro`,
          CADDY_IMAGE,
          'caddy', 'validate', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile',
        ]);

        await execFileAsync('docker', [
          'run', '--rm',
          '-e', 'KAIDA_PUBLIC_DOMAIN=pilot.kaida.kz',
          '-v', `${path.join(repoRoot, 'ops', 'deployment', 'Caddyfile.vps')}:/etc/caddy/Caddyfile:ro`,
          CADDY_IMAGE,
          'caddy', 'validate', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile',
        ]);

        // 2. Run Caddyfile.vps live in an isolated Docker network with `tls internal` so no public ACME is attempted.
        const vpsSource = await readFile(path.join(repoRoot, 'ops', 'deployment', 'Caddyfile.vps'), 'utf8');
        const liveVpsConfig = vpsSource.replace(
          '{$KAIDA_PUBLIC_DOMAIN} {',
          '{$KAIDA_PUBLIC_DOMAIN} {\n\ttls internal',
        );
        const testCaddyfilePath = path.join(workDir, 'Caddyfile.vps.live');
        await writeFile(testCaddyfilePath, liveVpsConfig, 'utf8');

        await execFileAsync('docker', ['network', 'create', networkName]);

        // Minimal Node upstream server inside the isolated network aliased as `app` on port 3000.
        const upstreamScript = `
          const http = require('node:http');
          http.createServer((req, res) => {
            let bytes = 0;
            req.on('data', (c) => { bytes += c.length; });
            req.on('end', () => {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                path: req.url,
                bytes,
                clientIp: req.headers['x-kaida-client-ip'] || null,
                xff: req.headers['x-forwarded-for'] || null,
              }));
            });
          }).listen(3000, '0.0.0.0');
        `;
        await execFileAsync('docker', [
          'run', '-d', '--pull=never', '--name', upstreamContainer,
          '--network', networkName,
          '--network-alias', 'app',
          'kaida-tools:ph2-backup-test',
          'node', '-e', upstreamScript,
        ]).catch(async () => {
          // If ph2-backup-test tag is absent on a fresh CI runner, build tools once without contacting Docker Hub.
          await execFileAsync(
            'docker',
            ['build', '--target', 'tools', '--build-arg', 'GIT_SHA=ph3-test', '-t', 'kaida-tools:ph3-caddy-test', '.'],
            { cwd: repoRoot, maxBuffer: 16 * 1024 * 1024 },
          );
          await execFileAsync('docker', [
            'run', '-d', '--pull=never', '--name', upstreamContainer,
            '--network', networkName,
            '--network-alias', 'app',
            'kaida-tools:ph3-caddy-test',
            'node', '-e', upstreamScript,
          ]);
        });

        await execFileAsync('docker', [
          'run', '-d', '--name', caddyContainer,
          '--network', networkName,
          '-p', '127.0.0.1:0:443',
          '-e', 'KAIDA_PUBLIC_DOMAIN=pilot.kaida.kz',
          '-v', `${testCaddyfilePath}:/etc/caddy/Caddyfile:ro`,
          '-v', `${publicPhotosDir}:/srv/public-photos:ro`,
          CADDY_IMAGE,
        ]);

        const portOut = (await execFileAsync('docker', ['port', caddyContainer, '443/tcp'])).stdout.trim();
        const httpsPort = Number(portOut.split('\n')[0]!.split(':').pop());
        expect(httpsPort).toBeGreaterThan(1024);

        // Wait until Caddy provisions its internal root CA and answers HTTPS for pilot.kaida.kz.
        const caCertPath = path.join(workDir, 'caddy-local-root.crt');
        let caCert: Buffer | undefined;
        let searchResp: HttpsCallResult | undefined;
        for (let attempt = 0; attempt < 30; attempt++) {
          try {
            if (!caCert) {
              await execFileAsync('docker', [
                'cp',
                `${caddyContainer}:/data/caddy/pki/authorities/local/root.crt`,
                caCertPath,
              ]);
              caCert = await readFile(caCertPath);
            }
            searchResp = await callLocalHttps({
              port: httpsPort,
              hostHeader: 'pilot.kaida.kz',
              caCert,
              method: 'GET',
              path: '/api/search?q=SecretUlitsaAbaya150&lat=43.238949&lng=76.889709&token=tok_secret_999&phone=%2B77015554433&sort=price',
              headers: {
                Cookie: 'kaida_session=super_secret_session_cookie_val',
                Authorization: 'Bearer super_secret_bearer_val',
                'X-Telegram-Bot-Api-Secret-Token': 'tg_webhook_secret_token_val_12345',
                'X-Forwarded-For': '198.51.100.77',
                'X-Real-IP': '198.51.100.88',
                'X-Kaida-Client-IP': '198.51.100.99',
              },
            });
            if (searchResp.status === 200) break;
          } catch {
            // retry while Caddy provisions internal CA & leaf cert
          }
          await new Promise((resolve) => setTimeout(resolve, 300));
        }

        expect(caCert).toBeDefined();
        expect(searchResp?.status).toBe(200);
        // HSTS must be present on Caddyfile.vps responses.
        const hsts = String(searchResp?.headers['strict-transport-security'] ?? '');
        expect(hsts).toContain('max-age=31536000');

        // Upstream still receives the full query string and trusted X-Kaida-Client-IP (with spoofed XFF/X-Kaida-Client-IP overwritten).
        const parsedUpstream = JSON.parse(searchResp!.body) as {
          path: string;
          clientIp: string | null;
          xff: string | null;
        };
        expect(parsedUpstream.path).toContain('q=SecretUlitsaAbaya150');
        expect(parsedUpstream.clientIp).toBeTruthy();
        expect(parsedUpstream.clientIp).not.toBe('198.51.100.77');
        expect(parsedUpstream.clientIp).not.toBe('198.51.100.99');
        expect(parsedUpstream.xff).toBeNull();

        // 3. Ordinary API route must reject >256KB body with 413.
        const oversizedJson = Buffer.alloc(320 * 1024, 'x');
        const rejectedApi = await callLocalHttps({
          port: httpsPort,
          hostHeader: 'pilot.kaida.kz',
          caCert: caCert!,
          method: 'POST',
          path: '/api/search',
          headers: { 'Content-Type': 'application/json' },
          body: oversizedJson,
        });
        expect(rejectedApi.status).toBe(413);

        // 4. Media upload route (/api/seller/photos) must allow >256KB body (up to 16MB).
        const photoPayload = Buffer.alloc(512 * 1024, 'p');
        const acceptedMedia = await callLocalHttps({
          port: httpsPort,
          hostHeader: 'pilot.kaida.kz',
          caCert: caCert!,
          method: 'POST',
          path: '/api/seller/photos',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: photoPayload,
        });
        expect(acceptedMedia.status).toBe(200);
        expect((JSON.parse(acceptedMedia.body) as { bytes: number }).bytes).toBe(photoPayload.byteLength);

        // Flush logs by stopping Caddy gracefully, then copy root-owned 0600 access.log via `docker cp` for inspection.
        await execFileAsync('docker', ['stop', caddyContainer]);
        const copiedLogPath = path.join(workDir, 'copied-access.log');
        await execFileAsync('docker', ['cp', `${caddyContainer}:/var/log/caddy/access.log`, copiedLogPath]);
        const accessLog = await readFile(copiedLogPath, 'utf8');
        const lines = accessLog.trim().split('\n').filter(Boolean);
        expect(lines.length).toBeGreaterThanOrEqual(3);

        // Sensitive query values, client IPs, and secret headers must NEVER appear anywhere in access.log!
        expect(accessLog).not.toContain('SecretUlitsaAbaya150');
        expect(accessLog).not.toContain('43.238949');
        expect(accessLog).not.toContain('76.889709');
        expect(accessLog).not.toContain('tok_secret_999');
        expect(accessLog).not.toContain('77015554433');
        expect(accessLog).not.toContain('super_secret_session_cookie_val');
        expect(accessLog).not.toContain('super_secret_bearer_val');
        expect(accessLog).not.toContain('tg_webhook_secret_token_val_12345');
        expect(accessLog).not.toContain('198.51.100.77');
        expect(accessLog).not.toContain('198.51.100.88');
        expect(accessLog).not.toContain('198.51.100.99');

        for (const line of lines) {
          const entry = JSON.parse(line) as {
            request?: {
              remote_ip?: string;
              client_ip?: string;
              uri?: string;
              headers?: Record<string, unknown>;
            };
          };
          expect(entry.request?.remote_ip).toBeUndefined();
          expect(entry.request?.client_ip).toBeUndefined();
          expect(entry.request?.headers?.Cookie).toBeUndefined();
          expect(entry.request?.headers?.Authorization).toBeUndefined();
          expect(entry.request?.headers?.['X-Telegram-Bot-Api-Secret-Token']).toBeUndefined();
          expect(entry.request?.headers?.['X-Kaida-Client-Ip']).toBeUndefined();
          expect(entry.request?.headers?.['X-Kaida-Client-IP']).toBeUndefined();
          expect(entry.request?.headers?.['X-Real-Ip']).toBeUndefined();
          expect(entry.request?.headers?.['X-Real-IP']).toBeUndefined();
        }
      } finally {
        await execFileAsync('docker', ['rm', '-f', caddyContainer, upstreamContainer]).catch(() => undefined);
        await execFileAsync('docker', ['network', 'rm', networkName]).catch(() => undefined);
        await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
      }
    },
    180_000,
  );
});
