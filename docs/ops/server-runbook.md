# Server Runbook 1 — Preparing the spare PC (Sprint 0, Windows)

| Field | Value |
|---|---|
| Purpose | Make the spare PC the UnitKeeper server **while keeping Windows for everyday use** (CR-005): BitLocker, a dedicated server account, Docker Desktop, private access over Tailscale |
| Who | The Owner, at the machine |
| Time | About 1½–2 hours, including one encryption pass that runs in the background |
| Related | [Architecture §7, ADR-017](../03-design/architecture.md) · [Security design §4.5–4.6, SD-01/SD-02, T21](../03-design/security-design.md) · Feasibility risks R-14, R-15 |
| Next | Runbook 2 (Phase 6): the app stack, Tailscale Serve HTTPS, nightly backups and the restore drill |

> **What a full-stack developer does here:** prepares the machine the code will run on, and writes down
> every step so the server can be rebuilt by following this page. If you have to improvise a step, add it
> here afterwards: a runbook only helps if it matches reality.

**The plan in one picture.** One Windows PC, three accounts:

| Account | Type | Used for |
|---|---|---|
| `uk-admin` | Administrator | Installing and changing things. Nothing else, no browsing |
| `uk-server` | **Standard** | Runs Docker Desktop and UnitKeeper. Signs in by itself at boot and locks at once. Never used by hand |
| Your everyday account | **Standard** | Normal use of the PC: browsing, documents, downloads |

