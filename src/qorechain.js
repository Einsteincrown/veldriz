const DEFAULT_RPC_URL = 'https://evm-testnet.qore.host';
const EXPECTED_CHAIN_ID = 9800;

export class QoreChainRpc {
  constructor({ url = process.env.QORECHAIN_RPC_URL ?? DEFAULT_RPC_URL, fetchImpl = fetch } = {}) {
    this.url = url;
    this.fetch = fetchImpl;
    this.nextId = 1;
  }

  async request(method, params = []) {
    let response;
    try {
      response = await this.fetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: this.nextId++, method, params }),
        signal: AbortSignal.timeout(8000),
      });
    } catch (error) {
      throw new Error(`QoreChain RPC unavailable: ${error.message}`);
    }
    if (!response.ok) throw new Error(`QoreChain RPC returned HTTP ${response.status}`);
    const payload = await response.json();
    if (payload.error) throw new Error(`QoreChain RPC error ${payload.error.code}: ${payload.error.message}`);
    return payload.result;
  }

  async getNetworkStatus() {
    const chainIdHex = await this.request('eth_chainId');
    const chainId = Number.parseInt(chainIdHex, 16);
    const blockHex = await this.request('eth_blockNumber');
    return {
      name: 'QoreChain Diana Testnet',
      rpcUrl: this.url,
      chainId,
      expectedChainId: EXPECTED_CHAIN_ID,
      connected: chainId === EXPECTED_CHAIN_ID,
      latestBlock: Number.parseInt(blockHex, 16),
    };
  }
}
