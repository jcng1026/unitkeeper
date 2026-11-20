# Server Runbook 1 — Preparing the spare PC (Sprint 0)

| Field | Value |
|---|---|
| Purpose | Turn the spare PC into the UnitKeeper server: Ubuntu Server 24.04 LTS, encrypted disk that unlocks with the TPM (SD-01), private access over Tailscale, Docker ready |
| Who | The Owner, at the machine (keyboard + screen needed until SSH works) |
| Time | About 2 hours |
| Related | [Architecture §7](../03-design/architecture.md) · [Security design §4.5–4.6, SD-01/SD-02](../03-design/security-design.md) |
| Next | Runbook 2 (Phase 6): the app stack, Tailscale Serve HTTPS, nightly backups and the restore drill |

> **What a full-stack developer does here:** prepares the machine the code will run on, and writes down
> every step so the server can be rebuilt from scratch by following this page. If you have to improvise a
> step, add it here afterwards: a runbook only helps if it matches reality.

Tick each box as you go. Commands run on the **server** unless marked *(dev PC)*.

---

## 0. Before you start

- [ ] Copy anything you want to keep off the spare PC. **The disk will be wiped.**
- [ ] Check it has a TPM 2.0 chip: while it still runs Windows, press Win+R, type `tpm.msc`. It should say
      *"The TPM is ready for use"* and *Specification Version: 2.0*. **No TPM 2.0:** stop and tell me; SD-01
      then falls back to typing a passphrase at boot.
- [ ] At least 8 GB RAM and an SSD (System → About in Windows). Note the RAM, disk size and CPU here: ______
- [ ] An Ethernet cable to your router (more reliable than Wi-Fi for a server).
- [ ] A USB stick of at least 4 GB for the installer, and paper and a pen. You'll write down one passphrase.

## 1. Make the installer USB *(dev PC)*

- [ ] Download **Ubuntu Server 24.04.x LTS** (64-bit) from `ubuntu.com/download/server`.
- [ ] Check the download against the SHA256 checksum published on the same page:
  ```powershell
  Get-FileHash .\ubuntu-24.04*-live-server-amd64.iso -Algorithm SHA256
  ```
- [ ] Write it to the USB stick with a tool such as Rufus or balenaEtcher (your choice; install it yourself).

## 2. Firmware (BIOS/UEFI) settings on the spare PC

Open the firmware setup at power-on (often F2, Del or F10; it varies by maker).

- [ ] **TPM / PTT / fTPM: Enabled.**
- [ ] **Secure Boot: Enabled.** The TPM unlock is tied to Secure Boot (PCR 7), so booting another operating
      system from USB cannot unlock the disk.
- [ ] **Restore on AC power loss: Power On** (sometimes "After power failure"). The server comes back by
      itself after a power cut (NFR-AVL-001).
- [ ] **Firmware/supervisor password: set** (security design SD-01 mitigations). Store it in your password manager.
- [ ] Boot order: USB first for now.

## 3. Install Ubuntu Server

Boot from the USB and follow the installer:

- [ ] Language and keyboard: English (keyboard to match yours).
- [ ] Network: the Ethernet connection should get an address automatically (DHCP).
- [ ] Storage: **Use an entire disk** → tick **Set up this disk as an LVM group** → tick
      **Encrypt the LVM group with LUKS** → enter a long **recovery passphrase**.
  - [ ] **Write the recovery passphrase on paper** and keep it with the backup password (SD-02), away from
        the server. Without it, a failed TPM unlock means the data is gone.
- [ ] Profile: your name, server name **`unitkeeper-server`**, a username, and a strong password (save it in
      your password manager).
- [ ] Ubuntu Pro: skip. **Install OpenSSH server: yes.** Don't import SSH keys. Featured snaps: none.
- [ ] Reboot when asked, remove the USB, and type the LUKS passphrase at the prompt (this time only).

## 4. First login: updates

```bash
sudo apt update && sudo apt full-upgrade -y
sudo dpkg-reconfigure --priority=low unattended-upgrades   # answer Yes: automatic security updates (NFR-OPS-003)
timedatectl                                                # "System clock synchronized: yes", time zone UTC is correct
```

The server deliberately stays on UTC; the app does all business dates in Malaysia time itself
(architecture §8).

## 5. Unlock the disk with the TPM (SD-01)

Ubuntu 24.04's boot system (initramfs-tools) unlocks LUKS with the TPM through **Clevis**.

