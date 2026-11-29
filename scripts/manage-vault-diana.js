import 'dotenv/config';
import { Contract, JsonRpcProvider, Wallet, formatEther, getAddress, isAddress, parseEther } from 'ethers';
import { VELDRIZ_VAULT_ABI } from '../src/vault-abi.js';

const RPC_URL = process.env.QORECHAIN_RPC_URL ?? 'https://evm-testnet.qore.host';
const VAULT_ADDRESS = process.env.QORECHAIN_CONTRACT_ADDRESS;
const [command = 'status', argument] = process.argv.slice(2);

if (!['status', 'allow', 'deny', 'fund'].includes(command)) {
  throw new Error('Usage: npm.cmd run vault:diana -- status [destination] | allow <destination> | deny <destination> | fund <QOR amount>');
}
if (!VAULT_ADDRESS || !isAddress(VAULT_ADDRESS)) throw new Error('Set QORECHAIN_CONTRACT_ADDRESS in .env to the deployed Diana VeldrizVault.');

const provider = new JsonRpcProvider(RPC_URL, 9800);
const network = await provider.getNetwork();
if (network.chainId !== 9800n) throw new Error(`RPC chain is ${network.chainId}; refusing to access a vault outside Diana chain 9800.`);
const address = getAddress(VAULT_ADDRESS);
const code = await provider.getCode(address);
if (code === '0x') throw new Error(`No deployed code found at ${address} on Diana.`);
const readContract = new Contract(address, VELDRIZ_VAULT_ABI, provider);

if (command === 'status') {
  const [owner, signer, maxPayment, policyVersion, paused, balance] = await Promise.all([
    readContract.owner(), readContract.decisionSigner(), readContract.maxPayment(), readContract.policyVersion(),
    readContract.paused(), provider.getBalance(address),
  ]);
  console.log(`Network: Diana (chain ${network.chainId})`);
  console.log(`Vault: ${address}`);
  console.log(`Owner: ${owner}`);
  console.log(`Decision signer: ${signer}`);
  console.log(`Maximum payment: ${formatEther(maxPayment)} QOR`);
  console.log(`Policy version: ${policyVersion}`);
  console.log(`Paused: ${paused}`);
  console.log(`Balance: ${formatEther(balance)} QOR`);
  if (argument) {
    if (!isAddress(argument)) throw new Error('Optional destination must be an EVM address.');
    console.log(`Destination ${getAddress(argument)} allowed: ${await readContract.allowedDestination(getAddress(argument))}`);
  }
  process.exit(0);
}

const mnemonic = process.env.DEPLOYER_MNEMONIC?.trim();
if (!mnemonic) throw new Error('Set DEPLOYER_MNEMONIC in your local .env. Never share or commit it.');
const wallet = Wallet.fromPhrase(mnemonic).connect(provider);
const owner = getAddress(await readContract.owner());
if (getAddress(wallet.address) !== owner) throw new Error(`Configured wallet ${wallet.address} is not vault owner ${owner}; refusing admin action.`);
let tx;

if (command === 'allow' || command === 'deny') {
  if (!argument || !isAddress(argument)) throw new Error(`${command} requires a valid EVM destination address.`);
  const destination = getAddress(argument);
  tx = await new Contract(address, VELDRIZ_VAULT_ABI, wallet).setAllowedDestination(destination, command === 'allow');
  console.log(`Updating destination ${destination}: ${command === 'allow' ? 'allow' : 'deny'}`);
} else {
  if (!argument) throw new Error('fund requires an amount in QOR, for example: fund 0.1');
  let amount;
  try { amount = parseEther(argument); } catch { throw new Error('Funding amount must be a valid decimal QOR value.'); }
  if (amount <= 0n) throw new Error('Funding amount must be greater than zero.');
  tx = await wallet.sendTransaction({ to: address, value: amount });
  console.log(`Funding vault with ${formatEther(amount)} QOR`);
}

console.log(`Transaction submitted: ${tx.hash}`);
const receipt = await tx.wait();
if (!receipt || receipt.status !== 1) throw new Error(`Transaction ${tx.hash} failed.`);
console.log(`Confirmed in block ${receipt.blockNumber}`);
