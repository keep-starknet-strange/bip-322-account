use core::byte_array::ByteArrayTrait;
use core::traits::TryInto;
use openzeppelin_account::extensions::src9::OutsideExecution;
use starknet::ContractAddress;
use starknet::account::Call;


pub const MIN_TRANSACTION_VERSION: u256 = 3;
pub const QUERY_OFFSET: u256 = 0x100000000000000000000000000000000;


/// Parsed BIP-322 signature components
///
/// This struct contains the signature components in a parsed form:
/// - `r`: The r component of the ECDSA signature
/// - `s`: The s component of the ECDSA signature
/// - `pubkey`: The public key x-coordinate (u256)
/// - `pubkey_parity`: The public key parity byte (0x02 for even y, 0x03 for odd y)
#[derive(Drop)]
pub struct ParsedBip322Signature {
    pub r: u256,
    pub s: u256,
    pub pubkey: u256,
    pub pubkey_parity: u8,
}


pub fn is_tx_version_valid() -> bool {
    let tx_info = starknet::get_tx_info().unbox();
    let tx_version = tx_info.version.into();
    if tx_version >= QUERY_OFFSET {
        tx_version >= QUERY_OFFSET + MIN_TRANSACTION_VERSION
    } else {
        tx_version >= MIN_TRANSACTION_VERSION
    }
}


/// Convert a 20-byte Array<u8> (pubkey hash) to felt252
///
/// This function converts a 20-byte hash array to felt252 using big-endian conversion.
/// For a 20-byte hash [b0, b1, ..., b19], b0 is most significant, b19 is least significant.
///
/// #### Arguments
/// * `hash_array` - Array of 20 u8 values representing the hash
///
/// #### Returns
/// * `felt252` - The converted felt value
pub fn array_u8_20_to_felt252(hash_array: Array<u8>) -> felt252 {
    let mut result: u256 = 0;
    let mut i: u32 = 0;
    while i < 20 {
        result = result * 256_u256 + (*hash_array.at(i)).into();
        i += 1;
    }
    result.try_into().unwrap()
}

/// Convert a felt252 (representing 20 bytes) to Array<u8>
///
/// This function converts a felt252 value back to a 20-byte array.
/// The bytes are extracted in big-endian order: most significant byte first.
///
/// #### Arguments
/// * `value` - The felt252 value representing 20 bytes
///
/// #### Returns
/// * `Array<u8>` - Array of 20 u8 values
pub fn felt252_to_array_u8_20(value: felt252) -> Array<u8> {
    // For a 20-byte value in a 32-byte big-endian representation,
    // the value is in the last 20 bytes (bytes 12-31)
    let bytes = felt_to_byte_array(value);
    let mut result = array![];
    let mut i: u32 = 12; // Start from byte 12 (skip first 12 padding bytes)
    while i < 32 {
        result.append(bytes.at(i).unwrap());
        i += 1;
    }
    result
}

/// Helper function to extract bytes from u128 in big-endian order
fn u128_to_bytes_be(value: u128) -> ByteArray {
    let mut bytes: ByteArray = "";
    let mut temp = value;
    let mut byte_array = array![];
    let mut i: u32 = 0;
    while i < 16 {
        byte_array.append((temp % 256_u128).try_into().unwrap());
        temp = temp / 256_u128;
        i += 1;
    }
    i = 15;
    loop {
        bytes.append_byte(*byte_array.at(i));
        if i == 0 {
            break;
        }
        i -= 1;
    }
    bytes
}

/// Convert u256 to bytes (big-endian, 32 bytes)
/// Optimized to reuse helper function and reduce code duplication
pub fn u256_to_bytes(value: u256) -> ByteArray {
    let mut bytes = u128_to_bytes_be(value.high);
    bytes.append(@u128_to_bytes_be(value.low));
    bytes
}

/// Convert a felt252 to raw bytes ByteArray
///
/// Converts a felt252 value to raw bytes (not hex string).
/// The bytes are encoded in big-endian format, padded to 32 bytes.
///
/// #### Arguments
/// * `value` - The felt252 value to convert
///
/// #### Returns
/// * `ByteArray` - Raw bytes (32 bytes, big-endian)
pub fn felt_to_byte_array(value: felt252) -> ByteArray {
    let u256_value: u256 = value.into();
    u256_to_bytes(u256_value)
}

/// Helper: convert byte to two hex characters
fn byte_to_hex_pair(byte_val: u8) -> (u8, u8) {
    let high = byte_val / 16;
    let low = byte_val % 16;
    let high_char = if high < 10 {
        48 + high
    } else {
        87 + high
    };
    let low_char = if low < 10 {
        48 + low
    } else {
        87 + low
    };
    (high_char, low_char)
}

/// Convert a felt252 to hex representation ByteArray
///
/// Converts a felt252 value to a hex string ByteArray without the "0x" prefix.
/// The hex string is padded with leading zeros to ensure it's exactly 64 characters
/// (32 bytes * 2 hex characters per byte).
///
/// #### Arguments
/// * `value` - The felt252 value to convert
///
/// #### Returns
/// * `ByteArray` - Hex string representation (e.g., "04dedbaab481975ff..."), padded to 64
/// characters
pub fn felt_to_hex_bytearray(value: felt252) -> ByteArray {
    // Convert to bytes first, then convert bytes to hex (reuses u256_to_bytes logic)
    let bytes = felt_to_byte_array(value);
    let mut hex_string: ByteArray = "";
    let mut i: u32 = 0;
    while i < 32 {
        let (high_char, low_char) = byte_to_hex_pair(bytes.at(i).unwrap());
        hex_string.append_byte(high_char);
        hex_string.append_byte(low_char);
        i += 1;
    }
    hex_string
}


