import {
  TypedData,
  Account,
  Call,
  outsideExecution,
  OutsideExecutionVersion,
  ExecutableUserTransaction,
} from "starknet";

// ANY_CALLER constant: hex representation of ASCII "ANY_CALLER"
export const ANY_CALLER = "0x414e595f43414c4c4552";

// ERC20 transfer function selector
export const TRANSFER_SELECTOR =
  "0x83afd3f4caedc6eebf44246fe54e38c95e3179a5ec9ea81740eca5b482d12e";

/**
 * Extracts outside execution data from TypedData message
 * Reconstructs the outsideExecutionData object from the typedData
 */
export function extractOutsideExecutionDataFromTypedData(typedData: TypedData) {
  const message = typedData.message as any;

  // Extract fields from the typedData message
  const caller = message.Caller;
  const nonce = message.Nonce;
  const executeAfter = message["Execute After"];
  const executeBefore = message["Execute Before"];
  const calls = message.Calls;

  // Convert numeric values to strings/numbers as needed
  // The calls are already in OutsideCall format from the paymaster
  return {
    caller: caller,
    nonce: typeof nonce === "string" ? nonce : nonce.toString(),
    execute_after:
      typeof executeAfter === "number"
        ? executeAfter
        : typeof executeAfter === "string"
        ? parseInt(executeAfter, 16)
        : Number(executeAfter),
    execute_before:
      typeof executeBefore === "number"
        ? executeBefore
        : typeof executeBefore === "string"
        ? parseInt(executeBefore, 16)
        : Number(executeBefore),
    calls: calls, // Already in OutsideCall format
  };
}

/**
 * Converts ExecutableUserTransaction to executable calls that can be invoked with a sender account
 * Uses existing starknet.js functions to build the outside execution calls
 */
export function convertExecutableUserTransactionToCalls(
  executableTx: ExecutableUserTransaction
): Call[] {
  // Only handle invoke transactions for now
  if (executableTx.type !== "invoke") {
    throw new Error(
      `Unsupported transaction type: ${executableTx.type}. Only invoke transactions are supported.`
    );
  }

  // Extract typedData and signature from the executable transaction
  const typedData = executableTx.invoke.typedData;
  const signature = executableTx.invoke.signature;
  const signerAddress = executableTx.invoke.userAddress;

  // Extract outside execution data from typedData
  const outsideExecutionData =
    extractOutsideExecutionDataFromTypedData(typedData);

  // Build the complete OutsideTransaction object
  const outsideTransaction = {
    outsideExecution: outsideExecutionData,
    signature,
    signerAddress,
    version: OutsideExecutionVersion.V2,
  };

  // Use starknet.js utility to build executable calls
  const executeCalls =
    outsideExecution.buildExecuteFromOutsideCall(outsideTransaction);

  return executeCalls;
}

/**
 * Modifies calls array if the last call is a transfer to the caller.
 * For non-sponsored transactions, multiplies the transfer amount by a coefficient
 * since this type of account does not cover basic gas costs.
 *
 * @param caller - The caller address from the outside execution
 * @param calls - Array of calls from the outside execution
 * @param coefficient - Multiplier for the transfer amount (default: 100)
 * @returns Modified calls array with updated transfer amount if applicable
 */
export function modifyCallsForNonSponsoredTx(
  caller: string,
  calls: any[],
  coefficient: bigint = BigInt(100)
): any[] {
  if (calls.length === 0) {
    return calls;
  }

  const lastCall = calls[calls.length - 1];
  const lastCallSelector = lastCall.Selector || lastCall.selector;
  const lastCallCalldata = lastCall.Calldata || lastCall.calldata || [];

  // Check if it's a transfer call
  if (
    lastCallSelector &&
    lastCallSelector.toLowerCase() === TRANSFER_SELECTOR.toLowerCase() &&
    lastCallCalldata.length >= 2
  ) {
    // Get recipient (first element) and amount (second element)
    const recipient = lastCallCalldata[0];
    const amount = lastCallCalldata[1];

    // Normalize addresses for comparison (handle both with and without 0x prefix)
    const normalizedRecipient =
      typeof recipient === "string"
        ? recipient.toLowerCase()
        : String(recipient).toLowerCase();
    const normalizedCaller =
      typeof caller === "string"
        ? caller.toLowerCase()
        : String(caller).toLowerCase();

    console.log("Normalized recipient:", normalizedRecipient);
    console.log("Normalized caller:", normalizedCaller);

    // Check if recipient matches the Caller
    if (normalizedRecipient === normalizedCaller) {
      // Multiply amount by coefficient
      let newAmount: string | bigint;
      if (typeof amount === "bigint") {
        newAmount = amount * coefficient;
        console.log("Amount:", amount);
        console.log("New amount:", newAmount);
      } else if (typeof amount === "string") {
        // Handle hex strings
        if (amount.startsWith("0x")) {
          const amountBigInt = BigInt(amount);
          newAmount = `0x${(amountBigInt * coefficient).toString(16)}`;
        } else {
          // Handle decimal strings
          const amountBigInt = BigInt(amount);
          newAmount = (amountBigInt * coefficient).toString();
        }
      } else {
        // Handle numbers
        const amountBigInt = BigInt(amount);
        newAmount = amountBigInt * coefficient;
      }

      // Update the last call with the new amount
      // Preserve the original property name (Calldata or calldata)
      const updatedCalldata = [
        ...lastCallCalldata.slice(0, 1),
        newAmount,
        ...lastCallCalldata.slice(2),
      ];
      const hasCalldataUpper = "Calldata" in lastCall;
      const modifiedCalls = [...calls];
      modifiedCalls[calls.length - 1] = {
        ...lastCall,
        ...(hasCalldataUpper
          ? { Calldata: updatedCalldata }
          : { calldata: updatedCalldata }),
      };

      return modifiedCalls;
    }
  }

  return calls;
}

/**
 * Executes an ExecutableUserTransaction using a sender account
 * Instead of using paymaster.executeTransaction, this converts the transaction
 * to outside execution calls and executes them with the sender account
 */
export async function executePaymasterTransactionWithSenderAccount(
  executableTx: ExecutableUserTransaction,
  senderAccount: Account
) {
  // Convert the ExecutableUserTransaction to executable calls
  const executeCalls = convertExecutableUserTransactionToCalls(executableTx);

  console.log("🚀 Execute calls:", JSON.stringify(executeCalls, null, 2));

  // Execute the calls using the sender account
  console.log("\n📤 Executing transaction from sender account...\n");
  const result = await senderAccount.execute(executeCalls);
  const receipt = await senderAccount.waitForTransaction(
    result.transaction_hash
  );

  return receipt;
}
