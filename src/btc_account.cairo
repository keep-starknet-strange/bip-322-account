// SPDX-License-Identifier: MIT
// OpenZeppelin Contracts for Cairo v2.0.0 (account/src/eth_account.cairo)

/// # BtcAccount Component
///
/// The BtcAccount component enables contracts to behave as accounts signing with Bitcoin keys via
/// BIP-322.
#[starknet::component]
pub mod BtcAccountComponent {
    use alexandria_btc::address::{decode_address, pubkey_hash_to_address};
    use alexandria_btc::bip322::bip322_msg_hash_p2wpkh;
    use alexandria_btc::hash::hash160_from_byte_array;
    use alexandria_btc::legacy_signature::verify_ecdsa_signature_auto_recovery;
    use alexandria_btc::types::{BitcoinAddressType, BitcoinNetwork, BitcoinPublicKey};
    use alexandria_bytes::byte_array_ext::{ByteArrayIntoArrayU8, ByteArrayTraitExt};
    use core::hash::{HashStateExTrait, HashStateTrait};
    use core::num::traits::Zero;
    use core::poseidon::{PoseidonTrait, poseidon_hash_span};
    use openzeppelin_account::extensions::src9::interface::ISRC9_V2_ID;
    use openzeppelin_account::extensions::src9::{ISRC9_V2, OutsideExecution};
    use openzeppelin_account::utils::execute_single_call;
    use openzeppelin_introspection::src5::SRC5Component;
    use openzeppelin_introspection::src5::SRC5Component::{
        InternalTrait as SRC5InternalTrait, SRC5Impl,
    };
    use starknet::account::Call;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use crate::account_interface;
    use crate::utils::{
        array_u8_20_to_felt252, decode_parsed_signature, felt252_to_array_u8_20,
        felt_to_hex_bytearray, is_tx_version_valid, serialize_outside_execution, u256_to_bytes,
    };

    /// Alias for Bitcoin public key hash (20-byte hash160) stored as felt252
    pub type BtcPubKeyHash = felt252;

    #[storage]
    pub struct Storage {
        pub BtcAccount_pubkey_hash: BtcPubKeyHash,
        pub SRC9_nonces: Map<felt252, bool>,
    }

    #[event]
    #[derive(Drop, Debug, PartialEq, starknet::Event)]
    pub enum Event {
        OwnerAdded: OwnerAdded,
        OwnerRemoved: OwnerRemoved,
    }

    #[derive(Drop, Debug, PartialEq, starknet::Event)]
    pub struct OwnerAdded {
        #[key]
        pub new_owner_guid: felt252,
    }

    #[derive(Drop, Debug, PartialEq, starknet::Event)]
    pub struct OwnerRemoved {
        #[key]
        pub removed_owner_guid: felt252,
    }

    pub mod Errors {
        pub const INVALID_CALLER: felt252 = 'BtcAccount: invalid caller';
        pub const INVALID_SIGNATURE: felt252 = 'BtcAccount: invalid signature';
        pub const INVALID_TX_VERSION: felt252 = 'BtcAccount: invalid tx version';
        pub const UNAUTHORIZED: felt252 = 'BtcAccount: unauthorized';

        pub const INVALID_AFTER: felt252 = 'SRC9: now <= execute_after';
        pub const INVALID_BEFORE: felt252 = 'SRC9: now >= execute_before';
        pub const DUPLICATED_NONCE: felt252 = 'SRC9: duplicated nonce';
    }

    //
    // External
    //

