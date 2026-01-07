/// # BtcAccount Preset
///
/// Upgradeable account which can change its public key and declare,
/// deploy, or call contracts, using Bitcoin BIP-322 signing keys.
/// Supports outside execution by implementing SRC9.
#[starknet::contract(account)]
pub mod BtcAccountPreset {
    use openzeppelin_introspection::src5::SRC5Component;
    use openzeppelin_upgrades::UpgradeableComponent;
    use openzeppelin_upgrades::interface::IUpgradeable;
    use starknet::ClassHash;
    use crate::btc_account::BtcAccountComponent;

    component!(path: BtcAccountComponent, storage: btc_account, event: BtcAccountEvent);
    component!(path: SRC5Component, storage: src5, event: SRC5Event);
    component!(path: UpgradeableComponent, storage: upgradeable, event: UpgradeableEvent);

    // BtcAccount Mixin (includes ISRC9_V2 methods)
    #[abi(embed_v0)]
    impl BtcAccountMixinImpl =
        BtcAccountComponent::BtcAccountMixinImpl<ContractState>;
    impl BtcAccountInternalImpl = BtcAccountComponent::InternalImpl<ContractState>;

    // Upgradeable
    impl UpgradeableInternalImpl = UpgradeableComponent::InternalImpl<ContractState>;

    #[storage]
    struct Storage {
        #[substorage(v0)]
        btc_account: BtcAccountComponent::Storage,
        #[substorage(v0)]
        src5: SRC5Component::Storage,
        #[substorage(v0)]
        upgradeable: UpgradeableComponent::Storage,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    enum Event {
        #[flat]
        BtcAccountEvent: BtcAccountComponent::Event,
        #[flat]
        SRC5Event: SRC5Component::Event,
        #[flat]
        UpgradeableEvent: UpgradeableComponent::Event,
    }

    #[constructor]
    fn constructor(ref self: ContractState, bitcoin_address: ByteArray) {
        self.btc_account.initializer(bitcoin_address);
    }

    #[abi(embed_v0)]
    impl UpgradeableImpl of IUpgradeable<ContractState> {
        fn upgrade(ref self: ContractState, new_class_hash: ClassHash) {
            self.btc_account.assert_only_self();
            self.upgradeable.upgrade(new_class_hash);
        }
    }
}
