import hardhatToolboxMochaEthers from '@nomicfoundation/hardhat-toolbox-mocha-ethers';

export default {
  plugins: [hardhatToolboxMochaEthers],
  // The tests are JavaScript and do not use the generated TypeScript types. They are written under node_modules, where Expo does not look: a
  // .ts file anywhere else in the project makes `expo start` ask for TypeScript to be installed.
  typechain: { outDir: 'node_modules/.typechain' },
  solidity: {
    version: '0.8.28',
    settings: { optimizer: { enabled: true, runs: 200 } },
  },
};