    #[embeddable_as(SRC6Impl)]
    impl SRC6<
        TContractState,
        +HasComponent<TContractState>,
        +SRC5Component::HasComponent<TContractState>,
        +Drop<TContractState>,
    > of account_interface::ISRC6<ComponentState<TContractState>> {
        /// Executes a list of calls from the account.
        ///
        /// Requirements:
        ///
        /// - The transaction version must be greater than or equal to `MIN_TRANSACTION_VERSION`.
        /// - If the transaction is a simulation (version >= `QUERY_OFFSET`), it must be
        /// greater than or equal to `QUERY_OFFSET` + `MIN_TRANSACTION_VERSION`.
        fn __execute__(self: @ComponentState<TContractState>, calls: Array<Call>) {
            // Avoid calls from other contracts
            // https://github.com/OpenZeppelin/cairo-contracts/issues/344
            let sender = starknet::get_caller_address();
            assert(sender.is_zero(), Errors::INVALID_CALLER);
            assert(is_tx_version_valid(), Errors::INVALID_TX_VERSION);

            for call in calls.span() {
                execute_single_call(call);
            }
        }

        /// Verifies the validity of the signature for the current transaction.
        /// This function is used by the protocol to verify `invoke` transactions.
        fn __validate__(self: @ComponentState<TContractState>, calls: Array<Call>) -> felt252 {
            self.validate_transaction()
        }

        /// Verifies that the given signature is valid for the given hash.
        fn is_valid_signature(
            self: @ComponentState<TContractState>, hash: felt252, signature: Array<felt252>,
        ) -> felt252 {
            if self._is_valid_signature(hash, signature.span()) {
                starknet::VALIDATED
            } else {
                0
            }
        }
    }

    #[embeddable_as(DeclarerImpl)]
    impl Declarer<
        TContractState,
        +HasComponent<TContractState>,
        +SRC5Component::HasComponent<TContractState>,
        +Drop<TContractState>,
    > of account_interface::IDeclarer<ComponentState<TContractState>> {
        /// Verifies the validity of the signature for the current transaction.
        /// This function is used by the protocol to verify `declare` transactions.
        fn __validate_declare__(
            self: @ComponentState<TContractState>, class_hash: felt252,
        ) -> felt252 {
            self.validate_transaction()
        }
    }

    #[embeddable_as(DeployableImpl)]
    impl Deployable<
        TContractState,
        +HasComponent<TContractState>,
        +SRC5Component::HasComponent<TContractState>,
        +Drop<TContractState>,
    > of account_interface::IBtcDeployable<ComponentState<TContractState>> {
        /// Verifies the validity of the signature for the current transaction.
        /// This function is used by the protocol to verify `deploy_account` transactions.
        fn __validate_deploy__(
            self: @ComponentState<TContractState>,
            class_hash: felt252,
            contract_address_salt: felt252,
            pubkey_hash: BtcPubKeyHash,
        ) -> felt252 {
            self.validate_transaction()
        }
    }

    #[embeddable_as(PublicKeyImpl)]
    impl PublicKey<
        TContractState,
        +HasComponent<TContractState>,
        +SRC5Component::HasComponent<TContractState>,
        +Drop<TContractState>,
    > of account_interface::IBtcPublicKey<ComponentState<TContractState>> {
        /// Returns the current public key hash of the account.
        fn get_public_key(self: @ComponentState<TContractState>) -> BtcPubKeyHash {
            self.BtcAccount_pubkey_hash.read()
        }

        /// Sets the public key hash of the account by extracting it from the given Bitcoin address.
        ///
        /// The address should be a valid bech32 address (e.g., "bc1q...").
        ///
        /// Requirements:
        ///
        /// - The caller must be the contract itself.
        /// - The signature must be valid for the new owner.
        ///
        /// Emits an `OwnerRemoved` event.
        fn set_public_key(
            ref self: ComponentState<TContractState>,
            new_bitcoin_address: ByteArray,
            signature: Span<felt252>,
        ) {
            self.assert_only_self();

            // Parse the provided P2WPKH address and extract the pubkey hash from its script_pubkey
            let parsed_address = decode_address(new_bitcoin_address, BitcoinAddressType::P2WPKH);
            let script_pubkey: Array<u8> = parsed_address.script_pubkey.into();

            // P2WPKH script_pubkey layout: OP_0 (0x00) | PUSH_20 (0x14) | <20-byte hash>
            assert(script_pubkey.len() == 22, Errors::INVALID_SIGNATURE);
            assert(*script_pubkey.at(0) == 0x00, Errors::INVALID_SIGNATURE);
            assert(*script_pubkey.at(1) == 0x14, Errors::INVALID_SIGNATURE);

            let mut pubkey_hash_array = array![];
            let mut i = 2_u32;
            while i < script_pubkey.len() {
                pubkey_hash_array.append(*script_pubkey.at(i));
                i += 1;
            }
            let new_pubkey_hash = array_u8_20_to_felt252(pubkey_hash_array);

            let current_pubkey_hash: BtcPubKeyHash = self.BtcAccount_pubkey_hash.read();
            let removed_owner_guid = _get_guid_from_pubkey_hash(current_pubkey_hash);

            self.assert_valid_new_owner(current_pubkey_hash, new_pubkey_hash, signature);

            self.emit(OwnerRemoved { removed_owner_guid });
            self._set_pubkey_hash(new_pubkey_hash);
        }

        /// Returns the Bitcoin address (P2WPKH) derived from the stored pubkey hash.
        ///
        /// This function reads the stored pubkey hash and converts it to a P2WPKH
        /// bech32 address using the bech32 module.
        ///
        /// #### Returns
        /// * `ByteArray` - The bech32 encoded P2WPKH address (e.g., "bc1q...")
        fn get_btc_address(self: @ComponentState<TContractState>) -> ByteArray {
            InternalImpl::get_btc_address(self)
        }
    }


