# vmstatInfo

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE) [![Node.js 26](https://img.shields.io/badge/Node.js-26-339933?logo=nodedotjs&logoColor=white)](Containerfile) [![TypeScript 7](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)](package.json) [![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?logo=sqlite&logoColor=white)](src/store.ts) [![Podman Quadlet](https://img.shields.io/badge/Podman-Quadlet-892CA0?logo=podman&logoColor=white)](quadlet/)

## Table of Contents

- [What it does](#what-it-does)
- [Quick start](#quick-start)
  - [Install on any machine](#install-on-any-machine)
  - [With a recorder in the background](#with-a-recorder-in-the-background)
- [The four tabs](#the-four-tabs)
- [Keys](#keys)
- [How to read the graphs](#how-to-read-the-graphs)
- [The analysis](#the-analysis)
- [How it works](#how-it-works)
- [Data](#data)
- [Scripts](#scripts)
- [Security](#security)
- [Tests](#tests)
- [Limits](#limits)
- [Troubleshooting](#troubleshooting)
- [License](#license)

## What it does

vmstatInfo is a terminal UI for `vmstat`.

- A recorder runs `vmstat` every second and stores each line.
- The screen shows the raw numbers, four graphs and a plain-language analysis.
- You can go back in time and see what happened while you were not looking.
- While live, it also shows the processes that use the most CPU and memory.

An 80x24 screen, a few minutes after a heavy load:

```text
  1 Overview  2 Raw  3 Processes  4 Events     ● LIVE  15m  2026-12-28 13:12:30
 ✓ Healthy: nothing is under pressure
CPU 1%  ■ user 1  ■ sys 0  ■ wait 0      Tasks  ■ want CPU 0  ■ blocked 0
 100%                                       18
   50                                       12 ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
                   ▁▇▁  ▇                                    ▄  ▁▆
    0 ▆▃▃▂▇▄▂▁▃▃▆▁▃███▄▇█▂▁▄▁▄▁▁▁▁▁▁▁▁▁      0 ▄▁▂▁▃▂▁▁▂▁▃▁▃▆█▅▂██▂▁▂▁▄▁▁▁ ▁ ▁▁
Memory  ■ programs 2.8G  ■ cache 16G     Disk/s  ■ read 0K  ■ write 0K
  28G ▂▂▂▂▂▁▁▁▁▁▁▁▁▂▄▃▂▂▃▂                100M   ▇
  14G ████████████████████▇▆▅▆▅▅▅▅▅▅▅▅▅          ▂
      █████████████████████████████████      0 ▁▁█▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁
    0 ▄▄▄▄▄▄▄▃▃▄▃▃▃▄▆▅▄▄▆▄▃▄▃▄▃▃▃▃▃▃▃▃▃  swap  ▁▁█▂▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁ peak 33M/s
      2026-12-28 12:57:55      13:12:30        2026-12-28 12:57:55      13:12:30
Analysis of the last 60 s
Nothing unusual in the last minute.
  CPU     3% busy, about 0.4 of 12 cores
  Memory  25G of 28G still available (estimate)
  Disk    54K/s read, 366K/s written, no swapping

time     r b swpd    free buff    cache si so bi  bo   in   cs us sy id wa st gu
13:12:27 0 0    8 9649444 7516 16680536  0  0  0 290 5857 8953  6  2 92  0  0  0
13:12:28 0 0    8 9648036 7516 16680532  0  0  0   4 1101 1466  1  0 99  0  0  0
13:12:29 0 0    8 9649744 7516 16680536  0  0  0   0 1193 1624  1  0 99  0  0  0
 +/- time   ←→ move   Space pause   l live   t theme   ? help   q quit
```

[↑ Back to TOC](#table-of-contents)

## Quick start

There are two ways to use it. Each has its own recordings.

### Install on any machine

For 64-bit Linux on an Intel, AMD or ARM processor, from about RHEL 8, Debian 10 or Ubuntu 20.04 on. Alpine does not work. The machine needs no Podman, Node.js or `vmstat`, and no root.

#### On this computer

```bash
sh "release/vmstatinfo-installer.sh"
```

Open a new terminal and type `vmstatinfo`. Press `q` to quit.

#### On another machine, over the network

The other machine must accept SSH logins. In these commands, replace `user` with your user name there and `192.168.1.50` with its address. On that machine, `whoami` shows the name and `hostname -I` the address.

1. **On this computer**, copy the installer. Keep the quotes and everything after the `:`. Without the `:`, `scp` makes a copy on this computer and gives no error.

   ```bash
   scp "release/vmstatinfo-installer.sh" "user@192.168.1.50:vmstatinfo-installer.sh"
   ```

2. **On this computer**, check that it arrived. You should see one line with the file, about 94 MB.

   ```bash
   ssh "user@192.168.1.50" ls -lh "vmstatinfo-installer.sh"
   ```

3. **On this computer**, log in to the other machine:

   ```bash
   ssh "user@192.168.1.50"
   ```

4. **On the other machine**, install it without `sudo`, wait for `Done`, and log out:

   ```bash
   sh "vmstatinfo-installer.sh"
   exit
   ```

5. **On this computer**, open the screen of the other machine. When you are logged in there, `vmstatinfo` is enough.

   ```bash
   ssh -t "user@192.168.1.50" "~/.local/bin/vmstatinfo"
   ```

#### On another machine, with a USB stick

1. Copy `release/vmstatinfo-installer.sh` to the stick, and from the stick to your home folder on the other machine.
2. In a terminal there, run `sh ~/vmstatinfo-installer.sh`.
3. Open a new terminal and type `vmstatinfo`.

#### Update and remove

| To do | Command |
|-------|---------|
| Update | Copy a newer installer to the machine and run it in the same way |
| Remove the program, keep the recordings | `sh "vmstatinfo-installer.sh" --uninstall` |
| Remove the program and the recordings | `sh "vmstatinfo-installer.sh" --uninstall --purge` |

#### Good to know

- It installs in `~/.local/share/vmstatinfo`, with a link in `~/.local/bin`. If that folder is not in your `PATH`, the installer adds it to your shell's start file and tells you to open a new terminal.
- It records while a screen is open, and nothing keeps running after `q`. `vmstatinfo record` records without a screen until you stop it.
- The recordings are in `~/.local/state/vmstatinfo/`.
- `scripts/package.sh` builds the installer. It needs Podman on an Intel or AMD machine.

[↑ Back to TOC](#table-of-contents)

### With a recorder in the background

You need rootless Podman with Quadlet, and a systemd user session. `vmstat` and Node.js are inside the image.

```bash
git clone git@github.com:UncleJS/tool_vmstatInfo.git
cd tool_vmstatInfo
scripts/install.sh   # build the image, install the Quadlet units
scripts/start.sh     # start the recorder
scripts/tui.sh       # open the screen, q quits
```

The recorder keeps running after you close the screen. Once installed, it also starts when your systemd user session starts, even if you stopped it before.

[↑ Back to TOC](#table-of-contents)

## The four tabs

The top line shows the tabs, the state (`LIVE`, `PAUSED` or `NO DATA`), the graph time span and the date and time. The second line sums up the findings.

| Key | Tab | Shows |
|-----|-----|-------|
| `1` | Overview | Four graphs, the analysis of the last 60 s, and the latest raw rows. From 110 columns wide, also the top processes by CPU. |
| `2` | Raw | All `vmstat` columns, row by row, with an explanation of the selected column. Problem values are coloured. |
| `3` | Processes | Top processes by CPU (100% = one core) and by memory. Live only. |
| `4` | Events | Warnings and critical findings of the last 24 hours, newest first. `Enter` shows the graphs of the worst minute of an event. |

[↑ Back to TOC](#table-of-contents)

## Keys

| Key | Does |
|-----|------|
| `1` `2` `3` `4`, `Tab`, `Shift+Tab` | Change tab |
| `+` (or `=`), `-` | Overview: longer or shorter time in the graphs (5m, 15m, 1h, 6h, 24h; starts at 15m) |
| `←` `→` | Overview: move back or forward in time. Raw: choose a column |
| `↑` `↓` `PgUp` `PgDn` | Raw: move through the samples. Events: choose an event |
| `Enter` | Events: show the graphs of the event's worst minute |
| `Space` | Pause, or continue live |
| `l` | Back to live |
| `t` | Dark (default) or light theme |
| `?` | Help on and off (`Esc` also closes it) |
| `q` | Quit |

[↑ Back to TOC](#table-of-contents)

## How to read the graphs

Time runs from left to right. The start and end times are below the graphs.

| Graph | Shows |
|-------|-------|
| CPU | Stacked, in % of all cores: `user`, `sys` (kernel), `wait` (for disk). `stolen` and `guest` appear in the title only when they occur. On narrow screens the title uses `us`, `sy`, `wa`, `st` and `gu`. |
| Tasks | `want CPU` (`r`) and `blocked` (`b`) stacked. The dotted line is the number of cores. |
| Memory | `programs` (total minus free, buff and cache) and `cache` (buff plus cache), against total memory. |
| Disk/s | `read` and `write` in KiB per second. The `swap` line exactly below the graph shows swap traffic, which is also part of the disk numbers. Its peak is written on the line only where it hides nothing. |

- The values next to the names are those of the newest sample at the end of the graph.
- Every column of a graph is an average, so short peaks are higher than drawn. The CPU, Tasks and Disk/s titles show the peak when there is room; for Tasks it counts running and blocked tasks together. The Memory title shows the total memory.
- A dot at the bottom of a graph means that nothing was recorded then.

[↑ Back to TOC](#table-of-contents)

## The analysis

The analysis looks at the samples of the last 60 seconds before the moment on screen. It needs at least 20 samples. Unless the table says otherwise, a condition must hold in at least half of them, so a single spike does not count.

The signs are `✖` critical, `▲` warning, `i` good to know and `✓` looks odd but is normal. "Available" means `free + buff + cache`.

| Finding | When | What it means |
|---------|------|---------------|
| CPU overloaded | `r` above the number of cores. Critical above 2 x cores | Tasks must wait for a core |
| CPU busy, still coping | CPU more than 85% busy, without overload (info) | Little room for more work |
| Kernel uses most of the CPU time | `sy` above 30% and above `us` (warning) | Time goes to system calls, network, disk or memory work |
| The host takes CPU time away | `st` above 5%. Critical above 10% | A virtual machine does not get the CPU it wants |
| Waiting for disk | `b` 1 or more, or `wa` 10% or more. Critical at `wa` 25% or more, or `b` at least half the cores (and at least 2) | Tasks are stuck until a disk or network drive answers |
| Swapping | `si` or `so` above 0 in at least 20% of samples (warning). Critical if both are, each in 20%, and memory is low | Memory moves to or from swap; programs get slow |
| Memory is getting low / almost full | Available below 10% of total. Critical below 5% | Swapping or killed programs may follow |
| Little free memory is normal here | Free below 5% but available 20% or more (ok) | Linux uses spare memory as file cache |
| Swap is used but quiet | Middle value of `swpd` 10 MiB or more, `si` and `so` 0 in all samples (ok) | Old data sits in swap and costs no speed now |
| Unusually many task switches | `cs` at least 5 x your median and above 5000 per core. Info; warning if `sy` is 15% or more | Many short jobs, or threads waiting for each other |
| Unusually many interrupts | `in` at least 5 x your median and above 3000 per core. Info; warning if `sy` is 15% or more | Often heavy network or disk traffic |
| Memory use keeps rising | Steady rise in the last 60 minutes (needs at least 15), of at least 5% of total and 200 MiB, still going on (info; warning if full within 60 minutes) | A program loads much data, or leaks memory |

The medians for `cs` and `in` come from the last 24 hours and are used once there are 600 samples (about 10 minutes).

[↑ Back to TOC](#table-of-contents)

## How it works

```mermaid
flowchart LR
    kernel["/proc counters"] --> vmstat["vmstat, every 1 s"]
    subgraph rec["Recorder container"]
        vmstat --> writer["recorder"]
    end
    writer --> db[("SQLite in the<br>vmstatinfo-data volume")]
    subgraph ui["TUI container"]
        tui["graphs, analysis, raw data"]
    end
    db --> tui
    procs["Host processes in /proc"] -- "--pid=host, live only" --> tui
```

The recorder is a Quadlet service. The screen is a throwaway container that `scripts/tui.sh` starts; you can open more than one.

[↑ Back to TOC](#table-of-contents)

## Data

The database is `/data/vmstat.db` in the Podman volume `vmstatinfo-data`.

| Table | Contents |
|-------|----------|
| `samples` | One row per `vmstat` line: `sampled_UTC` and the `vmstat` columns |
| `host` | One row: cores, total memory, total swap, `updated_UTC` |

- Times are stored in UTC, as milliseconds since 1970. The screen shows local time as `yyyy-MM-dd HH:mm:ss`.
- Samples are kept for 7 days. Older ones are deleted when the recorder starts and then every hour. If nothing was recorded in the last day, the first time is 10 minutes after the start, in case the clock is still wrong.
- Samples with a time in the future (the clock was ahead for a while) are not shown until that time comes.

To keep a different number of days (1 to 365), change `VMSTATINFO_KEEP_DAYS` in `quadlet/vmstatinfo-recorder.container`, then run:

```bash
scripts/install.sh
scripts/restart.sh
```

[↑ Back to TOC](#table-of-contents)

## Scripts

Run them from any directory. Each accepts `-h` or `--help`.

| Script | Does |
|--------|------|
| `scripts/install.sh` | Checks prerequisites, builds the image, installs the Quadlet units in `~/.config/containers/systemd/` (or under `$XDG_CONFIG_HOME`), reloads systemd |
| `scripts/build.sh` | Builds the image; tells you when the running recorder is older. With `--update` it fetches newer base images and builds without cache |
| `scripts/start.sh` | Starts the recorder and waits until it has stored a sample. There is no URL or port |
| `scripts/stop.sh` | Stops the recorder; recordings are kept |
| `scripts/restart.sh` | Runs `stop.sh`, then `start.sh`. After changing code or units, run `install.sh` first |
| `scripts/tui.sh` | Opens the screen; starts the recorder first if needed. If it cannot start but the volume exists, the screen opens anyway, after a note. Needs an installed tool and a real terminal |
| `scripts/package.sh` | Builds `release/vmstatinfo-installer.sh`, which installs the program on machines without Podman |
| `scripts/test.sh` | Builds the test image and runs the tests |
| `scripts/uninstall.sh` | Stops the recorder, removes containers (also open screens), images and the project's CPU limits |
| `scripts/common.sh` | Shared names and helpers for the other scripts; not run by itself |

`uninstall.sh` also removes the Node.js base image, unless a container or another image uses it. By default it keeps the recordings and the unit files. The flags can be combined:

| Flag | Also removes |
|------|--------------|
| `--purge` | The volume with all recordings |
| `--remove-quadlets` | The unit files, then reloads systemd |

```bash
scripts/uninstall.sh --purge --remove-quadlets
```

It checks for leftovers at the end and exits with an error if it finds any. The shared `devwork.slice` stays.

Builds and tests run under `devwork.slice`, limited to 80% of the CPU. `CPU_PERCENT=<1-80>` lowers the share of this project for a run of `build.sh`, `install.sh` or `test.sh`. It cannot raise it: a value above 80 is refused.

The scripts write their log times in UTC, as `yyyy-MM-dd HH:mm:ss UTC`, and so does the recorder.

[↑ Back to TOC](#table-of-contents)

## Security

Both containers run rootless, without network, with all capabilities dropped, `no-new-privileges` and a read-only root file system.

| Container | Extra |
|-----------|-------|
| Recorder | SELinux confinement stays on. Limited to 256 MB of memory and 64 processes |
| TUI | Limited to 512 MB of memory and 64 processes. Runs with `--pid=host` so that it can list your computer's processes. Podman then runs it **without SELinux separation**. It can read process names and command lines. Its database connection is query-only, although the volume is mounted writable |

[↑ Back to TOC](#table-of-contents)

## Tests

```bash
scripts/test.sh
scripts/test.sh --test-name-pattern=parser
```

The tests run in a throwaway container without network. Options are passed to `node --test`.

[↑ Back to TOC](#table-of-contents)

## Limits

- Processes are not recorded. They are only shown live, not when paused or looking back.
- "Available memory" is an estimate from `free + buff + cache`. It includes shared memory that cannot be freed.
- Programs that are held back by their own CPU limit (e.g. a container or slice with a quota) do not count in `r` while they wait. They can be slow although the machine is healthy.
- "Memory use keeps rising" is shown in the analysis for the moment on screen, but never listed in Events.
- In the analysis, processes with the same name are added up. Their memory is the sum of RSS, so shared memory is counted more than once: too high for e.g. browsers.
- The screen needs at least 80x24 and 256 colours; a truecolor terminal shows the intended colours. `NO_COLOR` is not supported.

[↑ Back to TOC](#table-of-contents)

## Troubleshooting

| Problem | What to do |
|---------|------------|
| `NO DATA`, or "the recorder is not running" | With the background recorder: run `scripts/start.sh`. With the installed program: the reason is on the screen |
| The recorder does not start or stops | `journalctl --user-unit vmstatinfo-recorder.service -o cat` |
| The log says that the database is damaged | Nothing is needed: it is renamed to `vmstat.db.damaged` in the volume, and the recorder starts again with a new one. The old file stays until you remove it or another damaged one replaces it. `scripts/uninstall.sh --purge` deletes it too, with all data |
| "not installed yet" or "the image is missing" | Run `scripts/install.sh` |
| "Needs 80x24" | Make the terminal window larger |
| `vmstatinfo: command not found` | Open a new terminal, or run `~/.local/bin/vmstatinfo` |
| `scp` gives no error, but the file is not on the other machine | The `:` after the address was missing. Delete the copy on this computer (its name is the address) and use the command in [Install on any machine](#install-on-any-machine) |
| `Connection refused` or `No route to host` | SSH is off or blocked on that machine, or the address is wrong. Check the address, or use a USB stick |
| `Permission denied` from `scp` or `ssh` | The user name or password is wrong, or that machine only accepts SSH keys |
| "this needs 64-bit Linux" | That machine is not supported |
| "this file is damaged or the disk is full" | Copy the installer again, or free 400 MB |

[↑ Back to TOC](#table-of-contents)

## License

Copyright (C) 2026 UncleJS. This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. See [LICENSE](LICENSE).

[↑ Back to TOC](#table-of-contents)

---

© 2026 UncleJS — Licensed under [AGPL-3.0-or-later](https://www.gnu.org/licenses/agpl-3.0.txt)
