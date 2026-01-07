import {
  RpcProvider,
  Account,
  PaymasterRpc,
  PaymasterDetails,
  PreparedTransaction,
  ExecutableUserTransaction,
  TypedData,
} from "starknet";

import * as dotenv from "dotenv";
import { BIP322SignerClass } from "./BIP322Signer";
import { signOutsideExecutionMessageWithBIP322 } from "./bip322-utils";
import {
  modifyCallsForNonSponsoredTx,
  executePaymasterTransactionWithSenderAccount,
  ANY_CALLER,
} from "./paymaster-utils";
dotenv.config();

const addrETH =
  "0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7";

/**
 * Custom implementation of preparePaymasterTransaction for BIP-322 accounts
 * Extracts the outside execution typed data from PreparedTransaction,
 * signs it using BIP-322 signer, and returns ExecutableUserTransaction
 */
async function preparePaymasterTransactionBIP322(
  account: Account,
  preparedTransaction: PreparedTransaction
): Promise<ExecutableUserTransaction> {
  // Handle different transaction types
  if (preparedTransaction.type === "invoke") {
    // Extract typed_data from PreparedInvokeTransaction
    const typedData = preparedTransaction.typed_data;
    const message = typedData.message as any;
    const caller = message.Caller;
    const calls = message.Calls || [];

    // Modify calls if the last call is a transfer to the caller
    const modifiedCalls = modifyCallsForNonSponsoredTx(caller, calls);

    console.log("Modified calls:", modifiedCalls);

    // Create modified typed data with updated calls
    const modifiedTypedData: TypedData = {
      ...typedData,
      message: {
        ...message,
        Calls: modifiedCalls,
      },
    };

    // Sign the typed data using BIP-322 signer
    const signature = await signOutsideExecutionMessageWithBIP322(
      account,
      modifiedTypedData
    );

    // Build and return ExecutableInvokeTransaction
    return {
      type: "invoke",
      invoke: {
        userAddress: account.address,
        typedData: modifiedTypedData as any,
        signature: signature,
      },
    };
  } else if (preparedTransaction.type === "deploy_and_invoke") {
    // Extract typed_data from PreparedDeployAndInvokeTransaction
    const typedData = preparedTransaction.typed_data;
    const message = typedData.message as any;
    const caller = message.Caller;
    const calls = message.Calls || [];

    // Modify calls if the last call is a transfer to the caller
    const modifiedCalls = modifyCallsForNonSponsoredTx(caller, calls);

    // Set caller to ANY_CALLER regardless of what was sent in the prepared transaction
    const modifiedTypedData: TypedData = {
      ...typedData,
      message: {
        ...message,
        Caller: ANY_CALLER,
        Calls: modifiedCalls,
      },
    };

    // Sign the typed data using BIP-322 signer
    const signature = await signOutsideExecutionMessageWithBIP322(
      account,
      modifiedTypedData
    );

    // Build and return ExecutableDeployAndInvokeTransaction
    return {
      type: "deploy_and_invoke",
      deployment: preparedTransaction.deployment,
      invoke: {
        userAddress: account.address,
        typedData: modifiedTypedData as any,
        signature: signature,
      },
    };
  } else if (preparedTransaction.type === "deploy") {
    // For deploy-only transactions, there's no outside execution to sign
    // Return as-is (though this case might not be common for paymaster transactions)
    return {
      type: "deploy",
      deployment: preparedTransaction.deployment,
    };
  } else {
    throw new Error(
      `Unsupported transaction type: ${(preparedTransaction as any).type}`
    );
  }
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

  // Get sender account details from environment (for executing the transaction)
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

  // Get Bitcoin private key from environment
  const bitcoinPrivateKeyWIF = process.env.BITCOIN_PRIVATE_KEY_WIF;
  if (!bitcoinPrivateKeyWIF) {
    throw new Error("BITCOIN_PRIVATE_KEY_WIF is required in .env file");
  }

  // Create BIP-322 signer
  const bip322Signer = new BIP322SignerClass(bitcoinPrivateKeyWIF);
  console.log("🔑 Bitcoin Address:", await bip322Signer.getPubKey());

  // sepolia
  let myPaymasterRpc = new PaymasterRpc({ default: true });
  // let myPaymasterRpc = new PaymasterRpc({
  //   nodeUrl: "http://127.0.0.1:12777",
  // });

  const account0 = new Account({
    signer: bip322Signer,
    address: accountAddress,
    cairoVersion: "1",
    provider,
    paymaster: myPaymasterRpc,
  });

  const supported = await account0.paymaster.getSupportedTokens();
  console.log("Supported tokens:", supported);

  let calls = [
    {
      contractAddress: addrETH,
      entrypoint: "approve",
      calldata: [accountAddress, "0x1", "0"],
    },
  ];

  // eth sepolia
  let gasToken = addrETH;

  const feesDetails: PaymasterDetails = {
    feeMode: { mode: "default", gasToken },
  };

  const feeEstimation = await account0.estimatePaymasterTransactionFee(
    calls,
    feesDetails
  );

  console.log("Fee estimation:", feeEstimation);

  let built_tx = await account0.buildPaymasterTransaction(calls, feesDetails);

  console.log(
    "Built tx:",
    JSON.stringify(
      built_tx,
      (key, value) =>
        typeof value === "bigint" ? `0x${value.toString(16)}` : value,
      2
    )
  );

  // Use custom BIP-322 preparePaymasterTransaction instead of default
  let prepared_tx = await preparePaymasterTransactionBIP322(account0, built_tx);

  console.log("Prepared tx:", JSON.stringify(prepared_tx, null, 2));

  let receipt = await account0.paymaster.executeTransaction(
    prepared_tx,
    built_tx.parameters
  );

  // Instead of using paymaster.executeTransaction, use the sender account
  // const receipt = await executePaymasterTransactionWithSenderAccount(
  //   prepared_tx,
  //   senderAccount
  // );

  console.log("✅ Transaction receipt:", receipt);
}

main();
