// Live Stellar testnet wiring: Soroban RPC reads + Freighter-signed writes.
// The local simulator in vault.ts remains as a zero-config demo fallback;
// everything in this file talks to the real deployed contract when a
// contract ID is configured (VITE_VAULT_CONTRACT_ID or the UI input).
import {
  Address, BASE_FEE, Contract, Networks, TransactionBuilder,
  nativeToScVal, rpc, scValToNative, xdr,
} from '@stellar/stellar-sdk';
import { getNetwork, isConnected, requestAccess, signTransaction } from '@stellar/freighter-api';

export const RPC_URL: string =
  (import.meta as any).env?.VITE_RPC_URL || 'https://soroban-testnet.stellar.org';
export const DEFAULT_CONTRACT_ID: string =
  (import.meta as any).env?.VITE_VAULT_CONTRACT_ID || '';
export const NETWORK_PASSPHRASE = Networks.TESTNET;
const STROOPS = 10_000_000n;

export const server = new rpc.Server(RPC_URL);

export function xlmToStroops(xlm: number): bigint {
  return BigInt(Math.round(xlm * Number(STROOPS)));
}
export function stroopsToXlm(v: bigint | number | string): number {
  return Number(BigInt(v)) / Number(STROOPS);
}

const addr = (a: string) => new Address(a).toScVal();
const i128 = (v: bigint) => nativeToScVal(v, { type: 'i128' });
const u64 = (v: bigint) => nativeToScVal(v, { type: 'u64' });
const addrVec = (list: string[]) => xdr.ScVal.scvVec(list.map(addr));

/** Connect Freighter and verify it is on testnet. Throws with a clear
 *  message (demo mode stays available) when Freighter is absent. */
export async function connectFreighter(): Promise<string> {
  const conn = await isConnected();
  if (!conn.isConnected) throw new Error('Freighter not detected — install the Freighter extension, or keep using demo mode.');
  const access = await requestAccess();
  if (access.error || !access.address) throw new Error(access.error?.message || 'Freighter access denied.');
  const net = await getNetwork();
  if (net.networkPassphrase !== NETWORK_PASSPHRASE) {
    throw new Error(`Freighter is on "${net.network}", switch it to Testnet.`);
  }
  return access.address;
}

async function buildTx(source: string, contractId: string, method: string, args: xdr.ScVal[]) {
  const account = await server.getAccount(source);
  const contract = new Contract(contractId);
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();
}

/** Read-only call via simulateTransaction — no wallet signature needed,
 *  `source` only provides the simulation account. */
export async function readContract(source: string, contractId: string, method: string, args: xdr.ScVal[] = []): Promise<any> {
  const tx = await buildTx(source, contractId, method, args);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`Simulation failed: ${sim.error}`);
  if (!sim.result) throw new Error('Simulation returned no result.');
  return scValToNative(sim.result.retval);
}

/** Write call: build -> prepare (simulate + footprint) -> Freighter sign
 *  -> send -> poll getTransaction until SUCCESS/FAILED. */
export async function writeContract(source: string, contractId: string, method: string, args: xdr.ScVal[]): Promise<{ hash: string; result: any }> {
  const tx = await buildTx(source, contractId, method, args);
  const prepared = await server.prepareTransaction(tx);
  const signed = await signTransaction(prepared.toXDR(), { networkPassphrase: NETWORK_PASSPHRASE, address: source });
  if (signed.error || !signed.signedTxXdr) throw new Error(signed.error?.message || 'Freighter signing cancelled.');
  const signedTx = TransactionBuilder.fromXDR(signed.signedTxXdr, NETWORK_PASSPHRASE);
  const sent = await server.sendTransaction(signedTx as any);
  if (sent.status === 'ERROR') throw new Error(`Send failed: ${JSON.stringify(sent.errorResult ?? sent)}`);
  // PENDING / DUPLICATE / TRY_AGAIN_LATER: keep polling; NOT_FOUND early
  // on is normal propagation delay, not a failure.
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const got = await server.getTransaction(sent.hash);
    if (got.status === 'SUCCESS') {
      return { hash: sent.hash, result: got.returnValue ? scValToNative(got.returnValue) : null };
    }
    if (got.status === 'FAILED') throw new Error(`Transaction failed on-chain: ${sent.hash}`);
  }
  throw new Error(`Timed out waiting for ${sent.hash} — check it on the explorer.`);
}

// ---- Vault-specific helpers (amounts in XLM at this layer) ----
export const vaultOwner = (source: string, id: string) => readContract(source, id, 'owner');
export const vaultBalanceXlm = async (source: string, id: string) =>
  stroopsToXlm(await readContract(source, id, 'vault_balance'));
export const remainingTodayXlm = async (source: string, id: string, agent: string) =>
  stroopsToXlm(await readContract(source, id, 'remaining_today', [addr(agent)]));
export const deposit = (owner: string, id: string, xlm: number) =>
  writeContract(owner, id, 'deposit', [i128(xlmToStroops(xlm))]);
export const setAgentPolicy = (owner: string, id: string, agent: string, perTxXlm: number, dailyXlm: number, merchants: string[], expiresAtSec: number) =>
  writeContract(owner, id, 'set_agent_policy', [
    addr(agent), i128(xlmToStroops(perTxXlm)), i128(xlmToStroops(dailyXlm)),
    addrVec(merchants), u64(BigInt(expiresAtSec)),
  ]);
export const pay = (agent: string, id: string, merchant: string, xlm: number) =>
  writeContract(agent, id, 'pay', [addr(agent), addr(merchant), i128(xlmToStroops(xlm))]);
export const revokeAgent = (owner: string, id: string, agent: string) =>
  writeContract(owner, id, 'revoke_agent', [addr(agent)]);

export const explorerTx = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const explorerContract = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;
