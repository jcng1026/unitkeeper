# Server Runbook 1 — Preparing the spare PC (Sprint 0, Windows 11 Enterprise)

| Field | Value |
|---|---|
| Purpose | Make the spare PC the UnitKeeper server **while keeping Windows and your own account for everyday use** (CR-005): BitLocker, Docker Desktop, private access over Tailscale |
| Machine | Windows 11 **Enterprise**, one Windows account (your everyday account), running 24/7 (confirmed 2026-11-21) |
| Who | The Owner, at the machine |
| Status | **Done 2026-11-21.** Not an evaluation copy, not managed by an organisation, all sections completed as written |
| Time | About 1 hour, plus one encryption pass that runs in the background |
| Related | [Architecture §7, ADR-017](../03-design/architecture.md) · [Security design §4.5–4.6, SD-01/SD-02, T21](../03-design/security-design.md) · Feasibility risks R-14, R-15 |
| Next | Runbook 2 (Phase 6): the app stack, Tailscale Serve HTTPS, nightly backups and the restore drill |

> **What a full-stack developer does here:** prepares the machine the code will run on, and writes down
> every step so the server can be rebuilt by following this page. If you have to improvise a step, add it
> here afterwards: a runbook only helps if it matches reality.

**The plan in one sentence.** The PC runs 24/7 with **your everyday account signed in**; Docker Desktop runs
in that account and starts UnitKeeper; you keep using the PC normally and shut it down when you want the
server off.

**The one rule to remember:** UnitKeeper runs only while your account is signed in. Lock the PC (Win+L)
whenever you step away, but never **sign out**. After a power cut or a restart, sign in again and UnitKeeper
starts by itself (R-15).

Tick each box as you go.

---

## 0. Before you start

- [x] Edition: **Windows 11 Enterprise** (BitLocker, Group Policy and Remote Desktop are all available).
- [ ] **Not an evaluation copy.** In **Terminal (Admin)** run `slmgr /dli`. If the name contains *Evaluation*,
      Windows stops working properly after its 90-day trial. Stop and tell me: the server needs a permanently
      licensed Windows.
- [ ] **Not managed by an employer or school.** Settings → Accounts → **Access work or school** should list no
      connected organisation. If one is listed, that organisation's IT can control BitLocker (and hold its
      recovery key), updates and software on this PC, and may be able to reach the renter data. Stop and tell me
      before going further.
- [ ] **TPM 2.0:** press Win+R, type `tpm.msc`. Expect *"The TPM is ready for use"* and *Specification Version 2.0*.
      Not there → stop and tell me (SD-01).
- [ ] RAM ______ GB (8 GB minimum, 16 GB comfortable) and an SSD (Settings → System → Storage).
- [ ] Back up anything important on the PC before encrypting it.
- [ ] Your Windows account has a **strong password** (not just a 4-digit PIN). It now guards the renter data.
- [ ] Paper and a pen for one recovery key.

## 1. Firmware (BIOS/UEFI) settings

Open the firmware setup at power-on (often F2, Del or F10).

- [ ] **TPM / PTT / fTPM: Enabled.** **Secure Boot: Enabled.**
- [ ] *Optional:* **Restore on AC power loss: Power On**. After a power cut the PC then comes back to the lock
      screen by itself, so you can sign in remotely (§5) instead of having to press the power button.
- [ ] **Firmware/supervisor password: set**, saved in your password manager.

## 2. Always on, and no surprise restarts

In **Terminal (Admin)**:

```powershell
powercfg /change standby-timeout-ac 0     # never sleep on mains power
powercfg /hibernate off                  # no hibernation
powercfg /change monitor-timeout-ac 10   # the screen may still turn off
```

- [ ] Laptop? Control Panel → Power Options → *Choose what closing the lid does* → **Do nothing** (plugged in).
- [ ] Settings → Windows Update → install everything pending and restart once.
- [ ] Stop Windows restarting by itself for updates while you're signed in. Run `gpedit.msc` →
      Computer Configuration → Administrative Templates → Windows Components → Windows Update →
      **Manage end user experience** →
  - **No auto-restart with logged on users for scheduled automatic updates installations** → *Enabled*.
  - **Configure Automatic Updates** → *Enabled*, option **4 – Auto download and schedule the install**, every day at 03:00.

  Updates still download and install automatically (NFR-OPS-003). When Windows says a restart is needed,
  **you** restart at a time that suits you, then sign in again. Do it at least weekly: security updates only
  take effect after the restart.

## 3. BitLocker with TPM (SD-01)

- [ ] Control Panel → System and Security → **BitLocker Drive Encryption** → *Turn on BitLocker* for C:.
- [ ] Save the **recovery key**: *Print* it (or write the 48 digits on paper) **and** save a copy in your
      password manager. Keep the paper with the backup password (SD-02), away from the PC. Without it, a
      failed TPM unlock means the data is gone.
