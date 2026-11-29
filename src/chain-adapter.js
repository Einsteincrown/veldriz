import { Contract, JsonRpcProvider, Wallet, getAddress, isAddress, keccak256, parseEther, toUtf8Bytes } from 'ethers';
import { VELDRIZ_VAULT_ABI } from './vault-abi.js';

const DIANA_CHAIN_ID = 9800n;
const DEFAULT_RPC_URL = 'https://evm-testnet.qore.host';
const APPROVAL_TYPES = {
  Approval: [
    { name: 'decisionId', type: 'bytes32' },
    { name: 'evidenceHash', type: 'bytes32' },
    { name: 'recipient', type: 'address' },
    { name: 'amount', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
    { name: 'policyVersion', type: 'uint256' },
  ],
};

/** QoreChain Diana adapter. Refuses execution unless a real deployed vault and signer are configured. */
export class QoreChainAdapter {
  constructor({ rpcUrl = process.env.QORECHAIN_RPC_URL ?? DEFAULT_RPC_URL, contractAddress = process.env.QORECHAIN_CONTRACT_ADDRESS, mnemonic = process.env.DEPLOYER_MNEMONIC } = {}) {
    this.rpcUrl = rpcUrl;
    this.contractAddress = contractAddress;
    this.mnemonic = mnemonic?.trim();
  }

  async #connect() {
    if (!this.contractAddress || !isAddress(this.contractAddress)) throw new Error('Set QORECHAIN_CONTRACT_ADDRESS to the deployed Diana VeldrizVault address.');
    if (!this.mnemonic) throw new Error('Set DEPLOYER_MNEMONIC in the local .env file for the configured vault signer.');
    const provider = new JsonRpcProvider(this.rpcUrl, Number(DIANA_CHAIN_ID));
    const network = await provider.getNetwork();
    if (network.chainId !== DIANA_CHAIN_ID) throw new Error(`Configured RPC is on chain ${network.chainId}; Diana chain 9800 is required.`);
    const address = getAddress(this.contractAddress);
    const code = await provider.getCode(address);
    if (code === '0x') throw new Error(`No contract code found at ${address} on Diana.`);
    const wallet = Wallet.fromPhrase(this.mnemonic).connect(provider);
    const contract = new Contract(address, VELDRIZ_VAULT_ABI, wallet);
    const [owner, decisionSigner] = await Promise.all([contract.owner(), contract.decisionSigner()]);
    if (getAddress(owner) !== getAddress(wallet.address)) {
      throw new Error(`Configured mnemonic derives ${wallet.address}, but the vault owner is ${owner}. Refusing to report the adapter ready; use the vault owner's local signer.`);
    }
    if (getAddress(decisionSigner) !== getAddress(wallet.address)) {
      throw new Error(`Configured mnemonic derives ${wallet.address}, but the vault decision signer is ${decisionSigner}. Refusing to sign or submit.`);
    }
    return { provider, wallet, contract, owner: getAddress(owner), decisionSigner: getAddress(decisionSigner), address };
  }

  async getStatus() {
    const base = { mode: 'onchain', configured: Boolean(this.contractAddress && this.mnemonic), contractAddress: this.contractAddress ?? null, rpcUrl: this.rpcUrl, transactionSubmission: true };
    try {
      const { provider, wallet, contract, owner, decisionSigner, address } = await this.#connect();
      const [maxPayment, policyVersion, paused, balance] = await Promise.all([contract.maxPayment(), contract.policyVersion(), contract.paused(), provider.getBalance(address)]);
      return { ...base, configured: true, ready: true, contractAddress: address, walletAddress: wallet.address, owner, decisionSigner, maxPaymentWei: maxPayment.toString(), policyVersion: policyVersion.toString(), paused, contractBalanceWei: balance.toString(), chainId: Number(DIANA_CHAIN_ID) };
    } catch (error) {
      return { ...base, ready: false, error: error?.shortMessage || error?.reason || error?.message || 'Diana RPC or vault status could not be verified.', chainId: Number(DIANA_CHAIN_ID) };
    }
  }

  async execute({ decisionId, action, evidenceSnapshot, evidenceSnapshotHash }) {
    const { wallet, contract, address } = await this.#connect();
    if (!action || !['transfer', 'payment', 'pay'].includes(String(action.type).toLowerCase())) {
      throw new Error('On-chain vault execution supports payment actions only (transfer, payment, or pay).');
    }
    if (String(action.currency ?? '').toUpperCase() !== 'QOR') throw new Error('On-chain vault payments require currency QOR.');
    if (!isAddress(action.destination)) throw new Error('Payment destination must be a valid EVM address.');
    if (typeof action.amount !== 'number' && typeof action.amount !== 'string') throw new Error('Payment amount must be a decimal QOR amount.');
    let amount;
    try { amount = parseEther(String(action.amount)); }
    catch { throw new Error('Payment amount must be a valid QOR decimal with no more than 18 fractional digits.'); }
    if (amount <= 0n) throw new Error('Payment amount must be greater than zero.');
    const recipient = getAddress(action.destination);
    const decisionHash = keccak256(toUtf8Bytes(decisionId));
    if (!/^[0-9a-f]{64}$/i.test(evidenceSnapshotHash ?? '')) throw new Error('Decision has no valid 32-byte evidence snapshot hash.');
    const evidenceHash = `0x${evidenceSnapshotHash}`;
    // A prior attempt may have been mined even if the client lost its response. Never submit twice.
    if (await contract.usedDecision(decisionHash)) {
      const events = await contract.queryFilter(contract.filters.PaymentExecuted(decisionHash), 0, 'latest');
      const prior = events.at(-1);
      if (!prior) throw new Error('This decision is already marked used on-chain. Refusing a duplicate; reconcile the transaction before retrying.');
      return {
        mode: 'onchain', transactionId: prior.transactionHash, decisionId, action, evidenceSnapshot,
        contractAddress: address, chainId: Number(DIANA_CHAIN_ID), blockNumber: prior.blockNumber,
        executedAt: new Date().toISOString(), reconciled: true,
      };
    }
    if (await contract.revokedDecision(decisionHash)) throw new Error('This decision has been revoked in the VeldrizVault.');
    const [paused, allowed, maxPayment, policyVersion] = await Promise.all([
      contract.paused(), contract.allowedDestination(recipient), contract.maxPayment(), contract.policyVersion(),
    ]);
    if (paused) throw new Error('The VeldrizVault is paused on Diana.');
    if (!allowed) throw new Error(`Destination ${recipient} is not allowlisted in the VeldrizVault.`);
    if (amount > maxPayment) throw new Error('Payment exceeds the VeldrizVault maximum payment limit.');

    const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
    const domain = { name: 'VeldrizVault', version: '1', chainId: DIANA_CHAIN_ID, verifyingContract: address };
    const value = { decisionId: decisionHash, evidenceHash, recipient, amount, deadline, policyVersion };
    const signature = await wallet.signTypedData(domain, APPROVAL_TYPES, value);
    const tx = await contract.executePayment(decisionHash, evidenceHash, recipient, amount, deadline, policyVersion, signature);
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error(`Diana transaction ${tx.hash} did not succeed.`);
    return {
      mode: 'onchain', transactionId: tx.hash, decisionId, action, evidenceSnapshot, evidenceSnapshotHash,
      contractAddress: address, chainId: Number(DIANA_CHAIN_ID), blockNumber: receipt.blockNumber,
      executedAt: new Date().toISOString(),
    };
  }
}
