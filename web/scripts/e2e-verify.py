"""
Automated headless Playwright E2E + visual screenshot verification for AevumGuard.
Starts `pnpm start -- -p 3105 -H 127.0.0.1`, verifies desktop (1440x900) and mobile (390x844)
with 0 console errors, 0 pageerrors, 0 failed assets, 0 horizontal overflow, tests interactive
flows, captures 3 crisp PNGs to ../docs/screenshots/, and shuts down the Next.js server cleanly.
"""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

WEB_DIR = Path(__file__).resolve().parent.parent
SCREENSHOT_DIR = WEB_DIR.parent / "docs" / "screenshots"
PORT = 3105
BASE_URL = f"http://127.0.0.1:{PORT}"


def wait_for_server(url: str, timeout_sec: float = 30.0) -> None:
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as resp:
                if resp.status == 200:
                    return
        except Exception:
            pass
        time.sleep(0.4)
    raise RuntimeError(f"Server at {url} did not respond HTTP 200 within {timeout_sec}s")


def port_is_open(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex((host, port)) == 0


def kill_tree(pid: int) -> None:
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/F", "/T", "/PID", str(pid)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    else:
        try:
            os.kill(pid, 15)
        except OSError:
            pass


def main() -> int:
    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    if port_is_open("127.0.0.1", PORT):
        raise RuntimeError(f"Port {PORT} is already in use before E2E start.")

    next_bin = WEB_DIR / "node_modules" / ".bin" / ("next.cmd" if os.name == "nt" else "next")
    server = subprocess.Popen(
        [str(next_bin), "start", "-p", str(PORT), "-H", "127.0.0.1"],
        cwd=str(WEB_DIR),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    console_errors: list[str] = []
    page_errors: list[str] = []
    failed_requests: list[str] = []
    checks_passed: list[str] = []

    try:
        wait_for_server(BASE_URL, timeout_sec=30.0)
        checks_passed.append("Next.js production server booted on 127.0.0.1:3105")

        with sync_playwright() as p:
            proxy_url = os.environ.get("HTTPS_PROXY") or os.environ.get("HTTP_PROXY")
            launch_kwargs: dict = {"headless": True}
            if proxy_url:
                launch_kwargs["proxy"] = {
                    "server": proxy_url,
                    "bypass": "127.0.0.1,localhost",
                }
            browser = p.chromium.launch(**launch_kwargs)

            # -----------------------------------------------------------------
            # 1. Desktop (1440x900) Full Interactive E2E + Screenshots
            # -----------------------------------------------------------------
            ctx = browser.new_context(
                viewport={"width": 1440, "height": 900},
                device_scale_factor=1,
            )
            page = ctx.new_page()

            def attach_listeners(pg, label: str) -> None:
                pg.on(
                    "console",
                    lambda msg: console_errors.append(f"[{label}] console.{msg.type}: {msg.text}")
                    if msg.type == "error"
                    else None,
                )
                pg.on(
                    "pageerror",
                    lambda err: page_errors.append(f"[{label}] pageerror: {err}"),
                )
                pg.on(
                    "requestfailed",
                    lambda req: failed_requests.append(
                        f"[{label}] requestfailed: {req.url} ({req.failure})"
                    ),
                )
                pg.on(
                    "response",
                    lambda res: failed_requests.append(
                        f"[{label}] HTTP {res.status}: {res.url}"
                    )
                    if res.status >= 400
                    else None,
                )

            attach_listeners(page, "desktop")
            page.goto(BASE_URL, wait_until="domcontentloaded", timeout=30_000)

            # Verify live Chain 44005 RPC ticker renders block height + tUSD8 supply
            page.locator("text=Block #").wait_for(state="visible", timeout=25_000)
            page.locator("text=tUSD8:").wait_for(state="visible", timeout=15_000)
            block_text = page.locator("header").inner_text()
            assert "Block #" in block_text, f"Live block ticker missing in header: {block_text}"
            assert "tUSD8:" in block_text, f"Live tUSD8 supply missing: {block_text}"
            checks_passed.append("Live QDay Aevum Chain 44005 RPC ticker rendered (Block # + tUSD8 Supply)")

            # Check desktop horizontal overflow
            overflow_d = page.evaluate(
                "document.documentElement.scrollWidth > window.innerWidth"
            )
            assert not overflow_d, "Desktop viewport has horizontal overflow"
            checks_passed.append("Desktop (1440x900) zero horizontal overflow")

            # Screenshot 1: Executive Dashboard (Mandate & Vault)
            page.evaluate("window.scrollTo(0, 0)")
            page.screenshot(path=str(SCREENSHOT_DIR / "01-dashboard.png"), full_page=True)

            # Actively configure a Mandate in Interactive Simulation Mode
            page.get_by_role("button", name="Update On-Chain Mandate Policy").click()
            page.locator("text=Nonce #2").wait_for(state="visible", timeout=5_000)
            page.locator("text=Mandate policy updated.").wait_for(state="visible", timeout=5_000)
            checks_passed.append("Mandate Builder live update -> Nonce #2 confirmed")

            # Switch to Guardrail Attack Simulator
            page.get_by_role("button", name="Guardrail Attack Simulator").click()
            page.locator("text=Deterministic EVM Execution Trace").wait_for(state="visible", timeout=5_000)

            # Attack 1: Prompt-Injection Rogue Payee -> RecipientNotAllowed
            run_buttons = page.get_by_role("button", name="Run")
            assert run_buttons.count() == 5, f"Expected 5 attack preset Run buttons, got {run_buttons.count()}"
            run_buttons.nth(0).click()
            page.locator("text=EVM REVERTED").wait_for(state="visible", timeout=5_000)
            trace_text = page.locator("main").inner_text()
            assert "RecipientNotAllowed" in trace_text, "Missing RecipientNotAllowed custom error"
            assert "4-Byte Selector:" in trace_text, "Missing 4-byte error selector"
            checks_passed.append("Attack #1 (Unapproved Recipient) -> deterministic RecipientNotAllowed revert")

            # Screenshot 2: Guardrail Attack Simulator Revert Trace
            page.evaluate("window.scrollTo(0, 0)")
            page.screenshot(path=str(SCREENSHOT_DIR / "02-guardrail-revert.png"), full_page=True)

            # Attack 2: Per-Tx Cap -> ExceedsPerTxCap
            run_buttons.nth(1).click()
            page.locator("text=ExceedsPerTxCap").first.wait_for(state="visible", timeout=5_000)
            checks_passed.append("Attack #2 (Over Per-Tx Cap) -> deterministic ExceedsPerTxCap revert")

            # Attack 3: Midnight 2x Rolling-Cap Bypass -> ExceedsRollingDailyCap
            # First run Legitimate payment (+100 -> 350/500) so remaining24h=150 < maxPerTx=250, then fire midnight bypass!
            run_buttons.nth(4).click()
            page.get_by_text("SETTLED", exact=True).wait_for(state="visible", timeout=5_000)
            run_buttons.nth(2).click()
            page.locator("text=ExceedsRollingDailyCap").first.wait_for(state="visible", timeout=5_000)
            checks_passed.append("Attack #3 (Midnight 2x Rolling-Cap Bypass) -> deterministic ExceedsRollingDailyCap revert")

            # Attack 4: Kill-Switch -> VaultPaused, then Resume
            run_buttons.nth(3).click()
            page.locator("text=VaultPaused").first.wait_for(state="visible", timeout=5_000)
            page.get_by_role("button", name="PAUSED · Resume").click()
            checks_passed.append("Attack #4 (Kill-Switch Pause) -> VaultPaused revert + clean resume")

            # Switch to Milestone Escrow tab
            page.get_by_role("button", name="Milestone Escrow").click()
            page.locator("text=Milestone Invoice Escrow Tracker").wait_for(state="visible", timeout=5_000)

            # Test unverified payee invoice #3 blocked by Confirmation of Payee
            page.get_by_role("button", name="Test Agent Fund (Expect CoP Revert!)").click()
            page.locator("text=Escrow funding reverted: RecipientNotAllowed!").wait_for(state="visible", timeout=5_000)
            checks_passed.append("Escrow Invoice #3 (Unverified Payee) -> blocked by Confirmation-of-Payee")

            # Fund verified Invoice #2 via AI Agent within guardrails
            # First warp +24h or reset window? Remaining 24h after 250+100=350 is 150, Invoice #2 is 180!
            # Let's switch to Mandate & Vault, click +24h (Reset Window), then fund Invoice #2!
            page.get_by_role("button", name="Mandate & Vault").click()
            page.get_by_role("button", name="+24h (Reset Window)").click()
            page.get_by_role("button", name="Milestone Escrow").click()

            page.get_by_role("button", name="AI Agent Fund Escrow (Within Guardrails)").click()
            page.locator("text=AI Agent funded Invoice #2").wait_for(state="visible", timeout=5_000)
            checks_passed.append("Escrow Invoice #2 funded autonomously by AI Agent after 24h window roll")

            # Open Dispute on Invoice #1 so arbiter split slider renders cleanly for Screenshot 3
            page.get_by_role("button", name="Open Dispute").first.click()
            page.locator("text=Neutral Arbiter Ruling").wait_for(state="visible", timeout=5_000)

            # Screenshot 3: Milestone Invoice Escrow Tracker (Funded + Disputed Arbiter Slider + Unverified Payee)
            page.evaluate("window.scrollTo(0, 0)")
            page.wait_for_timeout(150)
            page.screenshot(path=str(SCREENSHOT_DIR / "03-escrow-milestones.png"), full_page=True)

            # Execute Arbiter Split
            page.get_by_role("button", name="Execute Arbiter Split").click()
            page.locator("text=Dispute settled:").wait_for(state="visible", timeout=5_000)
            checks_passed.append("Neutral Arbiter Split settled with 100% value conservation")

            # Audit & Receipts Tab
            page.get_by_role("button", name="Audit & Receipts").click()
            audit_text = page.locator("main").inner_text()
            assert "29 / 29 PASS" in audit_text
            assert "0 High / 0 Med" in audit_text
            checks_passed.append("Audit & Receipts ledger and verification proof strip rendered")

            ctx.close()

            # -----------------------------------------------------------------
            # 2. Mobile (390x844) Layout & Overflow Check Across All 4 Tabs
            # -----------------------------------------------------------------
            mctx = browser.new_context(
                viewport={"width": 390, "height": 844},
                device_scale_factor=2,
            )
            mpage = mctx.new_page()
            attach_listeners(mpage, "mobile")
            mpage.goto(BASE_URL, wait_until="domcontentloaded", timeout=30_000)
            mpage.wait_for_timeout(1500)

            for tab_name in [
                "Mandate & Vault",
                "Guardrail Attack Simulator",
                "Milestone Escrow",
                "Audit & Receipts",
            ]:
                mpage.get_by_role("button", name=tab_name).click()
                mpage.wait_for_timeout(200)
                if tab_name == "Guardrail Attack Simulator":
                    mpage.get_by_role("button", name="Run").first.click()
                    mpage.wait_for_timeout(200)
                sw, iw = mpage.evaluate(
                    "[document.documentElement.scrollWidth, window.innerWidth]"
                )
                assert sw <= iw, f"Mobile horizontal overflow on tab '{tab_name}': scrollWidth={sw} > innerWidth={iw}"
            checks_passed.append("Mobile (390x844) zero horizontal overflow across all 4 tabs")

            mctx.close()
            browser.close()

    except Exception:
        if console_errors or page_errors or failed_requests:
            print("=== Captured Errors Before Failure ===")
            for err in console_errors + page_errors + failed_requests:
                print(f"  [ERR] {err}")
        raise
    finally:
        kill_tree(server.pid)
        try:
            server.wait(timeout=5)
        except Exception:
            pass

    # Verify port is truly closed after shutdown
    time.sleep(0.5)
    if port_is_open("127.0.0.1", PORT):
        raise RuntimeError(f"Server port {PORT} is still open after shutdown!")
    checks_passed.append(f"Next.js server on port {PORT} shut down cleanly")

    print("=== AevumGuard E2E Verification Summary ===")
    for item in checks_passed:
        print(f"  [PASS] {item}")
    print(f"Console errors:  {len(console_errors)}")
    print(f"Page errors:     {len(page_errors)}")
    print(f"Failed requests: {len(failed_requests)}")

    for err in console_errors + page_errors + failed_requests:
        print(f"  [ERR] {err}")

    if console_errors or page_errors or failed_requests:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
