// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AgentSpendingVault} from "../src/AgentSpendingVault.sol";
import {MilestoneInvoiceEscrow} from "../src/MilestoneInvoiceEscrow.sol";
import {IMilestoneInvoiceEscrow} from "../src/interfaces/IMilestoneInvoiceEscrow.sol";

interface IFiatTokenV2 is IERC20 {
    function name() external view returns (string memory);
    function symbol() external view returns (string memory);
    function decimals() external view returns (uint8);
    function version() external view returns (string memory);
    function paused() external view returns (bool);
    function masterMinter() external view returns (address);
    function configureMinter(address minter, uint256 minterAllowedAmount) external returns (bool);
    function mint(address to, uint256 amount) external returns (bool);
}

/// @title AevumForkTest
/// @notice Live-fork integration tests against QDay Aevum Testnet (Chain ID 44005)
///         interacting with the REAL deployed tUSD8 FiatTokenV2 proxy contract.
/// @dev Run with:
///      `forge test --match-contract AevumForkTest --fork-url https://rpc-test.qday.info -vv`
contract AevumForkTest is Test {
    address internal constant REAL_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    uint256 internal constant AEVUM_CHAIN_ID = 44005;
    uint256 internal constant ONE_TUSD8 = 1_000_000;

    IFiatTokenV2 internal tusd8 = IFiatTokenV2(REAL_TUSD8);
    AgentSpendingVault internal vault;
    MilestoneInvoiceEscrow internal escrow;

    address internal owner = makeAddr("aevumOwner");
    address internal aiAgent = makeAddr("aevumAiAgent");
    address internal verifiedVendor = makeAddr("aevumVendor");
    address internal rogueRecipient = makeAddr("aevumRogue");
    address internal arbiter = makeAddr("aevumArbiter");

    function setUp() public {
        // Only execute when running against an Aevum Testnet fork (Chain ID 44005).
        if (block.chainid != AEVUM_CHAIN_ID) {
            return;
        }

        vault = new AgentSpendingVault(REAL_TUSD8, owner);
        escrow = new MilestoneInvoiceEscrow(REAL_TUSD8);

        // Mint real tUSD8 on the local Anvil/Forge fork via the live FiatTokenV2 masterMinter role
        address masterMinter = tusd8.masterMinter();
        address forkMinter = makeAddr("forkMinter");
        vm.prank(masterMinter);
        tusd8.configureMinter(forkMinter, 100_000 * ONE_TUSD8);

        vm.prank(forkMinter);
        tusd8.mint(owner, 10_000 * ONE_TUSD8);

        vm.startPrank(owner);
        tusd8.approve(address(vault), type(uint256).max);
        vault.deposit(5_000 * ONE_TUSD8);
        vault.setEscrowAllowed(address(escrow), true);
        vault.configureMandate(
            aiAgent,
            uint128(250 * ONE_TUSD8),
            uint128(500 * ONE_TUSD8),
            uint64(block.timestamp + 14 days),
            true
        );
        vault.setAgentRecipient(aiAgent, verifiedVendor, true);
        vm.stopPrank();
    }

    modifier onlyAevumFork() {
        if (block.chainid != AEVUM_CHAIN_ID) {
            vm.skip(true);
        }
        _;
    }

    function testFork_LiveTUSD8MetadataVerified() public onlyAevumFork {
        assertEq(block.chainid, AEVUM_CHAIN_ID);
        assertEq(tusd8.name(), "tUSD8");
        assertEq(tusd8.symbol(), "tUSD8");
        assertEq(tusd8.decimals(), 6);
        assertEq(tusd8.version(), "2");
        assertFalse(tusd8.paused());
        assertGt(tusd8.totalSupply(), 0);
    }

    function testFork_RealTUSD8EndToEndEscrowAndGuardrailBlocks() public onlyAevumFork {
        // 1. Live Guardrail Attack #1: AI agent attempts to pay unapproved rogue address -> REVERT
        vm.prank(aiAgent);
        vm.expectRevert(
            abi.encodeWithSelector(AgentSpendingVault.RecipientNotAllowed.selector, aiAgent, rogueRecipient)
        );
        vault.executePayment(rogueRecipient, 50 * ONE_TUSD8, keccak256("attack-rogue"));

        // 2. Live Guardrail Attack #2: AI agent exceeds per-tx cap -> REVERT
        vm.prank(aiAgent);
        vm.expectRevert(
            abi.encodeWithSelector(AgentSpendingVault.ExceedsPerTxCap.selector, 300 * ONE_TUSD8, 250 * ONE_TUSD8)
        );
        vault.executePayment(verifiedVendor, 300 * ONE_TUSD8, keccak256("attack-cap"));

        // 3. Legitimate direct payment settles real tUSD8 on Aevum fork
        vm.prank(aiAgent);
        vault.executePayment(verifiedVendor, 150 * ONE_TUSD8, keccak256("compute-api-invoice"));
        assertEq(tusd8.balanceOf(verifiedVendor), 150 * ONE_TUSD8);

        // 4. Legitimate Milestone Invoice Escrow funded autonomously by AI agent using real tUSD8
        uint128[] memory amounts = new uint128[](2);
        amounts[0] = 100 * uint128(ONE_TUSD8);
        amounts[1] = 150 * uint128(ONE_TUSD8);
        bytes32[] memory hashes = new bytes32[](2);
        hashes[0] = keccak256("Audit Milestone 1");
        hashes[1] = keccak256("Audit Milestone 2");

        vm.prank(verifiedVendor);
        uint256 invoiceId = escrow.createInvoice(
            address(vault),
            verifiedVendor,
            arbiter,
            uint64(block.timestamp + 3 days),
            keccak256("QDAY-INV-001"),
            amounts,
            hashes
        );

        vm.prank(aiAgent);
        vault.fundEscrowInvoice(escrow, invoiceId);
        assertEq(tusd8.balanceOf(address(escrow)), 250 * ONE_TUSD8);
        assertEq(tusd8.allowance(address(vault), address(escrow)), 0);

        // 5. Rolling 24h cap now has 100 tUSD8 left (150 + 250 = 400 / 500); spending 101 reverts!
        vm.prank(aiAgent);
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentSpendingVault.ExceedsRollingDailyCap.selector,
                101 * ONE_TUSD8,
                100 * ONE_TUSD8
            )
        );
        vault.executePayment(verifiedVendor, 101 * ONE_TUSD8, keccak256("attack-rolling-cap"));

        // 6. Owner releases Milestone 0, then disputes Milestone 1 and arbiter resolves 50/50
        vm.startPrank(owner);
        vault.releaseEscrowMilestone(escrow, invoiceId, 0);
        vault.openEscrowDispute(escrow, invoiceId, keccak256("Milestone 2 scope adjustment"));
        vm.stopPrank();

        vm.prank(arbiter);
        escrow.resolveDispute(invoiceId, 75 * ONE_TUSD8, keccak256("50/50 split on M2"));

        assertEq(tusd8.balanceOf(verifiedVendor), (150 + 100 + 75) * ONE_TUSD8);
        assertEq(tusd8.balanceOf(address(escrow)), 0);
        assertEq(tusd8.balanceOf(address(vault)), (5_000 - 325) * ONE_TUSD8);
        assertEq(uint8(escrow.getInvoice(invoiceId).status), uint8(IMilestoneInvoiceEscrow.InvoiceStatus.Completed));
    }
}
