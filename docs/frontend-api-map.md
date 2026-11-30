# Frontend and API boundaries

The workspace is a vanilla HTML, CSS, and JavaScript frontend served by `src/server.js`. It uses the API for records and verification, and connects to the QoreX EVM wallet to sign Diana vault approvals and submit payment transactions. The separate `/qorex-demo` page connects QoreX for native Diana transfers.

## Existing API-backed screens

| Screen | Current source | Boundary |
| --- | --- | --- |
| Overview | `GET /health`, `/v1/network`, `/v1/execution`, `/v1/decisions`, `/v1/evidence`, `/v1/ledger` | Network query is read-only. Execution mode is reported separately. |
| Decisions | `GET/POST /v1/decisions`, `GET /v1/decisions/:id`, `POST /v1/decisions/:id/prepare`, `/transaction`, `/confirm` | The wallet signs the approval and transaction. The API verifies a mined matching vault event before recording execution. |
| Evidence | `GET/POST /v1/evidence`, `GET/PUT /v1/evidence/:id`, `POST /v1/evidence/:id/revoke` | Evidence persistence and dependent-decision invalidation are implemented. |
| Agents | `GET/POST /v1/agents`, `GET /v1/agents/:id`, `PATCH /v1/agents/:id` | Local registry with active/paused status. New decisions require a registered active agent ID. Registration groups requests but does not authenticate callers or issue credentials. |
| Activity | `GET /v1/ledger` | Local JSON-backed execution history; mode and transaction hash identify on-chain entries. |
| Network | `GET /v1/network` | Reads chain ID and latest block from the configured Diana RPC; does not submit transactions. |

`GET /v1/evidence` and `GET /v1/decisions` were added for collection views. Existing item and mutation routes remain unchanged.

## Unavailable backend features

- Agent registry and status management are implemented. There is no agent runtime, credential issuance, caller authentication, or agent run endpoint; trusted callers submit decisions for registered active IDs.
- There is no policy registry or policy CRUD endpoint. Policy parameters are saved with each decision and evaluated by the existing domain service.
- There is no durable append-only event API or event stream. Confirmed transaction history is stored in the local JSON data directory.
- The network status endpoint is read-only. Payment execution requires the connected wallet to match the deployed vault's decision signer; see [onchain-integration.md](onchain-integration.md).

## Routes

- `/` — product landing page
- `/app` — API-backed workspace
- `/qorex-demo` — QoreX native Diana transfer flow