Docker Desktop only runs while a user is signed in, so `uk-server` stays signed in in the background while
you use your own account (Windows' "Switch user"). A standard account can't read another account's files, so
your everyday browsing can't reach the renter data (risks R-14, R-15).

Tick each box as you go.

---

## 0. Before you start

- [ ] **Which Windows edition?** Settings → System → About → *Windows specifications* → **Edition**:
      ______ (Windows 11 **Pro** is needed for BitLocker in §4. **Home**: see the note in §4.)
- [ ] **TPM 2.0:** press Win+R, type `tpm.msc`. Expect *"The TPM is ready for use"* and *Specification Version 2.0*.
      Not there → stop and tell me (SD-01).
- [ ] RAM ______ GB (8 GB minimum, 16 GB comfortable) and an SSD (Settings → System → Storage).
- [ ] Back up anything important on the PC before encrypting it.
- [ ] An Ethernet cable to the router if possible, and paper and a pen for one recovery key.

## 1. Firmware (BIOS/UEFI) settings

Open the firmware setup at power-on (often F2, Del or F10).

- [ ] **TPM / PTT / fTPM: Enabled.** **Secure Boot: Enabled.**
- [ ] **Restore on AC power loss: Power On** (sometimes "After power failure"), so the server comes back by
      itself after a power cut (NFR-AVL-001).
- [ ] **Firmware/supervisor password: set**, saved in your password manager.

## 2. Accounts

Signed in with your current account (it is probably an administrator):

- [ ] Settings → Accounts → **Other users** → *Add account* → *I don't have this person's sign-in information* →
      *Add a user without a Microsoft account* → name **`uk-admin`**, strong password. Then *Change account type*
      → **Administrator**.
- [ ] Same steps for **`uk-server`** (strong password, kept in your password manager), type **Standard user**.
- [ ] Sign out, sign in as `uk-admin`, then change **your everyday account** to **Standard user**
      (Settings → Accounts → Other users → your account → *Change account type*).
      From now on, installs ask for the `uk-admin` password: that prompt is the protection working.

## 3. Always on, and updates at night

As `uk-admin`, in **Terminal (Admin)**:

```powershell
powercfg /change standby-timeout-ac 0     # never sleep on mains power
powercfg /hibernate off                  # no hibernation
powercfg /change monitor-timeout-ac 10   # the screen may still turn off
```

- [ ] Laptop? Control Panel → Power Options → *Choose what closing the lid does* → **Do nothing** (plugged in).
- [ ] Settings → Windows Update → install everything pending and restart once.
- [ ] Restart window, so updates never restart the PC during the 09:00 reminder run or the 02:00 backup:
  - **Pro:** `gpedit.msc` → Computer Configuration → Administrative Templates → Windows Components → Windows
    Update → Manage end user experience → **Configure Automatic Updates** → Enabled, option **4 – Auto
    download and schedule the install**, every day at **03:00**.
  - **Home:** Settings → Windows Update → Advanced options → **Active hours** → Manually, **05:00 to 23:00**.
    (Restarts can then happen 23:00–05:00; a backup interrupted at 02:00 is reported and retried the next night.)

## 4. Disk encryption with TPM (SD-01)

**Windows 11 Pro: BitLocker**

- [ ] As `uk-admin`: Control Panel → System and Security → **BitLocker Drive Encryption** → *Turn on BitLocker* for C:.
- [ ] Save the **recovery key**: *Print* it (or write the 48 digits on paper) **and** save a copy in your
      password manager. Keep the paper with the backup password (SD-02), away from the PC. Without it, a
      failed TPM unlock means the data is gone.
- [ ] Choose *Encrypt entire drive* and *New encryption mode*. Let it finish in the background.
- [ ] Check in **Terminal (Admin)**:
  ```powershell
  manage-bde -status C:
  ```
  Expect *Protection Status: Protection On* and *Key Protectors: TPM* and *Numerical Password*.

**Windows 11 Home:** look for Settings → Privacy & security → **Device encryption**. If it's there, turn it on;
the recovery key is saved to your Microsoft account automatically. Also copy it to paper from
`account.microsoft.com/devices/recoverykey`. **If Device encryption isn't listed**, stop here and tell me:
the options are upgrading to Pro (BitLocker) or accepting an unencrypted server, which the security design
doesn't allow for renter data.

## 5. Docker Desktop for the `uk-server` account

As `uk-admin`:

- [ ] Download Docker Desktop for Windows from docker.com and install it **for all users**, keeping
      *Use WSL 2 instead of Hyper-V* ticked. Restart if asked.
- [ ] Let `uk-server` use Docker, in **Terminal (Admin)**:
  ```powershell
  net localgroup docker-users uk-server /add
  ```

Sign out of `uk-admin`, then sign in as **`uk-server`** (the only time you'll use it by hand):

- [ ] Open Docker Desktop, accept the terms, skip sign-in.
- [ ] Settings → General → tick **Start Docker Desktop when you sign in to your computer**.
- [ ] Keep Docker from taking all the RAM: in `uk-server`, create `%USERPROFILE%\.wslconfig` with
  ```ini
  [wsl2]
  memory=4GB
  ```
  (Use 6GB if the PC has 16 GB.) Then in Terminal: `wsl --shutdown`, and restart Docker Desktop.
- [ ] Test in Terminal: `docker run --rm hello-world` prints "Hello from Docker!".

## 6. Sign in automatically, then lock at once (ADR-017, R-15)

As `uk-admin`:

- [ ] Download **Autologon** from Microsoft Sysinternals (learn.microsoft.com → Sysinternals → Autologon) and run
      it: user **`uk-server`**, its password, *Enable*. Autologon stores the password encrypted by Windows
      instead of in plain text.
- [ ] Open **Task Scheduler** → *Create Task*:
  - General: name `Lock after auto sign-in`; *Change User or Group* → `uk-server`; *Run only when user is logged on*.
  - Triggers: *At log on* → *Specific user* `uk-server`.
  - Actions: *Start a program* → `rundll32.exe`, arguments `user32.dll,LockWorkStation`.
- [ ] **Test:** restart the PC. It should sign `uk-server` in by itself and land on the lock screen within a
      few seconds. Then sign in as your everyday account from that lock screen. `uk-server` keeps running.

## 7. Tailscale (private access)

As `uk-admin`:

- [ ] Install **Tailscale for Windows** from tailscale.com/download and sign in with your Tailscale account.
- [ ] Tailscale tray icon → Preferences → tick **Run unattended**, so it stays connected whoever is signed in.
- [ ] In the Tailscale admin console: rename the machine **`unitkeeper-server`**, **disable key expiry** for it,
      turn on **MagicDNS** and **HTTPS certificates** (Phase 6 serves `https://unitkeeper-server.<tailnet>.ts.net`, ADR-013).
- [ ] From your dev PC (also on Tailscale): `ping unitkeeper-server` answers.

## 8. Firewall and remote administration

- [ ] Settings → Privacy & security → Windows Security → Firewall & network protection: **on** for Domain,
      Private and Public networks. Mark your home network as **Private**.
- [ ] Your router has **no** port forwarding to this PC.
- [ ] Remote Desktop **off** (Settings → System → Remote Desktop), unless you decide to use it, in which case
      only from Tailscale addresses, as below.
- [ ] *Optional, recommended:* remote administration with SSH over Tailscale. As `uk-admin` in **Terminal (Admin)**:
  ```powershell
  Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0
  Set-Service sshd -StartupType Automatic; Start-Service sshd
  # Only accept SSH from Tailscale addresses
  Set-NetFirewallRule -Name "OpenSSH-Server-In-TCP" -RemoteAddress 100.64.0.0/10
  ```
  Then from the dev PC: `ssh uk-admin@unitkeeper-server`. Key-only login comes in Phase 6.

## 9. Everyday-use rules (R-14)

- [ ] Use **your everyday (standard) account** for browsing, documents and downloads.
- [ ] To leave `uk-server` running, use Start → your picture → **Switch user**. Never **Sign out** of `uk-server`:
      that stops Docker and UnitKeeper. Restarting is fine; it signs back in by itself.
- [ ] Use `uk-admin` only to install or change things, then sign out of it.
- [ ] Keep Windows Security (antivirus) on.

## 10. The backup USB drive (prepare only)

- [ ] Plug in the USB backup drive and note its drive letter: ____ . Phase 6 sets up nightly encrypted
      **restic** backups to it (NFR-BAK-001).

## 11. Done: record and report

- [ ] Paper (away from the PC): BitLocker recovery key. Later: restic password (SD-02).
- [ ] Password manager: `uk-admin`, `uk-server` and firmware passwords, BitLocker recovery key, Tailscale account.
- [ ] Tell me: the edition (§0), the `manage-bde` result (§4), whether the restart test in §6 worked, the ping
      in §7, and anything you did differently. I'll update this runbook to match.

## Troubleshooting

| Symptom | Likely cause | What to do |
|---|---|---|
| BitLocker asks for the recovery key at boot | Firmware/Secure Boot setting changed, or a BIOS update | Type the 48-digit key; BitLocker re-seals to the TPM on its own |
| After a restart, UnitKeeper is down | `uk-server` didn't sign in, or someone signed it out | Check Autologon (§6); sign in as `uk-server` once from the lock screen |
| Docker Desktop doesn't start in `uk-server` | Not in `docker-users`, or the auto-start box unticked | §5: rerun the `net localgroup` line as `uk-admin`; tick the setting again |
| The PC feels slow during everyday use | WSL using too much memory | Lower `memory=` in `uk-server`'s `.wslconfig` (§5) |
| Can't reach the PC from the dev PC | Tailscale not running unattended, or key expired | §7: *Run unattended* on; key expiry disabled in the admin console |
| The PC stays off after a power cut | Firmware setting | §1: Restore on AC power loss → Power On |
