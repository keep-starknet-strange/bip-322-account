import {
  Contract,
  RpcProvider,
  Account,
  CairoVersion,
  ETransactionVersion3,
  EDataAvailabilityMode,
  hash,
  transaction,
  stark,
  V3InvocationsSignerDetails,
  Call,
} from "starknet";

import { ERC20_ABI } from "./abis/erc20";

import * as dotenv from "dotenv";
import { BIP322SignerClass } from "./BIP322Signer";
dotenv.config();

const addrSTRK =
  "0x04718f5a0Fc34cC1AF16A1cdee98fFB20C31f5cD61D6Ab07201858f4287c938D";

/**
 * Helper function to compute the transaction hash from transaction details
 * This matches exactly how BIP322Signer computes the hash in signTransaction
 */
function computeTransactionHash(
  transactions: Call[],
  details: V3InvocationsSignerDetails
): string {
  // Use the same method as BIP322Signer: transaction.getExecuteCalldata
  const compiledCalldata = transaction.getExecuteCalldata(
    transactions,
    details.cairoVersion
  );

  // Match the exact structure that BIP322Signer uses
  let full_details = {
    ...details,
    senderAddress: details.walletAddress,
    compiledCalldata,
    version: details.version,
    nonceDataAvailabilityMode: stark.intDAM(details.nonceDataAvailabilityMode),
    feeDataAvailabilityMode: stark.intDAM(details.feeDataAvailabilityMode),
  };

  return hash.calculateInvokeTransactionHash(full_details);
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
  console.log("🔑 Using BTC Account (BIP-322 signature)");
  const bip322Signer = new BIP322SignerClass(bitcoinPrivateKeyWIF);
  console.log("🔑 Bitcoin Address:", await bip322Signer.getPubKey());

  const account0 = new Account({
    signer: bip322Signer,
    address: accountAddress,
    cairoVersion: "1",
    provider,
  });

  let tokenContract = new Contract({
    abi: ERC20_ABI,
    address: addrSTRK,
    providerOrAccount: account0,
  });

  let balance = await tokenContract.balanceOf(accountAddress);
  console.log(balance);

  let recipientAddress =
    "0x04d8bb41636b42d3c69039f3537333581cc19356a0c93904fa3e569498c23ad0";
  let amount = "1".valueOf();

  balance = await tokenContract.balanceOf(accountAddress);
  console.log(balance);

  // Create the transfer call using the ERC20 module
  const transferCall = tokenContract.populateTransaction.transfer(
    recipientAddress,
    amount
  );

  let nonceStr = await account0.getNonce();
  let chain_id = await provider.getChainId();

  // let estimate_fee = await account0.estimateInvokeFee([transferCall], {
  //   skipValidate: true,
  // });

  let details: V3InvocationsSignerDetails = {
    walletAddress: account0.address,
    cairoVersion: "1" as CairoVersion,
    chainId: chain_id,
    nonce: nonceStr, // Use string for details (Account expects string)
    version: ETransactionVersion3.V3,
    // resourceBounds: estimate_fee.resourceBounds,
    resourceBounds: {
      l2_gas: { max_amount: 0x20737006n, max_price_per_unit: 0x30c388d00n },
      l1_gas: { max_amount: 0x0n, max_price_per_unit: 0x5568e3c4aa61n },
      l1_data_gas: { max_amount: 0x5e0n, max_price_per_unit: 0x5557aebb3n },
    },
    tip: 0n, // Use bigint for tip
    paymasterData: [],
    accountDeploymentData: [],
    nonceDataAvailabilityMode: EDataAvailabilityMode.L1,
    feeDataAvailabilityMode: EDataAvailabilityMode.L1,
  };

  // Step 1: Build the invocation first (without signature)
  let invocations = await account0.buildInvocation([transferCall], {
    ...details,
    skipValidate: true,
  });

  // Step 2: Compute the transaction hash using helper function (for verification)
  // This now matches exactly how BIP322Signer computes the hash
  const transactionHash = computeTransactionHash([transferCall], details);
  console.log("📝 Computed Transaction Hash:", transactionHash);

  // Step 3: Sign the transaction using the signer
  // The signer (either Starknet or BIP-322) will handle the signing logic
  console.log("✍️  Signing transaction...");
  let signature = await account0.signer.signTransaction([transferCall], {
    ...details,
    skipValidate: true,
  });
  console.log("✅ Signature:", signature);
  invocations.signature = signature;

  // Step 4: Broadcast the transaction
  console.log("\n📡 Broadcasting transaction...");
  let bcast = await account0.channel.invoke(invocations, details);
  console.log("✅ Transaction broadcasted!");
  console.log("  Broadcast transaction hash:", bcast.transaction_hash);

  // Step 5: Verify the computed hash matches the broadcast transaction hash
  console.log("\n🔍 Verifying hash consistency...");
  console.log("  Computed hash:", transactionHash);
  console.log("  Broadcast hash:", bcast.transaction_hash);

  const hashMatch =
    transactionHash.toLowerCase() === bcast.transaction_hash.toLowerCase();
  console.log("  Hash match:", hashMatch ? "✅ YES" : "❌ NO");

  if (!hashMatch) {
    console.warn(
      "  ⚠️  WARNING: Computed hash does not match broadcast transaction hash!"
    );
    console.warn(
      "  This could indicate a problem with hash computation or transaction construction."
    );
  } else {
    console.log(
      "  ✅ Hash verification successful! The computed hash matches the broadcast transaction hash."
    );
  }

  // Also check if we can get the transaction details from the provider
  try {
    console.log("Awaiting transaction details...");

    const txReceipt = await account0.waitForTransaction(bcast.transaction_hash);

    console.log("\n🔍 Fetching transaction details from provider...");

    const txDetails = await provider.getTransactionByHash(
      bcast.transaction_hash
    );
    console.log("  Transaction type:", txDetails.type);
    if (txDetails.type === "INVOKE") {
      const invokeTx = txDetails as any;
      if (invokeTx.sender_address) {
        console.log("  Transaction sender:", invokeTx.sender_address);
      }
      if (invokeTx.nonce !== undefined) {
        console.log("  Transaction nonce:", invokeTx.nonce);
      }
    }
  } catch (error) {
    console.warn("  ⚠️  Could not fetch transaction details:", error);
  }
}

main();
