# Veldriz

Veldriz is an evidence-bound authorization backend for autonomous agents. A decision snapshots the exact versions of its supporting evidence; any later evidence update or revocation invalidates pending approvals. Policy limits are rechecked at execution time.

## Run

Requires Node.js 20 or newer. Install the project dependencies with `npm install` before starting the API and workspace.

```sh
npm start
```

The server listens on `http://localhost:8787` by default. Open `/` for the product landing page and `/app` for the API-backed workspace. Set `PORT` to change the port and `VELDRIZ_DATA_DIR` to change where its JSON state files are stored. See [docs/frontend-api-map.md](docs/frontend-api-map.md) for implemented API surfaces and unavailable backend features.

## API flow

1. `POST /v1/agents` — register an agent with a stable `id`, `name`, and optional `description`. New decision requests require an active registered agent ID. The registry groups requests but does not authenticate API callers.
2. `POST /v1/evidence` — register evidence with `source`, `content`, and optional `metadata`.
3. `POST /v1/decisions` — submit `agentId`, `action` (`{type, amount?, currency?, destination?}`), `evidenceIds`, and optional `policy` (`maxAmount`, `currency`, `allowedDestinations`). The service records an immutable evidence snapshot and issues a pending approval only when the agent is active, references are current, and policy permits the action.
4. `POST /v1/evidence/:id/revoke` — revoke a record; pending decisions using it are invalidated.
5. `POST /v1/decisions/:id/execute` — recheck evidence and policy, then submit a real payment to the configured Diana vault. If the vault is not ready, execution fails and the decision remains pending. Repeated successful requests return the existing result.

Useful read endpoints: `GET /health`, `GET /v1/execution`, `GET /v1/evidence/:id`, `GET /v1/decisions/:id`, and `GET /v1/ledger`.

`GET /v1/network` checks the configured Diana EVM JSON-RPC endpoint, expected chain ID `9800` (`0x2648`), and latest block. The default endpoint is `https://evm-testnet.qore.host`; override it with `QORECHAIN_RPC_URL`.

Errors use JSON `{ "error": { "code", "message" } }`. Request bodies are limited to 1 MiB. State updates are persisted atomically to local JSON files; this is a single-process prototype, not production storage.

## Architecture and next integration seam

`src/domain.js` owns evidence, decision, and policy rules. `src/store.js` provides atomic local persistence. `src/server.js` exposes the HTTP API. `src/qorechain.js` checks Diana EVM JSON-RPC network identity and block height. `src/chain-adapter.js` signs EIP-712 approvals and submits payments to the configured vault. There is no simulated execution adapter.

The service supports version tracking, decision invalidation, and QoreChain Diana EVM payment execution when the vault and signer are configured and ready. It does not use post-quantum signatures for EVM approvals or run an autonomous agent. The backend uses the configured local mnemonic for EIP-712 signing and transaction submission; the QoreChain EVM authorization window gates each transaction. Workspace data is persisted locally as JSON. See [Diana vault integration](docs/onchain-integration.md) for setup and operational boundaries.

## QoreX hybrid transaction demo

