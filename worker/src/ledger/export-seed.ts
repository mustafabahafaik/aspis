/**
 * Snapshot the current ledger into worker/seed/ledger.json, so a fresh deployment starts
 * with the events recorded so far. Chat hashes are removed (they are never published).
 * Run: npm run ledger:seed   (then commit worker/seed/ledger.json)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LEDGER_DIR, SEED_LEDGER } from "../paths.js";
import type { LedgerFile } from "./types.js";

const f = JSON.parse(readFileSync(join(LEDGER_DIR, "ledger.json"), "utf8")) as LedgerFile;
for (const e of f.events) delete e.chatHash;
writeFileSync(SEED_LEDGER, JSON.stringify(f, null, 1) + "\n");
console.log(`[ledger] wrote ${f.events.length} events to ${SEED_LEDGER}`);
