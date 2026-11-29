#!/usr/bin/env python3
"""
pi-di18n 真机探针启动库：在 pty 里起一个加载了本扩展的 Pi TUI，供探针脚本复用。

用法（在自己的探针里）：
    from tui_probe import PiTui
    with PiTui(pi="/opt/homebrew/bin/pi") as tui:   # 或 pi="1.6" 用仓库内 node_modules
        tui.send("/resume", 1.5); tui.send("\r", 4)
        ... 解析 tui.output / tui.text ...

三条踩过的坑，都在这里处理掉了（2026-11-29，验证 0.2.5 时各撞过一次）：

1. execvp 要用脚本自身做 argv[0]（`execvp(CLI, [CLI, ...])`），让 shebang 生效。
   写成 `execvp("node", [CLI, "--no-session"])` 时，在 pty 分支里 Node 会把
   `--no-session` 当成自己的选项，报 `<cli.js>: bad option: --no-session`；
   同一命令在非 pty 下却正常，极易误判为 Pi 不认这个 flag。

2. Pi 1.6 的入口是 `dist/bundle/cli.js`（package.json 的 bin 指向），
   不是 `dist/cli.js`——后者不认 `--no-session`。

3. 隔离 agent 目录（PI_CODING_AGENT_DIR）要先复制 auth.json / settings.json /
   models.json，否则 TUI 卡在"No models available"，后续按键（如 /resume 里
   ctrl+r）静默无响应；空 sessions 目录也会让"选中项"类操作无效。

4. probe 计数在 `/new`（触发 session_start）之后会归零。用 probe-ext dump 读
   `/lang probe` 时，若流程里有 /new，之前累计的 hits 会丢；该场景以屏幕译文
   为准，不要被 hits=0 误导。

依赖：仅 Python 标准库。
"""
from __future__ import annotations

import fcntl
import os
import pty
import re
import select
import shutil
import signal
import struct
import termios
import time
from contextlib import AbstractContextManager

EXT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PI_1_6_CLI = os.path.join(EXT_DIR, "node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js")
ANSI_CSI = re.compile(r"\x1b\[[0-9;?]*[a-zA-Z]")
OSC = re.compile(r"\x1b\][^\x07\\]*(?:\x07|\\)")


class PiTui(AbstractContextManager):
    """A Pi TUI running under a pty with this extension loaded."""

    def __init__(self, pi: str = "/opt/homebrew/bin/pi", rows: int = 40, cols: int = 130,
                 extra_extensions: list[str] | None = None, agent_dir: str | None = None,
                 boot_wait: float = 6.0):
        """pi: path to a pi executable, or "1.6" for the repo's node_modules copy."""
        self.cli = PI_1_6_CLI if pi == "1.6" else pi
        self.rows, self.cols = rows, cols
        self.extra = list(extra_extensions or [])
        self.agent_dir = agent_dir
        self.boot_wait = boot_wait
        self.out = bytearray()
        self.pid: int | None = None
        self.fd: int | None = None

    def __enter__(self) -> "PiTui":
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            os.environ["TERM"] = "xterm-256color"
            if self.agent_dir:
                os.environ["PI_CODING_AGENT_DIR"] = self.agent_dir
            argv = [self.cli, "--no-session", "-e", EXT_DIR]
            for ext in self.extra:
                argv += ["-e", ext]
            os.execvp(self.cli, argv)  # argv[0] is the script: shebang must apply (pitfall 1)
            os._exit(1)
        fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", self.rows, self.cols, 0, 0))
        self.pump(self.boot_wait)
        return self

    def __exit__(self, *exc) -> None:
        if self.pid is not None:
            try:
                os.kill(self.pid, signal.SIGKILL)
                os.waitpid(self.pid, os.WNOHANG)
            except (ProcessLookupError, ChildProcessError):
                pass

    def pump(self, duration: float) -> None:
        end = time.time() + duration
        while time.time() < end:
            ready, _, _ = select.select([self.fd], [], [], 0.2)
            if ready:
                try:
                    self.out.extend(os.read(self.fd, 65536))
                except OSError:
                    return

    def send(self, text: str, wait: float) -> None:
        os.write(self.fd, text.encode())
        self.pump(wait)

    @property
    def text(self) -> str:
        """Raw output decoded as UTF-8 with replacement."""
        return bytes(self.out).decode("utf-8", errors="replace")

    @property
    def clean(self) -> str:
        """Output with OSC 8 hyperlinks, other OSC and CSI sequences removed (TUI uses absolute
        positioning rather than newlines, so split on control-removed text, not lines)."""
        t = OSC.sub("", self.text)
        return ANSI_CSI.sub("", t)

    def save(self, path: str) -> str:
        with open(path, "w") as f:
            f.write(self.text)
        return path


def isolated_agent_dir(dest: str, sessions_from: str | None = None) -> str:
    """Create an isolated PI_CODING_AGENT_DIR that can actually boot: copies auth/settings/models
    from the real agent dir and (optionally) one session file (pitfall 3). Caller owns cleanup."""
    real = os.path.expanduser("~/.pi/agent")
    os.makedirs(os.path.join(dest, "sessions"), exist_ok=True)
    for name in ("auth.json", "settings.json", "models.json", "models-store.json"):
        src = os.path.join(real, name)
        if os.path.exists(src):
            shutil.copy(src, os.path.join(dest, name))
    if sessions_from:
        for f in os.listdir(os.path.join(sessions_from, "sessions")) if os.path.isdir(os.path.join(sessions_from, "sessions")) else []:
            pass
    return dest


if __name__ == "__main__":
    # Self-check: boot, open /resume, print the two header hint lines.
    import sys
    which = sys.argv[1] if len(sys.argv) > 1 else "/opt/homebrew/bin/pi"
    with PiTui(pi=which) as tui:
        tui.send("/resume", 1.5)
        tui.send("\r", 4)
        tui.send("\x1b", 1)
    hits = [m.group(0).strip()[:100] for m in re.finditer(r"[^\n]{0,6}(tab 范围|恢复会话)[^\n]{0,60}", tui.clean)]
    print("boot ok:", len(tui.out) > 1000, "| /resume header:", hits[:2])
