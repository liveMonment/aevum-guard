// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {AgentSpendingVault} from "../src/AgentSpendingVault.sol";
import {MilestoneInvoiceEscrow} from "../src/MilestoneInvoiceEscrow.sol";
import {IMilestoneInvoiceEscrow} from "../src/interfaces/IMilestoneInvoiceEscrow.sol";
import {
    MockTUSD8,
    MockFeeOnTransferToken,
    MockReentrantToken,
    MockSpoofedEscrow
} from "./mocks/TestMocks.sol";

contract AgentSpendingVaultTest is Test {
    MockTUSD8 internal tusd8;
    MockTUSD8 internal foreignToken;
    AgentSpendingVault internal vault;
    MilestoneInvoiceEscrow internal escrow;

    address internal owner = makeAddr("owner");
    address internal newOwner = makeAddr("newOwner");
    address internal agent = makeAddr("aiAgent");
    address internal vendor = makeAddr("verifiedVendor");
    address internal vendor2 = makeAddr("verifiedVendor2");
    address internal attacker = makeAddr("unapprovedAttacker");
    address internal arbiter = makeAddr("neutralArbiter");

    uint256 internal constant ONE_USD = 1_000_000; // 6 decimals (tUSD8)
    uint128 internal constant PER_TX_CAP = 250_000_000; // 250 tUSD8
    uint128 internal constant DAILY_CAP = 500_000_000; // 500 tUSD8
    uint256 internal constant INITIAL_DEPOSIT = 5_000_000_000; // 5,000 tUSD8

    function setUp() public {
        vm.warp(1_765_000_000); // realistic late-2026 timestamp

        tusd8 = new MockTUSD8();
        foreignToken = new MockTUSD8();
        vault = new AgentSpendingVault(address(tusd8), owner);
        escrow = new MilestoneInvoiceEscrow(address(tusd8));

        tusd8.mint(owner, 10_000 * ONE_USD);

        vm.startPrank(owner);
        tusd8.approve(address(vault), type(uint256).max);
        vault.deposit(INITIAL_DEPOSIT);
        vault.setEscrowAllowed(address(escrow), true);
        vault.configureMandate(
            agent,
            PER_TX_CAP,
            DAILY_CAP,
            uint64(block.timestamp + 7 days),
            true
        );
        vault.setAgentRecipient(agent, vendor, true);
        vm.stopPrank();
    }

    // -------------------------------------------------------------------------
    // Constructor & Ownership
    // -------------------------------------------------------------------------

    function test_ConstructorRevertsOnZeroAddresses() public {
        vm.expectRevert(AgentSpendingVault.ZeroAddress.selector);
        new AgentSpendingVault(address(0), owner);

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new AgentSpendingVault(address(tusd8), address(0));
    }

    function test_Ownable2StepTransfer() public {
        vm.prank(owner);
        vault.transferOwnership(newOwner);
        assertEq(vault.owner(), owner);
        assertEq(vault.pendingOwner(), newOwner);

        vm.prank(newOwner);
        vault.acceptOwnership();
        assertEq(vault.owner(), newOwner);
    }

    // -------------------------------------------------------------------------
    // Treasury Custody (Deposit, Withdraw, Emergency Withdraw, Rescue)
    // -------------------------------------------------------------------------

    function test_DepositAndWithdrawCustody() public {
        assertEq(tusd8.balanceOf(address(vault)), INITIAL_DEPOSIT);

        vm.expectRevert(AgentSpendingVault.ZeroAmount.selector);
        vm.prank(owner);
        vault.deposit(0);

        vm.prank(owner);
        vault.withdraw(owner, 1_000 * ONE_USD);
        assertEq(tusd8.balanceOf(address(vault)), INITIAL_DEPOSIT - 1_000 * ONE_USD);

        // Owner can still withdraw even when vault is emergency-paused
        vm.startPrank(owner);
        vault.pause();
        vault.emergencyWithdrawAll(owner);
        vm.stopPrank();

        assertEq(tusd8.balanceOf(address(vault)), 0);
        assertEq(tusd8.balanceOf(owner), 10_000 * ONE_USD);
    }

    function test_WithdrawAndEmergencyWithdrawValidation() public {
        vm.startPrank(owner);

        vm.expectRevert(AgentSpendingVault.ZeroAddress.selector);
        vault.withdraw(address(0), ONE_USD);

        vm.expectRevert(AgentSpendingVault.ZeroAmount.selector);
        vault.withdraw(owner, 0);

        vm.expectRevert(
            abi.encodeWithSelector(
                AgentSpendingVault.InsufficientVaultBalance.selector,
                INITIAL_DEPOSIT + 1,
                INITIAL_DEPOSIT
            )
        );
        vault.withdraw(owner, INITIAL_DEPOSIT + 1);

        vm.expectRevert(AgentSpendingVault.ZeroAddress.selector);
        vault.emergencyWithdrawAll(address(0));

        vault.emergencyWithdrawAll(owner);
        vm.expectRevert(AgentSpendingVault.ZeroAmount.selector);
        vault.emergencyWithdrawAll(owner);

        vm.stopPrank();
    }

    function test_RescueForeignERC20Only() public {
        foreignToken.mint(address(vault), 42 * ONE_USD);

        vm.startPrank(owner);

        vm.expectRevert(AgentSpendingVault.CannotRescueVaultToken.selector);
        vault.rescueERC20(address(tusd8), owner, ONE_USD);

        vm.expectRevert(AgentSpendingVault.ZeroAddress.selector);
        vault.rescueERC20(address(0), owner, ONE_USD);

        vm.expectRevert(AgentSpendingVault.ZeroAddress.selector);
        vault.rescueERC20(address(foreignToken), address(0), ONE_USD);

        vm.expectRevert(AgentSpendingVault.ZeroAmount.selector);
        vault.rescueERC20(address(foreignToken), owner, 0);

        vault.rescueERC20(address(foreignToken), owner, 42 * ONE_USD);
        vm.stopPrank();

        assertEq(foreignToken.balanceOf(owner), 42 * ONE_USD);
    }

    function test_DepositRejectsFeeOnTransferToken() public {
        MockFeeOnTransferToken feeToken = new MockFeeOnTransferToken();
        AgentSpendingVault feeVault = new AgentSpendingVault(address(feeToken), owner);
        feeToken.mint(owner, 1_000 * ONE_USD);

        vm.startPrank(owner);
        feeToken.approve(address(feeVault), 1_000 * ONE_USD);
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentSpendingVault.UnexpectedTransferDelta.selector,
                1_000 * ONE_USD,
                990 * ONE_USD
            )
        );
        feeVault.deposit(1_000 * ONE_USD);
        vm.stopPrank();
    }

    function test_ReentrancyGuardBlocksMaliciousTokenCallback() public {
        MockReentrantToken rToken = new MockReentrantToken();
        AgentSpendingVault rVault = new AgentSpendingVault(address(rToken), owner);
        rToken.mint(owner, 1_000 * ONE_USD);

        vm.startPrank(owner);
        rToken.approve(address(rVault), 1_000 * ONE_USD);
        rVault.deposit(1_000 * ONE_USD);
        rVault.configureMandate(
            agent,
            uint128(200 * ONE_USD),
            uint128(500 * ONE_USD),
            uint64(block.timestamp + 1 days),
            true
        );
        rVault.setAgentRecipient(agent, vendor, true);
        vm.stopPrank();

        bytes memory reenterData = abi.encodeCall(
            AgentSpendingVault.executePayment,
            (vendor, 100 * ONE_USD, keccak256("reenter"))
        );
        rToken.armAttack(address(rVault), reenterData);

        vm.prank(agent);
        rVault.executePayment(vendor, 100 * ONE_USD, keccak256("legit"));

        assertTrue(rToken.reentrancyBlocked(), "ReentrancyGuard must block nested executePayment");
        assertEq(rToken.balanceOf(vendor), 100 * ONE_USD);
    }

    // -------------------------------------------------------------------------
    // Mandate & Policy Administration
    // -------------------------------------------------------------------------

    function test_ConfigureAndRevokeMandateValidation() public {
        vm.startPrank(owner);

        vm.expectRevert(AgentSpendingVault.ZeroAddress.selector);
        vault.configureMandate(address(0), PER_TX_CAP, DAILY_CAP, uint64(block.timestamp + 1 days), true);

        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.InvalidAgent.selector, address(vault)));
        vault.configureMandate(address(vault), PER_TX_CAP, DAILY_CAP, uint64(block.timestamp + 1 days), true);

        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.InvalidAgent.selector, owner));
        vault.configureMandate(owner, PER_TX_CAP, DAILY_CAP, uint64(block.timestamp + 1 days), true);

        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.InvalidMandateLimits.selector, 0, DAILY_CAP));
        vault.configureMandate(agent, 0, DAILY_CAP, uint64(block.timestamp + 1 days), true);

        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.InvalidMandateLimits.selector, DAILY_CAP + 1, DAILY_CAP));
        vault.configureMandate(agent, DAILY_CAP + 1, DAILY_CAP, uint64(block.timestamp + 1 days), true);

        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.InvalidExpiry.selector, uint64(block.timestamp), block.timestamp));
        vault.configureMandate(agent, PER_TX_CAP, DAILY_CAP, uint64(block.timestamp), true);

        assertEq(vault.activeMandateCount(), 1);
        vault.revokeMandate(agent);
        assertEq(vault.activeMandateCount(), 0);
        assertEq(vault.getMandate(agent).mandateNonce, 2);

        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.MandateNotActive.selector, agent));
        vault.revokeMandate(agent);

        vm.expectRevert(AgentSpendingVault.ZeroAddress.selector);
        vault.revokeMandate(address(0));

        vm.stopPrank();
    }

    function test_BatchSetAgentRecipients() public {
        address[] memory recips = new address[](2);
        recips[0] = vendor;
        recips[1] = vendor2;
        bool[] memory flags = new bool[](2);
        flags[0] = false;
        flags[1] = true;

        vm.startPrank(owner);
        vault.setAgentRecipients(agent, recips, flags);
        assertFalse(vault.isRecipientAllowed(agent, vendor));
        assertTrue(vault.isRecipientAllowed(agent, vendor2));

        bool[] memory badFlags = new bool[](1);
        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.ArrayLengthMismatch.selector, 2, 1));
        vault.setAgentRecipients(agent, recips, badFlags);

        recips[1] = address(0);
        vm.expectRevert(AgentSpendingVault.ZeroAddress.selector);
        vault.setAgentRecipients(agent, recips, flags);

        vm.expectRevert(AgentSpendingVault.ZeroAddress.selector);
        vault.setAgentRecipient(agent, address(0), true);

        vm.expectRevert(AgentSpendingVault.ZeroAddress.selector);
        vault.setEscrowAllowed(address(0), true);
        vm.stopPrank();
    }

    function test_PauseUnpauseKillSwitch() public {
        vm.startPrank(owner);
        vm.expectRevert(AgentSpendingVault.VaultNotPaused.selector);
        vault.unpause();

        vault.pause();
        vm.expectRevert(AgentSpendingVault.VaultPaused.selector);
        vault.pause();
        vm.stopPrank();

        vm.prank(agent);
        vm.expectRevert(AgentSpendingVault.VaultPaused.selector);
        vault.executePayment(vendor, 10 * ONE_USD, keccak256("blocked"));

        vm.prank(owner);
        vault.unpause();

        vm.prank(agent);
        vault.executePayment(vendor, 10 * ONE_USD, keccak256("resumed"));
        assertEq(tusd8.balanceOf(vendor), 10 * ONE_USD);
    }

    // -------------------------------------------------------------------------
    // Direct Agent Guardrail Enforcement & Rolling 24h Window
    // -------------------------------------------------------------------------

    function test_GuardrailAttackBlocks() public {
        // 1. Unapproved recipient attack
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.RecipientNotAllowed.selector, agent, attacker));
        vault.executePayment(attacker, 50 * ONE_USD, keccak256("phishing"));

        // 2. Exceeds per-tx cap attack
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.ExceedsPerTxCap.selector, PER_TX_CAP + 1, PER_TX_CAP));
        vault.executePayment(vendor, PER_TX_CAP + 1, keccak256("oversized"));

        // 3. Zero amount / zero address
        vm.prank(agent);
        vm.expectRevert(AgentSpendingVault.ZeroAmount.selector);
        vault.executePayment(vendor, 0, bytes32(0));

        vm.prank(agent);
        vm.expectRevert(AgentSpendingVault.ZeroAddress.selector);
        vault.executePayment(address(0), ONE_USD, bytes32(0));

        // 4. Unauthorized non-agent caller
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.MandateNotActive.selector, attacker));
        vault.executePayment(vendor, ONE_USD, bytes32(0));

        // 5. Insufficient vault balance (when balance < mandate cap)
        vm.prank(owner);
        vault.withdraw(owner, INITIAL_DEPOSIT - 50 * ONE_USD);

        vm.prank(agent);
        vm.expectRevert(
            abi.encodeWithSelector(AgentSpendingVault.InsufficientVaultBalance.selector, 100 * ONE_USD, 50 * ONE_USD)
        );
        vault.executePayment(vendor, 100 * ONE_USD, keccak256("over-balance"));

        // 6. Mandate expiry boundary
        vm.warp(block.timestamp + 7 days);
        vm.prank(agent);
        vm.expectRevert(
            abi.encodeWithSelector(AgentSpendingVault.MandateExpired.selector, agent, uint64(block.timestamp), block.timestamp)
        );
        vault.executePayment(vendor, 10 * ONE_USD, keccak256("expired"));
    }

    function test_TrueRolling24hWindowPreventsBoundaryDoubleSpend() public {
        // Align to 23:55 UTC of an arbitrary day
        uint256 dayEnd = ((block.timestamp / 1 days) + 1) * 1 days;
        vm.warp(dayEnd - 5 minutes);

        // Agent spends full 500 tUSD8 daily cap across 2 max-per-tx payments at 23:55
        vm.startPrank(agent);
        vault.executePayment(vendor, 250 * ONE_USD, keccak256("tx1"));
        vault.executePayment(vendor, 250 * ONE_USD, keccak256("tx2"));
        assertEq(vault.getRollingSpent24h(agent), 500 * ONE_USD);
        assertEq(vault.getRemainingDailyBudget(agent), 0);

        // Warp 10 minutes past midnight (00:05 next UTC day) — fixed-window vaults would fail here!
        vm.warp(dayEnd + 5 minutes);
        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.ExceedsRollingDailyCap.selector, ONE_USD, 0));
        vault.executePayment(vendor, ONE_USD, keccak256("midnight-bypass-attempt"));

        // Even 23 hours later, bucket is still inside trailing 24 hourly buckets
        vm.warp(dayEnd - 5 minutes + 23 hours);
        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.ExceedsRollingDailyCap.selector, ONE_USD, 0));
        vault.executePayment(vendor, ONE_USD, keccak256("still-in-window"));

        // At +24 hours, the spent hour rolls out of the 24-bucket ring buffer
        vm.warp(dayEnd - 5 minutes + 24 hours);
        assertEq(vault.getRollingSpent24h(agent), 0);
        assertEq(vault.getRemainingDailyBudget(agent), DAILY_CAP);

        vault.executePayment(vendor, 200 * ONE_USD, keccak256("rolled-over"));
        assertEq(vault.getRollingSpent24h(agent), 200 * ONE_USD);
        vm.stopPrank();
    }

    function test_AllowlistDisabledModeAndPreviewHelper() public {
        vm.prank(owner);
        vault.configureMandate(agent, PER_TX_CAP, DAILY_CAP, uint64(block.timestamp + 2 days), false);

        (bool allowed, string memory reason, uint256 spent, uint256 rem, uint256 bal) =
            vault.previewAgentSpend(agent, attacker, 100 * ONE_USD);
        assertTrue(allowed);
        assertEq(reason, "OK");
        assertEq(spent, 0);
        assertEq(rem, DAILY_CAP);
        assertEq(bal, INITIAL_DEPOSIT);

        vm.prank(agent);
        vault.executePayment(attacker, 100 * ONE_USD, keccak256("open-mandate"));
        assertEq(tusd8.balanceOf(attacker), 100 * ONE_USD);

        // Verify all previewAgentSpend failure branches
        (, reason,,,) = vault.previewAgentSpend(agent, address(0), ONE_USD);
        assertEq(reason, "ZeroAddress");
        (, reason,,,) = vault.previewAgentSpend(agent, vendor, 0);
        assertEq(reason, "ZeroAmount");
        (, reason,,,) = vault.previewAgentSpend(agent, vendor, PER_TX_CAP + 1);
        assertEq(reason, "ExceedsPerTxCap");
        (, reason,,,) = vault.previewAgentSpend(attacker, vendor, ONE_USD);
        assertEq(reason, "MandateNotActive");

        AgentSpendingVault.VaultSummary memory s = vault.getVaultSummary();
        assertEq(s.vaultOwner, owner);
        assertEq(s.asset, address(tusd8));
        assertFalse(s.isPaused);
        assertEq(s.balance, INITIAL_DEPOSIT - 100 * ONE_USD);
        assertEq(s.totalSpentAllTime, 100 * ONE_USD);
        assertEq(s.activeMandateCount, 1);
    }

    // -------------------------------------------------------------------------
    // Vault <-> MilestoneInvoiceEscrow Integration & Spoof Protection
    // -------------------------------------------------------------------------

    function test_AgentAutonomousEscrowFundingAndOwnerRelease() public {
        uint128[] memory amounts = new uint128[](2);
        amounts[0] = 100 * uint128(ONE_USD);
        amounts[1] = 150 * uint128(ONE_USD);
        bytes32[] memory hashes = new bytes32[](2);
        hashes[0] = keccak256("Design Spec");
        hashes[1] = keccak256("Production Delivery");

        // Vendor issues a 250 tUSD8 milestone invoice to the Vault
        vm.prank(vendor);
        uint256 invoiceId = escrow.createInvoice(
            address(vault),
            vendor,
            arbiter,
            uint64(block.timestamp + 3 days),
            keccak256("INV-2026-001"),
            amounts,
            hashes
        );

        // AI Agent autonomously funds it within guardrails
        vm.prank(agent);
        vault.fundEscrowInvoice(escrow, invoiceId);

        assertEq(tusd8.allowance(address(vault), address(escrow)), 0, "Zero dangling allowance");
        assertEq(tusd8.balanceOf(address(escrow)), 250 * ONE_USD);
        assertEq(vault.getRollingSpent24h(agent), 250 * ONE_USD);

        // Human Owner approves & releases Milestone 0, then opens dispute on Milestone 1
        vm.startPrank(owner);
        vault.releaseEscrowMilestone(escrow, invoiceId, 0);
        assertEq(tusd8.balanceOf(vendor), 100 * ONE_USD);

        vault.openEscrowDispute(escrow, invoiceId, keccak256("Partial delivery quality issue"));
        vm.stopPrank();

        // Neutral arbiter splits remaining 150 tUSD8: 100 to vendor, 50 refunded to vault
        vm.prank(arbiter);
        escrow.resolveDispute(invoiceId, 100 * ONE_USD, keccak256("Fair 2/3 split"));

        assertEq(tusd8.balanceOf(vendor), 200 * ONE_USD);
        assertEq(tusd8.balanceOf(address(vault)), INITIAL_DEPOSIT - 200 * ONE_USD);
    }

    function test_OwnerOriginatesDraftCancelsAndClaimsRefund() public {
        uint128[] memory amounts = new uint128[](1);
        amounts[0] = 200 * uint128(ONE_USD);
        bytes32[] memory hashes = new bytes32[](1);
        hashes[0] = keccak256("Deliverable");

        vm.startPrank(owner);
        uint256 draftId = vault.createEscrowInvoice(
            escrow,
            vendor,
            arbiter,
            uint64(block.timestamp + 1 days),
            keccak256("DRAFT-CANCEL"),
            amounts,
            hashes
        );
        vault.cancelEscrowDraft(escrow, draftId);
        assertEq(uint8(escrow.getInvoice(draftId).status), uint8(IMilestoneInvoiceEscrow.InvoiceStatus.Cancelled));

        uint256 refundId = vault.createEscrowInvoice(
            escrow,
            vendor,
            arbiter,
            uint64(block.timestamp + 1 days),
            keccak256("TIMEOUT-REFUND"),
            amounts,
            hashes
        );
        vm.stopPrank();

        vm.prank(agent);
        vault.fundEscrowInvoice(escrow, refundId);
        assertEq(tusd8.balanceOf(address(vault)), INITIAL_DEPOSIT - 200 * ONE_USD);

        // Warp past deadline and let owner pull refund back into vault
        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(owner);
        vault.claimEscrowRefund(escrow, refundId);

        assertEq(tusd8.balanceOf(address(vault)), INITIAL_DEPOSIT);
        assertEq(uint8(escrow.getInvoice(refundId).status), uint8(IMilestoneInvoiceEscrow.InvoiceStatus.Refunded));
    }

    function test_FundEscrowBlocksSpoofedEscrowAndUnapprovedPayee() public {
        // 1. Unapproved payee inside legitimate escrow -> Confirmation of Payee blocks!
        uint128[] memory amounts = new uint128[](1);
        amounts[0] = 100 * uint128(ONE_USD);
        bytes32[] memory hashes = new bytes32[](1);
        hashes[0] = keccak256("Evil Invoice");

        vm.prank(attacker);
        uint256 evilId = escrow.createInvoice(
            address(vault),
            attacker,
            address(0),
            uint64(block.timestamp + 1 days),
            keccak256("EVIL"),
            amounts,
            hashes
        );

        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.RecipientNotAllowed.selector, agent, attacker));
        vault.fundEscrowInvoice(escrow, evilId);

        // 2. Spoofed escrow contract not on allowlist -> EscrowNotAllowed!
        IMilestoneInvoiceEscrow.InvoiceView memory fakeInv = IMilestoneInvoiceEscrow.InvoiceView({
            id: 1,
            payer: address(vault),
            payee: vendor,
            arbiter: address(0),
            totalAmount: 100 * ONE_USD,
            releasedAmount: 0,
            refundedAmount: 0,
            deadline: uint64(block.timestamp + 1 days),
            invoiceHash: bytes32(0),
            status: IMilestoneInvoiceEscrow.InvoiceStatus.Draft,
            milestoneCount: 1
        });
        MockSpoofedEscrow spoof = new MockSpoofedEscrow(address(tusd8), fakeInv);

        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.EscrowNotAllowed.selector, address(spoof)));
        vault.fundEscrowInvoice(spoof, 1);

        // 3. Even if misconfigured escrow had wrong token or payer -> blocked!
        MockSpoofedEscrow wrongTokenEscrow = new MockSpoofedEscrow(address(foreignToken), fakeInv);
        vm.prank(owner);
        vault.setEscrowAllowed(address(wrongTokenEscrow), true);

        vm.prank(agent);
        vm.expectRevert(
            abi.encodeWithSelector(AgentSpendingVault.EscrowTokenMismatch.selector, address(tusd8), address(foreignToken))
        );
        vault.fundEscrowInvoice(wrongTokenEscrow, 1);

        // 4. Wrong payer check
        fakeInv.payer = owner;
        MockSpoofedEscrow wrongPayerEscrow = new MockSpoofedEscrow(address(tusd8), fakeInv);
        vm.prank(owner);
        vault.setEscrowAllowed(address(wrongPayerEscrow), true);

        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.EscrowPayerMismatch.selector, address(vault), owner));
        vault.fundEscrowInvoice(wrongPayerEscrow, 1);
    }

    // -------------------------------------------------------------------------
    // Fuzz Tests
    // -------------------------------------------------------------------------

    function testFuzz_Rolling24hNeverExceedsDailyLimit(
        uint64 maxPerTxRaw,
        uint64 dailyExtraRaw,
        uint64[6] memory spendRaw,
        uint32[6] memory warpsRaw
    ) public {
        uint128 maxPerTx = uint128(bound(maxPerTxRaw, ONE_USD, 1_000 * ONE_USD));
        uint128 dailyLimit = maxPerTx + uint128(bound(dailyExtraRaw, 0, 2_000 * ONE_USD));

        tusd8.mint(owner, uint256(dailyLimit) * 10);
        vm.startPrank(owner);
        vault.deposit(uint256(dailyLimit) * 10);
        vault.configureMandate(
            agent,
            maxPerTx,
            dailyLimit,
            uint64(block.timestamp + 30 days),
            true
        );
        vm.stopPrank();

        for (uint256 i = 0; i < 6; ++i) {
            uint256 warpDelta = bound(warpsRaw[i], 0, 12 hours);
            vm.warp(block.timestamp + warpDelta);

            uint256 amt = bound(spendRaw[i], 1, uint256(maxPerTx) + 100);
            uint256 rem = vault.getRemainingDailyBudget(agent);

            vm.prank(agent);
            if (amt > maxPerTx) {
                vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.ExceedsPerTxCap.selector, amt, maxPerTx));
                vault.executePayment(vendor, amt, bytes32(i));
            } else if (amt > rem) {
                vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.ExceedsRollingDailyCap.selector, amt, rem));
                vault.executePayment(vendor, amt, bytes32(i));
            } else {
                vault.executePayment(vendor, amt, bytes32(i));
            }

            assertLe(vault.getRollingSpent24h(agent), dailyLimit, "Rolling 24h spend must NEVER exceed dailyLimit");
        }
    }

    function testFuzz_PerTxAndAllowlistEnforcement(
        uint128 capRaw,
        uint256 amountRaw,
        address recipient,
        bool isAllowed
    ) public {
        vm.assume(recipient != address(0) && recipient != address(vault) && recipient != owner && recipient != agent);
        uint128 cap = uint128(bound(capRaw, ONE_USD, 1_000 * ONE_USD));
        uint256 amount = bound(amountRaw, 1, 2_000 * ONE_USD);

        vm.startPrank(owner);
        vault.configureMandate(agent, cap, cap * 2, uint64(block.timestamp + 7 days), true);
        vault.setAgentRecipient(agent, recipient, isAllowed);
        vm.stopPrank();

        uint256 balBefore = tusd8.balanceOf(recipient);

        vm.prank(agent);
        if (!isAllowed) {
            vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.RecipientNotAllowed.selector, agent, recipient));
            vault.executePayment(recipient, amount, keccak256("fuzz"));
            assertEq(tusd8.balanceOf(recipient), balBefore);
        } else if (amount > cap) {
            vm.expectRevert(abi.encodeWithSelector(AgentSpendingVault.ExceedsPerTxCap.selector, amount, cap));
            vault.executePayment(recipient, amount, keccak256("fuzz"));
            assertEq(tusd8.balanceOf(recipient), balBefore);
        } else {
            vault.executePayment(recipient, amount, keccak256("fuzz"));
            assertEq(tusd8.balanceOf(recipient), balBefore + amount);
        }
    }
}
