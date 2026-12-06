#!/usr/bin/env python3
"""下载 silike 系统镜像的 39 个分片，放到 Android App 读取的外部目录。
每个分片经 SHA256 校验，与官方清单一致。
"""
import urllib.request, ssl, json, hashlib, os, time, sys

BASE = "https://run.silike.app/root-image/"
MANIFEST = "root-image/b83598d12b90ba48db001a5f6cd88cab0f67800bf18f0b203d1761b7d73fd892.parts.json"
OUTDIR = "/sdcard/Download/DSH-Go/silike/root-image"

ctx = ssl.create_default_context()

def get(url, timeout=90):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    return urllib.request.urlopen(req, timeout=timeout, context=ctx).read()

def main():
    os.makedirs(OUTDIR, exist_ok=True)
    print("获取分片清单…")
    payload = get("https://run.silike.app/" + MANIFEST)
    m = json.loads(payload)
    print(f"镜像 {m['bytes']} 字节（解压后），传输 {m['transferBytes']} 字节，{len(m['parts'])} 个分片")
    t0 = time.time()
    for i, p in enumerate(m["parts"]):
        name = p["encodedSha256"] + ".part.gz"
        path = os.path.join(OUTDIR, name)
        if os.path.exists(path) and os.path.getsize(path) == p["encodedBytes"]:
            data = open(path, "rb").read()
            if hashlib.sha256(data).hexdigest() == p["encodedSha256"]:
                print(f"[{i+1}/{len(m['parts'])}] 已存在，跳过")
                continue
        for attempt in range(4):
            try:
                data = get(BASE + name)
                break
            except Exception as e:
                print(f"  重试 {i+1} attempt={attempt}: {e}")
                time.sleep(1 + attempt)
        else:
            print(f"下载失败: {name}", file=sys.stderr)
            return 1
        if hashlib.sha256(data).hexdigest() != p["encodedSha256"]:
            print(f"校验失败: {name}", file=sys.stderr)
            return 1
        open(path, "wb").write(data)
        print(f"[{i+1}/{len(m['parts'])}] ok  {time.time()-t0:.1f}s")
    print(f"完成！共 {len(m['parts'])} 个分片，存放于 {OUTDIR}")
    return 0

if __name__ == "__main__":
    sys.exit(main())