    #[embeddable_as(BtcAccountMixinImpl)]
    impl BtcAccountMixin<
        TContractState,
        +HasComponent<TContractState>,
        impl SRC5: SRC5Component::HasComponent<TContractState>,
        +Drop<TContractState>,
    > of account_interface::BtcAccountABI<ComponentState<TContractState>> {
        // ISRC6
        fn __execute__(self: @ComponentState<TContractState>, calls: Array<Call>) {
            SRC6::__execute__(self, calls)
        }

        fn __validate__(self: @ComponentState<TContractState>, calls: Array<Call>) -> felt252 {
            SRC6::__validate__(self, calls)
        }

        fn is_valid_signature(
            self: @ComponentState<TContractState>, hash: felt252, signature: Array<felt252>,
        ) -> felt252 {
            SRC6::is_valid_signature(self, hash, signature)
        }

        // IDeclarer
        fn __validate_declare__(
            self: @ComponentState<TContractState>, class_hash: felt252,
        ) -> felt252 {
            Declarer::__validate_declare__(self, class_hash)
        }

        // IDeployable
        fn __validate_deploy__(
            self: @ComponentState<TContractState>,
            class_hash: felt252,
            contract_address_salt: felt252,
            pubkey_hash: BtcPubKeyHash,
        ) -> felt252 {
            Deployable::__validate_deploy__(self, class_hash, contract_address_salt, pubkey_hash)
        }

        // IPublicKey
        fn get_public_key(self: @ComponentState<TContractState>) -> BtcPubKeyHash {
            PublicKey::get_public_key(self)
        }

        fn set_public_key(
            ref self: ComponentState<TContractState>,
            new_bitcoin_address: ByteArray,
            signature: Span<felt252>,
        ) {
            PublicKey::set_public_key(ref self, new_bitcoin_address, signature);
        }

        fn get_btc_address(self: @ComponentState<TContractState>) -> ByteArray {
            PublicKey::get_btc_address(self)
        }

        // ISRC5
        fn supports_interface(
            self: @ComponentState<TContractState>, interface_id: felt252,
        ) -> bool {
            let src5 = get_dep_component!(self, SRC5);
            src5.supports_interface(interface_id)
        }

        // ISRC9_V2
        fn execute_from_outside_v2(
            ref self: ComponentState<TContractState>,
            outside_execution: OutsideExecution,
            signature: Span<felt252>,
        ) -> Array<Span<felt252>> {
            SRC9V2Impl::execute_from_outside_v2(ref self, outside_execution, signature)
        }

        fn is_valid_outside_execution_nonce(
            self: @ComponentState<TContractState>, nonce: felt252,
        ) -> bool {
            SRC9V2Impl::is_valid_outside_execution_nonce(self, nonce)
        }
    }

