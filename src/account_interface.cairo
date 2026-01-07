// SPDX-License-Identifier: MIT
// OpenZeppelin Contracts for Cairo v2.0.0 (account/src/interface.cairo)

use core::array::{Array, Span};
use starknet::account::Call;

pub type EthPublicKey = starknet::secp256k1::Secp256k1Point;
pub type P256PublicKey = starknet::secp256r1::Secp256r1Point;

pub const ISRC6_ID: felt252 = 0x2ceccef7f994940b3962a6c67e0ba4fcd37df7d131417c604f91e03caecc1cd;

pub type BtcPubKeyHash = felt252;

//
// Account
//

#[starknet::interface]
pub trait ISRC6<TState> {
    /// Executes a list of calls from the account.
    fn __execute__(self: @TState, calls: Array<Call>);

    /// Validates a transaction before execution.
    /// This function is used by the protocol to verify `invoke` transactions.
    ///
    /// Returns the short string 'VALID' if valid, otherwise it reverts.
    fn __validate__(self: @TState, calls: Array<Call>) -> felt252;

    /// Verifies that the given signature is valid for the given hash.
    ///
    /// Returns the short string 'VALID' if valid, otherwise returns 0.
    fn is_valid_signature(self: @TState, hash: felt252, signature: Array<felt252>) -> felt252;
}

#[starknet::interface]
pub trait IDeclarer<TState> {
    /// Validates a transaction before declaration.
    /// This function is used by the protocol to verify `declare` transactions.
    ///
    /// Returns the short string 'VALID' if valid, otherwise it reverts.
    fn __validate_declare__(self: @TState, class_hash: felt252) -> felt252;
}

#[starknet::interface]
pub trait IDeployable<TState> {
    /// Validates a transaction before deployment.
    /// This function is used by the protocol to verify `deploy_account` transactions.
    ///
    /// Returns the short string 'VALID' if valid, otherwise it reverts.
    fn __validate_deploy__(
        self: @TState, class_hash: felt252, contract_address_salt: felt252, public_key: felt252,
    ) -> felt252;
}

#[starknet::interface]
pub trait IPublicKey<TState> {
    /// Returns the current public key of the account.
    fn get_public_key(self: @TState) -> felt252;

    /// Sets the public key of the account to `new_public_key`.
    ///
    /// Emits both an `OwnerRemoved` and an `OwnerAdded` event.
    fn set_public_key(ref self: TState, new_public_key: felt252, signature: Span<felt252>);
}


//
// Account ABI
//

#[starknet::interface]
pub trait AccountABI<TState> {
    // ISRC6
    fn __execute__(self: @TState, calls: Array<Call>);
    fn __validate__(self: @TState, calls: Array<Call>) -> felt252;
    fn is_valid_signature(self: @TState, hash: felt252, signature: Array<felt252>) -> felt252;

    // ISRC5
    fn supports_interface(self: @TState, interface_id: felt252) -> bool;

    // IDeclarer
    fn __validate_declare__(self: @TState, class_hash: felt252) -> felt252;

    // IDeployable
    fn __validate_deploy__(
        self: @TState, class_hash: felt252, contract_address_salt: felt252, public_key: felt252,
    ) -> felt252;

    // IPublicKey
    fn get_public_key(self: @TState) -> felt252;
    fn set_public_key(ref self: TState, new_public_key: felt252, signature: Span<felt252>);
}

//
// BtcAccount
//

#[starknet::interface]
pub trait IBtcDeployable<TState> {
    /// Validates a transaction before deployment.
    /// This function is used by the protocol to verify `deploy_account` transactions.
    ///
    /// Returns the short string 'VALID' if valid, otherwise it reverts.
    fn __validate_deploy__(
        self: @TState,
        class_hash: felt252,
        contract_address_salt: felt252,
        bitcoin_address: ByteArray,
    ) -> felt252;
}

#[starknet::interface]
pub trait IBtcPublicKey<TState> {
    /// Returns the current Bitcoin public key hash of the account.
    fn get_public_key(self: @TState) -> felt252;

    /// Sets the Bitcoin public key hash of the account by extracting it from the given Bitcoin
    /// address.
    ///
    /// The address should be a valid bech32 address (e.g., "bc1q...").
    ///
    /// Emits both an `OwnerRemoved` and an `OwnerAdded` event.
    fn set_public_key(ref self: TState, new_bitcoin_address: ByteArray, signature: Span<felt252>);

    /// Returns the Bitcoin address (P2WPKH) derived from the stored pubkey hash.
    ///
    /// This function reads the stored pubkey hash and converts it to a P2WPKH
    /// bech32 address using the bech32 module.
    ///
    /// #### Returns
    /// * `ByteArray` - The bech32 encoded P2WPKH address (e.g., "bc1q...")
    fn get_btc_address(self: @TState) -> ByteArray;
}

//
// BtcAccount ABI
//

#[starknet::interface]
pub trait BtcAccountABI<TState> {
    // ISRC6
    fn __execute__(self: @TState, calls: Array<Call>);
    fn __validate__(self: @TState, calls: Array<Call>) -> felt252;
    fn is_valid_signature(self: @TState, hash: felt252, signature: Array<felt252>) -> felt252;

    // ISRC5
    fn supports_interface(self: @TState, interface_id: felt252) -> bool;

    // IDeclarer
    fn __validate_declare__(self: @TState, class_hash: felt252) -> felt252;

    // IBtcDeployable
    fn __validate_deploy__(
        self: @TState,
        class_hash: felt252,
        contract_address_salt: felt252,
        bitcoin_address: ByteArray,
    ) -> felt252;

    // IBtcPublicKey
    fn get_public_key(self: @TState) -> felt252;
    fn set_public_key(ref self: TState, new_bitcoin_address: ByteArray, signature: Span<felt252>);
    fn get_btc_address(self: @TState) -> ByteArray;

    // ISRC9_V2
    fn execute_from_outside_v2(
        ref self: TState,
        outside_execution: openzeppelin_account::extensions::src9::OutsideExecution,
        signature: Span<felt252>,
    ) -> Array<Span<felt252>>;
    fn is_valid_outside_execution_nonce(self: @TState, nonce: felt252) -> bool;
}
