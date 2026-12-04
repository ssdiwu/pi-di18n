#!/usr/bin/env python3
"""真实 TUI 冒烟验证：在 pty 中启动 pi（加载本仓库扩展），打开 /settings，断言核心 UI 行已本地化。

用法：
  python3 scripts/tui-smoke.py [--pi /path/to/pi] [--timeout-per-step N]

依赖：仅 Python 标准库。需要能在 pty 中运行的 pi（TUI 模式）。
"""
import argparse
import os
import re
import sys
import tempfile

EXT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main() -> int:
    parser = argparse.ArgumentParser(description="pi-di18n TUI smoke test")
    parser.add_argument("--pi", default="/opt/homebrew/bin/pi", help="pi executable")
    parser.add_argument("--timeout-per-step", type=float, default=10.0)
    args = parser.parse_args()

    screen_path = os.path.join(tempfile.gettempdir(), "pi-di18n-tui-smoke-screen.log")
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from tui_probe import PiTui
    tui = PiTui(pi=args.pi, rows=40, cols=120, boot_wait=2.0).__enter__()
    send = tui.send
    pump = tui.pump
    step = args.timeout_per_step
    pump(float(step) * 0.6)
    send("/settings", 2)
    send("\r", step)
    send("\x1b", 2)

    text = tui.text
    open(screen_path, "w").write(text)
    tui.__exit__(None, None, None)

    clean = re.sub(r"\x1b\[[0-9;?]*[a-zA-Z]", "", text)
    checks = {
        "Auto-compact（英文标签应消失）": ("Auto-compact" not in clean),
        "自动压缩（中文标签应出现）": ("自动压缩" in clean),
        "编辑器内距（中文标签应出现）": ("编辑器内距" in clean),
    }
    failed = [name for name, ok in checks.items() if not ok]
    for name, ok in checks.items():
        print(("PASS  " if ok else "FAIL  ") + name)
    print(f"屏幕捕获：{screen_path}（{len(text)} bytes）")
    if failed:
        print(f"\n{len(failed)} 项未通过；若 locale 非 zh-CN，先运行 /lang zh-CN。")
        return 1
    print("\n全部通过。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
