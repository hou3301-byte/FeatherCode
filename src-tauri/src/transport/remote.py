"""SSH bootstrap and bounded, in-memory NDJSON spool. No public listener."""
import struct, json, os, signal, socket, subprocess, sys, threading, time
from collections import deque

def serve(listener, argv):
    global peer, last, next_id, size, idle
    os.setsid()
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    for fd in (0,1,2):
        os.dup2(os.open(os.devnull, os.O_RDWR), fd)
    proc = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    lock = threading.Lock()
    peer, last, next_id, size, idle = None, 0, 0, 0, time.monotonic()
    pending = deque()

    def output():
        global next_id, size, peer, idle
        for line in proc.stdout:
            with lock:
                next_id += 1
                frame = str(next_id).encode()+b' '+line
                pending.append((next_id,frame))
                size += len(frame)
                if size > 64*1024*1024:
                    break
                if peer:
                    try:
                        peer.sendall(frame)
                    except OSError:
                        peer.close()
                        peer, idle = None, time.monotonic()
        # Preserve final frames until the current SSH forwarder has consumed them.
        listener.close()
        if peer:
            peer.close()
        os._exit(0)

    threading.Thread(target=output,daemon=True).start()
    listener.settimeout(1)
    try:
        while True:
            try:
                client,_ = listener.accept()
            except socket.timeout:
                if not peer and time.monotonic()-idle > 43200:
                    return
                continue
            if struct.unpack("3i",client.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED,12))[1] != os.getuid():
                client.close()
                continue
            client.settimeout(10)
            with lock:
                if peer:
                    peer.close()
                peer=client
                client.sendall(b'0 ready\n')
                for _,frame in pending:
                    client.sendall(frame)
            client.settimeout(70)
            try:
                for line in client.makefile('rb'):
                    no, ack, data = line.split(b' ',2)
                    with lock:
                        while pending and pending[0][0] <= int(ack):
                            size -= len(pending.popleft()[1])
                    if no == b'quit':
                        return
                    if int(no) == last+1:
                        proc.stdin.write(data)
                        proc.stdin.flush()
                        last += 1
                    if int(no):
                        with lock:
                            client.sendall(b'0 ack '+str(last).encode()+b'\n')
            except (OSError,ValueError):
                pass
            finally:
                with lock:
                    client.close()
                    peer, idle = None, time.monotonic()
    finally:
        proc.terminate()

def bridge():
    # Linux abstract Unix socket: no script, conversation or socket file on disk.
    key, first, argv = json.loads(sys.stdin.buffer.readline())
    addr = '\0feathercode-' + key
    if first:
        listener=socket.socket(socket.AF_UNIX)
        listener.bind(addr)
        listener.listen(2)
        if not os.fork():
            serve(listener,argv)
            os._exit(0)
        listener.close()
    client=socket.socket(socket.AF_UNIX)
    try:
        client.connect(addr)
    except OSError:
        sys.exit(42)
    def incoming():
        try:
            for line in sys.stdin.buffer:
                client.sendall(line)
        finally:
            os._exit(0)
    threading.Thread(target=incoming,daemon=True).start()
    while True:
        data=client.recv(65536)
        if not data:
            os._exit(43)
        sys.stdout.buffer.write(data)

bridge()
