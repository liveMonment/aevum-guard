// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {AgentSpendingVault} from "../src/AgentSpendingVault.sol";
import {MilestoneInvoiceEscrow} from "../src/MilestoneInvoiceEscrow.sol";
import {IMilestoneInvoiceEscrow} from "../src/interfaces/IMilestoneInvoiceEscrow.sol";
import {MockTUSD8} from "./mocks/TestMocks.sol";

/// @notice Stateful invariant handler driving randomized multi-actor operations across
///         AgentSpendingVault and MilestoneInvoiceEscrow.
contract AevumGuardHandler is Test {
    MockTUSD8 public immutable tusd8;
    AgentSpendingVault public immutable vault;
    MilestoneInvoiceEscrow public immutable escrow;

    address public immutable owner;
    address public immutable agent;
    address public immutable vendor1;
    address public immutable vendor2;
    address public immutable attacker;
    address public immutable arbiter;

    uint256 public constant ONE_USD = 1_000_000;
    uint128 public constant PER_TX_CAP = 200 * 1_000_000;
    uint128 public constant DAILY_CAP = 600 * 1_000_000;

    uint256 public ghostSpentWhilePausedViolations;
    uint256 public ghostCalls;

    constructor(
        MockTUSD8 tusd8_,
        AgentSpendingVault vault_,
        MilestoneInvoiceEscrow escrow_,
        address owner_,
        address agent_,
        address vendor1_,
        address vendor2_,
        address attacker_,
        address arbiter_
    ) {
        tusd8 = tusd8_;
        vault = vault_;
        escrow = escrow_;
        owner = owner_;
        agent = agent_;
        vendor1 = vendor1_;
        vendor2 = vendor2_;
        attacker = attacker_;
        arbiter = arbiter_;
    }

    function agentDirectPay(uint256 amountSeed, uint8 targetChoice) external {
        ghostCalls++;
        uint256 amt = bound(amountSeed, 1, 300 * ONE_USD);
        address recipient = targetChoice % 3 == 0 ? vendor1 : (targetChoice % 3 == 1 ? vendor2 : attacker);

        bool wasPaused = vault.paused();
        uint256 spentBefore = vault.totalSpentAllTime();

        vm.prank(agent);
        try vault.executePayment(recipient, amt, keccak256(abi.encodePacked(ghostCalls))) {
            if (wasPaused) {
                ghostSpentWhilePausedViolations++;
            }
        } catch {
            // Expected reverts on guardrail blocks
        }

        if (wasPaused && vault.totalSpentAllTime() > spentBefore) {
            ghostSpentWhilePausedViolations++;
        }
    }

    function createAndFundEscrow(uint64 m1Seed, uint64 m2Seed, bool useAttacker) external {
        ghostCalls++;
        uint128 m1 = uint128(bound(m1Seed, ONE_USD, 100 * ONE_USD));
        uint128 m2 = uint128(bound(m2Seed, ONE_USD, 100 * ONE_USD));
        address payee = useAttacker ? attacker : vendor1;

        uint128[] memory amounts = new uint128[](2);
        amounts[0] = m1;
        amounts[1] = m2;
        bytes32[] memory hashes = new bytes32[](2);
        hashes[0] = keccak256("M1");
        hashes[1] = keccak256("M2");

        vm.prank(payee);
        uint256 id = escrow.createInvoice(
            address(vault),
            payee,
            arbiter,
            uint64(block.timestamp + 2 days),
            keccak256(abi.encodePacked("INV", ghostCalls)),
            amounts,
            hashes
        );

        bool wasPaused = vault.paused();
        vm.prank(agent);
        try vault.fundEscrowInvoice(escrow, id) {
            if (wasPaused) {
                ghostSpentWhilePausedViolations++;
            }
        } catch {}
    }

    function ownerReleaseMilestone(uint256 idSeed, uint256 msIndexSeed) external {
        uint256 count = escrow.invoiceCount();
        if (count == 0) return;
        uint256 id = bound(idSeed, 1, count);
        uint256 idx = msIndexSeed % 2;

        vm.prank(owner);
        try vault.releaseEscrowMilestone(escrow, id, idx) {} catch {}
    }

    function ownerOpenAndArbiterResolveDispute(uint256 idSeed, uint256 shareBps) external {
        uint256 count = escrow.invoiceCount();
        if (count == 0) return;
        uint256 id = bound(idSeed, 1, count);

        vm.prank(owner);
        try vault.openEscrowDispute(escrow, id, keccak256("dispute")) {
            uint256 remaining = escrow.getRemainingBalance(id);
            uint256 payeeShare = (remaining * bound(shareBps, 0, 10_000)) / 10_000;
            vm.prank(arbiter);
            try escrow.resolveDispute(id, payeeShare, keccak256("resolve")) {} catch {}
        } catch {}
    }

    function claimTimeoutRefund(uint256 idSeed) external {
        uint256 count = escrow.invoiceCount();
        if (count == 0) return;
        uint256 id = bound(idSeed, 1, count);

        try escrow.claimTimeoutRefund(id) {} catch {}
    }

    function togglePause() external {
        vm.startPrank(owner);
        if (vault.paused()) {
            vault.unpause();
        } else {
            vault.pause();
        }
        vm.stopPrank();
    }

    function warpTime(uint32 deltaSeed) external {
        uint256 delta = bound(deltaSeed, 10 minutes, 8 hours);
        vm.warp(block.timestamp + delta);
    }
}

