import { z } from 'zod';

// Configure Zod before any shared schema is created. Even its caught eval
// capability probe would otherwise emit a browser CSP violation on first load.
z.config({ jitless: true });

export { z };
