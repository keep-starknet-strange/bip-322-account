import {
  Call,
  DeclareSignerDetails,
  DeployAccountSignerDetails,
  InvocationsSignerDetails,
  Signature,
  TypedData,
  V3DeclareSignerDetails,
  V3DeployAccountSignerDetails,
  V3InvocationsSignerDetails,
  ETransactionVersion3,
  CallData,
  hash,
  transaction,
  stark,
  typedData,
  SignerInterface,
  ArraySignatureType,
} from "starknet";
import { Signer as BIP322Signer, Verifier } from "bip322-js";
import * as secp from "tiny-secp256k1";
import { ECPairFactory } from "ecpair";
import * as btc from "bitcoinjs-lib";

/**
 * Parse witness stack from BIP-322 signature (base64)
 */
function parseWitnessStackFromBase64(b64: string): Buffer[] {
  const buf = Buffer.from(b64, "base64");
  const o: { i: number } = { i: 0 };

  function readCompactSize(): number {
    const first = buf[o.i++];
    if (first < 0xfd) return first;
    if (first === 0xfd) {
      const v = buf.readUInt16LE(o.i);
      o.i += 2;
      return v;
    }
    if (first === 0xfe) {
      const v = buf.readUInt32LE(o.i);
      o.i += 4;
      return v;
    }
    const lo = buf.readUInt32LE(o.i);
    const hi = buf.readUInt32LE(o.i + 4);
    o.i += 8;
    if (hi !== 0) throw new Error("CompactSize too large");
    return lo;
  }

  const n = readCompactSize();
  const items: Buffer[] = [];
  for (let k = 0; k < n; k++) {
    const len = readCompactSize();
    items.push(buf.slice(o.i, o.i + len));
    o.i += len;
  }
  return items;
}

/**
 * Convert a u256 (BigInt) to low and high felt252 values
 *
 * Cairo's u256 is represented as { low: u128, high: u128 }
 * So we need to split into 128-bit chunks, not 64-bit chunks
 */
function u256ToFelt252Pair(value: bigint): { low: string; high: string } {
  const mask = BigInt("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF"); // 128-bit mask
  const low = value & mask;
  const high = value >> BigInt(128);
  return {
    low: "0x" + low.toString(16),
    high: "0x" + high.toString(16),
  };
}

/**
 * Convert BIP-322 signature to the format expected by the Starknet contract
 * Returns an array of 7 felt252 values: [r_low, r_high, s_low, s_high, pubkey_low, pubkey_high, pubkey_parity]
 */
