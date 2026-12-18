"""Run from the repository root. Secrets are read only from the private local file."""
import concurrent.futures
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

import paramiko
import requests
from dotenv import dotenv_values, set_key

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / '.private/.env.local'
REF = 'mkrwnqvpdhnlixbtbikk'
API = 'https://api.supabase.com/v1/projects/' + REF
ORIGIN = 'https://' + REF + '.supabase.co'
HOSTS = {'APP': '129.225.186.19', 'CACHE': '129.225.162.211'}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def management(env, endpoint='', sql=None):
    response = requests.request(
        'GET' if sql is None else 'POST', API + endpoint,
        headers={'Authorization': 'Bearer ' + env['SUPABASE_ACCESS_TOKEN']},
        json=None if sql is None else {'query': sql},
        timeout=(8, 25), allow_redirects=False)
    require(response.status_code in (200, 201, 204), 'Supabase HTTP ' + str(response.status_code))
    return response.json() if response.content else None


def project(env):
    info = management(env)
    require(info.get('id') == REF and info.get('name') == env['SUPABASE_PROJECT'], 'Project mismatch')
    return info['status']


def public_key(env):
    key = env.get('SUPABASE_PUBLISHABLE_KEY') or ''
    if not key:
        project(env)
        keys = management(env, '/api-keys?reveal=false')
        available = [k for k in keys if k['type'] == 'publishable']
        require(available, 'No publishable key configured')
        selected = next((k for k in available if k.get('name') == 'default'), available[0])
        key = management(env, '/api-keys/' + selected['id'] + '?reveal=true')['api_key']
    require(re.fullmatch(r'sb_publishable_[A-Za-z0-9_-]{16,}', key), 'Invalid publishable key')
    if not env.get('SUPABASE_PUBLISHABLE_KEY'):
        set_key(str(LOCAL), 'SUPABASE_PUBLISHABLE_KEY', key)
    return key


def database(env, apply=False):
    project(env)
    sql = "select to_regclass('public.account_snapshots') is not null as snapshots, to_regprocedure('public.apply_queued_snapshot(uuid,bigint,jsonb)') is not null as rpc"
    status = management(env, '/database/query', sql)[0]
    require(status['snapshots'], 'Missing account_snapshots')
    if apply and not status['rpc']:
        management(env, '/database/query', (ROOT / 'server/sql/user-sync-queue.sql').read_text(encoding='utf8'))
        status = management(env, '/database/query', sql)[0]
        require(status['rpc'], 'RPC not installed')
    return status


def connect(env, role):
    require(env[role + '_SSH_HOST'] == HOSTS[role], 'Server address mismatch')
    client = paramiko.SSHClient()
    client.load_host_keys(str(Path.home() / '.ssh/known_hosts'))
    client.set_missing_host_key_policy(paramiko.RejectPolicy())
    client.connect(HOSTS[role], username=env[role + '_SSH_USER'], password=env[role + '_SSH_PASSWORD'],
                   timeout=8, auth_timeout=10, banner_timeout=10, look_for_keys=False, allow_agent=False)
    return client


def remote(client, cmd, data=''):
    transport = client.get_transport()
    channel = transport.open_session(timeout=15)
    channel.settimeout(240)
    channel.set_combine_stderr(True)
    channel.exec_command(cmd)
    inp, out = channel.makefile_stdin('wb'), channel.makefile('rb')
    inp.write(data.encode('utf8'))
    inp.channel.shutdown_write()
    result = out.read().decode('utf8', errors='replace')
    require(out.channel.recv_exit_status() == 0, 'Remote command failed')
    return result.strip()


def check_host(env, role):
    with connect(env, role) as client:
        if role == 'APP':
            remote(client, "systemctl is-active --quiet fund-api && test -f /etc/nginx/snippets/fund-site.conf && grep -q '^SUPABASE_URL=https://mkrwnqvpdhnlixbtbikk.supabase.co$' /etc/fund-api.env")
            state = json.loads(remote(client, 'curl -fsS --max-time 5 http://127.0.0.1:3000/health'))
            return {k: state.get(k) for k in ('mode', 'redis', 'sync')}
        answer = remote(client, 'read -r REDISCLI_AUTH; export REDISCLI_AUTH; redis-cli ping', env['REDIS_PASSWORD'] + '\n')
        require(answer == 'PONG', 'Redis ping failed')
        return 'PONG'


