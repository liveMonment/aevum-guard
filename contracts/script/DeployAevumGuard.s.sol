// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Script, console2} from "forge-std/Script.sol";
import {AgentSpendingVault} from "../src/AgentSpendingVault.sol";
import {MilestoneInvoiceEscrow} from "../src/MilestoneInvoiceEscrow.sol";

/// @title DeployAevumGuard
/// @notice Deterministic deployment script for AevumGuard on QDay Aevum Testnet (Chain ID 44005).
/// @dev Reads `PRIVATE_KEY` strictly from environment variables (never hardcoded).
///      Defaults settlement token to Aevum Testnet tUSD8 (`0x456569838f1d43009A91ebA4263147Afd7233483`).
contract DeployAevumGuard is Script {
    /// @notice Official QDay Aevum Testnet tUSD8 (6-decimal FiatTokenV2 proxy).
    address public constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    /// @notice Official QDay Aevum Testnet chain ID.
    uint256 public constant AEVUM_CHAIN_ID = 44005;

    function run()
        external
        returns (AgentSpendingVault vault, MilestoneInvoiceEscrow escrow)
    {
        uint256 deployerPrivateKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(deployerPrivateKey);

        address settlementToken = vm.envOr("SETTLEMENT_TOKEN", AEVUM_TUSD8);
        address initialOwner = vm.envOr("VAULT_OWNER", deployer);
        bool enforceChainId = vm.envOr("ENFORCE_AEVUM_CHAIN_ID", true);

        if (enforceChainId && block.chainid != AEVUM_CHAIN_ID) {
            revert("DeployAevumGuard: expected QDay Aevum Testnet (chainId 44005)");
        }

        console2.log("=== Deploying AevumGuard ===");
        console2.log("Chain ID:        ", block.chainid);
        console2.log("Deployer:        ", deployer);
        console2.log("Vault Owner:     ", initialOwner);
        console2.log("Settlement Token:", settlementToken);

        vm.startBroadcast(deployerPrivateKey);

        escrow = new MilestoneInvoiceEscrow(settlementToken);
        vault = new AgentSpendingVault(settlementToken, initialOwner);

        // If deployer is also initialOwner, automatically trust the deployed escrow contract.
        if (initialOwner == deployer) {
            vault.setEscrowAllowed(address(escrow), true);
        }

        vm.stopBroadcast();

        console2.log("MilestoneInvoiceEscrow:", address(escrow));
        console2.log("AgentSpendingVault:    ", address(vault));
        console2.log("Explorer (Escrow):     https://explorer-test.qday.info/address/", address(escrow));
        console2.log("Explorer (Vault):      https://explorer-test.qday.info/address/", address(vault));
    }
}
