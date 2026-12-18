import sys, argparse, docker

# Several blockchains share the host, so resources are matched by their exact names:
# removing "class" must never touch "class2"

def remove_containers(client, target):
    for c in client.containers.list(all=True):
        if target == c.name.split('.')[-1]:
            c.stop()
            c.remove(v=True)

def find_contracts(client, networks):
    # Started by the peers, which name them after the contract, so only their network tells the owner
    return [c for c in client.containers.list(all=True)
            if c.name.startswith('dev-peer') and c.attrs['HostConfig']['NetworkMode'] in networks]

def remove_contracts(client, contracts):
    # Their images must go too: Fabric would reuse them for a new blockchain with the same owner,
    # contract name and version
    for c in contracts:
        image = c.attrs['Image']
        try:
            c.remove(force=True, v=True)
        except docker.errors.NotFound:
            pass # its peer removed it while stopping
        try:
            client.images.remove(image, force=True)
        except docker.errors.APIError as err:
            print('Unable to remove contract image {}: {}'.format(image, err))

def remove_orphan_volumes(client, target):
    for v in client.volumes.list(filters={'dangling': 'true'}):
        if v.name.endswith('.' + target):
            v.remove()

def remove_networks(client, networks):
    for n in client.networks.list():
        if n.name in networks:
            n.remove()

parser = argparse.ArgumentParser(description='Removes target containers from docker environment.')
parser.add_argument('-t', '--target', dest='target', type=str, help='BC owner to remove.')

if len(sys.argv) == 1:
    parser.print_help()
    sys.exit(1)

args = parser.parse_args()
target = args.target.lower() # docker resources are created in lowercase

# <compose project>_<network>. All blockchains used to share the project "net"
networks = ['net_' + target, 'net{0}_{0}'.format(target)]

client = docker.from_env()
contracts = find_contracts(client, networks)
remove_containers(client, target)
remove_contracts(client, contracts)
remove_orphan_volumes(client, target)
remove_networks(client, networks)
