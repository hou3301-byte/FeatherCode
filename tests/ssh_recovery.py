"""Isolated reconnect exercise, no SSH host or model. Run python3 tests/ssh_recovery.py."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

root = Path(__file__).resolve().parents[1] / "src-tauri/src/transport"
remote = (root / "remote.py").read_text()
local = (root / "keepalive.py").read_text()
with tempfile.TemporaryDirectory() as folder:
    # macOS has no Linux abstract socket or SO_PEERCRED. Give the fake remote a private socket.
    if sys.platform != "linux":
        remote = remote.replace("addr = '\\0feathercode-' + key", "addr = " + repr(folder + "/test.sock"))
        remote = remote.replace("if struct.unpack(", "if False and struct.unpack(")
    ssh = Path(folder) / "ssh"
    ssh.write_text("""#!""" + sys.executable + """
import os, sys
from pathlib import Path
Path(__file__).with_suffix(".pid").write_text(str(os.getpid()))
os.execv(sys.executable,[sys.executable,'-I','-u','-c',sys.argv[-1][1:-1]])
""")
    ssh.chmod(0o700)
    local = local.replace("'/usr/bin/ssh'",repr(str(ssh))).replace("(255,43)","(255,43,-9)")
    echo = """import sys,os,time
for i,line in enumerate(sys.stdin):
 print(os.getpid(),i,line.strip(),flush=True)
 time.sleep(.35)
 print("finished",i,flush=True)"""
    proc = subprocess.Popen([sys.executable,"-u","-c",local,"[]",json.dumps([sys.executable,"-u","-c",echo]),remote],
                            stdin=subprocess.PIPE,stdout=subprocess.PIPE)
    try:
        proc.stdin.write(b"first\n")
        proc.stdin.flush()
        first = proc.stdout.readline().split()
        assert first[1:] == [b"0",b"first"],first
        os.kill(int(ssh.with_suffix(".pid").read_text()),9)
        assert json.loads(proc.stdout.readline())["params"]["retrying"]
        assert not json.loads(proc.stdout.readline())["params"]["retrying"]
        assert proc.stdout.readline().strip()==b"finished 0"
        proc.stdin.write(b"second\n")
        proc.stdin.flush()
        assert proc.stdout.readline().split()==[first[0],b"1",b"second"]
        print("OK: same PID, replayed offline response, next request received once")
    finally:
        if proc.poll() is None:
            proc.stdin.write(b"fc:close\n")
            proc.stdin.flush()
            proc.wait(timeout=5)
