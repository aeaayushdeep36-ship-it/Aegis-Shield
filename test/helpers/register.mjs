/**
 * register.mjs — Installs the ESM loader hook that maps the Atlassian
 * Forge SDK packages onto local fakes.
 *
 * Loaded via `node --import ./test/helpers/register.mjs --test`.
 */

import { register } from 'node:module';

register('./loader.mjs', import.meta.url);