The hardware-wallet flow is independent of the Diana EVM vault and does not require QoreX to replace or wrap the companion app. QoreX is connected separately for Quantum Pass eligibility. Start Veldriz and open [the QoreX Diana demo](http://localhost:8787/qorex-demo), connect QoreX, enter a recipient and a small amount in `uqor`, then approve the decoded native transfer in QoreX. The app calls `window.qorex.native.signAndBroadcast` on `qorechain-diana` and displays the returned hash, explorer link, and QoreX `shield` status. Only present a transaction as hybrid-signed when QoreX reports `shielded`.

Before recording the demo, confirm the connected sending address is the QoreX address linked for the project or one listed under **Testnet addresses** on the project page. In the video, show the QoreX connection on the demo site, the transaction review and approval in QoreX, and the confirmed transaction on [explore.qore.network](https://explore.qore.network/). A memo is not proof of hybrid signing.

**Confirmed Diana testnet transaction:** _Pending a QoreX-approved broadcast from an eligible project address._ Add the confirmed transaction hash here before submitting; do not use a fabricated or unrelated hash.

The QoreX demo is a small Veldriz page and is separate from the main companion-wallet/EVM vault flow. The official `create-qorechain-dapp` scaffold could not be fetched in this environment, so its generated project is not yet present in this repository. To generate the official starter when npm registry access is available, run `npm.cmd exec --yes --package=create-qorechain-dapp@0.14.0 -- create-qorechain-dapp apps/qorechain-starter --template fullstack-web --network testnet --yes --no-install`, then retain the scaffold in `apps/qorechain-starter` and include the QoreX connection/send flow in it.

## QoreChain Diana contract

`contracts/VeldrizVault.sol` is the first contract prototype. It holds native QOR, allows an owner to set a decision signer and destination allowlist, caps each payment, and only executes single-use EIP-712 approvals bound to a decision ID and evidence snapshot hash. The contract checks expiry, replay, revocation, the current policy version, destination, and amount. The signer is responsible for checking evidence is still current before signing; if it changes, revoke the decision or issue no signature. This is a deliberate split: the contract verifies authorization and commitments while the backend monitors source evidence.

The contract is ready to compile and deploy with Foundry (`forge build`, then `forge create contracts/VeldrizVault.sol:VeldrizVault --rpc-url https://evm-testnet.qore.host --chain 9800 --private-key "$DEPLOYER_KEY" --constructor-args "$DECISION_SIGNER" "$MAX_PAYMENT_WEI" --broadcast`). Use a dedicated Diana test account only. In QoreX, select its coin-60 Ethereum account, ensure the same key is used by Foundry, register the ML-DSA-87 key and open a bounded EVM authorization window before broadcasting. Never put a recovery phrase or private key in this repository. Constructor arg `MAX_PAYMENT_WEI` is the per-payment native QOR limit in 18-decimal EVM units. Add destinations and fund the deployed contract before payments.

For this deployment, `deploy-diana.ps1` checks that the RPC is on Diana (chain ID `9800`), builds the contract, then prompts for the dedicated testnet deployer private key without saving it. Run it from PowerShell after installing Foundry, funding the deployer, and opening its bounded EVM authorization window in QoreX. It uses the decision signer derived from `qor1kg0ral7fdc8heu7jzm5fjwmtkhewr905l227s6` and a maximum payment of `0.01 QOR` (`10000000000000000` wei). Keep the deployer key private. Save the deployed contract address printed by Foundry; then set allowed destinations and fund the vault.

### Hardhat deployment alternative

Hardhat is also supported. Install project dependencies with `npm install`, copy `.env.example` to `.env`, and set `DEPLOYER_MNEMONIC` locally to a dedicated funded Diana test wallet recovery phrase. Hardhat derives the coin-60 account at `m/44'/60'/0'/0/0`; the script refuses deployment unless that account matches the wallet represented by `qor1kg0ral7fdc8heu7jzm5fjwmtkhewr905l227s6`. The script derives the contract's EVM signer address directly from that native address. Open that account's EVM authorization window in QoreX first. Then run `npm run deploy:diana`. The script checks chain ID 9800 and prints the deployer, balance, transaction hash, and deployed vault address. The phrase remains on your machine and `.env` is ignored by Git. QoreX authorizes the EVM window but does not sign Hardhat transactions; the local Hardhat process derives and signs with the phrase. Do not paste the phrase into chat. After deployment, add allowed destinations and fund the vault.

If the QoreX extension cannot open the EVM window, the project includes a local QoreChain SDK helper. After `npm install` has completed, use PowerShell: `npm.cmd run window:diana:status` to inspect the account's PQC key and current window, then `npm.cmd run window:diana:open` to register the canonical key only if missing and open a 600-block window for one EVM transaction with a 1 QOR maximum value including fees. It derives from `DEPLOYER_MNEMONIC` and refuses if the phrase resolves to a different account or a different PQC key is already registered. After it reports the window is live, run `npm.cmd run deploy:diana` promptly; the window has a one-transaction limit. Never share or commit the phrase.

QoreChain Diana's docs confirm ordinary Solidity/EVM deployment on chain ID 9800 and require both the account's registered PQC key and an open EVM authorization window for EVM transactions. The native-lane PQC authorization gates EVM transaction admission; this contract's approvals are EIP-712 secp256k1 signatures. It does not claim that the approval signature itself is post-quantum. Sources: [EVM Development](https://docs.qorechain.io/developer-guide/evm-development/), [Wallet Setup](https://docs.qorechain.io/getting-started/wallet-setup/), [Deploy on QoreChain in 5 Minutes](https://docs.qorechain.io/getting-started/deploy-in-5-minutes/).
