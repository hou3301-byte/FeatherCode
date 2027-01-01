"""One local process per SSH environment. Retry only a previously created session."""
import json, os, secrets, subprocess, sys, threading, time
from collections import OrderedDict

base, argv = map(json.loads, sys.argv[1:3])
source = sys.argv[3]
key = secrets.token_hex(24)
acked = sent = 0
pending = OrderedDict()
lock = threading.Lock()
wake = threading.Event()
quit = False

def read_requests():
    global sent, quit
    for line in sys.stdin.buffer:
        if line == b'fc:close\n':
            quit = True
            wake.set()
            return
        with lock:
            sent += 1
            pending[sent] = line
        wake.set()
    os._exit(0)

def write_requests(proc, stop):
    high = 0
    try:
        while not stop.is_set():
            wake.clear()
            if quit:
                proc.stdin.write(b'quit 0 -\n')
                proc.stdin.flush()
                return
            with lock:
                batch = [(n,line) for n,line in pending.items() if n>high]
            for n,line in batch:
                proc.stdin.write(('%d %d '%(n,acked)).encode()+line)
                high=n
            proc.stdin.write(('0 %d -\n'%acked).encode())
            proc.stdin.flush()
            wake.wait(10)
    except OSError:
        return

def status(retrying):
    print(json.dumps(dict(method="feathercode/link",params=dict(retrying=retrying))),flush=True)

threading.Thread(target=read_requests,daemon=True).start()
first, delay = True, 1
while not quit:
    # Only constant launcher code crosses the remote shell. All argv travel as JSON on stdin.
    proc = subprocess.Popen(['/usr/bin/ssh',*base,'python3','-I','-u','-c',
        "'import json,sys;exec(json.loads(sys.stdin.buffer.readline()))'"],
        stdin=subprocess.PIPE,stdout=subprocess.PIPE)
    stop=threading.Event()
    try:
        proc.stdin.write((json.dumps(source)+'\n'+json.dumps([key,first,argv])+'\n').encode())
        proc.stdin.flush()
        for line in proc.stdout:
            if not line.endswith(b'\n'):
                break
            no,body=line.split(b' ',1)
            if no==b'0':
                if body==b'ready\n':
                    if not first:
                        status(False)
                    first,delay=False,1
                    threading.Thread(target=write_requests,args=(proc,stop),daemon=True).start()
                elif body.startswith(b'ack '):
                    with lock:
                        while pending and next(iter(pending))<=int(body.split()[1]):
                            pending.popitem(last=False)
                continue
            if int(no)==acked+1:
                sys.stdout.buffer.write(body)
                acked+=1
            elif int(no)>acked:
                raise RuntimeError("SSH stream sequence gap")
    except OSError:
        pass
    finally:
        stop.set()
        wake.set()
        proc.stdin.close()
        code=proc.wait()
    if quit or first or code not in (255,43):
        sys.exit(code)
    status(True)
    time.sleep(delay)
    delay=min(30,delay*2)
