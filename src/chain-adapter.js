import { Contract, JsonRpcProvider, getAddress, isAddress, keccak256, parseEther, toUtf8Bytes, verifyTypedData } from 'ethers';
import { VELDRIZ_VAULT_ABI } from './vault-abi.js';

const DIANA_CHAIN_ID = 9800n;
const DEFAULT_RPC_URL = 'https://evm-testnet.qore.host';
const WALLET_DOMAIN_TYPES = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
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
  constructor({ rpcUrl = process.env.QORECHAIN_RPC_URL ?? DEFAULT_RPC_URL, contractAddress = process.env.QORECHAIN_CONTRACT_ADDRESS } = {}) {
    this.rpcUrl = rpcUrl;
    this.contractAddress = contractAddress;
  }

  async #connect() {
    if (!this.contractAddress || !isAddress(this.contractAddress)) throw new Error('Set QORECHAIN_CONTRACT_ADDRESS to the deployed Diana VeldrizVault address.');
    const provider = new JsonRpcProvider(this.rpcUrl, Number(DIANA_CHAIN_ID));
    const network = await provider.getNetwork();
    if (network.chainId !== DIANA_CHAIN_ID) throw new Error(`Configured RPC is on chain ${network.chainId}; Diana chain 9800 is required.`);
    const address = getAddress(this.contractAddress);
    const code = await provider.getCode(address);
    if (code === '0x') throw new Error(`No contract code found at ${address} on Diana.`);
    const contract = new Contract(address, VELDRIZ_VAULT_ABI, provider);
    const [owner, decisionSigner] = await Promise.all([contract.owner(), contract.decisionSigner()]);
    return { provider, contract, owner: getAddress(owner), decisionSigner: getAddress(decisionSigner), address };
  }

  async getStatus() {
    const base = { mode: 'onchain', configured: Boolean(this.contractAddress), contractAddress: this.contractAddress ?? null, rpcUrl: this.rpcUrl, transactionSubmission: true };
    try {
      const { provider, contract, owner, decisionSigner, address } = await this.#connect();
      const [maxPayment, policyVersion, paused, balance] = await Promise.all([contract.maxPayment(), contract.policyVersion(), contract.paused(), provider.getBalance(address)]);
      return { ...base, configured: true, ready: true, contractAddress: address, owner, decisionSigner, maxPaymentWei: maxPayment.toString(), policyVersion: policyVersion.toString(), paused, contractBalanceWei: balance.toString(), chainId: Number(DIANA_CHAIN_ID) };
    } catch (error) {
      return { ...base, ready: false, error: error?.shortMessage || error?.reason || error?.message || 'Diana RPC or vault status could not be verified.', chainId: Number(DIANA_CHAIN_ID) };
    }
  }

  async preparePayment({ decisionId, action, evidenceSnapshotHash }) {
    const { contract, address, decisionSigner } = await this.#connect();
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
    if (await contract.usedDecision(decisionHash)) throw new Error('This decision was already used on-chain. Refusing to prepare a duplicate payment.');
    if (await contract.revokedDecision(decisionHash)) throw new Error('This decision has been revoked in the VeldrizVault.');
    const [paused, allowed, maxPayment, policyVersion] = await Promise.all([
      contract.paused(), contract.allowedDestination(recipient), contract.maxPayment(), contract.policyVersion(),
    ]);
    if (paused) throw new Error('The VeldrizVault is paused on Diana.');
    if (!allowed) throw new Error(`Destination ${recipient} is not allowlisted in the VeldrizVault.`);
    if (amount > maxPayment) throw new Error('Payment exceeds the VeldrizVault maximum payment limit.');

    const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
    const domain = { name: 'VeldrizVault', version: '1', chainId: DIANA_CHAIN_ID, verifyingContract: address };
    return {
      contractAddress: address,
      expectedSigner: decisionSigner,
      chainId: Number(DIANA_CHAIN_ID),
      typedData: {
        domain: { name: domain.name, version: domain.version, chainId: Number(domain.chainId), verifyingContract: address },
        types: { EIP712Domain: WALLET_DOMAIN_TYPES, ...APPROVAL_TYPES },
        primaryType: 'Approval',
        message: {
          decisionId: decisionHash,
          evidenceHash,
          recipient,
          amount: amount.toString(),
          deadline: deadline.toString(),
          policyVersion: policyVersion.toString(),
        },
      },
    };
  }

  async buildPaymentTransaction({ decisionId, action, evidenceSnapshotHash, signature, approval }) {
    const { contract, address, decisionSigner } = await this.#connect();
    if (!action || !['transfer', 'payment', 'pay'].includes(String(action.type).toLowerCase())) throw new Error('Diana vault execution supports payment actions only.');
    if (String(action.currency ?? '').toUpperCase() !== 'QOR') throw new Error('Diana vault payments require QOR.');
    if (!isAddress(action.destination)) throw new Error('Payment destination must be a valid EVM address.');
    const amount = parseEther(String(action.amount));
    const recipient = getAddress(action.destination);
    const decisionHash = keccak256(toUtf8Bytes(decisionId));
    if (!/^[0-9a-f]{64}$/i.test(evidenceSnapshotHash ?? '')) throw new Error('Decision has no valid evidence snapshot hash.');
    const evidenceHash = `0x${evidenceSnapshotHash}`;
    if (await contract.usedDecision(decisionHash)) throw new Error('This decision was already used on-chain.');
    if (await contract.revokedDecision(decisionHash)) throw new Error('This decision has been revoked in the VeldrizVault.');
    const [paused, allowed, maxPayment, policyVersion] = await Promise.all([
      contract.paused(), contract.allowedDestination(recipient), contract.maxPayment(), contract.policyVersion(),
    ]);
    if (paused) throw new Error('The VeldrizVault is paused on Diana.');
    if (!allowed) throw new Error(`Destination ${recipient} is not allowlisted in the VeldrizVault.`);
    if (amount <= 0n || amount > maxPayment) throw new Error('Payment amount is outside the vault limit.');
    const domain = { name: 'VeldrizVault', version: '1', chainId: DIANA_CHAIN_ID, verifyingContract: address };
    const deadline = BigInt(approval?.deadline ?? 0);
    const approvedVersion = BigInt(approval?.policyVersion ?? 0);
    if (deadline <= BigInt(Math.floor(Date.now() / 1000))) throw new Error('Wallet approval expired. Prepare the transaction again.');
    if (deadline > BigInt(Math.floor(Date.now() / 1000) + 300)) throw new Error('Wallet approval deadline is too far in the future. Prepare the transaction again.');
    if (approvedVersion !== policyVersion) throw new Error('Vault policy changed. Prepare the transaction again.');
    const value = { decisionId: decisionHash, evidenceHash, recipient, amount, deadline, policyVersion: approvedVersion };
    const recovered = getAddress(verifyTypedData(domain, APPROVAL_TYPES, value, signature));
    if (recovered !== getAddress(decisionSigner)) throw new Error('Wallet approval was signed by an account that is not the Diana vault decision signer.');
    const calldata = contract.interface.encodeFunctionData('executePayment', [decisionHash, evidenceHash, recipient, amount, deadline, approvedVersion, signature]);
    return { to: address, data: calldata, value: '0x0', chainId: `0x${DIANA_CHAIN_ID.toString(16)}` };
  }

  async confirmPayment({ decisionId, action, evidenceSnapshot, evidenceSnapshotHash, transactionId }) {
    const { provider, contract, address, decisionSigner } = await this.#connect();
    if (!/^0x[a-f\d]{64}$/i.test(transactionId ?? '')) throw new Error('A valid Diana transaction hash is required.');
    const receipt = await provider.getTransactionReceipt(transactionId);
    if (!receipt) return { pending: true };
    if (receipt.status !== 1) throw new Error(`Diana transaction ${transactionId} failed on-chain.`);
    const transaction = await provider.getTransaction(transactionId);
    if (!transaction || transaction.to?.toLowerCase() !== address.toLowerCase()) throw new Error('Transaction does not call the configured Diana vault.');
    if (transaction.from.toLowerCase() !== decisionSigner.toLowerCase()) throw new Error('Transaction was sent by an account other than the vault decision signer.');
    const recipient = getAddress(action.destination);
    const amount = parseEther(String(action.amount));
    const decisionHash = keccak256(toUtf8Bytes(decisionId));
    const evidenceHash = `0x${evidenceSnapshotHash}`;
    let matched = false;
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== address.toLowerCase()) continue;
      try {
        const parsed = contract.interface.parseLog(log);
        if (parsed?.name === 'PaymentExecuted'
          && parsed.args.decisionId === decisionHash
          && parsed.args.evidenceHash === evidenceHash
          && parsed.args.recipient.toLowerCase() === recipient.toLowerCase()
          && parsed.args.amount === amount) matched = true;
      } catch { /* Ignore logs that are not VeldrizVault events. */ }
    }
    if (!matched) throw new Error('Confirmed transaction does not match this decision’s approved payment.');
    return {
      mode: 'onchain', transactionId, decisionId, action, evidenceSnapshot, evidenceSnapshotHash,
      contractAddress: address, chainId: Number(DIANA_CHAIN_ID), blockNumber: receipt.blockNumber, walletAddress: transaction.from,
      executedAt: new Date().toISOString(),
    };
  }
}
