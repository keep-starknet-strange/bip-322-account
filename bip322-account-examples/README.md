# Bitcoin BIP-322 Starknet Integration Examples

This directory contains TypeScript examples demonstrating how to use the **BtcAccount** Cairo contract with [BIP-322](https://github.com/bitcoin/bips/blob/master/bip-0322.mediawiki) Bitcoin message signatures on Starknet.

These examples show how to sign Starknet transactions using Bitcoin wallets, leveraging the `starknet.js` library and the `bip322-js` library for signature generation.

## Relationship to Cairo Contracts

The TypeScript code in this directory is designed to work with the BtcAccount Cairo contracts located in the parent project's `src/` directory. The BtcAccount contract implements:

- **BIP-322 signature verification** for P2WPKH (native SegWit) Bitcoin addresses
- **Starknet account abstraction** allowing Bitcoin wallets to control Starknet accounts
- **Outside execution support** (SNIP-9) for gasless/sponsored transactions

The `BIP322SignerClass` in this package creates signatures that are compatible with the on-chain signature verification implemented in the Cairo contracts.

## Files Overview

### Core Library Files

| File                 | Description                                                                                                                                                                                                                                                                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BIP322Signer.ts`    | Custom signer class that implements the `SignerInterface` from starknet.js. This signer uses Bitcoin private keys to sign Starknet transactions via BIP-322 message signing. It handles the conversion of BIP-322 signatures to the format expected by the BtcAccount contract (r, s, pubkey components as u256 pairs). |
| `bip322-utils.ts`    | Utility functions for formatting TypedData for BIP-322 signing and signing outside execution messages. Handles the conversion between Starknet's TypedData format and the JSON format expected by BIP-322 signing.                                                                                                      |
| `paymaster-utils.ts` | Helper utilities for paymaster transactions, including functions to extract outside execution data from TypedData, convert executable transactions to calls, and modify calls for non-sponsored transactions.                                                                                                           |

### Example Scripts

| File                          | Description                                                                                                                                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sign-and-send.ts`            | **Direct transaction signing example.** Demonstrates how to sign and broadcast a simple ERC20 transfer transaction using a BIP-322 signer. The account directly signs the transaction and pays for gas.                               |
| `outside-execution-bip322.ts` | **Outside execution example (SNIP-9).** Shows how to build and sign an outside execution transaction, where a separate sender account broadcasts the transaction on behalf of the BIP-322 account. This enables gasless transactions. |
| `paymaster-bip322.ts`         | **Paymaster integration example.** Demonstrates integration with Starknet paymasters for sponsored/gasless transactions. The BIP-322 account signs the outside execution, and a paymaster covers the transaction fees.                |

### Support Files

| File            | Description                                                    |
| --------------- | -------------------------------------------------------------- |
| `abis/erc20.ts` | ERC20 ABI definition used in the examples for token transfers. |

## BIP322SignerClass

The `BIP322SignerClass` is a custom signer that implements the `SignerInterface` from starknet.js. This is **required** for creating messages that are compatible with the BtcAccount contract.

### Key Features

- **Implements full SignerInterface**: Supports `signTransaction`, `signDeployAccountTransaction`, `signDeclareTransaction`, `signMessage`, and `signRaw`
- **Bitcoin key derivation**: Automatically derives the Bitcoin address from the WIF private key
- **Signature conversion**: Converts BIP-322 signatures to the 7-felt format expected by the contract:
  - `r_low`, `r_high` (r component as u256)
  - `s_low`, `s_high` (s component as u256)
  - `pubkey_low`, `pubkey_high` (public key x-coordinate as u256)
  - `pubkey_parity` (public key y-coordinate parity)

### Usage Example

```typescript
import { Account } from "starknet";
import { BIP322SignerClass } from "./BIP322Signer";

// Create the BIP-322 signer with your Bitcoin private key (WIF format)
const bip322Signer = new BIP322SignerClass(bitcoinPrivateKeyWIF);

// Create a Starknet account using the BIP-322 signer
const account = new Account({
  signer: bip322Signer,
  address: accountAddress,
  cairoVersion: "1",
  provider,
});

// Now you can use the account to sign and execute transactions
const result = await account.execute(calls);
```

## Installation

```bash
cd bitcoin-bip322
npm install
# or
yarn install
```

## Environment Setup

Create a `.env` file in the `bitcoin-bip322` directory with the following variables:

```env
# Required for all examples
NODE_URL=<your-starknet-rpc-url>
ACCOUNT_ADDRESS=<your-btc-account-address-on-starknet>
BITCOIN_PRIVATE_KEY_WIF=<your-bitcoin-private-key-in-wif-format>

# Required for outside-execution and paymaster examples
SENDER_ADDRESS=<sender-account-address>
SENDER_PRIVATE_KEY=<sender-account-private-key>
```

### Environment Variables Explained

| Variable                  | Description                                                                                                                                  |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_URL`                | The RPC URL of a Starknet node (e.g., Infura, Alchemy, or your own node).                                                                    |
| `ACCOUNT_ADDRESS`         | The address of your deployed BtcAccount contract on Starknet. This is the account controlled by your Bitcoin private key.                    |
| `BITCOIN_PRIVATE_KEY_WIF` | Your Bitcoin private key in Wallet Import Format (WIF). This is used to sign transactions via BIP-322. **Keep this secure!**                 |
| `SENDER_ADDRESS`          | (For outside execution/paymaster examples) A standard Starknet account address that will broadcast transactions on behalf of the BtcAccount. |
| `SENDER_PRIVATE_KEY`      | (For outside execution/paymaster examples) The private key of the sender account.                                                            |

## Running the Examples

### Direct Transaction Signing

Signs and sends an ERC20 transfer directly from the BtcAccount:

```bash
npx ts-node src/sign-and-send.ts
```

### Outside Execution (Gasless Transactions)

Creates an outside execution transaction signed by the BtcAccount and executed by a sender account:

```bash
npx ts-node src/outside-execution-bip322.ts
```

### Paymaster Integration

Demonstrates paymaster-sponsored transactions:

```bash
npx ts-node src/paymaster-bip322.ts
```

## Dependencies

Key dependencies used in this project:

- `starknet` (^8.6.0) - Starknet.js library for Starknet interactions
- `bip322-js` (^3.0.0) - BIP-322 message signing implementation
- `bitcoinjs-lib` (^7.0.0) - Bitcoin library for key handling
- `tiny-secp256k1` (^2.2.4) - Secp256k1 elliptic curve operations
- `ecpair` (^3.0.0) - Bitcoin key pair handling
- `dotenv` (^16.4.7) - Environment variable management

## ⚠️ Disclaimer

**THIS SOFTWARE IS EXPERIMENTAL AND PROVIDED "AS IS".**

- **Not audited**: Neither the BtcAccount Cairo contracts nor the TypeScript files in this directory have been audited by a professional security firm.
- **Use at your own risk**: This software is intended for educational and experimental purposes. Do not use with significant funds.
- **No warranty**: The authors make no guarantees about the security, correctness, or reliability of this software.
- **Testnet recommended**: It is strongly recommended to test thoroughly on Starknet testnet (Sepolia) before any mainnet usage.

If you plan to use this in a production environment, please conduct a thorough security audit first.

## License

This project is licensed under the MIT License. See the [LICENSE](../LICENSE) file in the root directory for details.
