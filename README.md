# Veldriz

### Evidence changes. Decisions must too.

Veldriz is a local prototype for evidence-bound authorization workflows. It records agent identities, versions evidence, and invalidates pending decisions when their evidence changes. It can submit a real Diana EVM payment through a configured VeldrizVault, but only when the vault, signer, and network are verified at runtime. This repository does not include an autonomous agent runtime or a verified deployment/transaction.

**Workspace:** [open the local app](http://localhost:8787/app) after starting the server · **Landing page:** [localhost:8787](http://localhost:8787/) · **QoreX native transfer demo:** [localhost:8787/qorex-demo](http://localhost:8787/qorex-demo)

There is no hosted demo or demo video committed here. No product screenshots are present in the repository, so this README does not link to placeholder images.

## Contents

- [The problem](#the-problem)
- [What Veldriz does](#what-veldriz-does)
- [Verify the evidence flow](#verify-the-evidence-flow)
- [QoreChain and QoreX](#qorechain-and-qorex)
- [Architecture](#architecture)
- [Decision integrity](#decision-integrity)
- [Integrity Lab](#integrity-lab)
- [Evidence and authorization](#evidence-and-authorization)
- [Dependency-aware invalidation](#dependency-aware-invalidation)
- [Evidence snapshots](#evidence-snapshots)
- [Designed for agent integrations](#designed-for-agent-integrations)
- [API](#api)
- [Engineering decisions](#engineering-decisions)
- [Implementation status](#implementation-status)
- [Technology](#technology)
- [Project layout](#project-layout)
- [Run locally](#run-locally)
- [Deploy to Vercel](#deploy-to-vercel)
- [Tests](#tests)
- [Documentation](#documentation)

## The problem

An approval can become unsafe after it is created. A source record may be corrected or revoked while a decision is still waiting to execute. If the system only remembers that approval was granted, it can act on stale evidence.

Veldriz ties each decision to the specific evidence versions it used. A change invalidates pending decisions, and the service checks the evidence and policy again before attempting execution. The current implementation is a local, single-process prototype: its registry is not caller authentication, and its decision service does not run agents.

## What Veldriz does

The implemented workflow is:

```text
REGISTER → BIND → AUTHORIZE → DETECT → INVALIDATE → RE-EVALUATE
```

1. Register an agent identifier in the local registry.
2. Add evidence and bind a decision to evidence IDs, versions, and digests.
3. Evaluate the request's policy and store it as pending or rejected.
4. Update or revoke evidence; pending decisions that reference it become invalidated.
5. Re-evaluate with current evidence by creating a new decision. An invalidated approval cannot be executed.

The app has no committed screenshots. Screenshots should be added only after capturing the current UI; the previous Integrity Lab page was removed and is not part of this build.

## Verify the evidence flow

These examples were run against the local HTTP API using a temporary data directory. The observed responses showed an agent registered as `active`, evidence version `1`, a decision created as `pending`, and that decision changing to `invalidated` after the evidence was updated to version `2`. The update response returned a new SHA-256 digest. No Diana payment was submitted in this check.

Start Veldriz in one PowerShell window:

```powershell
npm install
npm start
```

Then run this sequence in another PowerShell window. It uses fresh IDs; if you run it again against the same data directory, change the agent ID.

```powershell
$base = 'http://127.0.0.1:8787'
$agent = Invoke-RestMethod -Method Post "$base/v1/agents" -ContentType 'application/json' -Body (@{ id = 'readme-auditor'; name = 'README Auditor' } | ConvertTo-Json)
$evidence = Invoke-RestMethod -Method Post "$base/v1/evidence" -ContentType 'application/json' -Body (@{ source = 'invoice'; content = 'Invoice total is 12 QOR.' } | ConvertTo-Json)
$decision = Invoke-RestMethod -Method Post "$base/v1/decisions" -ContentType 'application/json' -Body (@{ agentId = $agent.id; action = @{ type = 'review'; amount = 12; currency = 'QOR' }; evidenceIds = @($evidence.id) } | ConvertTo-Json -Depth 5)
$decision.status

Invoke-RestMethod -Method Put "$base/v1/evidence/$($evidence.id)" -ContentType 'application/json' -Body (@{ content = 'Invoice total is 15 QOR.' } | ConvertTo-Json) | Out-Null
(Invoke-RestMethod "$base/v1/decisions/$($decision.id)").status
```

Observed status values from the verified sequence:

```text
pending
invalidated
```

To inspect runtime readiness before attempting an on-chain payment, query `GET /v1/execution`. A response with `ready: false` means the adapter could not verify the RPC/vault/signer prerequisites; no local simulated payment is used as a fallback. `GET /v1/network` is a read-only Diana RPC check.

## QoreChain and QoreX

There are two distinct integrations in this repository:

- **Diana EVM vault:** `VeldrizVault.sol` accepts single-use EIP-712 secp256k1 approvals from the configured decision signer. The service submits an EVM transaction only after it verifies the configured Diana vault, signer, chain, policy, destination, and balance-related state. The QoreChain EVM authorization window gates transaction admission, but does not turn the contract's EIP-712 approval into a post-quantum signature.
- **QoreX native demo:** `/qorex-demo` connects to QoreX and calls `window.qorex.native.signAndBroadcast` for a Diana native `MsgSend`. The page reports the returned transaction hash and shield status. QoreX is separate from the companion-wallet workspace; this demo does not wrap or replace that app.

No eligible-address transaction hash, confirmed explorer proof, or demo video is recorded in this repository. Do not infer hybrid signing from a memo or from the EVM authorization window. A submission demo should show QoreX connected on the site, the transaction approved in QoreX, and the confirmed transaction on the testnet explorer; publish the hash only after verifying the sender is linked to the project or listed in the project's Testnet addresses.

The generated `create-qorechain-dapp` starter discussed for the submission is not present in this repository. The custom `/qorex-demo` page is not that generated starter.

## Architecture

```mermaid
flowchart LR
  Browser[Vanilla JS workspace] -->|HTTP JSON| API[src/server.js]
  API --> Domain[src/domain.js]
  Domain --> Store[src/store.js\nlocal JSON files]
  Domain --> Adapter[src/chain-adapter.js]
  Adapter --> RPC[Diana EVM RPC]
  Adapter --> Vault[VeldrizVault.sol]
  QoreX[QoreX dApp browser] -->|native signAndBroadcast| Demo[/qorex-demo page]
  Demo --> Diana[Diana native chain]
```

| Component | Responsibility |
| --- | --- |
| `src/server.js` | Serves the static pages and JSON API on loopback. |
| `src/domain.js` | Validates agent/evidence/decision inputs, checks the implemented policy fields, snapshots evidence, and invalidates pending dependent decisions. |
| `src/store.js` | Persists agents, evidence, decisions, and ledger entries as local JSON with atomic file replacement. It is single-process storage, not a database. |
| `src/chain-adapter.js` | Checks the Diana vault and signer, signs EIP-712 approvals, submits payment transactions, and reconciles an already-used decision. |
| `src/qorechain.js` | Reads the EVM chain ID and latest block from the configured RPC. |
| `contracts/VeldrizVault.sol` | Enforces signer authorization, deadline, replay protection, revocation, destination allowlist, payment cap, pause, and policy version on chain. |
| `public/qorex-demo.*` | Connects QoreX for a separate native Diana transfer flow. |

## Decision integrity

Decision evaluation and on-chain enforcement happen in different places:

| Check | API and connected wallet | Vault contract |
| --- | --- | --- |
| Agent exists and is active | Yes | No |
| Evidence references exist and are current | Yes | No; the contract receives a committed hash |
| `maxAmount`, currency, allowed destinations policy | Yes, on request creation and before execution | Destination allowlist and native QOR amount cap are independently enforced |
| Approval signer | API checks signature; connected wallet signs EIP-712 approval and transaction | Recovers signer from EIP-712 signature and compares with `decisionSigner` |
| Expiry, replay, revocation, pause, policy version | Reads relevant vault state before submission | Enforced in contract |
| Agent authentication | No | No |

```mermaid
stateDiagram-v2
  [*] --> pending: policy passes
  [*] --> rejected: policy fails
  pending --> invalidated: referenced evidence changes or is revoked
  pending --> rejected: policy fails at execution check
  pending --> executed: real vault transaction confirmed
  pending --> pending: execution unavailable or transaction fails
  invalidated --> [*]
  rejected --> [*]
  executed --> [*]
```

## Integrity Lab

The Integrity Lab is **not implemented in the current build**. Its page and scripts were removed; there is no simulated evidence-tampering scenario or lab result to demonstrate. The API evidence-update and invalidation sequence above is a real local application flow, not a mocked lab.

## Evidence and authorization

Evidence requires a source and string content. The service stores a SHA-256 digest of the JSON-serialized content, a monotonically increasing version, optional metadata, and a revocation flag. Updates increment the version and digest. Revocation increments the version and permanently prevents further updates.

Decision creation requires an active registered agent ID, an action type, and at least one unique, current evidence ID. The service captures each referenced evidence ID/version/digest and hashes that snapshot. Implemented policy checks are `maxAmount`, `currency`, and `allowedDestinations`; this is a small per-decision policy object, not a policy registry. A policy violation is stored as a rejected decision.

## Dependency-aware invalidation

```mermaid
flowchart TD
  Evidence[Evidence record] --> Snapshot1[Decision A snapshot]
  Evidence --> Snapshot2[Decision B snapshot]
  Edit[Update or revoke evidence] --> Version[Increment version and refresh digest]
  Version --> Invalidate[Invalidate each pending decision referencing the evidence]
  Snapshot1 --> Invalidate
  Snapshot2 --> Invalidate
```

The service scans pending decisions for the changed evidence ID and invalidates every match. At execution time it also rechecks that the snapshot still matches current records. This is an in-process scan over local JSON state; there is no indexed dependency database or concurrent multi-process coordination.

## Evidence snapshots

Each decision stores a snapshot containing the referenced evidence IDs, versions, and digests plus a hash of that snapshot. The vault's EIP-712 approval binds that hash to the decision ID, recipient, amount, expiry, and current policy version. The contract cannot inspect the source evidence or prove that the signer evaluated it correctly; the API checks evidence freshness and the connected wallet matching the vault's configured decision signer signs the approval.

## Designed for agent integrations

The JSON API accepts requests on behalf of a registered agent ID. Registration is bookkeeping only: there is no agent process, caller authentication, credential issuance, run endpoint, or autonomous execution. API errors use a consistent `{ "error": { "code", "message" } }` shape. Examples include `invalid_agent`, `agent_not_found`, `agent_paused`, `evidence_revoked`, `decision_not_pending`, and `execution_failed`.

## API

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Service health and selected execution mode. |
| `GET` | `/v1/execution` | Diana adapter configuration and live readiness. |
| `GET` | `/v1/network` | Read-only chain ID and latest block check. |
| `GET` | `/v1/agents` | List registered agents. |
| `POST` | `/v1/agents` | Register an agent ID and name. |
| `GET` | `/v1/agents/:id` | Get an agent and its decision count. |
| `PATCH` | `/v1/agents/:id` | Set agent status to `active` or `paused`. |
| `GET`, `POST` | `/v1/evidence` | List or create evidence. |
| `GET`, `PUT` | `/v1/evidence/:id` | Get or update evidence. |
| `POST` | `/v1/evidence/:id/revoke` | Revoke evidence. |
| `GET`, `POST` | `/v1/decisions` | List or create decisions. |
| `GET` | `/v1/decisions/:id` | Get a decision. |
| `POST` | `/v1/decisions/:id/prepare` | Recheck a pending payment and prepare wallet typed data. |
| `POST` | `/v1/decisions/:id/transaction` | Verify the wallet approval and return Diana vault call data. |
| `POST` | `/v1/decisions/:id/confirm` | Verify a submitted transaction and record it after the matching vault event is mined. |
| `GET` | `/v1/ledger` | Read locally persisted successful execution records. |

Requests are JSON and limited to 1 MiB. The server binds to `127.0.0.1` and has no API authentication; do not expose this prototype to an untrusted network.

## Engineering decisions

- **Fail closed on chain execution:** there is no simulation adapter. Without a verifiably ready Diana vault, execution returns an error and leaves a valid decision pending.
- **Keep evidence truth off chain:** the service checks evidence freshness; the contract checks the signed commitment and payment authorization rules. The signer remains a trust boundary.
- **Keep QoreX native and EVM flows distinct:** the native demo uses QoreX's native signing API; vault decisions use the connected QoreX EVM wallet to sign EIP-712 approvals and submit EVM transactions.
- **Use local JSON while the prototype is small:** atomic file replacement keeps the setup dependency-light, but it does not provide database transactions, multi-process safety, or production durability.

## Implementation status

| Capability | Status | Notes |
| --- | --- | --- |
| Agent registry and pause/resume | Implemented | Local registry only; no caller authentication or agent runtime. |
| Evidence create, update, revoke, version, and digest | Implemented | Persisted in local JSON files. |
| Evidence-bound decisions and invalidation | Implemented | Pending decisions are invalidated when referenced evidence changes or is revoked. |
| Per-decision policy checks | Implemented | Supports `maxAmount`, `currency`, and `allowedDestinations`; no policy registry. |
| Diana vault Solidity contract | Implemented | Source is in the repository; this status does not claim a verified live deployment. |
| Diana EVM payment execution | Configuration dependent | Requires reachable Diana RPC, deployed vault, wallet matching the vault decision signer, allowlisted destination, funds, and a live QoreChain authorization window. No confirmed transaction is published here. |
| QoreX native send page | Implemented | Calls the native QoreX API; actual wallet availability, broadcast, and shield result require a live QoreX session. |
| Confirmed hybrid transaction proof and demo video | Not implemented | No eligible sender hash or video is recorded in this repository. |
| Generated `create-qorechain-dapp` starter | Not implemented | Not present; custom demo page is not the generated starter. |
| Integrity Lab | Not implemented | Removed; no simulated lab scenarios are present. |
| Screenshots | Not implemented | No screenshot assets are committed. |
| Mocked/simulated payment path | Not implemented | The server only selects the on-chain adapter; old simulated records are stripped during store initialization. |

## Technology

- Node.js 20 or newer, native HTTP server, and vanilla HTML/CSS/JavaScript.
- Local JSON persistence with atomic file replacement.
- Solidity `^0.8.24`, Foundry configuration, and Hardhat deployment scripts.
- `ethers` for the Diana EVM adapter; `@qorechain/sdk` and CosmJS for Diana account/window helpers; QoreX's native browser API for the separate transfer demo.
- Diana EVM chain ID `9800` (`0x2648`), default RPC `https://evm-testnet.qore.host`.

## Project layout

```text
.
├── contracts/
│   └── VeldrizVault.sol
├── docs/
│   ├── frontend-api-map.md
│   └── onchain-integration.md
├── public/
│   ├── app.css
│   ├── app.js
│   ├── index.html
│   ├── workspace.html
│   ├── qorex-demo.css
│   ├── qorex-demo.html
│   ├── qorex-demo.js
│   ├── site.css
│   └── site.js
├── scripts/
│   ├── deploy-diana.js
│   ├── manage-vault-diana.js
│   └── window-diana.js
├── api/
│   └── index.js
├── src/
│   ├── chain-adapter.js
│   ├── domain.js
│   ├── qorechain.js
│   ├── server.js
│   ├── store.js
│   └── vault-abi.js
├── test/
│   ├── domain.test.js
│   └── server.test.js
├── .env.example
├── hardhat.config.js
├── package.json
├── vercel.json
└── README.md
```

## Run locally

Requirements: Node.js 20+. Install dependencies and start the server:

```powershell
npm install
npm start
```

Open [http://localhost:8787](http://localhost:8787) for the landing page, [http://localhost:8787/app](http://localhost:8787/app) for the workspace, or [http://localhost:8787/qorex-demo](http://localhost:8787/qorex-demo) for the QoreX page. Set `PORT` to change the port and `VELDRIZ_DATA_DIR` to choose the local JSON data directory. Runtime Diana readiness can be inspected at `/v1/execution`.

To configure real EVM payment execution, follow [the Diana vault integration guide](docs/onchain-integration.md). Keep `.env` and all wallet recovery material private. The example contract address in that guide must be independently verified against your deployment output before use; it is not evidence of a current deployment.

## Deploy to Vercel

The app now uses Vercel's static hosting for the existing `public/` pages and a Node.js Function for the existing API handler. `public/index.html` is the landing page, so Vercel serves it directly at `/`; `public/workspace.html` is served at `/app`. Browser JavaScript files under `public/` are static assets, never function entrypoints. `npm start` remains the local server entry point; Vercel does not run it as a persistent process. The root `api/index.js` adapter forwards hosted requests into the same router in `src/server.js`.

1. Import this repository into Vercel. Set **Root Directory** to the directory containing `package.json`, `api/`, and `vercel.json` (the repository root for this project). Set **Framework Preset** to **Other** and **Node.js Version** to **22.x** (20.x or newer also satisfies the project engine requirement).
2. Leave **Build Command** empty; there is no frontend compilation step. `vercel.json` sets **Output Directory** to `public`. Vercel installs dependencies from `package-lock.json` and discovers the function under `api/`.
3. Create an Upstash Redis database and set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in Vercel Project Settings for Preview and Production. Redeploy after setting them. The hosted API intentionally returns `503 storage_not_configured` when these are absent instead of silently writing to ephemeral function storage.
4. Never add `DEPLOYER_MNEMONIC` to a public deployment. The contract address is public configuration. Payment execution requires the user to connect the wallet matching the vault's `decisionSigner` and approve both the EIP-712 message and transaction; hosted records still require the configured Redis store.

The frontend uses same-origin `/health` and `/v1/*` requests. `vercel.json` rewrites those paths to the serverless function and maps `/app` and `/qorex-demo` to the matching static pages. Browser assets such as CSS and JavaScript are served directly from `public/` by Vercel; they are not loaded from the function filesystem.

Vercel functions are stateless and can run on different instances. Hosted Veldriz therefore uses the configured shared Redis store for agents, evidence, decisions, and ledger entries. Local runs continue to use the existing atomic JSON files. The Redis store preserves the current JSON-store interface; it does not turn the app into a multi-user production database or add authentication/transaction isolation.

## Tests

Run the repository's Node test suite with:

```powershell
npm test
```

The test files cover evidence update/revocation invalidation, policy rejection, unavailable on-chain execution behavior, agent pause enforcement, HTTP registration, and readiness without a configured vault. This README update did not run the test suite.

## Documentation

- [Frontend and API boundaries](docs/frontend-api-map.md)
- [Diana vault integration and operational boundaries](docs/onchain-integration.md)
- [QoreChain EVM development](https://docs.qorechain.io/developer-guide/evm-development/)
- [QoreChain wallet setup](https://docs.qorechain.io/getting-started/wallet-setup/)
- [QoreChain deployment guide](https://docs.qorechain.io/getting-started/deploy-in-5-minutes/)