function bip322SignatureToStarknetFormat(signatureBase64: string): string[] {
  // Parse the witness stack
  const W = parseWitnessStackFromBase64(signatureBase64);

  if (W.length < 2) {
    throw new Error("P2WPKH witness must be [sig, pubkey]");
  }

  const sigWithHashType = W[0]; // DER signature + sighash type
  const pubkey = W[1]; // Compressed public key (33 bytes)

  // Remove the sighash type byte (last byte) to get the DER signature
  const derSignature = sigWithHashType.subarray(0, sigWithHashType.length - 1);

  // Parse DER signature to extract r and s
  // DER format: 0x30 [total-length] 0x02 [r-length] [r-value] 0x02 [s-length] [s-value]
  if (derSignature[0] !== 0x30) {
    throw new Error("Invalid DER signature format");
  }

  let offset = 2; // Skip 0x30 and total-length

  // Parse r value
  if (derSignature[offset] !== 0x02) {
    throw new Error("Invalid DER signature: expected INTEGER for r");
  }
  const rLength = derSignature[offset + 1];
  let rValue = derSignature.slice(offset + 2, offset + 2 + rLength);
  offset += 2 + rLength;

  // Remove leading zero byte if present (DER encoding requirement for positive numbers)
  if (rValue[0] === 0x00 && rValue.length > 1) {
    rValue = rValue.slice(1);
  }

  // Parse s value
  if (derSignature[offset] !== 0x02) {
    throw new Error("Invalid DER signature: expected INTEGER for s");
  }
  const sLength = derSignature[offset + 1];
  let sValue = derSignature.slice(offset + 2, offset + 2 + sLength);

  // Remove leading zero byte if present (DER encoding requirement for positive numbers)
  if (sValue[0] === 0x00 && sValue.length > 1) {
    sValue = sValue.slice(1);
  }

  // Pad r and s to 32 bytes each (right-align, pad with zeros on the left)
  // If value is longer than 32 bytes, take the last 32 bytes
  const padTo32Bytes = (value: Buffer): Buffer => {
    if (value.length === 32) {
      return value;
    } else if (value.length > 32) {
      // Take the last 32 bytes
      return value.slice(-32);
    } else {
      // Pad with zeros on the left
      const padded = Buffer.alloc(32);
      value.copy(padded, 32 - value.length);
      return padded;
    }
  };

  const rPadded = padTo32Bytes(rValue);
  const sPadded = padTo32Bytes(sValue);

  // Convert to BigInt
  const r = BigInt("0x" + rPadded.toString("hex"));
  const s = BigInt("0x" + sPadded.toString("hex"));

  // Extract public key components
  if (pubkey.length !== 33) {
    throw new Error("Public key must be 33 bytes (compressed format)");
  }

  const pubkeyParity = pubkey[0]; // 0x02 or 0x03
  const pubkeyX = pubkey.slice(1); // 32 bytes

  // Convert pubkey x-coordinate to BigInt
  const pubkeyXBigInt = BigInt("0x" + pubkeyX.toString("hex"));

  // Convert to felt252 pairs
  const rPair = u256ToFelt252Pair(r);
  const sPair = u256ToFelt252Pair(s);
  const pubkeyPair = u256ToFelt252Pair(pubkeyXBigInt);

  // Return array of 7 felt252 values
  return [
    rPair.low,
    rPair.high,
    sPair.low,
    sPair.high,
    pubkeyPair.low,
    pubkeyPair.high,
    "0x" + pubkeyParity.toString(16),
  ];
}

/**
 * Signer for accounts using BIP-322 Bitcoin signatures
 */
export class BIP322SignerClass implements SignerInterface {
  protected bitcoinPrivateKeyWIF: string;
  protected bitcoinAddress: string;

  constructor(
    bitcoinPrivateKeyWIF: string,
    bitcoinAddress?: string,
    network: btc.Network = btc.networks.bitcoin
  ) {
    this.bitcoinPrivateKeyWIF = bitcoinPrivateKeyWIF;

    if (bitcoinAddress) {
      this.bitcoinAddress = bitcoinAddress;
    } else {
      // Derive address from keypair
      const ECPair = ECPairFactory(secp);
      const bitcoinKeypair = ECPair.fromWIF(bitcoinPrivateKeyWIF, network);
      const { address } = btc.payments.p2wpkh({
        pubkey: bitcoinKeypair.publicKey,
        network,
      });
      if (!address) {
        throw new Error("Failed to derive Bitcoin address from keypair");
      }
      this.bitcoinAddress = address;
    }
  }

  /**
   * Get the Bitcoin address (public key identifier)
   * Note: This doesn't return a Starknet public key, but the Bitcoin address
   */
  public async getPubKey(): Promise<string> {
    // Return the Bitcoin address as the public key identifier
    // This is used for identification purposes
    return this.bitcoinAddress;
  }

  /**
   * Sign a typed data message using BIP-322
   */
  public async signMessage(
    dataWithType: TypedData,
    accountAddress: string
  ): Promise<Signature> {
    const msgHash = typedData.getMessageHash(dataWithType, accountAddress);
    return this.signHash(msgHash);
  }

