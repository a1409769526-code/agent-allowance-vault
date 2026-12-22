
#![cfg(test)]
use super::*;
use soroban_sdk::{testutils::{Address as _, Ledger}, token::{StellarAssetClient, TokenClient}};

struct Fixture { env: Env, client: AgentAllowanceVaultClient<'static>, token: TokenClient<'static>,
    owner: Address, agent: Address, merchant: Address, stranger: Address }
fn setup() -> Fixture {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_700_000_000);
    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let merchant = Address::generate(&env);
    let stranger = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(owner.clone());
    let token = TokenClient::new(&env, &sac.address());
    StellarAssetClient::new(&env, &sac.address()).mint(&owner, &1_000);
    let id = env.register(AgentAllowanceVault, ());
    let client = AgentAllowanceVaultClient::new(&env, &id);
    client.initialize(&owner, &sac.address());
    client.deposit(&500);
    let mut merchants = Vec::new(&env);
    merchants.push_back(merchant.clone());
    client.set_agent_policy(&agent, &100, &150, &merchants, &(1_700_000_000 + 7 * 86_400));
    Fixture { env, client, token, owner, agent, merchant, stranger }
}

#[test] fn happy_path_pay_and_receipt_state() {
    let f = setup();
    assert_eq!(f.client.pay(&f.agent, &f.merchant, &60), 90);
    assert_eq!(f.token.balance(&f.merchant), 60);
    assert_eq!(f.client.vault_balance(), 440);
    assert_eq!(f.client.remaining_today(&f.agent), 90);
}
#[test] fn per_tx_limit_blocks() {
    let f = setup();
    assert_eq!(f.client.try_pay(&f.agent, &f.merchant, &101), Err(Ok(Error::PerTxLimitExceeded)));
    assert_eq!(f.token.balance(&f.merchant), 0);
}
#[test] fn daily_limit_blocks_second_payment() {
    let f = setup();
    f.client.pay(&f.agent, &f.merchant, &100);
    assert_eq!(f.client.try_pay(&f.agent, &f.merchant, &51), Err(Ok(Error::DailyLimitExceeded)));
}
#[test] fn whitelist_blocks_stranger() {
    let f = setup();
    assert_eq!(f.client.try_pay(&f.agent, &f.stranger, &10), Err(Ok(Error::MerchantNotWhitelisted)));
}
#[test] fn expiry_blocks() {
    let f = setup();
    f.env.ledger().set_timestamp(1_700_000_000 + 8 * 86_400);
    assert_eq!(f.client.try_pay(&f.agent, &f.merchant, &10), Err(Ok(Error::PolicyExpired)));
}
#[test] fn revoke_blocks_and_owner_withdraws() {
    let f = setup();
    f.client.revoke_agent(&f.agent);
    assert_eq!(f.client.try_pay(&f.agent, &f.merchant, &10), Err(Ok(Error::AgentRevoked)));
    f.client.withdraw(&500);
    assert_eq!(f.client.vault_balance(), 0);
    assert_eq!(f.token.balance(&f.owner), 1_000);
}
#[test] fn new_day_resets_daily_spend() {
    let f = setup();
    f.client.pay(&f.agent, &f.merchant, &100);
    f.env.ledger().set_timestamp(1_700_000_000 + 86_400);
    assert_eq!(f.client.remaining_today(&f.agent), 150);
    assert_eq!(f.client.pay(&f.agent, &f.merchant, &100), 50);
}
#[test] fn resetting_policy_does_not_reset_spend() {
    let f = setup();
    f.client.pay(&f.agent, &f.merchant, &100);
    let mut m = Vec::new(&f.env); m.push_back(f.merchant.clone());
    f.client.set_agent_policy(&f.agent, &100, &150, &m, &(1_700_000_000 + 7 * 86_400));
    assert_eq!(f.client.remaining_today(&f.agent), 50);
}
