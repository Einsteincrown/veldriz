# Diana vault integration

Payment decisions execute on Diana through the deployed VeldrizVault; there is no simulated execution mode. The API prepares the vault approval data, and the connected wallet signs the EIP-712 approval and submits the contract transaction. The API verifies the mined transaction before recording it. The wallet must be the vault's configured `decisionSigner`; its private key never leaves the wallet.

## Configure the local service

Add or update these values (use the deployed address from your deployment output):

```dotenv
QORECHAIN_CONTRACT_ADDRESS=0x62deaF68b1Ae84C3519FC430Ea62b5fA19D18769
```

The connected QoreX EVM wallet must match the deployed vault's `decisionSigner`. The API reads the deployed signer address and rejects signatures from any other account. `DEPLOYER_MNEMONIC` remains private and is only needed by the separate deployment and vault-management scripts. Restart `npm.cmd start` after changing `.env`; the already-running server does not reload environment values. Do not commit or share `.env`.

Verify the contract address against the deployment output and run `npm.cmd run vault:diana -- status`. Start the service and check `http://localhost:8787/v1/execution`; execute only when it reports `mode: "onchain"` and `ready: true`. If the RPC is unavailable or the vault address is missing, payment execution stays unavailable and no local execution record is created.

## Prepare the vault

Check the current on-chain configuration:

```powershell
npm.cmd run vault:diana -- status
```

The deployed vault starts with no allowed destinations and zero balance. For each administrative transaction, first open a fresh bounded EVM window, then run exactly one operation:

```powershell
npm.cmd run window:diana:open
npm.cmd run vault:diana -- allow 0xRECIPIENT_EVM_ADDRESS
```

To fund the vault, open a new window, then send Diana QOR from the configured owner wallet to the contract using the helper:

```powershell
npm.cmd run window:diana:open
npm.cmd run vault:diana -- fund 0.1
```

`fund 0.1` is an example amount in QOR. The window helper is configured for a 1 QOR maximum value including fees; choose an amount below that limit. Verify the vault address and Diana network in `status`. To inspect the allowlist and resulting balance, run `status` again.

Each `setAllowedDestination` call increments the contract policy version. The API reads the current version for every approval, so the signed payment matches the active on-chain policy.

## Make a payment decision

Create evidence and a decision from `/app`. For an on-chain payment decision, use:

- action type: `transfer`, `payment`, or `pay`
- currency: `QOR`
- amount: positive decimal QOR, no greater than the contract's 0.01 QOR cap
- destination: an EVM address already allowed in the vault
- at least one current evidence record

The backend rechecks the evidence snapshot and decision policy, checks the vault pause state, destination allowlist, maximum payment, and policy version, then returns the EIP-712 approval payload. QoreX prompts you to sign that approval and then prompts again to send `executePayment`. The EVM wallet must be connected to the Diana chain and match the vault's `decisionSigner`. QoreX opens/manages the EVM authorization window as part of approving the transaction; when using MetaMask, open a matching account's window in QoreX first. The EIP-712 signature does not consume the transaction window, but the EVM transaction does.

If the browser closes after wallet submission, the transaction hash is kept in that browser's local storage. Reopen the same decision and choose execute again to check for confirmation without sending a second transaction.

## Boundaries

- `/v1/execution` reports the selected adapter and whether the vault is ready.
- `GET /v1/network` remains a read-only RPC status check.
- Execution is a real Diana EVM transaction only when `/v1/execution` reports `ready: true`.
- The API never signs or broadcasts the payment. The connected wallet signs the approval and transaction; the API verifies the transaction receipt and matching vault event before recording execution.
- Evidence freshness is checked by the local backend; the contract enforces signature validity, expiry, replay protection, revocation, allowlist, payment cap, and policy version.
- The app is a single-user local prototype without API authentication. Keep it bound to loopback and do not expose it to a network.