```bash
sudo apt install -y clevis clevis-luks clevis-tpm2 clevis-initramfs
lsblk -f                      # find the partition whose FSTYPE is crypto_LUKS, e.g. nvme0n1p3 or sda3
```

```bash
# Replace /dev/nvme0n1p3 with the crypto_LUKS partition from lsblk. It asks for the recovery passphrase.
sudo clevis luks bind -d /dev/nvme0n1p3 tpm2 '{"pcr_ids":"7"}'
sudo update-initramfs -u -k all
sudo reboot
```

- [ ] The server boots **without** asking for the passphrase.
- [ ] Check the binding: `sudo clevis luks list -d /dev/nvme0n1p3` shows a `tpm2` entry.

> If a firmware update or a Secure Boot change makes it ask for the passphrase again, that is the
> protection working: type the paper passphrase, then rerun the `clevis luks bind` and `update-initramfs` lines.

## 6. Tailscale (private access)

Follow Tailscale's official Linux install instructions (tailscale.com/download/linux; Ubuntu uses their apt
repository). Then:

```bash
sudo tailscale up            # opens a login link: sign in with your Tailscale account
tailscale ip -4              # note the 100.x.y.z address: ______
```

- [ ] In the Tailscale admin console: name the machine `unitkeeper-server`, **disable key expiry** for it
      (a server must not drop off the network after 180 days), enable **MagicDNS** and **HTTPS certificates**
      (Phase 6 uses these for `https://unitkeeper-server.<tailnet>.ts.net`, ADR-013).
- [ ] Install Tailscale on your dev PC and phone with the same account; check `ping unitkeeper-server` works
      from the dev PC.

## 7. SSH with a key, over Tailscale only

*(dev PC)* create a key once and copy it to the server:

```powershell
ssh-keygen -t ed25519 -C "unitkeeper-admin"
```

```powershell
type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh <username>@unitkeeper-server "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
```

- [ ] `ssh <username>@unitkeeper-server` logs in **without** asking for the password.

Then on the server, turn off password logins:

```bash
sudo tee /etc/ssh/sshd_config.d/10-unitkeeper.conf >/dev/null <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF
sudo sshd -t && sudo systemctl reload ssh
```

- [ ] From a **new** dev-PC terminal, `ssh` still works with the key. (Keep your first session open until it does.)

## 8. Firewall: nothing in except over Tailscale

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow in on tailscale0
sudo ufw enable
sudo ufw status verbose
```

- [ ] `status` shows *deny (incoming)* and *ALLOW IN on tailscale0*.
- [ ] Your router has **no** port forwarding to this PC (security design §4.6).

## 9. Docker Engine

Install Docker Engine from Docker's official apt repository, following **docs.docker.com → Install Docker
Engine on Ubuntu** (the "Install using the apt repository" section). Then:

```bash
sudo usermod -aG docker $USER      # log out and back in afterwards
docker run --rm hello-world
docker compose version
```

## 10. The backup USB drive (prepare only)

- [ ] Plug in the USB backup drive. `lsblk -f` shows it, e.g. `sdb1`.
- [ ] Phase 6 formats it, mounts it at `/mnt/usb` and sets up nightly encrypted **restic** backups (NFR-BAK-001).
      Nothing to do now beyond checking the server sees it.

## 11. Done: record and report

- [ ] Paper (kept away from the server): LUKS recovery passphrase. Later: restic password (SD-02).
- [ ] Password manager: server user password, firmware password, Tailscale account.
- [ ] Tell me the results of the checks in sections 5, 6, 7 and 8, plus anything you had to do differently.
      I'll update this runbook so it matches what you actually did.

## Troubleshooting

| Symptom | Likely cause | What to do |
|---|---|---|
| Asks for the LUKS passphrase at every boot | TPM binding missing, or PCR 7 changed | Type the paper passphrase; rerun section 5 |
| `clevis luks bind` fails with a TPM error | TPM disabled in firmware | Section 2: enable TPM/PTT/fTPM |
| Can't `ssh` after section 7 | Key not in `authorized_keys`, or typo in the config | Use the server keyboard; `sudo rm /etc/ssh/sshd_config.d/10-unitkeeper.conf`, reload ssh, redo section 7 |
| Can't reach the server at all after section 8 | ufw enabled before Tailscale was up | At the keyboard: `sudo ufw disable`, check `tailscale status`, redo section 8 |
| Server stays off after a power cut | Firmware setting | Section 2: Restore on AC power loss → Power On |
