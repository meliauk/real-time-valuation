"""Public, credential-free production checks for the fund dashboard."""
import concurrent.futures
import datetime
import json
import re
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

WEB = 'https://fund.v0710.top'
API = 'https://fund-api.v0710.top'
SYNC = API + '/api/v1/sync'


def request(url, method='GET'):
    headers = {'Origin': WEB, 'Cache-Control': 'no-cache'}
    data = None
    if method == 'OPTIONS':
        headers.update({'Access-Control-Request-Method': 'POST',
                        'Access-Control-Request-Headers': 'authorization,content-type'})
    if method == 'POST':
        headers['Content-Type'] = 'application/json'
        data = b'{"expected":0,"payload":{"test":true}}'
    for attempt in range(2):
        try:
            with urlopen(Request(url, data=data, headers=headers, method=method), timeout=10) as res:
                return res.status, res.headers, res.read(65536)
        except HTTPError as exc:
            if exc.code < 500 or attempt:
                return exc.code, exc.headers, exc.read(65536)
        except (URLError, OSError):
            if attempt:
                raise
        time.sleep(1)


def health(data):
    if data.get('status') != 'alive' or data.get('mode') != 'supabase':
        return 2, '后台没有进入正式运行模式，请检查 API 服务。'
    sync = data.get('sync') or {}
    if sync.get('enabled') is not True:
        return 2, '同步接口没有开启，请检查后台版本和 SYNC_ENABLED。'
    if data.get('redis') != 'ready' or sync.get('queueEnabled') is not True:
        return 2, 'Redis 队列未就绪，请检查 Redis 连接和开关。'
    if sync.get('workerRunning') is not True:
        return 2, '后台任务还没就绪，刚发布时请等 30 秒再检查。'
    pending, retry = sync.get('pending'), sync.get('retrying')
    if any(type(n) is not int or n < 0 for n in (pending, retry)):
        return 2, '暂时无法读取队列数量，请稍后重试。'
    message = f'Redis 已连接，后台任务运行中，待处理 {pending}，其中重试 {retry}。'
    return int(bool(pending or retry)), message


def check(name):
    if name == '网页版本':
        code, _, raw = request(WEB + '/version.json')
        if code == 200:
            version = json.loads(raw)['version']
            if re.fullmatch(r'[a-zA-Z0-9._-]{1,100}', version):
                return 0, version
        return 2, '无法确认线上版本。'
    if name == '同步服务':
        code, _, raw = request(API + '/health')
        return health(json.loads(raw)) if code == 200 else (2, f'健康检查返回 HTTP {code}。')
    if name == '网页连接':
        code, headers, _ = request(SYNC, 'OPTIONS')
        methods = headers.get('Access-Control-Allow-Methods', '').upper().split(',')
        fields = headers.get('Access-Control-Allow-Headers', '').lower().split(',')
        if (code in (200, 204) and headers.get('Access-Control-Allow-Origin') == WEB
                and 'POST' in [m.strip() for m in methods]
                and {'authorization','content-type'} <= {f.strip() for f in fields}):
            return 0, '主站可以向同步接口发送请求。'
        return 2, '网页访问同步接口受阻，请检查域名与跨域设置。'
    code, headers, raw = request(SYNC, 'POST')
    if code == 401 and json.loads(raw).get('error') == 'AUTH_REQUIRED':
        if headers.get('Access-Control-Allow-Origin') == WEB:
            return 0, '同步接口已开启，未登录请求被正确拒绝。'
    return 2, f'接口返回 HTTP {code}，请核对同步路由和登录保护。'


def main():
    print('基攻宝 | 线上同步检查    ' + datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S'))
    print('无需账号密码，不改持仓，不发布。正在检查，请稍候……', flush=True)
    names = ('网页版本', '网页连接', '同步服务', '登录保护')
    worst = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        jobs = [(name, pool.submit(check, name)) for name in names]
        for name, job in jobs:
            try:
                level, message = job.result()
            except Exception:
                level, message = 2, '本次没拿到有效结果，请先检查网络，稍后重试。'
            print(f'【{("正常", "观察", "检查")[level]}】{name}  {message}')
            worst = max(worst, level)
    print()
    print(('服务检查正常，无需重新发布。', '有任务正在处理，1 分钟后再查。若持续积压，请保留检查结果。',
           '部分检查未通过。不要清除浏览器数据，请重试或把这个窗口截图发给维护人员。')[worst])
    print('要确认自己的数据已保存，请登录主站，在“设置 → 数据管理”核对“已同步”和上次同步时间。')
    return worst


if __name__ == '__main__':
    raise SystemExit(main())
