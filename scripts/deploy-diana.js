import { network } from 'hardhat';
import { bech32 } from '@scure/base';

const SIGNER_NATIVE = 'qor1kg0ral7fdc8heu7jzm5fjwmtkhewr905l227s6';
const MAX_PAYMENT_WEI = 10_000_000_000_000_000n; // 0.01 QOR

const decoded = bech32.decode(SIGNER_NATIVE);
if (decoded.prefix !== 'qor') throw new Error('Decision signer must be a QoreChain qor1 address.');
const signerBytes = bech32.fromWords(decoded.words);
if (signerBytes.length !== 20) throw new Error('Expected a 20-byte QoreChain account address.');
const SIGNER = `0x${Buffer.from(signerBytes).toString('hex')}`;

if (!process.env.DEPLOYER_MNEMONIC) {
  throw new Error('Set DEPLOYER_MNEMONIC locally in .env to the funded Diana wallet recovery phrase. Never commit it or share it in chat.');
}

const { ethers } = await network.connect();
const [deployer] = await ethers.getSigners();
const balance = await ethers.provider.getBalance(deployer.address);
console.log(`Network: Diana (chain ${await ethers.provider.getNetwork().then(n => n.chainId)})`);
console.log(`Deployer: ${deployer.address}`);
console.log(`Balance: ${ethers.formatEther(balance)} QOR`);
console.log(`Decision signer derived from ${SIGNER_NATIVE}: ${SIGNER}`);
console.log(`Maximum payment: ${ethers.formatEther(MAX_PAYMENT_WEI)} QOR`);

if ((await ethers.provider.getNetwork()).chainId !== 9800n) {
  throw new Error('Connected RPC is not Diana (chain ID 9800).');
}
if (deployer.address.toLowerCase() !== SIGNER.toLowerCase()) {
  throw new Error(`Mnemonic-derived account ${deployer.address} does not match the configured qor1 wallet (${SIGNER}). Refusing to deploy from a different account.`);
}
if (deployer.address.toLowerCase() === SIGNER.toLowerCase()) {
  console.log('Deployer is also the configured decision signer.');
}

const factory = await ethers.getContractFactory('VeldrizVault');
const vault = await factory.deploy(SIGNER, MAX_PAYMENT_WEI);
console.log(`Deployment submitted: ${vault.deploymentTransaction().hash}`);
await vault.waitForDeployment();
console.log(`VeldrizVault deployed at: ${await vault.getAddress()}`);
