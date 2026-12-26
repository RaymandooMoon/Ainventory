// Browser tests only (see webServer in playwright.config.ts). The e2e server has no model key, and
// without the screen-replay check the server mints no capture proof. This hook gives server/api.js a
// checker that runs the motion rules only. The server code itself has no switch for this.
import { register } from 'node:module';

register('./captureCheckResolver.mjs', import.meta.url);