/// Serialize a Call struct to a JSON-like string representation
fn serialize_call(call: @Call) -> ByteArray {
    let Call { to, selector, calldata } = *call;
    let mut result: ByteArray = "{\"To\":\"";
    result.append(@format!("0x{:x}", to));
    result.append(@"\",\"Selector\":\"");
    result.append(@format!("0x{:x}", selector));
    result.append(@"\",\"Calldata\":[");
    let mut first = true;
    for calldata_item in calldata {
        if !first {
            result.append(@",");
        }
        result.append(@"\"");
        result.append(@format!("0x{:x}", *calldata_item));
        result.append(@"\"");
        first = false;
    }
    result.append(@"]}");
    result
}

/// Serialize the message part of OutsideExecution (just the OutsideExecution data)
/// This is used internally to build the full JSON
fn serialize_outside_execution_message(outside_execution: @OutsideExecution) -> ByteArray {
    let OutsideExecution {
        caller, nonce, execute_after, execute_before, calls,
    } = *outside_execution;
    let mut message: ByteArray = "{\"Caller\":\"";
    message.append(@format!("0x{:x}", caller));
    message.append(@"\",\"Nonce\":\"");
    message.append(@format!("0x{:x}", nonce));
    message.append(@"\",\"Execute After\":\"");
    message.append(@format!("0x{:x}", execute_after));
    message.append(@"\",\"Execute Before\":\"");
    message.append(@format!("0x{:x}", execute_before));
    message.append(@"\",\"Calls\":[");
    let mut first = true;
    for call in calls {
        if !first {
            message.append(@",");
        }
        message.append(@serialize_call(call));
        first = false;
    }
    message.append(@"]}");
    message
}

/// Serialize OutsideExecution struct to the full JSON string message
/// This creates the complete JSON structure with userAddress, primaryType, domain, and message
/// The userAddress should be the contract address itself
/// The chainId is serialized as a hex value of the felt representing the chain_id
pub fn serialize_outside_execution(
    outside_execution: @OutsideExecution, user_address: ContractAddress, chain_id: felt252,
) -> ByteArray {
    let mut full_json: ByteArray = "{\"userAddress\":\"0x";
    let user_address_felt: felt252 = user_address.into();
    full_json.append(@felt_to_hex_bytearray(user_address_felt));
    full_json
        .append(
            @"\",\"primaryType\":\"OutsideExecution\",\"domain\":{\"name\":\"Account.execute_from_outside\",\"version\":\"2\",\"chainId\":\"0x",
        );
    full_json.append(@format!("{:x}", chain_id));
    full_json.append(@"\",\"revision\":\"1\"},\"message\":");
    full_json.append(@serialize_outside_execution_message(outside_execution));
    full_json.append(@"}");
    full_json
}


/// Encode ParsedBip322Signature to Array<felt252>
///
/// Encoding format:
/// - r.low (felt252)
/// - r.high (felt252)
/// - s.low (felt252)
/// - s.high (felt252)
/// - pubkey.low (felt252)
/// - pubkey.high (felt252)
/// - pubkey_parity (felt252, as u8)
///
/// Total: 7 felt252 values
///
/// #### Arguments
/// * `signature` - The parsed signature to encode
///
/// #### Returns
/// * `Array<felt252>` - The encoded signature as an array of felts
pub fn encode_parsed_signature(signature: ParsedBip322Signature) -> Array<felt252> {
    let mut encoded: Array<felt252> = array![
        signature.r.low.into(), signature.r.high.into(), signature.s.low.into(),
        signature.s.high.into(), signature.pubkey.low.into(), signature.pubkey.high.into(),
        signature.pubkey_parity.into(),
    ];
    encoded
}

/// Decode Span<felt252> to ParsedBip322Signature
///
/// Decodes a span of 7 felt252 values back to a ParsedBip322Signature.
/// The span must contain exactly 7 elements in the order specified by encode_parsed_signature.
///
/// #### Arguments
/// * `encoded` - The span of felt252 values to decode
///
/// #### Returns
/// * `Option<ParsedBip322Signature>` - The decoded signature, or None if the span is invalid
pub fn decode_parsed_signature(encoded: Span<felt252>) -> Option<ParsedBip322Signature> {
    // Span must have exactly 7 elements
    let len = encoded.len();
    if len != 7 {
        return Option::None;
    }

    // Extract values in order
    let r_low = *encoded.at(0);
    let r_high = *encoded.at(1);
    let s_low = *encoded.at(2);
    let s_high = *encoded.at(3);
    let pubkey_low = *encoded.at(4);
    let pubkey_high = *encoded.at(5);
    let pubkey_parity_felt = *encoded.at(6);

    // Convert felt252 back to u256 for r, s, and pubkey
    let r: u256 = u256 { low: r_low.try_into()?, high: r_high.try_into()? };
    let s: u256 = u256 { low: s_low.try_into()?, high: s_high.try_into()? };
    let pubkey: u256 = u256 { low: pubkey_low.try_into()?, high: pubkey_high.try_into()? };

    // Convert felt252 back to u8 for pubkey_parity
    let pubkey_parity_u256: u256 = pubkey_parity_felt.into();
    // Check if the value is within u8 range (0-255)
    if pubkey_parity_u256 > 255 {
        return Option::None;
    }
    let pubkey_parity: u8 = pubkey_parity_u256.try_into()?;

    Option::Some(ParsedBip322Signature { r, s, pubkey, pubkey_parity })
}

