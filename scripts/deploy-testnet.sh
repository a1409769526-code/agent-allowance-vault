#!/usr/bin/env bash
# Deploy Agent Allowance Vault to Stellar TESTNET and run the demo flow.
# No real funds: identities are Friendbot-funded testnet accounts only.
# Prereqs: Rust + wasm32v1-none target, Stellar CLI >= 25.
# Usage: ./scripts/deploy-testnet.sh
set -euo pipefail
cd "$(dirname "$0")/.."

NET=testnet
RPC=https://soroban-testnet.stellar.org
PASSPHRASE="Test SDF Network ; September 2015"
stellar network add "$NET" --rpc-url "$RPC" --network-passphrase "$PASSPHRASE" 2>/dev/null || true

ensure_identity() {
  local name="$1"
  if ! stellar keys address "$name" >/dev/null 2>&1; then
    stellar keys generate "$name" --network "$NET" --fund || true
  fi
  local addr
  addr="$(stellar keys address "$name")"
  # Friendbot via curl as a fallback (CLI funding can fail behind proxies).
  # Already-funded accounts return an error here, which is fine.
  curl -s "https://friendbot.stellar.org/?addr=$addr" >/dev/null || true
  echo "$name $addr"
}

ensure_identity aav-owner
ensure_identity aav-agent
ensure_identity aav-merchant
OWNER="$(stellar keys address aav-owner)"
AGENT="$(stellar keys address aav-agent)"
MERCHANT="$(stellar keys address aav-merchant)"

stellar contract build
WASM=target/wasm32v1-none/release/agent_allowance_vault.wasm
CONTRACT_ID="$(stellar contract deploy --wasm "$WASM" --source aav-owner --network "$NET")"
echo "Vault contract ID: $CONTRACT_ID"
echo "Explorer: https://stellar.expert/explorer/testnet/contract/$CONTRACT_ID"

TOKEN="$(stellar contract id asset --asset native --network "$NET")"
invoke() { # source, then contract fn + args
  local src="$1"; shift
  stellar contract invoke --id "$CONTRACT_ID" --source "$src" --network "$NET" -- "$@"
}

invoke aav-owner initialize --owner "$OWNER" --token "$TOKEN"
echo "Initialized with native XLM token $TOKEN"

# Demo flow (amounts in stroops; 1 XLM = 10^7 stroops):
# deposit 20 XLM, policy per-tx 5 / daily 10 XLM, merchant whitelisted.
invoke aav-owner deposit --amount 200000000
EXPIRY=$(( $(date +%s) + 7*86400 ))
invoke aav-owner set_agent_policy --agent "$AGENT" \
  --per_tx_limit 50000000 --daily_limit 100000000 \
  --merchants "[\"$MERCHANT\"]" --expires_at "$EXPIRY"
echo "Policy set: agent $AGENT, per-tx 5 XLM, daily 10 XLM, expiry $EXPIRY"

echo "Agent pays merchant 3 XLM (within policy, expect success):"
invoke aav-agent pay --agent "$AGENT" --merchant "$MERCHANT" --amount 30000000

echo "Agent tries 6 XLM (over per-tx limit, expect typed rejection):"
invoke aav-agent pay --agent "$AGENT" --merchant "$MERCHANT" --amount 60000000 || \
  echo "Rejected as expected (PerTxLimitExceeded); no funds moved."

invoke aav-owner revoke_agent --agent "$AGENT"
echo "Agent revoked by owner."
echo "CONTRACT_ID=$CONTRACT_ID"
echo "OWNER=$OWNER"
echo "AGENT=$AGENT"
echo "MERCHANT=$MERCHANT"
