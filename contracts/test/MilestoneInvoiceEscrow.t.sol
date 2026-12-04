// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {MilestoneInvoiceEscrow} from "../src/MilestoneInvoiceEscrow.sol";
import {IMilestoneInvoiceEscrow} from "../src/interfaces/IMilestoneInvoiceEscrow.sol";
import {MockTUSD8, MockFeeOnTransferToken} from "./mocks/TestMocks.sol";

contract MilestoneInvoiceEscrowTest is Test {
    MockTUSD8 internal tusd8;
    MilestoneInvoiceEscrow internal escrow;

    address internal payer = makeAddr("payer");
    address internal payee = makeAddr("payee");
    address internal arbiter = makeAddr("arbiter");
    address internal stranger = makeAddr("stranger");

    uint256 internal constant ONE_USD = 1_000_000;

    function setUp() public {
        vm.warp(1_765_000_000);
        tusd8 = new MockTUSD8();
        escrow = new MilestoneInvoiceEscrow(address(tusd8));

        tusd8.mint(payer, 100_000 * ONE_USD);
        vm.prank(payer);
        tusd8.approve(address(escrow), type(uint256).max);
    }

    function _twoMilestones() internal pure returns (uint128[] memory amounts, bytes32[] memory hashes) {
        amounts = new uint128[](2);
        amounts[0] = 300 * uint128(ONE_USD);
        amounts[1] = 700 * uint128(ONE_USD);

        hashes = new bytes32[](2);
        hashes[0] = keccak256("Milestone 1: Architecture");
        hashes[1] = keccak256("Milestone 2: Deployment");
    }

    function test_ConstructorRevertsOnZeroAddress() public {
        vm.expectRevert(MilestoneInvoiceEscrow.ZeroAddress.selector);
        new MilestoneInvoiceEscrow(address(0));
    }

    function test_CreateInvoiceValidation() public {
        (uint128[] memory amounts, bytes32[] memory hashes) = _twoMilestones();
        uint64 dl = uint64(block.timestamp + 7 days);

        vm.prank(payer);
        vm.expectRevert(MilestoneInvoiceEscrow.ZeroAddress.selector);
        escrow.createInvoice(address(0), payee, arbiter, dl, bytes32(0), amounts, hashes);

        vm.prank(payer);
        vm.expectRevert(MilestoneInvoiceEscrow.ZeroAddress.selector);
        escrow.createInvoice(payer, address(0), arbiter, dl, bytes32(0), amounts, hashes);

        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.SameParty.selector, payer));
        escrow.createInvoice(payer, payer, arbiter, dl, bytes32(0), amounts, hashes);

        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.ArbiterConflict.selector, payer));
        escrow.createInvoice(payer, payee, payer, dl, bytes32(0), amounts, hashes);

        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.ArbiterConflict.selector, payee));
        escrow.createInvoice(payer, payee, payee, dl, bytes32(0), amounts, hashes);

        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.UnauthorizedCaller.selector, stranger));
        escrow.createInvoice(payer, payee, arbiter, dl, bytes32(0), amounts, hashes);

        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.InvalidDeadline.selector, uint64(block.timestamp), block.timestamp));
        escrow.createInvoice(payer, payee, arbiter, uint64(block.timestamp), bytes32(0), amounts, hashes);

        uint128[] memory emptyA = new uint128[](0);
        bytes32[] memory emptyH = new bytes32[](0);
        vm.prank(payer);
        vm.expectRevert(MilestoneInvoiceEscrow.EmptyMilestones.selector);
        escrow.createInvoice(payer, payee, arbiter, dl, bytes32(0), emptyA, emptyH);

        uint128[] memory tooManyA = new uint128[](17);
        bytes32[] memory tooManyH = new bytes32[](17);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.TooManyMilestones.selector, 17, 16));
        escrow.createInvoice(payer, payee, arbiter, dl, bytes32(0), tooManyA, tooManyH);

        bytes32[] memory shortH = new bytes32[](1);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.MilestoneArrayMismatch.selector, 2, 1));
        escrow.createInvoice(payer, payee, arbiter, dl, bytes32(0), amounts, shortH);

        amounts[1] = 0;
        vm.prank(payer);
        vm.expectRevert(MilestoneInvoiceEscrow.ZeroAmount.selector);
        escrow.createInvoice(payer, payee, arbiter, dl, bytes32(0), amounts, hashes);

        amounts[0] = type(uint128).max;
        amounts[1] = 1;
        vm.prank(payer);
        vm.expectRevert(
            abi.encodeWithSelector(MilestoneInvoiceEscrow.TotalAmountExceedsUint128.selector, uint256(type(uint128).max) + 1)
        );
        escrow.createInvoice(payer, payee, arbiter, dl, bytes32(0), amounts, hashes);
    }

    function test_FullHappyPathMultiMilestoneRelease() public {
        (uint128[] memory amounts, bytes32[] memory hashes) = _twoMilestones();
        uint64 dl = uint64(block.timestamp + 5 days);

        vm.prank(payee);
        uint256 id = escrow.createInvoice(payer, payee, arbiter, dl, keccak256("INV-1"), amounts, hashes);
        assertEq(escrow.getRemainingBalance(id), 0);

        vm.prank(payer);
        escrow.fundInvoice(id);
        assertEq(escrow.totalEscrowed(), 1_000 * ONE_USD);
        assertEq(escrow.getRemainingBalance(id), 1_000 * ONE_USD);

        // Release milestone 1 before milestone 0 (out-of-order milestone completion supported)
        vm.prank(payer);
        escrow.releaseMilestone(id, 1);
        assertEq(tusd8.balanceOf(payee), 700 * ONE_USD);
        assertEq(escrow.totalEscrowed(), 300 * ONE_USD);

        // Double release blocked
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.MilestoneAlreadyReleased.selector, id, 1));
        escrow.releaseMilestone(id, 1);

        // Out-of-bounds index blocked
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.InvalidMilestoneIndex.selector, 2, 2));
        escrow.releaseMilestone(id, 2);

        // Unauthorized caller blocked
        vm.prank(payee);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.UnauthorizedCaller.selector, payee));
        escrow.releaseMilestone(id, 0);

        // Release milestone 0 -> completes invoice
        vm.prank(payer);
        escrow.releaseMilestone(id, 0);

        IMilestoneInvoiceEscrow.InvoiceView memory inv = escrow.getInvoice(id);
        assertEq(uint8(inv.status), uint8(IMilestoneInvoiceEscrow.InvoiceStatus.Completed));
        assertEq(inv.releasedAmount, 1_000 * ONE_USD);
        assertEq(escrow.totalEscrowed(), 0);
        assertEq(escrow.getMilestones(id).length, 2);
        assertTrue(escrow.getMilestones(id)[0].released);
        assertTrue(escrow.getMilestones(id)[1].released);
    }

    function test_CancelDraftAndDeadlineChecks() public {
        (uint128[] memory amounts, bytes32[] memory hashes) = _twoMilestones();
        uint64 dl = uint64(block.timestamp + 2 days);

        vm.prank(payer);
        uint256 id = escrow.createInvoice(payer, payee, address(0), dl, bytes32(0), amounts, hashes);

        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.UnauthorizedCaller.selector, stranger));
        escrow.cancelDraft(id);

        vm.prank(payee);
        escrow.cancelDraft(id);
        assertEq(uint8(escrow.getInvoice(id).status), uint8(IMilestoneInvoiceEscrow.InvoiceStatus.Cancelled));

        // Cannot fund cancelled invoice
        vm.prank(payer);
        vm.expectRevert(
            abi.encodeWithSelector(
                MilestoneInvoiceEscrow.InvalidStatus.selector,
                IMilestoneInvoiceEscrow.InvoiceStatus.Draft,
                IMilestoneInvoiceEscrow.InvoiceStatus.Cancelled
            )
        );
        escrow.fundInvoice(id);

        // Expired draft cannot be funded
        vm.prank(payer);
        uint256 id2 = escrow.createInvoice(payer, payee, address(0), dl, bytes32(0), amounts, hashes);
        vm.warp(dl);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.DeadlineAlreadyPassed.selector, dl, dl));
        escrow.fundInvoice(id2);
    }

    function test_TimeoutRefundPermissionlessAfterPartialRelease() public {
        (uint128[] memory amounts, bytes32[] memory hashes) = _twoMilestones();
        uint64 dl = uint64(block.timestamp + 3 days);

        vm.prank(payer);
        uint256 id = escrow.createInvoice(payer, payee, arbiter, dl, bytes32(0), amounts, hashes);
        vm.prank(payer);
        escrow.fundInvoice(id);

        // Release milestone 0 (300 tUSD8), leave milestone 1 (700 tUSD8) unreleased
        vm.prank(payer);
        escrow.releaseMilestone(id, 0);

        // Before deadline -> reverts
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.DeadlineNotReached.selector, dl, block.timestamp));
        escrow.claimTimeoutRefund(id);

        // At deadline -> even stranger can trigger refund, funds go strictly to payer
        uint256 payerBefore = tusd8.balanceOf(payer);
        vm.warp(dl);
        vm.prank(stranger);
        escrow.claimTimeoutRefund(id);

        assertEq(tusd8.balanceOf(payer), payerBefore + 700 * ONE_USD);
        assertEq(tusd8.balanceOf(stranger), 0);
        assertEq(escrow.totalEscrowed(), 0);
        IMilestoneInvoiceEscrow.InvoiceView memory inv = escrow.getInvoice(id);
        assertEq(uint8(inv.status), uint8(IMilestoneInvoiceEscrow.InvoiceStatus.Refunded));
        assertEq(inv.releasedAmount + inv.refundedAmount, inv.totalAmount);
    }

    function test_DisputeLifecycleAndAccessControl() public {
        (uint128[] memory amounts, bytes32[] memory hashes) = _twoMilestones();
        uint64 dl = uint64(block.timestamp + 3 days);

        // Invoice with no arbiter cannot open dispute
        vm.prank(payer);
        uint256 noArbId = escrow.createInvoice(payer, payee, address(0), dl, bytes32(0), amounts, hashes);
        vm.prank(payer);
        escrow.fundInvoice(noArbId);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.NoArbiterConfigured.selector, noArbId));
        escrow.openDispute(noArbId, keccak256("nope"));

        // Invoice with arbiter
        vm.prank(payer);
        uint256 id = escrow.createInvoice(payer, payee, arbiter, dl, bytes32(0), amounts, hashes);
        vm.prank(payer);
        escrow.fundInvoice(id);

        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.UnauthorizedCaller.selector, stranger));
        escrow.openDispute(id, keccak256("stranger"));

        vm.prank(payee);
        escrow.openDispute(id, keccak256("Non-payment after delivery"));

        // Timeout refund frozen during active dispute
        vm.warp(dl + 1);
        vm.prank(payer);
        vm.expectRevert(
            abi.encodeWithSelector(
                MilestoneInvoiceEscrow.InvalidStatus.selector,
                IMilestoneInvoiceEscrow.InvoiceStatus.Funded,
                IMilestoneInvoiceEscrow.InvoiceStatus.Disputed
            )
        );
        escrow.claimTimeoutRefund(id);

        // Only arbiter can resolve, and split cannot exceed remaining
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.UnauthorizedCaller.selector, payer));
        escrow.resolveDispute(id, 0, bytes32(0));

        vm.prank(arbiter);
        vm.expectRevert(
            abi.encodeWithSelector(MilestoneInvoiceEscrow.InvalidDisputeSplit.selector, 1_000 * ONE_USD + 1, 1_000 * ONE_USD)
        );
        escrow.resolveDispute(id, 1_000 * ONE_USD + 1, bytes32(0));

        // 0% payeeShare -> 100% Refunded to payer
        uint256 payerBefore = tusd8.balanceOf(payer);
        vm.prank(arbiter);
        escrow.resolveDispute(id, 0, keccak256("Full refund"));

        assertEq(tusd8.balanceOf(payer), payerBefore + 1_000 * ONE_USD);
        assertEq(uint8(escrow.getInvoice(id).status), uint8(IMilestoneInvoiceEscrow.InvoiceStatus.Refunded));
        assertEq(escrow.getRemainingBalance(id), 0);
        assertEq(escrow.totalEscrowed(), 1_000 * ONE_USD); // noArbId remains funded
    }

    function test_FundInvoiceRejectsFeeOnTransferToken() public {
        MockFeeOnTransferToken feeToken = new MockFeeOnTransferToken();
        MilestoneInvoiceEscrow feeEscrow = new MilestoneInvoiceEscrow(address(feeToken));
        feeToken.mint(payer, 2_000 * ONE_USD);

        (uint128[] memory amounts, bytes32[] memory hashes) = _twoMilestones();
        vm.startPrank(payer);
        feeToken.approve(address(feeEscrow), type(uint256).max);
        uint256 id = feeEscrow.createInvoice(payer, payee, arbiter, uint64(block.timestamp + 1 days), bytes32(0), amounts, hashes);
        vm.expectRevert(
            abi.encodeWithSelector(
                MilestoneInvoiceEscrow.UnexpectedTransferDelta.selector,
                1_000 * ONE_USD,
                990 * ONE_USD
            )
        );
        feeEscrow.fundInvoice(id);
        vm.stopPrank();
    }

    function test_NonExistentInvoiceReverts() public {
        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.InvoiceNotFound.selector, 0));
        escrow.getInvoice(0);

        vm.expectRevert(abi.encodeWithSelector(MilestoneInvoiceEscrow.InvoiceNotFound.selector, 999));
        escrow.getInvoice(999);
    }

    // -------------------------------------------------------------------------
    // Fuzz Tests
    // -------------------------------------------------------------------------

    function testFuzz_DisputeSplitConservesExactValue(
        uint64 m1Raw,
        uint64 m2Raw,
        bool releaseFirst,
        uint256 shareSeed
    ) public {
        uint128 m1 = uint128(bound(m1Raw, 1, 10_000 * ONE_USD));
        uint128 m2 = uint128(bound(m2Raw, 1, 10_000 * ONE_USD));
        uint256 total = uint256(m1) + uint256(m2);

        uint128[] memory amounts = new uint128[](2);
        amounts[0] = m1;
        amounts[1] = m2;
        bytes32[] memory hashes = new bytes32[](2);
        hashes[0] = keccak256("M1");
        hashes[1] = keccak256("M2");

        tusd8.mint(payer, total);

        uint256 payerStart = tusd8.balanceOf(payer);
        uint256 payeeStart = tusd8.balanceOf(payee);

        vm.startPrank(payer);
        uint256 id = escrow.createInvoice(payer, payee, arbiter, uint64(block.timestamp + 5 days), bytes32(0), amounts, hashes);
        escrow.fundInvoice(id);
        if (releaseFirst) {
            escrow.releaseMilestone(id, 0);
        }
        escrow.openDispute(id, keccak256("dispute"));
        vm.stopPrank();

        uint256 remaining = escrow.getRemainingBalance(id);
        uint256 payeeShare = bound(shareSeed, 0, remaining);

        vm.prank(arbiter);
        escrow.resolveDispute(id, payeeShare, keccak256("ruling"));

        assertEq(escrow.totalEscrowed(), 0);
        assertEq(tusd8.balanceOf(address(escrow)), 0);
        assertEq(tusd8.balanceOf(arbiter), 0, "Arbiter must never receive escrowed funds");
        assertEq(
            tusd8.balanceOf(payer) + tusd8.balanceOf(payee),
            payerStart + payeeStart,
            "Exact token conservation across payer and payee"
        );
    }

    function testFuzz_PartialReleaseAndTimeoutRefund(uint64[4] memory rawAmounts, uint8 releaseMask) public {
        uint128[] memory amounts = new uint128[](4);
        bytes32[] memory hashes = new bytes32[](4);
        uint256 total = 0;

        for (uint256 i = 0; i < 4; ++i) {
            amounts[i] = uint128(bound(rawAmounts[i], 1, 5_000 * ONE_USD));
            hashes[i] = keccak256(abi.encodePacked("M", i));
            total += amounts[i];
        }

        tusd8.mint(payer, total);
        uint256 payerStart = tusd8.balanceOf(payer);
        uint64 dl = uint64(block.timestamp + 2 days);

        vm.startPrank(payer);
        uint256 id = escrow.createInvoice(payer, payee, arbiter, dl, bytes32(0), amounts, hashes);
        escrow.fundInvoice(id);

        uint256 expectedReleased = 0;
        for (uint256 i = 0; i < 4; ++i) {
            if ((releaseMask & (1 << i)) != 0) {
                escrow.releaseMilestone(id, i);
                expectedReleased += amounts[i];
            }
        }
        vm.stopPrank();

        if (expectedReleased < total) {
            vm.warp(dl);
            escrow.claimTimeoutRefund(id);
            assertEq(tusd8.balanceOf(payee), expectedReleased);
            assertEq(tusd8.balanceOf(payer), payerStart - expectedReleased);
        } else {
            assertEq(uint8(escrow.getInvoice(id).status), uint8(IMilestoneInvoiceEscrow.InvoiceStatus.Completed));
            assertEq(tusd8.balanceOf(payee), total);
        }

        assertEq(escrow.totalEscrowed(), 0);
        assertEq(tusd8.balanceOf(address(escrow)), 0);
    }
}