  /**
   * Sign a transaction using BIP-322
   */
  public async signTransaction(
    transactions: Call[],
    details: InvocationsSignerDetails
  ): Promise<Signature> {
    const compiledCalldata = transaction.getExecuteCalldata(
      transactions,
      details.cairoVersion
    );
    let msgHash: string;

    if (Object.values(ETransactionVersion3).includes(details.version as any)) {
      const det = details as V3InvocationsSignerDetails;

      let full_details = {
        ...det,
        senderAddress: det.walletAddress,
        compiledCalldata,
        version: det.version,
        nonceDataAvailabilityMode: stark.intDAM(det.nonceDataAvailabilityMode),
        feeDataAvailabilityMode: stark.intDAM(det.feeDataAvailabilityMode),
      };

      msgHash = hash.calculateInvokeTransactionHash(full_details);
    } else {
      throw Error("unsupported signTransaction version");
    }

    return this.signHash(msgHash);
  }

  /**
   * Sign a deploy account transaction using BIP-322
   */
  public async signDeployAccountTransaction(
    details: DeployAccountSignerDetails
  ): Promise<Signature> {
    const compiledConstructorCalldata = CallData.compile(
      details.constructorCalldata
    );
    let msgHash: string;

    if (Object.values(ETransactionVersion3).includes(details.version as any)) {
      const det = details as V3DeployAccountSignerDetails;
      msgHash = hash.calculateDeployAccountTransactionHash({
        ...det,
        salt: det.addressSalt,
        compiledConstructorCalldata,
        version: det.version,
        nonceDataAvailabilityMode: stark.intDAM(det.nonceDataAvailabilityMode),
        feeDataAvailabilityMode: stark.intDAM(det.feeDataAvailabilityMode),
      });
    } else {
      throw Error("unsupported signDeployAccountTransaction version");
    }

    return this.signHash(msgHash);
  }

  /**
   * Sign a declare transaction using BIP-322
   */
  public async signDeclareTransaction(
    details: DeclareSignerDetails
  ): Promise<Signature> {
    let msgHash: string;

    if (Object.values(ETransactionVersion3).includes(details.version as any)) {
      const det = details as V3DeclareSignerDetails;
      msgHash = hash.calculateDeclareTransactionHash({
        ...det,
        version: det.version,
        nonceDataAvailabilityMode: stark.intDAM(det.nonceDataAvailabilityMode),
        feeDataAvailabilityMode: stark.intDAM(det.feeDataAvailabilityMode),
      });
    } else {
      throw Error("unsupported signDeclareTransaction version");
    }

    return this.signHash(msgHash);
  }

  public async signRaw(data: string): Promise<ArraySignatureType> {
    return this.signString(data);
  }

  protected async signString(data: string): Promise<ArraySignatureType> {
    // Sign with the padded hash (64 characters) to match what Cairo expects
    const bip322Signature = BIP322Signer.sign(
      this.bitcoinPrivateKeyWIF,
      this.bitcoinAddress,
      data
    );

    // Optionally validate the signature (can be disabled for performance)
    const isValid = Verifier.verifySignature(
      this.bitcoinAddress,
      data,
      bip322Signature,
      true // strict
    );
    if (!isValid) {
      throw new Error("BIP-322 signature validation failed!");
    }

    // Convert BIP-322 signature to Starknet format
    // The contract expects: [r_low, r_high, s_low, s_high, pubkey_low, pubkey_high, pubkey_parity]
    const signatureArray = bip322SignatureToStarknetFormat(bip322Signature);

    return signatureArray as ArraySignatureType;
  }

  /**
   * Internal method to sign a hash using BIP-322
   * Converts the hash to the format expected by BIP-322 (padded to 64 hex chars)
   * and returns the signature in Starknet format
   */
  protected async signHash(msgHash: string): Promise<ArraySignatureType> {
    // Convert transaction hash to string without 0x prefix and pad to 64 characters
    // Cairo's felt_to_hex_bytearray pads the felt252 to exactly 64 hex characters,
    // so we need to match that format for the signature to be valid
    // TODO: consider replacing this with to just use the Cairo format! format
    const txHashString = msgHash.replace(/^0x/, "");
    const txHashPadded = txHashString.padStart(64, "0"); // Pad with leading zeros to 64 chars
    return this.signString(txHashPadded);
  }
}
