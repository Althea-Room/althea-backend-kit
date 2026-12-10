# VPS Crash Prevention Checklist (RAM / Swap / Disk)

Canonical copy: `althea-fleet-monitor/docs/vps-crash-prevention-checklist.md`.
Installer: `althea-fleet-monitor/scripts/althea-vps-self-maintenance.sh`.

## Why this exists — incident 2026-12-10 (00:32–00:55 PST)

- `vps-a8413b2d` (Coolify + fleet monitor) hosts Coolify, 3 app containers, a **second SonarQube stack**, and self-hosted runner `althea-org-runner-3`.
- A CI job started at 08:32 UTC; its `MainThread` process (user `github-runner`) grew to **3.2 GB RSS**. Together with SonarQube (~1.6 GB), that filled the **7.6 GiB RAM and 3.8 GiB zram swap to 100%**.
- The kernel thrashed swap (load average ~104, CPU ~100%). `tailscaled` and the network stack stalled at 08:44 UTC, and journald failed with `No space left on device` because it couldn't allocate memory.
- The fleet monitor runs on that same box and lost Tailscale, so it paged **all 7 healthy servers as DOWN**. That was a false-positive cascade.
- The kernel OOM killer eventually killed the job and the box came back **without a reboot**.
- The same audit found `ovh-b75f19aa` (Automation) at **99% disk**: 15.5 GB of unused Docker images.

## Fleet baseline (every node — enforced by the installer)

- [ ] `earlyoom` is active: `systemctl is-active earlyoom`. It kills a runaway process (CI jobs and JVMs first) before RAM and swap both hit zero. It never targets `tailscaled`, `sshd`, `dockerd`, `containerd`, `postgres`, `pgbouncer`, `caddy`, `cloudflared` or `traefik`.
- [ ] `tailscaled`, `ssh` and `althea-node-telemetry` have `OOMScoreAdjust=-900` (`/etc/systemd/system/<unit>.d/oom-protect.conf`).
- [ ] journald is capped (`/etc/systemd/journald.conf.d/althea-size.conf`): `SystemMaxUse=500M`, `SystemKeepFree=2G`, `MaxRetentionSec=14day`.
- [ ] Docker log rotation is set in `/etc/docker/daemon.json`: `"log-driver": "json-file"`, `"max-size": "10m"`, `"max-file": "3"`. The installer creates `daemon.json` only when it is absent and never restarts dockerd; the settings apply to containers created after the next planned docker restart.
- [ ] `althea-self-cleanup.timer` is active. It runs daily at 04:30 and prunes images and build cache older than 7 days, so recent rollback images stay.
- [ ] `althea-disk-guard.timer` is active. It runs hourly and only acts when `/` is at 80% or more: it prunes all unused images and build cache and vacuums journald. It logs `crit` if the disk is still at 90% or more afterwards.
- [ ] Self-hosted runner services `actions.runner.*` have cgroup memory caps (`MemoryHigh`, `MemoryMax`, `MemorySwapMax=512M`): 3G max on 8 GB nodes, 1.5G max on 4 GB nodes.
- [ ] Swap exists (`swapon --show`) and is not permanently above 50% used.

Install or refresh on a node (idempotent, no reboot, no container restarts):

```powershell
scp scripts/althea-vps-self-maintenance.sh <alias>:/tmp/asm.sh
ssh <alias> "sudo bash /tmp/asm.sh install; rm -f /tmp/asm.sh"
```

Audit one node: `ssh <alias> "sudo bash /tmp/asm.sh status"`. Copy the script to the node first.

## Backend repo / deploy checklist (before every new service or compose change)

- [ ] Every app/worker container has a memory limit (`mem_limit` / `deploy.resources.limits.memory`, or a Coolify resource limit). Nothing runs unbounded.
- [ ] Node.js services set `NODE_OPTIONS=--max-old-space-size=<~75% of container limit>`.
- [ ] JVM services (SonarQube, Elasticsearch) have an explicit `-Xmx` and a container memory cap.
- [ ] Each Postgres instance's `shared_buffers` + `work_mem × max_connections` fits in about 40% of host RAM. Use pgbouncer instead of raising `max_connections`.
- [ ] Docker builds run in CI or on the runner, never on a production backend node. Build cache is pruned by the timers above.
- [ ] Don't put a heavy workload (CI runner, SonarQube, load tests, `/tmp/althea-bench`) on a node that also runs the fleet monitor, Coolify, or a production database without a cgroup cap.
- [ ] After deploy: `free -m` shows available memory ≥ 25% and `df -h /` shows disk < 70%.

## Fleet monitor rules (avoid false "everything is DOWN" pages)

- [ ] If every peer fails at the same moment, treat it as a **monitor-host network/Tailscale fault**. Check `tailscale status` and `free -m` on the monitor host (`ovh-a8413b2d`) before touching the other servers.
- [ ] Planned follow-up: add a self-check / quorum gate to `althea-fleet-monitor` so this case sends one "monitor host degraded" alert instead of N "DOWN" alerts. Long-term, move the monitor off the Coolify/CI box.

## Triage when a node looks DOWN

1. `tailscale ping <tailscale-ip>` from your machine **and** from another node.
2. If SSH is unreachable, open the OVH Control Panel → VPS → **KVM console**. **Do not reboot first.** Check the console for `Out of memory: Killed process` or `No space left on device`.
3. In the KVM shell: `free -h; df -h /; ps -eo pid,%mem,rss,comm --sort=-%mem | head -12`. Use this `ps` form; `ps aux` can hang while the box is thrashing swap.
4. Disk full: `docker image prune -af; docker builder prune -af; journalctl --vacuum-size=300M`.
5. RAM exhausted: kill the top non-critical process (a CI job or JVM) and let `tailscaled` recover. Reboot only if the console itself doesn't respond.
6. Afterwards, check where the box stands: `sudo bash althea-vps-self-maintenance.sh status`.
