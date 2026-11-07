import { startServer } from './index.mjs';
import { homedir } from 'node:os';
import path from 'node:path';

const directory = process.env.FRAME_LIBRARY_DIR || path.join(homedir(), 'Library', 'Application Support', 'Frame', 'library');
const port = Number(process.env.PORT || 4317);
const server = await startServer({ directory, port, dev: process.argv.includes('--dev') });
console.log(`Frame: http://127.0.0.1:${server.port}`);
console.log(`Library: ${directory}`);
process.on('SIGTERM', () => server.close());
process.on('SIGINT', () => server.close());
