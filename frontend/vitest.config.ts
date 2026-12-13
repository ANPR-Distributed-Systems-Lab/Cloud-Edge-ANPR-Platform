import { defineConfig } from 'vitest/config';

// Angular runs the spec files without isolation by default, so a module one file has loaded can
// reach another file before its vi.mock, and the tests of AuthService then call the real Cognito.
export default defineConfig({ test: { isolate: true } });