    #[abi(embed_v0)]
    impl SRC9V2Impl<
        TContractState,
        +HasComponent<TContractState>,
        +SRC5Component::HasComponent<TContractState>,
        +Drop<TContractState>,
    > of ISRC9_V2<ComponentState<TContractState>> {
        fn execute_from_outside_v2(
            ref self: ComponentState<TContractState>,
            outside_execution: OutsideExecution,
            signature: Span<felt252>,
        ) -> Array<Span<felt252>> {
            // TODO: nonce.
            let OutsideExecution {
                calls, caller, nonce: _, execute_after: _, execute_before: _,
            } = outside_execution;

            if caller.into() != 'ANY_CALLER' {
                assert(starknet::get_caller_address() == caller, Errors::INVALID_CALLER);
            }

            // TODO: handle execute_after and execute_before.
            let now = starknet::get_block_timestamp();
            assert(outside_execution.execute_after < now, Errors::INVALID_AFTER);
            assert(now < outside_execution.execute_before, Errors::INVALID_BEFORE);

            // Validate signature using BIP-322 verification
            // Serialize the outside execution to the full JSON message string
            // The userAddress should be the contract address itself
            let user_address = starknet::get_contract_address();
            let chain_id = starknet::get_tx_info().unbox().chain_id;

            // 2. Validate the nonce
            assert(!self.SRC9_nonces.read(outside_execution.nonce), Errors::DUPLICATED_NONCE);

            // Set nonce as used
            self.SRC9_nonces.write(outside_execution.nonce, true);

            let message = serialize_outside_execution(@outside_execution, user_address, chain_id);

            // Validate signature using the reusable validation function
            let expected_pubkey_hash: BtcPubKeyHash = self.BtcAccount_pubkey_hash.read();
            let is_valid = InternalImpl::validate_signature_with_message(
                @self, message, signature, expected_pubkey_hash,
            );
            assert(is_valid, Errors::INVALID_SIGNATURE);

            // Execute calls.
            let mut res: Array<Span<felt252>> = array![];
            for call in calls {
                res.append(execute_single_call(call));
            }

            res
        }

        fn is_valid_outside_execution_nonce(
            self: @ComponentState<TContractState>, nonce: felt252,
        ) -> bool {
            !self.SRC9_nonces.read(nonce)
        }
    }


    //
    // Internal
    //

