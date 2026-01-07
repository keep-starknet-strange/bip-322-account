import {
  Contract,
  RpcProvider,
  Account,
  CallData,
  Signer,
  CairoVersion,
  ETransactionVersion3,
  EDataAvailabilityMode,
  hash,
  transaction,
  stark,
  V3InvocationsSignerDetails,
  Call,
  outsideExecution,
  constants,
  TypedData,
  OutsideExecutionVersion,
} from "starknet";

import { ERC20_ABI } from "./abis/erc20";

import * as dotenv from "dotenv";
import { BIP322SignerClass } from "./BIP322Signer";
import {
  formatTypedDataForBIP322,
  signOutsideExecutionMessageWithBIP322,
} from "./bip322-utils";
import { ANY_CALLER } from "./paymaster-utils";
dotenv.config();

const addrSTRK =
  "0x04718f5a0Fc34cC1AF16A1cdee98fFB20C31f5cD61D6Ab07201858f4287c938D";

const addrETH =
  "0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7";

/**
 * Builds a complete outside execution transaction using Starknet.js utility functions
 * Returns the TypedData for signing and the OutsideTransaction object
 */
async function buildOutsideExecutionTransaction(
  account: Account,
  calls: Call[],
  callerAddress: string = "0x414e595f43414c4c4552", // "ANY_CALLER" in hex
  executeAfter: bigint = BigInt(1),
  executeBefore?: bigint,
  chainId: string = constants.StarknetChainId.SN_SEPOLIA
) {
  // Generate a random u64 as nonce
  const nonce = BigInt(
    "0x" +
      crypto
        .getRandomValues(new Uint32Array(2))
        .reduce((str, val) => str + val.toString(16).padStart(8, "0"), "")
  );

  // Set executeBefore to 1 hour from now if not provided
  const currentTime = BigInt(Math.floor(Date.now() / 1000));
  const defaultExecuteBefore =
    executeBefore !== undefined ? executeBefore : currentTime + BigInt(3600);

  // Convert calls to OutsideCall format using the utility function
  const outsideCalls = calls.map((call) =>
    outsideExecution.getOutsideCall(call)
  );

  // Build the TypedData using the utility function
  const typedData = outsideExecution.getTypedData(
    chainId,
    {
      caller: callerAddress,
      execute_after: Number(executeAfter),
      execute_before: Number(defaultExecuteBefore),
    },
    nonce.toString(),
    calls, // getTypedData accepts Call[] directly
    OutsideExecutionVersion.V2
  );

  // Build the outsideExecution object for the transaction
  const outsideExecutionData = {
    caller: callerAddress,
    nonce: nonce.toString(),
    execute_after: Number(executeAfter),
    execute_before: Number(defaultExecuteBefore),
    calls: outsideCalls,
  };

  return {
    typedData,
    outsideExecution: outsideExecutionData,
  };
}

/**
 * Builds the complete OutsideTransaction object using Starknet.js utilities
 */
function buildOutsideTransaction(
  outsideExecutionData: {
    caller: string;
    nonce: string;
    execute_after: number;
    execute_before: number;
    calls: any[];
  },
  signature: string[],
  signerAddress: string
) {
  return {
    outsideExecution: outsideExecutionData,
    signature,
    signerAddress,
    version: OutsideExecutionVersion.V2,
  };
}

/**
 * Signs the outside execution TypedData using Account's signMessage
 * For BIP-322 accounts, the TypedData is formatted before signing
 */
async function signOutsideExecutionMessage(
  account: Account,
  typedData: TypedData
) {
  return signOutsideExecutionMessageWithBIP322(account, typedData);
}

