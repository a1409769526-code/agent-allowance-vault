# Agent Allowance Vault

**Hard on-chain spending limits for AI agents on Stellar.** An owner funds a Soroban vault and gives an agent's session key an allowance — per-transaction cap, daily cap, merchant whitelist, expiry, instant revocation. The agent can pay for APIs (x402-style HTTP 402 flow) autonomously, but the contract — not a prompt, not a config file — rejects anything outside the policy.

Built for **Stellar Hacks: Full Orbit** (DoraHacks). Testnet only; no real funds anywhere in this repo.

## The problem

AI agents are starting to spend money: paid APIs, data feeds, compute. Giving an agent a funded wallet is terrifying — one prompt injection or runaway loop can drain it. API keys and off-chain rate limits don't help once the agent holds keys. Owners need limits that hold even if the agent is compromised: **enforced by the contract, auditable on-chain, revocable in one transaction.**

## How it works

```mermaid
sequenceDiagram
    participant Owner
    participant Vault as Soroban Vault
    participant Agent
    participant API as Paid API (merchant)
    Owner->>Vault: deposit(XLM) + set_agent_policy(per-tx, daily, whitelist, expiry)
    Agent->>API: GET /paid-data
    API-->>Agent: HTTP 402 Payment Required
    Agent->>Vault: pay(merchant, amount)
    alt within policy
        Vault->>API: transfer(amount) + "paid" event receipt
        Agent->>API: retry with receipt
        API-->>Agent: HTTP 200 data
    else over limit / not whitelisted / expired / revoked
        Vault-->>Agent: typed error, no funds move
    end
    Owner->>Vault: revoke_agent() / withdraw() anytime
```

Key safety details:

- **Daily counter can't be reset by re-setting policy** — tightening limits mid-day preserves today's spend.
- **Typed errors** for every rejection (`PerTxLimitExceeded`, `DailyLimitExceeded`, `MerchantNotWhitelisted`, `PolicyExpired`, `AgentRevoked`, …) so agent frameworks can react programmatically.
- **Events as receipts**: `init`, `deposit`, `policy`, `paid`, `revoked`, `withdraw`.

## Contract interface

| Function | Caller | Description |
|---|---|---|
| `initialize(owner, token)` | owner | One-time setup with a SAC token (native XLM on testnet) |
| `deposit(amount)` | owner | Fund the vault |
| `set_agent_policy(agent, per_tx_limit, daily_limit, merchants, expires_at)` | owner | Create/update an agent allowance |
| `pay(agent, merchant, amount) -> remaining_today` | agent | Pay a whitelisted merchant within all limits |
| `revoke_agent(agent)` | owner | Kill an agent's permission instantly |
| `withdraw(amount)` | owner | Take funds back |
| `owner() / token() / policy(agent) / vault_balance() / remaining_today(agent)` | anyone | Queries |

## Run it

### Contract tests

```bash
cargo test
```

8 unit tests cover: happy-path payment, per-tx block, daily block, whitelist block, expiry, revocation + owner withdraw, next-day reset, and the policy-reset attack above.

### Deploy to testnet

Prerequisites: Rust with the Soroban wasm target and the [Stellar CLI](https://developers.stellar.org/docs/tools/cli).

```bash
./scripts/deploy-testnet.sh
# Friendbot-funds owner/agent/merchant testnet identities, builds, deploys,
# initializes, deposits 20 XLM, sets a 5/10 XLM policy, pays 3 XLM,
# shows a 6 XLM payment rejected, then revokes the agent.
```

Contract ID (testnet): `CBL6HZMZ3QT3HOUK375D6PHZZ2SD65HMTG5HO3KN4R7DNDFOZ5ASNHWS`
Explorer: https://stellar.expert/explorer/testnet/contract/CBL6HZMZ3QT3HOUK375D6PHZZ2SD65HMTG5HO3KN4R7DNDFOZ5ASNHWS

Demo transactions (2026-12-21, testnet):
- Deploy: `9b4750fb81749b6623e86816cabd31fd960214512168a61cb1afab5d1d6dc03d`
- Initialize: `dd7497300c201be7d03221e3118e24a35a8cab7a407b9e53421f173416ec1049`
- Deposit 20 XLM: `ed05976be08940d0c415e771b1c3637713816be2b1c986fbbac021eeae4fbac5`
- Set policy (5/10 XLM): `6b4edf51ae46027988fe2db7113e598accfb025c13d971c46604b2d3009183b0`
- Agent pay 3 XLM (success): `e66aca0b3b6ab0fedec58485271f93bf7df7248031a237f40125530f55274fbd`
- Agent pay 6 XLM: rejected in simulation (per-tx limit), no funds moved
- Revoke agent: `b94a6e410ec94ea430ea969571456a508a51a64fa5d3dd7e1aec8485c7fe1500`

Wasm built and verified locally (stellar-cli 26.0.0, soroban-sdk 25):
`agent_allowance_vault.wasm`, 9,285 bytes,
sha256 `cd728e4b0db12d7d7efc4c0bfcb87f45f43fef17f5585bb917cd002378fea622`,
11 exported functions. Contract tests: **8 passed, 0 failed**.

### Frontend (live wiring + zero-config demo)

```bash
cd frontend && npm install
VITE_VAULT_CONTRACT_ID=CBL6HZMZ3QT3HOUK375D6PHZZ2SD65HMTG5HO3KN4R7DNDFOZ5ASNHWS npm run dev   # or paste the ID in the UI
```

The top panel talks to the real testnet contract: Freighter connect
(testnet-checked), RPC reads via `simulateTransaction`, and signed writes
(deposit / set policy / pay / revoke in `src/stellar.ts`) via
prepare → Freighter sign → send → poll. Below it, the owner dashboard +
agent simulator mirror the contract rules locally ("demo mode") so judges
need no wallet or keys. Try: buy for 50 XLM (per-tx block), buy past
5 XLM/day (daily block), pay a non-whitelisted merchant, revoke the agent
and buy again.

![Dashboard](screenshots/dashboard.png)

## Honest status / mocks

- ✅ Soroban contract with full policy enforcement; 8/8 unit tests pass.
- ✅ Frontend wired to Soroban RPC + Freighter (`src/stellar.ts`), and the
  standalone demo simulator runs with no wallet.
- ⚠️ The paid API in the simulator is a mock of the x402 flow; no real HTTP 402 server is included yet.
- ✅ Deployed on testnet with demo tx hashes above.

## Roadmap

- A real x402 paid-API server example that verifies vault receipts.
- Multiple agents per vault UI, allowance templates, and spend alerts.
- Session-key rotation and time-window (e.g. business-hours-only) policies.

## License

MIT
