import { config } from 'dotenv';
import { join } from 'node:path';

// Imported first by index.ts so env vars exist before any other module's
// top-level code runs. .env lives at the repo root; this process runs from backend/.
config({ path: join(import.meta.dirname, '..', '..', '.env') });
