
import {useMemo,useState} from 'react';
import {evaluatePay,MERCHANTS,Policy} from './vault';
import {DEFAULT_CONTRACT_ID,RPC_URL,connectFreighter,explorerContract,vaultBalanceXlm,vaultOwner} from './stellar';

interface LogLine{kind:'info'|'ok'|'block';text:string}
const initialPolicy:Policy={perTxLimit:1,dailyLimit:5,merchants:['data-api','compute-api'],expiresAt:Date.now()+7*864e5,revoked:false,spentToday:0};

export default function App(){
  const [balance,setBalance]=useState(20);
  const [policy,setPolicy]=useState<Policy>(initialPolicy);
  const [merchant,setMerchant]=useState('data-api');
  const [amount,setAmount]=useState(0.5);
  const [log,setLog]=useState<LogLine[]>([{kind:'info',text:'Demo mode: local mirror of the Soroban rules. Deploy to testnet with scripts/deploy-testnet.sh for on-chain receipts.'}]);
  const [contractId,setContractId]=useState(DEFAULT_CONTRACT_ID);
  const [wallet,setWallet]=useState('');
  const [live,setLive]=useState('Not connected. Demo mode below needs no wallet.');
  const remaining=useMemo(()=>Math.max(0,policy.dailyLimit-policy.spentToday),[policy]);
  async function connect(){
    try{const a=await connectFreighter();setWallet(a);setLive(`Freighter connected (testnet): ${a}`);push('ok',`Freighter connected: ${a}`);}
    catch(e:any){setLive(e.message);push('block',e.message);}
  }
  async function readLive(){
    if(!contractId){setLive('Set a deployed testnet Contract ID first (VITE_VAULT_CONTRACT_ID or the field above).');return;}
    if(!wallet){setLive('Connect Freighter first — its account is the simulation source for reads.');return;}
    try{
      const [owner,bal]=await Promise.all([vaultOwner(wallet,contractId),vaultBalanceXlm(wallet,contractId)]);
      setLive(`On-chain vault balance: ${bal} XLM · owner ${owner}`);
      push('ok',`RPC read vault_balance = ${bal} XLM (owner ${owner})`);
    }catch(e:any){setLive(`RPC read failed: ${e.message}`);push('block',`RPC read failed: ${e.message}`);}
  }
  const push=(kind:LogLine['kind'],text:string)=>setLog(l=>[{kind,text},...l].slice(0,30));

  // x402-style flow: agent calls a paid API, gets HTTP 402, pays from the
  // vault within policy, then retries and receives the data.
  function agentBuy(){
    push('info',`Agent → GET /paid-data (${merchant})`);
    push('info',`API → HTTP 402 Payment Required: ${amount} XLM`);
    const r=evaluatePay(policy,merchant,amount,balance);
    if(!r.ok){push('block',`Vault contract rejected payment: ${r.reason}. No funds moved.`);return;}
    setBalance(b=>+(b-amount).toFixed(7));
    setPolicy(p=>({...p,spentToday:+(p.spentToday+amount).toFixed(7)}));
    push('ok',`Vault paid ${amount} XLM to ${merchant}. Remaining today: ${r.remaining.toFixed(2)} XLM.`);
    push('ok','Agent retries with payment receipt → HTTP 200, data delivered.');
  }
  function reset(){setBalance(20);setPolicy({...initialPolicy,expiresAt:Date.now()+7*864e5});setLog([{kind:'info',text:'Demo reset.'}]);}

  return <main>
    <header><h1>Agent Allowance Vault</h1><p>Hard on-chain spending limits for AI agents on Stellar. The agent can pay — but only this much, only here, only until you say stop.</p></header>
    <section className="card"><h2>Live testnet vault (Freighter + Soroban RPC)</h2>
      <p className="hint">RPC: {RPC_URL} · writes are signed in Freighter; reads use simulateTransaction.</p>
      <label>Vault Contract ID<input value={contractId} onChange={e=>setContractId(e.target.value.trim())} placeholder="C… (from scripts/deploy-testnet.sh)"/></label>
      <button className="primary" onClick={connect}>Connect Freighter</button>
      <button onClick={readLive}>Read vault balance on-chain</button>
      {contractId&&<p className="hint"><a href={explorerContract(contractId)} target="_blank" rel="noreferrer">View contract on stellar.expert (testnet)</a></p>}
      <p>{live}</p>
    </section>
    <section className="grid">
      <div className="card"><h2>Owner dashboard</h2>
        <p>Vault balance: <b>{balance.toFixed(2)} XLM</b> (testnet)</p>
        <label>Per-transaction limit (XLM)<input type="number" step="0.1" value={policy.perTxLimit} onChange={e=>setPolicy({...policy,perTxLimit:+e.target.value})}/></label>
        <label>Daily limit (XLM)<input type="number" step="0.5" value={policy.dailyLimit} onChange={e=>setPolicy({...policy,dailyLimit:+e.target.value})}/></label>
        <p>Spent today: {policy.spentToday.toFixed(2)} / {policy.dailyLimit} XLM · Remaining: <b>{remaining.toFixed(2)}</b></p>
        <p>Status: {policy.revoked?<b className="bad">Revoked</b>:<b className="good">Active</b>}</p>
        <button onClick={()=>{setPolicy({...policy,revoked:true});push('block','Owner revoked the agent session key.');}}>Revoke agent</button>
        <button onClick={reset}>Reset demo</button>
      </div>
      <div className="card"><h2>Agent simulator (x402 flow)</h2>
        <label>Merchant<select value={merchant} onChange={e=>setMerchant(e.target.value)}>{MERCHANTS.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
        <label>Price (XLM)<input type="number" step="0.1" value={amount} onChange={e=>setAmount(+e.target.value)}/></label>
        <button className="primary" onClick={agentBuy}>Agent buys data</button>
        <p className="hint">Try 50 XLM (per-tx block), repeat buys past 5 XLM/day (daily block), Random Shop (whitelist block), or revoke then buy.</p>
      </div>
    </section>
    <section className="card"><h2>Receipts &amp; blocked attempts</h2>
      <ul className="log">{log.map((l,i)=><li key={i} className={l.kind}>{l.text}</li>)}</ul>
    </section>
  </main>;
}