contract AevumGuardInvariantTest is StdInvariant, Test {
    MockTUSD8 internal tusd8;
    AgentSpendingVault internal vault;
    MilestoneInvoiceEscrow internal escrow;
    AevumGuardHandler internal handler;

    address internal owner = makeAddr("invOwner");
    address internal agent = makeAddr("invAgent");
    address internal vendor1 = makeAddr("invVendor1");
    address internal vendor2 = makeAddr("invVendor2");
    address internal attacker = makeAddr("invAttacker");
    address internal arbiter = makeAddr("invArbiter");

    uint256 internal constant INITIAL_SUPPLY = 50_000 * 1_000_000;

    function setUp() public {
        vm.warp(1_765_000_000);

        tusd8 = new MockTUSD8();
        vault = new AgentSpendingVault(address(tusd8), owner);
        escrow = new MilestoneInvoiceEscrow(address(tusd8));

        tusd8.mint(owner, INITIAL_SUPPLY);

        vm.startPrank(owner);
        tusd8.approve(address(vault), type(uint256).max);
        vault.deposit(INITIAL_SUPPLY);
        vault.setEscrowAllowed(address(escrow), true);
        vault.configureMandate(
            agent,
            200 * 1_000_000,
            600 * 1_000_000,
            uint64(block.timestamp + 365 days),
            true
        );
        vault.setAgentRecipient(agent, vendor1, true);
        vault.setAgentRecipient(agent, vendor2, true);
        vm.stopPrank();

        handler = new AevumGuardHandler(tusd8, vault, escrow, owner, agent, vendor1, vendor2, attacker, arbiter);
        targetContract(address(handler));
    }

    /// @notice Exact token conservation across all system participants at every state.
    function invariant_TotalTokenConservation() public view {
        uint256 total = tusd8.balanceOf(owner)
            + tusd8.balanceOf(address(vault))
            + tusd8.balanceOf(address(escrow))
            + tusd8.balanceOf(vendor1)
            + tusd8.balanceOf(vendor2)
            + tusd8.balanceOf(attacker)
            + tusd8.balanceOf(arbiter);
        assertEq(total, INITIAL_SUPPLY, "Tokens must be conserved 100% across all actors");
    }

    /// @notice Unapproved attacker and neutral arbiter must NEVER receive a single wei of tUSD8.
    function invariant_AttackerAndArbiterReceiveZero() public view {
        assertEq(tusd8.balanceOf(attacker), 0, "Unapproved attacker must NEVER receive funds");
        assertEq(tusd8.balanceOf(arbiter), 0, "Neutral arbiter must NEVER receive funds");
    }

    /// @notice Agent rolling 24h spend must NEVER exceed configured daily limit.
    function invariant_Rolling24hNeverExceedsDailyLimit() public view {
        AgentSpendingVault.Mandate memory m = vault.getMandate(agent);
        assertLe(vault.getRollingSpent24h(agent), m.dailyLimit, "Rolling 24h cap breached");
    }

    /// @notice Escrow contract balance must exactly equal totalEscrowed and sum of active invoice remainders.
    function invariant_EscrowAccountingSolvency() public view {
        uint256 count = escrow.invoiceCount();
        uint256 sumRemaining = 0;

        for (uint256 id = 1; id <= count; ++id) {
            IMilestoneInvoiceEscrow.InvoiceView memory inv = escrow.getInvoice(id);
            assertLe(inv.releasedAmount + inv.refundedAmount, inv.totalAmount, "Over-disbursed invoice");

            if (
                inv.status == IMilestoneInvoiceEscrow.InvoiceStatus.Funded
                    || inv.status == IMilestoneInvoiceEscrow.InvoiceStatus.Disputed
            ) {
                sumRemaining += escrow.getRemainingBalance(id);
            } else if (
                inv.status == IMilestoneInvoiceEscrow.InvoiceStatus.Completed
                    || inv.status == IMilestoneInvoiceEscrow.InvoiceStatus.Refunded
            ) {
                assertEq(inv.releasedAmount + inv.refundedAmount, inv.totalAmount, "Terminal invoice mismatch");
            }
        }

        assertEq(escrow.totalEscrowed(), sumRemaining, "totalEscrowed must match active invoices");
        assertEq(tusd8.balanceOf(address(escrow)), escrow.totalEscrowed(), "Escrow token balance mismatch");
    }

    /// @notice No agent spending may ever succeed while the vault kill-switch is paused, and zero allowance lingers.
    function invariant_KillSwitchAndZeroDanglingAllowance() public view {
        assertEq(handler.ghostSpentWhilePausedViolations(), 0, "Spend succeeded while paused");
        assertEq(tusd8.allowance(address(vault), address(escrow)), 0, "Dangling escrow allowance");
    }
}
