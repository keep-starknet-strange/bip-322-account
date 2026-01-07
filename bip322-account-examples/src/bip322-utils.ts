import { TypedData, Account } from "starknet";
import { BIP322SignerClass } from "./BIP322Signer";

/**
 * Formats TypedData for BIP-322 signing
 * Converts TypedData into the exact format required for BIP-322 signature generation
 * All integer values are converted to hex strings, and the structure matches message-to-sign.json
 */
export function formatTypedDataForBIP322(
  typedData: TypedData,
  accountAddress: string
): any {
  // Helper function to convert string to hex (for chainId like "SN_SEPOLIA")
  const stringToHex = (str: string): string => {
    return (
      "0x" +
      Array.from(str)
        .map((char) => char.charCodeAt(0).toString(16).padStart(2, "0"))
        .join("")
    );
  };

  // Helper function to convert number or bigint to hex string
  const toHexString = (value: string | number | bigint): string => {
    if (typeof value === "string") {
      // If already hex string, return as-is
      if (value.startsWith("0x")) {
        return value;
      }
      // If decimal string, convert to hex
      const num = BigInt(value);
      return "0x" + num.toString(16);
    }
    if (typeof value === "bigint") {
      return "0x" + value.toString(16);
    }
    return "0x" + BigInt(value).toString(16);
  };

  // Helper function to convert calldata items to non-padded felt hex strings
  // For hex strings in calldata, they must be converted to felts first, then to hex strings
  // Using BigInt conversion ensures hex strings are interpreted as felt values (numbers), not raw hex
  const toFeltHexString = (item: string | number | bigint): string => {
    // Convert to BigInt first (handles hex strings, numbers, and bigints)
    // This interprets hex strings as felt values (numbers), not raw hex
    const feltValue = BigInt(item);

    // Convert back to hex string without padding (non-padded felt)
    return "0x" + feltValue.toString(16);
  };

  // Access message properties with proper type handling
  const message = typedData.message as any;

  // Convert chainId to hex if it's a string like "SN_SEPOLIA"
  let chainIdHex: string;
  const chainId = typedData.domain.chainId;
  if (typeof chainId === "string") {
    // Check if it's already a hex string
    if (chainId.startsWith("0x")) {
      chainIdHex = chainId;
    } else {
      // Convert string to hex (e.g., "SN_SEPOLIA" -> "0x534e5f5345504f4c4941")
      chainIdHex = stringToHex(chainId);
    }
  } else if (chainId !== undefined) {
    chainIdHex = toHexString(chainId);
  } else {
    throw new Error("chainId is undefined in TypedData domain");
  }

  // Format Calls array - convert To, Selector, and Calldata items to non-padded felt hex strings
  // For hex strings, they must be converted to felts first, then to hex strings
  const formattedCalls = (message.Calls as any[]).map((call: any) => ({
    To: toFeltHexString(call.To),
    Selector: toFeltHexString(call.Selector),
    Calldata: (call.Calldata as any[]).map((item: string | number | bigint) =>
      toFeltHexString(item)
    ),
  }));

  // Build the formatted TypedData in the exact order from message-to-sign.json
  return {
    userAddress: accountAddress,
    primaryType: typedData.primaryType,
    domain: {
      name: typedData.domain.name,
      version: typedData.domain.version,
      chainId: chainIdHex,
      revision: typedData.domain.revision,
    },
    message: {
      Caller: message.Caller,
      Nonce: toHexString(message.Nonce),
      "Execute After": toHexString(message["Execute After"]),
      "Execute Before": toHexString(message["Execute Before"]),
      Calls: formattedCalls,
    },
  };
}

/**
 * Signs the outside execution TypedData using BIP-322 signer
 * For BIP-322 accounts, the TypedData is formatted before signing
 */
export async function signOutsideExecutionMessageWithBIP322(
  account: Account,
  typedData: TypedData
): Promise<string[]> {
  // Format the TypedData for BIP-322 signing
  const formattedTypedData = formatTypedDataForBIP322(
    typedData,
    account.address
  );
  console.log(
    "Formatted typed data:",
    JSON.stringify(formattedTypedData, null, 2)
  );

  let signer = account.signer as BIP322SignerClass;

  let rawString = JSON.stringify(formattedTypedData);
  console.log("Raw string:", rawString);

  // Sign the formatted TypedData using the BIP-322 signer
  const signature = await signer.signRaw(rawString);
  console.log("Signature from raw:", signature);
  return signature;
}
