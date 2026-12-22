
#![no_std]
//! Agent Allowance Vault: an owner-funded Soroban vault that lets an AI
//! agent's session key pay whitelisted merchants within hard on-chain limits.
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, symbol_short, token, Address, Env, Vec};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidAmount = 3,
    NoPolicy = 4,
    AgentRevoked = 5,
    PolicyExpired = 6,
    MerchantNotWhitelisted = 7,
    PerTxLimitExceeded = 8,
    DailyLimitExceeded = 9,
    InsufficientVaultBalance = 10,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub per_tx_limit: i128,
    pub daily_limit: i128,
    pub merchants: Vec<Address>,
    pub expires_at: u64,
    pub revoked: bool,
    pub spent_today: i128,
    pub day: u64,
}

#[contracttype]
enum DataKey { Owner, Token, Policy(Address) }

const DAY_SECS: u64 = 86_400;

#[contract]
pub struct AgentAllowanceVault;

#[contractimpl]
impl AgentAllowanceVault {
    pub fn initialize(env: Env, owner: Address, token: Address) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Owner) { return Err(Error::AlreadyInitialized); }
        owner.require_auth();
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage().instance().set(&DataKey::Token, &token);
        env.events().publish((symbol_short!("init"), owner), token);
        Ok(())
    }

    pub fn deposit(env: Env, amount: i128) -> Result<(), Error> {
        let owner = Self::owner(env.clone())?;
        owner.require_auth();
        if amount <= 0 { return Err(Error::InvalidAmount); }
        Self::token_client(&env)?.transfer(&owner, &env.current_contract_address(), &amount);
        env.events().publish((symbol_short!("deposit"), owner), amount);
        Ok(())
    }

    pub fn set_agent_policy(env: Env, agent: Address, per_tx_limit: i128, daily_limit: i128,
        merchants: Vec<Address>, expires_at: u64) -> Result<(), Error> {
        let owner = Self::owner(env.clone())?;
        owner.require_auth();
        if per_tx_limit <= 0 || daily_limit < per_tx_limit { return Err(Error::InvalidAmount); }
        let today = env.ledger().timestamp() / DAY_SECS;
        // Preserve today's spend when the owner tightens an existing policy,
        // so re-setting limits cannot reset the daily counter.
        let (spent_today, day) = match Self::policy(env.clone(), agent.clone()) {
            Ok(p) if p.day == today => (p.spent_today, p.day),
            _ => (0, today),
        };
        let policy = Policy { per_tx_limit, daily_limit, merchants, expires_at, revoked: false, spent_today, day };
        env.storage().persistent().set(&DataKey::Policy(agent.clone()), &policy);
        env.events().publish((symbol_short!("policy"), agent), (per_tx_limit, daily_limit, expires_at));
        Ok(())
    }

    /// Agent entry point. Every guard is enforced on-chain; a rejected
    /// payment returns a typed error and moves no funds.
    pub fn pay(env: Env, agent: Address, merchant: Address, amount: i128) -> Result<i128, Error> {
        agent.require_auth();
        if amount <= 0 { return Err(Error::InvalidAmount); }
        let mut policy = Self::policy(env.clone(), agent.clone())?;
        let now = env.ledger().timestamp();
        if policy.revoked { return Err(Error::AgentRevoked); }
        if now > policy.expires_at { return Err(Error::PolicyExpired); }
        if !policy.merchants.contains(&merchant) { return Err(Error::MerchantNotWhitelisted); }
        if amount > policy.per_tx_limit { return Err(Error::PerTxLimitExceeded); }
        let today = now / DAY_SECS;
        if policy.day != today { policy.day = today; policy.spent_today = 0; }
        if policy.spent_today + amount > policy.daily_limit { return Err(Error::DailyLimitExceeded); }
        let client = Self::token_client(&env)?;
        if client.balance(&env.current_contract_address()) < amount { return Err(Error::InsufficientVaultBalance); }
        policy.spent_today += amount;
        env.storage().persistent().set(&DataKey::Policy(agent.clone()), &policy);
        client.transfer(&env.current_contract_address(), &merchant, &amount);
        env.events().publish((symbol_short!("paid"), agent, merchant), (amount, policy.spent_today));
        Ok(policy.daily_limit - policy.spent_today)
    }

    pub fn revoke_agent(env: Env, agent: Address) -> Result<(), Error> {
        let owner = Self::owner(env.clone())?;
        owner.require_auth();
        let mut policy = Self::policy(env.clone(), agent.clone())?;
        policy.revoked = true;
        env.storage().persistent().set(&DataKey::Policy(agent.clone()), &policy);
        env.events().publish((symbol_short!("revoked"), agent), ());
        Ok(())
    }

    pub fn withdraw(env: Env, amount: i128) -> Result<(), Error> {
        let owner = Self::owner(env.clone())?;
        owner.require_auth();
        if amount <= 0 { return Err(Error::InvalidAmount); }
        let client = Self::token_client(&env)?;
        if client.balance(&env.current_contract_address()) < amount { return Err(Error::InsufficientVaultBalance); }
        client.transfer(&env.current_contract_address(), &owner, &amount);
        env.events().publish((symbol_short!("withdraw"), owner), amount);
        Ok(())
    }

    pub fn owner(env: Env) -> Result<Address, Error> {
        env.storage().instance().get(&DataKey::Owner).ok_or(Error::NotInitialized)
    }
    pub fn token(env: Env) -> Result<Address, Error> {
        env.storage().instance().get(&DataKey::Token).ok_or(Error::NotInitialized)
    }
    pub fn policy(env: Env, agent: Address) -> Result<Policy, Error> {
        env.storage().persistent().get(&DataKey::Policy(agent)).ok_or(Error::NoPolicy)
    }
    pub fn vault_balance(env: Env) -> Result<i128, Error> {
        Ok(Self::token_client(&env)?.balance(&env.current_contract_address()))
    }
    pub fn remaining_today(env: Env, agent: Address) -> Result<i128, Error> {
        let p = Self::policy(env.clone(), agent)?;
        let today = env.ledger().timestamp() / DAY_SECS;
        Ok(if p.day == today { p.daily_limit - p.spent_today } else { p.daily_limit })
    }
    fn token_client(env: &Env) -> Result<token::Client<'_>, Error> {
        Ok(token::Client::new(env, &Self::token(env.clone())?))
    }
}
mod test;
