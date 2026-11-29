import 'dotenv/config';
import hardhatEthers from '@nomicfoundation/hardhat-ethers';

const mnemonic = process.env.DEPLOYER_MNEMONIC;

export default {
  solidity: '0.8.24',
  plugins: [hardhatEthers],
  networks: {
    diana: {
      type: 'http',
      url: process.env.QORECHAIN_RPC_URL ?? 'https://evm-testnet.qore.host',
      chainId: 9800,
      accounts: mnemonic
        ? {
            mnemonic,
            path: "m/44'/60'/0'/0/",
            initialIndex: 0,
            count: 1,
          }
        : [],
    },
  },
};
