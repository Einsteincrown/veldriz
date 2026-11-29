import 'dotenv/config';
import { StargateClient } from '@cosmjs/stargate';
import {
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  createClient,
  deriveUnifiedAccount,
  fetchEvmWindow,
  getPqcStatus,
  openEvmWindowMsg,
  signProofOfPossession,
} from '@qorechain/sdk';

const REST = 'https://api-testnet.qore.host';
const RPC = 'https://rpc-testnet.qore.host';
const CHAIN_ID = 'qorechain-diana';
const EXPECTED_QOR = 'qor1kg0ral7fdc8heu7jzm5fjwmtkhewr905l227s6';
const EXPECTED_EVM = '0xb21e3effc96e0f7cf3d216e8993b6bb5f2e195f4';
const action = process.argv[2] ?? 'status';

if (!['status', 'open'].includes(action)) {
  throw new Error('Usage: node scripts/window-diana.js status|open');
}

const mnemonic = process.env.DEPLOYER_MNEMONIC?.trim();
if (!mnemonic) throw new Error('Set DEPLOYER_MNEMONIC in your local .env file. Do not share it.');

const account = await deriveUnifiedAccount(mnemonic);
if (account.cosmos.toLowerCase() !== EXPECTED_QOR || account.evm.toLowerCase() !== EXPECTED_EVM) {
  throw new Error(`The local phrase derives ${account.cosmos} (${account.evm}), not the configured deployment wallet. Refusing to continue.`);
}

const client = createClient({ network: 'testnet', endpoints: { rest: REST, rpc: RPC, evmRpc: 'https://evm-testnet.qore.host' } });
const keyStatus = await getPqcStatus(client, account.cosmos);
const windowStatus = await fetchEvmWindow({ rest: REST, address: account.cosmos });

function toHex(value) {
  if (typeof value === 'string') return value.toLowerCase().replace(/^0x/, '');
  if (value instanceof Uint8Array) return Buffer.from(value).toString('hex');
  return '';
}

console.log(`Account: ${account.cosmos}`);
console.log(`PQC key: ${keyStatus.registered ? 'registered' : 'not registered'}`);
console.log(`Window: ${windowStatus.live ? `live (${windowStatus.remainingTxs} txs, ${windowStatus.remainingBlocks} blocks, ${windowStatus.remainingValue} uqor)` : 'not live'}`);

if (keyStatus.registered && toHex(keyStatus.pubkey) !== toHex(account.pqc.publicKey)) {
  throw new Error('A different PQC key is registered for this wallet. No transaction sent; the original wallet recovery material is required to open its window.');
}

if (action === 'status') process.exit(0);
if (windowStatus.live) {
  console.log('A live window already exists; no transaction sent.');
  process.exit(0);
}

const transport = await StargateClient.connect(RPC);
try {
  const signer = new EthNativeSigner(account, { rest: REST });

  if (!keyStatus.registered) {
    console.log('Registering this account’s canonical ML-DSA-87 key (one-time native-lane transaction).');
    const classicalSigner = new EthNativeSigner(account, { signMode: 'classical', rest: REST });
    const auth = await client.rest.get(`/cosmos/auth/v1beta1/accounts/${account.cosmos}`);
    let base = auth.account;
    while (base?.base_account) base = base.base_account;
    if (!base?.account_number || base.sequence === undefined) throw new Error('Could not read the account number and sequence from Diana REST.');

    const registerMessage = buildRegisterPqcKeyMsg(account.cosmos, {
      pqcKeypair: account.pqc,
      ecdsaPubkey: Uint8Array.from(Buffer.from(account.publicKey.slice(2), 'hex')),
      proofOfPossession: signProofOfPossession({ chainId: CHAIN_ID, account: account.cosmos, keypair: account.pqc }),
    });
    await classicalSigner.signAndBroadcast(transport, {
      chainId: CHAIN_ID,
      accountNumber: BigInt(base.account_number),
      sequence: BigInt(base.sequence),
      fee: { amount: [{ denom: 'uqor', amount: '60000' }], gas: '600000' },
      messages: [registerMessage],
    });
    console.log('PQC key registration confirmed.');
  }

  const auth = await client.rest.get(`/cosmos/auth/v1beta1/accounts/${account.cosmos}`);
  let base = auth.account;
  while (base?.base_account) base = base.base_account;
  if (!base?.account_number || base.sequence === undefined) throw new Error('Could not read the account number and sequence from Diana REST.');

  console.log('Opening a bounded window: 600 blocks, 1 EVM transaction, 1 QOR maximum value including fees.');
  const result = await signer.signAndBroadcast(transport, {
    chainId: CHAIN_ID,
    accountNumber: BigInt(base.account_number),
    sequence: BigInt(base.sequence),
    fee: { amount: [{ denom: 'uqor', amount: '100000' }], gas: '800000' },
    messages: [openEvmWindowMsg({ sender: account.cosmos, blocks: 600, maxTxs: 1, maxValue: '1000000' })],
  });
  console.log(`Window transaction: ${result.transactionHash}`);
  const confirmed = await fetchEvmWindow({ rest: REST, address: account.cosmos });
  console.log(`Window live: ${confirmed.live}`);
} finally {
  await transport.disconnect();
}
