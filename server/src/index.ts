import 'dotenv/config';
import app from './app';

// Entry point for the running server: import the configured app and bind a port.
// (The app itself lives in app.ts with no listen(), so tests can drive it directly.)
const PORT = process.env.PORT ? Number(process.env.PORT) : 3002;
// Inside the droplet only: visitors arrive through nginx (HTTPS). On every
// address the port answered the internet over plain HTTP, skipping nginx.
// `npm run dev` sets HOST=0.0.0.0 so the phone can still reach it on the LAN.
const HOST = process.env.HOST || '127.0.0.1';

app.listen(PORT, HOST, () => {
  console.log(`daftar-api listening on ${HOST}:${PORT}`);
});
