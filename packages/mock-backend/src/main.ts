import { buildMock } from './server';

const port = Number(process.env.MOCK_PORT ?? 9000);
const host = process.env.MOCK_HOST ?? '0.0.0.0';
const app = buildMock({
  staticToken: process.env.MOCK_STATIC_TOKEN ?? 'dev',
  tickMs: Number(process.env.MOCK_TICK_MS ?? 0) || undefined,
  logger: process.env.MOCK_LOG === '1',
});
await app.listen({ port, host });
console.log(`mock ovirt-k8s-service listening on http://${host}:${port}`);