    #[generate_trait]
    pub impl InternalImpl<
        TContractState,
        +HasComponent<TContractState>,
        impl SRC5: SRC5Component::HasComponent<TContractState>,
        +Drop<TContractState>,
    > of InternalTrait<TContractState> {
        /// Initializes the account with the given Bitcoin address, extracts the pubkey hash,
        /// and registers the ISRC6 interface ID.
        ///
        /// The address should be a valid bech32 address (e.g., "bc1q...").
        ///
        /// Emits an `OwnerAdded` event.
        fn initializer(ref self: ComponentState<TContractState>, bitcoin_address: ByteArray) {
            let mut src5_component = get_dep_component_mut!(ref self, SRC5);
            src5_component.register_interface(account_interface::ISRC6_ID);
            // register ISRC9_V2 interface ID
            src5_component.register_interface(ISRC9_V2_ID);

            // Parse the provided P2WPKH address and extract the pubkey hash from its script_pubkey
            let parsed_address = decode_address(bitcoin_address, BitcoinAddressType::P2WPKH);
            let script_pubkey: Array<u8> = parsed_address.script_pubkey.into();

            // P2WPKH script_pubkey layout: OP_0 (0x00) | PUSH_20 (0x14) | <20-byte hash>
            assert(script_pubkey.len() == 22, Errors::INVALID_SIGNATURE);
            assert(*script_pubkey.at(0) == 0x00, Errors::INVALID_SIGNATURE);
            assert(*script_pubkey.at(1) == 0x14, Errors::INVALID_SIGNATURE);

            let mut pubkey_hash_array = array![];
            let mut i = 2_u32;
            while i < script_pubkey.len() {
                pubkey_hash_array.append(*script_pubkey.at(i));
                i += 1;
            }
            let pubkey_hash = array_u8_20_to_felt252(pubkey_hash_array);

            self._set_pubkey_hash(pubkey_hash);
        }

        /// Validates that the caller is the account itself. Otherwise it reverts.
        fn assert_only_self(self: @ComponentState<TContractState>) {
            let caller = starknet::get_caller_address();
            let self = starknet::get_contract_address();
            assert(self == caller, Errors::UNAUTHORIZED);
        }

        /// Validates that `new_owner` accepted the ownership of the contract.
        ///
        /// WARNING: This function assumes that `current_owner` is the current owner of the
        /// contract, and does not validate this assumption.
        ///
        /// Requirements:
        ///
        /// - The signature must be valid for the `new_owner`.
        fn assert_valid_new_owner(
            self: @ComponentState<TContractState>,
            current_owner: BtcPubKeyHash,
            new_owner: BtcPubKeyHash,
            signature: Span<felt252>,
        ) {
            let message_hash = PoseidonTrait::new()
                .update_with('StarkNet Message')
                .update_with('accept_ownership')
                .update_with(starknet::get_contract_address())
                .update_with(current_owner)
                .finalize();

            // Verify the signature is valid for the new_owner using the same logic as
            // _is_valid_signature
            let is_valid = Self::_is_valid_signature_with_pubkey_hash(
                message_hash, signature, new_owner,
            );
            assert(is_valid, Errors::INVALID_SIGNATURE);
        }

        /// Validates the signature for the current transaction.
        /// Returns the short string `VALID` if valid, otherwise it reverts.
        fn validate_transaction(self: @ComponentState<TContractState>) -> felt252 {
            let tx_info = starknet::get_tx_info().unbox();
            let tx_hash = tx_info.transaction_hash;
            let signature = tx_info.signature;
            assert(self._is_valid_signature(tx_hash, signature), Errors::INVALID_SIGNATURE);
            starknet::VALIDATED
        }

        /// Sets the public key hash without validating the caller.
        /// The usage of this method outside the `set_public_key` function is discouraged.
        ///
        /// Emits an `OwnerAdded` event.
        fn _set_pubkey_hash(
            ref self: ComponentState<TContractState>, new_pubkey_hash: BtcPubKeyHash,
        ) {
            self.BtcAccount_pubkey_hash.write(new_pubkey_hash);
            let new_owner_guid = _get_guid_from_pubkey_hash(self.BtcAccount_pubkey_hash.read());
            self.emit(OwnerAdded { new_owner_guid });
        }


        /// Internal helper function to verify a signature against a ByteArray message.
        ///
        /// This function:
        /// 1. Decodes the signature span to ParsedBip322Signature
        /// 2. Verifies the signature matches the provided pubkey_hash
        /// 3. Verifies the signature using alexandria_btc BIP-322 helpers
        fn _is_valid_signature_with_message(
            message: ByteArray, _signature: Span<felt252>, expected_pubkey_hash: BtcPubKeyHash,
        ) -> bool {
            // Decode the signature span to ParsedBip322Signature
            let parsed_signature_option = decode_parsed_signature(_signature);
            if parsed_signature_option.is_none() {
                return false;
            }
            let parsed_signature = core::option::OptionTrait::unwrap(parsed_signature_option);

            // Build compressed Bitcoin pubkey from parsed signature (prefix + x-coordinate)
            // For P2WPKH we need the full 33-byte compressed public key (parity byte +
            // x-coordinate)
            let mut pubkey_bytes: ByteArray = "";
            // Append parity prefix byte (0x02 for even y, 0x03 for odd y)
            pubkey_bytes.append_byte(parsed_signature.pubkey_parity);
            // Append x-coordinate (32 bytes, big-endian)
            pubkey_bytes.append(@u256_to_bytes(parsed_signature.pubkey));
            let bitcoin_pub_key: BitcoinPublicKey = BitcoinPublicKey { bytes: pubkey_bytes };

            // Compute hash160 of the pubkey from the parsed signature and compare with expected
            let computed_pubkey_hash_array = hash160_from_byte_array(
                @bitcoin_pub_key.bytes.clone(),
            );
            let computed_pubkey_hash = array_u8_20_to_felt252(computed_pubkey_hash_array);
            if computed_pubkey_hash != expected_pubkey_hash {
                return false;
            }

            // Build the BIP-322 P2WPKH message hash and verify the signature via alexandria_btc
            let message_hash_bytes = bip322_msg_hash_p2wpkh(bitcoin_pub_key.clone(), message);
            let (_, message_hash_u256) = ByteArrayTraitExt::read_u256(@message_hash_bytes, 0);

            verify_ecdsa_signature_auto_recovery(
                message_hash_u256, parsed_signature.r, parsed_signature.s, bitcoin_pub_key,
            )
        }

        /// Internal helper function to verify a signature against a specific pubkey hash.
        ///
        /// This function:
        /// 1. Converts the hash from felt252 to ByteArray (hex string representation, 64 hex
        /// characters)
        /// 2. Decodes the signature span to ParsedBip322Signature
        /// 3. Verifies the signature matches the provided pubkey_hash
        /// 4. Verifies the signature using alexandria_btc BIP-322 verifier
        fn _is_valid_signature_with_pubkey_hash(
            _hash: felt252, _signature: Span<felt252>, expected_pubkey_hash: BtcPubKeyHash,
        ) -> bool {
            // Convert hash from felt252 to ByteArray (hex string representation, 64 hex characters)
            let message = felt_to_hex_bytearray(_hash);
            Self::_is_valid_signature_with_message(message, _signature, expected_pubkey_hash)
        }

        /// Returns whether the given signature is valid for the given hash
        /// using the account's current public key hash via BIP-322 verification.
        ///
        /// This function:
        /// 1. Converts the hash from felt252 to ByteArray (hex string representation, 64 hex
        /// characters)
        /// 2. Decodes the signature span to ParsedBip322Signature
        /// 3. Verifies the signature using alexandria_btc BIP-322 verifier
        fn _is_valid_signature(
            self: @ComponentState<TContractState>, _hash: felt252, _signature: Span<felt252>,
        ) -> bool {
            let _pubkey_hash: BtcPubKeyHash = self.BtcAccount_pubkey_hash.read();
            Self::_is_valid_signature_with_pubkey_hash(_hash, _signature, _pubkey_hash)
        }

        /// Validates a signature against a ByteArray message.
        /// This is a public wrapper for _is_valid_signature_with_message that can be called
        /// from other impl blocks in the same component.
        fn validate_signature_with_message(
            self: @ComponentState<TContractState>,
            message: ByteArray,
            signature: Span<felt252>,
            expected_pubkey_hash: BtcPubKeyHash,
        ) -> bool {
            Self::_is_valid_signature_with_message(message, signature, expected_pubkey_hash)
        }

        /// Returns the Bitcoin address (P2WPKH) derived from the stored pubkey hash.
        ///
        /// This function reads the stored pubkey hash and converts it to a P2WPKH
        /// bech32 address using the bech32 module.
        ///
        /// #### Returns
        /// * `ByteArray` - The bech32 encoded P2WPKH address (e.g., "bc1q...")
        fn get_btc_address(self: @ComponentState<TContractState>) -> ByteArray {
            let pubkey_hash: BtcPubKeyHash = self.BtcAccount_pubkey_hash.read();
            let pubkey_hash_array = felt252_to_array_u8_20(pubkey_hash);
            // Use alexandria btc to build the address directly from the pubkey hash
            let addr = pubkey_hash_to_address(
                pubkey_hash_array, BitcoinAddressType::P2WPKH, BitcoinNetwork::Mainnet,
            );
            addr.address
        }
    }

    fn _get_guid_from_pubkey_hash(pubkey_hash: BtcPubKeyHash) -> felt252 {
        // Compute a Poseidon hash of the pubkey hash (already felt252)
        poseidon_hash_span(array![pubkey_hash].span())
    }
}