- [ ] Choose *Encrypt entire drive* and *New encryption mode*. Let it finish in the background.
- [ ] Check in **Terminal (Admin)**:
  ```powershell
  manage-bde -status C:
  ```
  Expect *Protection Status: Protection On* and *Key Protectors: TPM* and *Numerical Password*.

## 4. Docker Desktop

- [ ] Download Docker Desktop for Windows from docker.com and install it, keeping
      *Use WSL 2 instead of Hyper-V* ticked. Restart if asked.
- [ ] Open Docker Desktop, accept the terms, skip sign-in.
- [ ] Settings → General → tick **Start Docker Desktop when you sign in to your computer**, so signing in is all
      it takes to bring UnitKeeper back after a restart.
- [ ] Keep Docker from taking all the RAM while you use the PC: create `%USERPROFILE%\.wslconfig` with
  ```ini
  [wsl2]
  memory=4GB
  ```
  (Use 6GB if the PC has 16 GB.) Then in Terminal: `wsl --shutdown`, and restart Docker Desktop.
- [ ] Test in Terminal: `docker run --rm hello-world` prints "Hello from Docker!".

## 5. Tailscale (private access) and remote sign-in

- [ ] Install **Tailscale for Windows** from tailscale.com/download and sign in with your Tailscale account.
- [ ] Tailscale tray icon → Preferences → tick **Run unattended**, so it stays connected even before you sign
      in after a restart.
- [ ] In the Tailscale admin console: rename the machine **`unitkeeper-server`**, **disable key expiry** for it,
      turn on **MagicDNS** and **HTTPS certificates** (Phase 6 serves `https://unitkeeper-server.<tailnet>.ts.net`, ADR-013).
- [ ] From your dev PC (also on Tailscale): `ping unitkeeper-server` answers.
- [ ] *Optional: sign in remotely after a power cut*, so UnitKeeper isn't down until you're home:
  - Settings → System → **Remote Desktop** → On.
  - **Terminal (Admin)**, to allow Remote Desktop from Tailscale addresses only:
    ```powershell
    Get-NetFirewallRule -DisplayGroup "Remote Desktop" | Set-NetFirewallRule -RemoteAddress 100.64.0.0/10
    ```
  - From your dev PC or phone (both on Tailscale), connect with Remote Desktop to `unitkeeper-server`. To leave,
    **close the window**; don't sign out. Closing keeps your session, and UnitKeeper, running.

## 6. Firewall

- [ ] Settings → Privacy & security → Windows Security → Firewall & network protection: **on** for Domain,
      Private and Public networks. Mark your home network as **Private**.
- [ ] Your router has **no** port forwarding to this PC.
- [ ] Remote Desktop: either off, or limited to Tailscale addresses as in §5.

## 7. Everyday-use rules (R-14)

Your everyday account now also holds the renter data, so these habits are the main protection:

- [ ] **Windows Security** (antivirus) and **User Account Control** stay on (Control Panel → User Accounts →
      *Change User Account Control settings*: the default level or higher).
- [ ] Keep Windows and your browser updated; don't run downloads you don't trust.
- [ ] Lock with **Win+L** when you step away. Never **Sign out**: that stops Docker and UnitKeeper.
- [ ] To turn the server off: just shut the PC down. Everything starts again when you sign in.

## 8. The backup USB drive (prepare only)

- [ ] Plug in the USB backup drive and note its drive letter: ____ . Phase 6 sets up nightly encrypted
      **restic** backups to it (NFR-BAK-001). Backups only run while you're signed in.

## 9. Done: record and report

- [ ] Paper (away from the PC): BitLocker recovery key. Later: restic password (SD-02).
- [ ] Password manager: Windows and firmware passwords, BitLocker recovery key, Tailscale account.
- [ ] Tell me: the `manage-bde` result (§3), `hello-world` (§4), the ping in §5, and anything you did
      differently. I'll update this runbook to match.

## Troubleshooting

| Symptom | Likely cause | What to do |
|---|---|---|
| UnitKeeper is down | Nobody signed in (restart, power cut, or signed out) | Sign in at the PC or over Remote Desktop (§5) |
| BitLocker asks for the recovery key at boot | Firmware/Secure Boot setting changed, or a BIOS update | Type the 48-digit key; BitLocker re-seals to the TPM on its own |
| Docker Desktop doesn't start after sign-in | The auto-start box unticked | §4: tick *Start Docker Desktop when you sign in* again |
| Windows keeps asking to restart | Updates installed, waiting for you | Restart when convenient, then sign in (§2) |
| The PC feels slow during everyday use | WSL using too much memory | Lower `memory=` in `.wslconfig` (§4) |
| Can't reach the PC from the dev PC | Tailscale not running unattended, or key expired | §5: *Run unattended* on; key expiry disabled in the admin console |
