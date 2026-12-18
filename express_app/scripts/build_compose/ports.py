"""Host ports of each blockchain.

Every blockchain uses the same base ports plus its own offset, which is chosen when it is built
and stored next to its files, since contracts are installed later by a different script.
"""
import glob, json, os, socket
from contextlib import contextmanager

import docker, yaml

try:
    import fcntl
except ImportError: # not available on Windows
    fcntl = None

STEP = 10
FILE = 'ports.json'

@contextmanager
def _lock(chains):
    # Released by the system even if the script is killed
    with open(os.path.join(chains, '.ports.lock'), 'w') as file:
        if fcntl:
            fcntl.flock(file, fcntl.LOCK_EX)
        yield

def _reserved(folder):
    """Ports that belong to a blockchain, running or not."""
    try:
        with open(os.path.join(folder, FILE)) as file:
            return set(json.load(file)['ports'])
    except FileNotFoundError:
        pass
    # Built before offsets existed: read them from its compose files
    ports = set()
    for path in glob.glob(os.path.join(folder, 'docker-compose*.yaml')) + glob.glob(os.path.join(folder, 'base', '*.yaml')):
        with open(path) as file:
            services = (yaml.safe_load(file) or {}).get('services') or {}
        for service in services.values():
            ports.update(int(str(p).split(':')[0]) for p in service.get('ports') or [])
    return ports

def _published():
    """Ports published by running containers. Docker may not hold a socket for them."""
    ports = set()
    for container in docker.from_env().containers.list():
        for bindings in (container.ports or {}).values():
            ports.update(int(b['HostPort']) for b in bindings or [])
    return ports

def _is_free(port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(('0.0.0.0', port))
            return True
        except OSError:
            return False

def allocate(folder, ports_for):
    """Reserves and returns the first offset whose ports are all free."""
    folder = os.path.abspath(folder)
    chains = os.path.dirname(folder)
    with _lock(chains):
        taken = _published()
        for other in glob.glob(os.path.join(chains, 'bc_*')):
            if os.path.abspath(other) != folder:
                taken |= _reserved(other)
        for offset in range(0, 1000, STEP):
            ports = ports_for(offset)
            if taken.isdisjoint(ports) and all(_is_free(p) for p in ports):
                with open(os.path.join(folder, FILE), 'w') as file:
                    json.dump({ 'offset': offset, 'ports': sorted(ports) }, file)
                return offset
    raise RuntimeError('There are no free ports left for another blockchain. Remove one that is not in use')

def load(folder):
    """Offset of a built blockchain. Those built before offsets existed use the base ports."""
    try:
        with open(os.path.join(folder, FILE)) as file:
            return json.load(file)['offset']
    except FileNotFoundError:
        return 0