def preflight(env):
    checks = {'Supabase': lambda: database(env), 'Web key': lambda: bool(public_key(env)),
              'API': lambda: check_host(env, 'APP'), 'Redis': lambda: check_host(env, 'CACHE')}
    ok = True
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        futures = {name:pool.submit(fn) for name,fn in checks.items()}
        for name, future in futures.items():
            try:
                print(name, future.result(), flush=True)
            except Exception as exc:
                print(name, type(exc).__name__, str(exc) if type(exc) is ValueError else '', flush=True)
                ok = False
    return ok


def package_release(env):
    import tarfile
    target = LOCAL.parent / 'artifacts'
    target.mkdir(exist_ok=True)
    npm = 'npm.cmd' if os.name == 'nt' else 'npm'
    config = dict(os.environ, VITE_SUPABASE_URL=ORIGIN,
                  VITE_SUPABASE_PUBLISHABLE_KEY=public_key(env),
                  VITE_SYNC_API_URL='https://fund-api.v0710.top',
                  VITE_NAV_API_URL='https://fund-api.v0710.top',
                  VITE_NAV_MODE='prefer', VITE_NAV_CODES='*')
    for action in (['test'], ['--prefix','server','test'], ['run','build']):
        subprocess.run([npm, *action], check=True, cwd=ROOT, env=config if action[0]=='run' else None)
    private = [v.encode() for k,v in env.items() if v and (k.endswith('_PASSWORD') or k in ('SUPABASE_ACCESS_TOKEN','SUPABASE_KEY'))]
    for part, paths in [('web', sorted((ROOT/'dist').iterdir())),
                        ('api', [ROOT/'server'/p for p in ('dist','package.json','package-lock.json')])]:
        with tarfile.open(target / (part+'.tgz'), 'w:gz') as archive:
            for path in paths:
                for entry in [path, *path.rglob('*')]:
                    require(not entry.is_symlink(), 'Unexpected link')
                    if entry.is_file():
                        data = entry.read_bytes()
                        # The two public site hostnames are intentional build constants.
                        for host in (b'fund.v0710.top', b'fund-api.v0710.top'):
                            data = data.replace(host, b'')
                        require(not any(secret in data for secret in private), 'Private data in release')
                archive.add(path, arcname=path.name)
    return target


def deploy(env):
    require(preflight(env), 'Preflight failed before deployment')
    target = package_release(env)
    database(env, True)
    release = str(int(time.time())) + '-1'
    with connect(env, 'APP') as client:
        with client.open_sftp() as sftp:
            for part in ('api', 'web'):
                sftp.put(str(target / (part+'.tgz')), '/apps/fund-' + part + '/' + release + '.tgz')
            with sftp.file('/apps/fund-api/' + release + '-activate.sh','w') as f:
                f.write((ROOT/'deploy/activate.sh').read_text(encoding='utf8'))
        script = (ROOT/'deploy/enable-sync.sh').read_text(encoding='utf8')
        result = remote(client, 'bash -s -- ' + release, script)
        require('Production sync active: ' + release in result, 'Missing activation receipt')
        print('Production sync active:', release)


def main():
    env = dotenv_values(LOCAL, interpolate=False)
    require(env.get('SUPABASE_URL') == ORIGIN, 'Check local config')
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'check'
    if cmd == 'deploy':
        deploy(env)
        return 0
    if cmd == 'package':
        print(package_release(env))
        return 0
    if cmd == 'check':
        return 0 if preflight(env) else 1
    if cmd == 'key':
        public_key(env)
        print('Publishable key configured')
        return 0
    if cmd == 'sql':
        print(database(env, True))
        return 0
    raise ValueError('Unknown command')


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as exc:
        print(type(exc).__name__, str(exc) if type(exc) is ValueError else '')
        sys.exit(1)
