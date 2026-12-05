/**
 * Optional on-chain proof: every 10 minutes, the canonical JSON of events not yet anchored is
 * hashed (sha256) and the hash is written with the SPL Memo program on Solana DEVNET.
 * Proves the alerts existed at that time (they can't be added after the fact).
 *
 * Active only when worker/ledger-keypair.json exists and holds devnet SOL.
 * Fund it at https://faucet.solana.com (devnet). Env: LEDGER_ANCHOR=0 turns it off.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, sendAndConfirmTransaction } from "@solana/web3.js";
import type { LedgerEvent } from "./types.js";

const here = dirname(fileURLToPath(import.meta.url));
const KEYPAIR = process.env.LEDGER_KEYPAIR ?? join(here, "..", "..", "ledger-keypair.json");
const RPC = process.env.SOLANA_DEVNET_RPC ?? "https://api.devnet.solana.com";
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const EVERY_MS = 10 * 60_000;
const MAX_BATCH = 200;

let lastRun = 0;
let warned = false;

export const anchorEnabled = () => process.env.LEDGER_ANCHOR !== "0" && existsSync(KEYPAIR);

/** The fields that are fixed when an event is recorded, wallet shortened as on the public page. */
export function canonicalEvent(e: LedgerEvent): string {
  const w = e.wallet.length > 10 ? `${e.wallet.slice(0, 4)}…${e.wallet.slice(-4)}` : e.wallet;
  const fields: Record<string, unknown> = {
    distanceToLiqPct: e.distanceToLiqPct,
    id: e.id,
    level: e.level,
    light: e.light,
    liqPrice: e.liqPrice,
    markPrice: e.markPrice,
    side: e.side,
    source: e.source,
    symbol: e.symbol,
    ts: e.ts,
    wallet: w,
  };
  return JSON.stringify(fields, Object.keys(fields).sort());
}

export async function anchorNewEvents(events: Map<string, LedgerEvent>): Promise<number> {
  if (Date.now() - lastRun < EVERY_MS) return 0;
  const todo = [...events.values()]
    .filter((e) => !e.proof)
    .sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id))
    .slice(0, MAX_BATCH);
  if (!todo.length) return 0;
  lastRun = Date.now();

  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(KEYPAIR, "utf8"))));
  const conn = new Connection(RPC, "confirmed");
  if ((await conn.getBalance(payer.publicKey)) < 10_000) {
    if (!warned) console.log(`[ledger] devnet anchor idle: fund ${payer.publicKey.toBase58()} at https://faucet.solana.com (devnet)`);
    warned = true;
    return 0;
  }

  const canonical = `[${todo.map(canonicalEvent).join(",")}]`;
  const sha256 = createHash("sha256").update(canonical).digest("hex");
  const memo = `aspis-ledger v1 sha256:${sha256} n:${todo.length} from:${todo[0].ts} to:${todo[todo.length - 1].ts}`;
  const tx = new Transaction().add(
    new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(memo, "utf8") }),
  );
  const signature = await sendAndConfirmTransaction(conn, tx, [payer], { commitment: "confirmed" });
  const at = new Date().toISOString();
  for (const e of todo) e.proof = { network: "devnet", signature, sha256, batchSize: todo.length, at };
  return todo.length;
}