async function main() {
  // Get node provider URL from environment
  const nodeUrl = process.env.NODE_URL;
  if (!nodeUrl) {
    throw new Error("NODE_URL is required in .env file");
  }

  const provider = new RpcProvider({
    nodeUrl,
  });

  // Get sender account details from environment
  const senderPrivateKey = process.env.SENDER_PRIVATE_KEY;
  if (!senderPrivateKey) {
    throw new Error("SENDER_PRIVATE_KEY is required in .env file");
  }

  const senderAddress = process.env.SENDER_ADDRESS;
  if (!senderAddress) {
    throw new Error("SENDER_ADDRESS is required in .env file");
  }

  const senderAccount = new Account({
    provider: provider,
    address: senderAddress,
    signer: senderPrivateKey,
  });

  // Get account address from environment
  const accountAddress = process.env.ACCOUNT_ADDRESS;
  if (!accountAddress) {
    throw new Error("ACCOUNT_ADDRESS is required in .env file");
  }

  // Create the appropriate account based on the flag
  console.log("🔑 Using BTC Account (BIP-322 signature)");
  // Get Bitcoin private key from environment
  const bitcoinPrivateKeyWIF = process.env.BITCOIN_PRIVATE_KEY_WIF;
  if (!bitcoinPrivateKeyWIF) {
    throw new Error("BITCOIN_PRIVATE_KEY_WIF is required in .env file");
  }

  // Create BIP-322 signer
  const bip322Signer = new BIP322SignerClass(bitcoinPrivateKeyWIF);
  console.log("🔑 Bitcoin Address:", await bip322Signer.getPubKey());

  const account0 = new Account({
    signer: bip322Signer,
    address: accountAddress,
    cairoVersion: "1",
    provider,
  });

  let strkContract = new Contract({
    abi: ERC20_ABI,
    address: addrSTRK,
    providerOrAccount: account0,
  });

  let ethContract = new Contract({
    abi: ERC20_ABI,
    address: addrETH,
    providerOrAccount: account0,
  });

  let balance = await strkContract.balanceOf(accountAddress);
  console.log(balance);

  let recipientAddress =
    "0x04d8bb41636b42d3c69039f3537333581cc19356a0c93904fa3e569498c23ad0";
  let amount = "1";

  balance = await strkContract.balanceOf(accountAddress);
  console.log(balance);

  let approveCallObject = {
    contractAddress: addrETH,
    entrypoint: "approve",
    calldata: [recipientAddress, amount, 0],
  };
  console.log(
    "Approve call object:",
    JSON.stringify(approveCallObject, null, 2)
  );

  let approveCall = ethContract.populateTransaction.approve(
    recipientAddress,
    amount
  );
  console.log("Approve call:", JSON.stringify(approveCall, null, 2));

  let transferAmount = 2197399120258;

  let transferCallObject = {
    contractAddress: addrETH,
    entrypoint: "transfer",
    calldata: [
      "0x75a180e18e56da1b1cae181c92a288f586f5fe22c18df21cf97886f1e4b316c",
      2197399120258,
      0,
    ],
  };

  let transferCall = ethContract.populateTransaction.transfer(
    "0x75a180e18e56da1b1cae181c92a288f586f5fe22c18df21cf97886f1e4b316c",
    transferAmount
  );

  console.log(
    "Transfer call object:",
    JSON.stringify(transferCallObject, null, 2)
  );

  console.log("Transfer call:", JSON.stringify(transferCall, null, 2));

  // Generate outside execution data using the reusable function
  console.log("\n🔧 Generating Outside Execution Data...\n");

  // Get chain ID from provider
  const chainId = await provider.getChainId();

  let calls = [approveCallObject, transferCallObject];

  // Build the outside execution transaction using Starknet.js utilities
  const { typedData, outsideExecution: outsideExecutionData } =
    await buildOutsideExecutionTransaction(
      account0,
      calls,
      ANY_CALLER,
      BigInt(1), // executeAfter
      undefined, // executeBefore (will use default)
      chainId // chainId from provider
    );

  console.log("📝 Outside Execution TypedData:");
  console.log(JSON.stringify(typedData, null, 2));
  console.log("");

  // Display the message that needs to be signed
  console.log("✍️  Message to Sign (TypedData):");
  console.log(JSON.stringify(typedData, null, 2));
  console.log("  Domain:", JSON.stringify(typedData.domain, null, 2));
  console.log("  Message:", JSON.stringify(typedData.message, null, 2));
  console.log("  Primary Type:", typedData.primaryType);
  console.log("");

  // Show the full outside execution structure
  console.log("🔍 Outside Execution Structure:");
  console.log("  Caller:", outsideExecutionData.caller);
  console.log("  Nonce:", outsideExecutionData.nonce);
  console.log("  Execute After:", outsideExecutionData.execute_after);
  console.log("  Execute Before:", outsideExecutionData.execute_before);
  console.log("  Calls:", JSON.stringify(outsideExecutionData.calls, null, 2));

  // Sign the TypedData using the account (with BIP-322 formatting if applicable)
  console.log("\n🔐 Signing Outside Execution Message...\n");
  const signature = await signOutsideExecutionMessage(account0, typedData);
  console.log("Signature:", signature);

  // Convert signature to string array format

  // Build the complete OutsideTransaction object using Starknet.js pattern
  const outsideTransaction = buildOutsideTransaction(
    outsideExecutionData,
    signature,
    account0.address
  );

  console.log(
    "OutsideTransaction object:",
    JSON.stringify(outsideTransaction, null, 2)
  );

  // Build calldata for execute_from_outside() using Starknet.js utility
  const executeCalldata =
    outsideExecution.buildExecuteFromOutsideCallData(outsideTransaction);
  console.log("Execute calldata:", executeCalldata);

  // Build Call[] for execute() using Starknet.js utility
  const executeCalls =
    outsideExecution.buildExecuteFromOutsideCall(outsideTransaction);
  console.log("Execute calls:", JSON.stringify(executeCalls, null, 2));

  // The outsideTransaction can now be sent to a paymaster
  // The executeCalls can be used with account.execute() or paymaster APIs
  const result = await senderAccount.execute(executeCalls);
  let receipt = await senderAccount.waitForTransaction(result.transaction_hash);
  console.log("Receipt:", receipt);
}

main();
