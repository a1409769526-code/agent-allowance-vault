
// Local mirror of the Soroban policy rules, used by the demo simulator.
// The contract is the source of truth on testnet; this mirror only drives
// the zero-config UI demo (clearly labelled "demo mode" in the UI).
export interface Policy { perTxLimit:number; dailyLimit:number; merchants:string[]; expiresAt:number; revoked:boolean; spentToday:number; }
export type PayResult = { ok:true; remaining:number } | { ok:false; reason:string };
export function evaluatePay(policy:Policy, merchant:string, amount:number, vaultBalance:number, now=Date.now()):PayResult {
  if (amount<=0) return {ok:false,reason:'InvalidAmount'};
  if (policy.revoked) return {ok:false,reason:'AgentRevoked'};
  if (now>policy.expiresAt) return {ok:false,reason:'PolicyExpired'};
  if (!policy.merchants.includes(merchant)) return {ok:false,reason:'MerchantNotWhitelisted'};
  if (amount>policy.perTxLimit) return {ok:false,reason:'PerTxLimitExceeded'};
  if (policy.spentToday+amount>policy.dailyLimit) return {ok:false,reason:'DailyLimitExceeded'};
  if (amount>vaultBalance) return {ok:false,reason:'InsufficientVaultBalance'};
  return {ok:true,remaining:policy.dailyLimit-policy.spentToday-amount};
}
export const MERCHANTS=[{id:'data-api',label:'Data API (whitelisted)'},{id:'compute-api',label:'Compute API (whitelisted)'},{id:'random-shop',label:'Random Shop (not whitelisted)'}];
