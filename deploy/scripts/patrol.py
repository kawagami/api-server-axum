#!/usr/bin/env python3
"""每 5 分鐘巡檢 VPS：異常記進 logs 表，後台「系統日誌」與 `kawa-logs errors` 查得到；順便收各容器用量。

觸發：systemd timer（deploy/systemd/kawa-patrol.*）
手動：python3 ~/kawa-deploy/scripts/patrol.py --dry-run（只印結果，不寫狀態與資料庫）

只檢查與記錄，不修復、不重啟、不主動通知。PG 寫不進去時結果只在 `journalctl -u kawa-patrol`。
規則與門檻的理由見 deploy/README.md「巡檢」。
"""

import json
import os
import re
import shutil
import socket
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

CONTAINERS = ("nginx", "certbot", "database", "valkey", "backend", "web-server")
# 走公開網址：DNS、Cloudflare、nginx、服務本身一次驗到
URLS = ("https://kawa.homes/zh-TW", "https://api.kawa.homes/health")
ORIGIN_HOST = "kawa.homes"

CERT_MIN_DAYS = 21  # certbot 到期前 30 天開始續期，剩 21 天還沒換 = 續期壞了
DISK_MAX_PCT = 85
SWAP_MAX_PCT = 60
MEM_AVAILABLE_MIN_PCT = 8
CONTAINER_MEM_MAX_PCT = 90
CONTAINER_IO_MAX_MB = 10 * 1024  # 兩次巡檢之間。撞上限的回收活鎖是每 5 分鐘上百 GB，平常是 MB 級
BACKUP_MAX_HOURS = 26  # 每天一次，留 2 小時給隨機延遲與上傳
LOG_LINES_MAX = 200  # 每次最多搬幾行，免得某個錯誤洗版時把 logs 表灌滿

# 各項逾時加起來要小於 kawa-patrol.service 的 TimeoutStartSec（4 分鐘），否則整機卡住時什麼都來不及記
COMMAND_TIMEOUT = 15

# Cloudflare 會擋 urllib 的預設 UA（403 + error code: 1010）
USER_AGENT = "kawa-patrol/1.0"
# backup.sh 成功時 touch 的檔案
BACKUP_STAMP = Path(os.environ.get("PATROL_BACKUP_STAMP", "/srv/kawa/last-backup"))
CGROUP = Path(os.environ.get("PATROL_CGROUP_ROOT", "/sys/fs/cgroup"))
MB = 1024 * 1024
CONTAINER_COLUMNS = ("name", "cpu_pct", "mem_mb", "mem_limit_mb", "swap_mb", "io_read_mb", "io_write_mb", "restart_count")


class Report:
    """收集異常。`runs` = 連續幾次才算數，用來濾掉一閃而過的尖峰。"""

    def __init__(self, streaks, dry_run=False):
        self.dry_run = dry_run
        self.check = ""  # 正在跑哪一項，當 key 的前綴
        self.previous = streaks
        self.streaks = {}
        self.problems = {}

    def add(self, key, message, runs=1):
        key = f"{self.check}/{key}"
        self.streaks[key] = self.previous.get(key, 0) + 1
        if self.streaks[key] >= runs:
            self.problems[key] = message
        else:
            print(f"觀察中（{self.streaks[key]}/{runs}）：{message}")

    def keep(self, reported):
        """這一項沒跑完，不知道之前的異常好了沒：沿用上次的，免得被當成已恢復"""
        for key, message in reported.items():
            if key.startswith(f"{self.check}/") and key not in self.streaks:
                self.streaks[key] = self.previous.get(key, 0)
                self.problems[key] = message


def run(*args, stdin=None):
    done = subprocess.run(args, input=stdin, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          universal_newlines=True, timeout=COMMAND_TIMEOUT)
    if done.returncode != 0:
        raise RuntimeError(f"{' '.join(args[:3])} 失敗：{done.stderr.strip()[:200]}")
    return done.stdout


def psql(sql, stdin=None):
    return run("docker", "exec", "-i", "database", "psql", "-d", "kawa", "-U", "kawa",
               "-v", "ON_ERROR_STOP=1", "-qAtc", sql, stdin=stdin).strip()


def copy_rows(table, columns, rows):
    """用 COPY 的文字格式寫入：值只會被當資料，不會變成 SQL"""
    def cell(value):
        return (str(value).replace("\0", "").replace("\\", "\\\\")
                .replace("\t", "\\t").replace("\n", "\\n").replace("\r", "\\r"))

    lines = ("\t".join(cell(row[c]) for c in columns) + "\n" for row in rows)
    psql(f"COPY {table} ({', '.join(columns)}) FROM STDIN", stdin="".join(lines))


# ── 對外 ────────────────────────────────────────────────────────────────────

def check_urls(report, _state):
    for url in URLS:
        error = None
        for attempt in range(3):  # 部署重建容器有幾秒空窗，別為它記一筆
            if attempt:
                time.sleep(10)
            try:
                req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
                with urllib.request.urlopen(req, timeout=10) as res:
                    res.read()
                error = None
                break
            except urllib.error.HTTPError as e:
                error = f"HTTP {e.code}"
            except OSError as e:
                error = str(getattr(e, "reason", e))
        if error:
            report.add(f"url:{url}", f"{url} 打不通（{error}）")


def check_cert(report, _state):
    """直接連本機 nginx：公開網址看到的是 Cloudflare 的憑證，不是來源站這張"""
    try:
        with socket.create_connection(("127.0.0.1", 443), timeout=10) as raw:
            with ssl.create_default_context().wrap_socket(raw, server_hostname=ORIGIN_HOST) as tls:
                expires = ssl.cert_time_to_seconds(tls.getpeercert()["notAfter"])
    except ssl.SSLCertVerificationError as e:
        report.add("cert", f"來源站憑證無效：{e.verify_message}")
        return
    except OSError as e:
        report.add("cert", f"連不上本機 nginx 443（{e}）", runs=2)
        return
    days = int((expires - time.time()) // 86400)
    print(f"來源站憑證剩 {days} 天")
    if days < CERT_MIN_DAYS:
        report.add("cert", f"來源站憑證只剩 {days} 天，certbot 沒有續期成功")


# ── 主機 ────────────────────────────────────────────────────────────────────

def check_host(report, _state):
    disk = shutil.disk_usage("/")
    disk_pct = disk.used / disk.total * 100
    info = {}
    for line in Path("/proc/meminfo").read_text().splitlines():
        key, _, value = line.partition(":")
        info[key] = int(value.split()[0])
    available_pct = info["MemAvailable"] / info["MemTotal"] * 100
    swap_total = info["SwapTotal"]
    swap_pct = (swap_total - info["SwapFree"]) / swap_total * 100 if swap_total else 0
    print(f"主機 磁碟 {disk_pct:.0f}%  可用記憶體 {available_pct:.0f}%  swap {swap_pct:.0f}%")

    if disk_pct >= DISK_MAX_PCT:
        report.add("disk", f"磁碟已用 {disk_pct:.0f}%")
    if available_pct < MEM_AVAILABLE_MIN_PCT:
        report.add("mem", f"主機可用記憶體只剩 {available_pct:.0f}%", runs=2)
    if not swap_total:
        report.add("swap", "主機沒有 swap（重開機後沒掛上？）")
    elif swap_pct >= SWAP_MAX_PCT:
        report.add("swap", f"主機 swap 已用 {swap_pct:.0f}%", runs=2)


def check_backup(report, state):
    """備份失敗本身只留在 journalctl，而 B2 的舊檔 32 天後會刪光"""
    try:
        last = BACKUP_STAMP.stat().st_mtime
    except FileNotFoundError:  # 還沒成功過：從第一次巡檢開始算
        last = state.setdefault("backup_wait_since", time.time())
    hours = (time.time() - last) / 3600
    print(f"距上次備份成功 {hours:.0f} 小時")
    if hours >= BACKUP_MAX_HOURS:
        report.add("backup", f"異地備份已 {hours:.0f} 小時沒有成功，見 journalctl -u kawa-backup")


# ── 容器 ────────────────────────────────────────────────────────────────────

def inspect_containers():
    """回 {名稱: inspect 結果}。不存在的容器會讓 docker 回非 0，但其他的照樣印出來"""
    done = subprocess.run(["docker", "inspect", "--type", "container", *CONTAINERS],
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True,
                          timeout=COMMAND_TIMEOUT)
    if done.returncode != 0 and "no such container" not in done.stderr.lower():
        raise RuntimeError(f"docker inspect 失敗：{done.stderr.strip()[:200]}")
    return {c["Name"].lstrip("/"): c for c in json.loads(done.stdout or "[]")}


def not_running(found):
    return [n for n in CONTAINERS if n not in found or found[n]["State"]["Status"] != "running"]


def read_usage(container_id):
    """直接讀 cgroup v2：比 `docker stats` 省（那要 dockerd 取樣兩次、等 1～2 秒）"""
    group = CGROUP / "system.slice" / f"docker-{container_id}.scope"

    def pairs(name):
        return dict(line.split() for line in (group / name).read_text().splitlines())

    io_read = io_write = 0
    for line in (group / "io.stat").read_text().splitlines():
        fields = dict(f.split("=") for f in line.split()[1:] if "=" in f)
        io_read += int(fields.get("rbytes", 0))
        io_write += int(fields.get("wbytes", 0))
    return {
        # 扣掉可隨時回收的檔案快取，與 `docker stats` 同一種算法
        "mem": max(0, int((group / "memory.current").read_text()) - int(pairs("memory.stat")["inactive_file"])),
        "swap": int((group / "memory.swap.current").read_text()),
        "cpu_usec": int(pairs("cpu.stat")["usage_usec"]),
        "io_read": io_read,
        "io_write": io_write,
    }


def check_containers(report, state):
    found = inspect_containers()
    if not_running(found):
        time.sleep(20)  # 可能正在部署
        found = inspect_containers()
    for name in not_running(found):
        status = found[name]["State"]["Status"] if name in found else "不存在"
        report.add(f"down:{name}", f"容器 {name} 沒在跑（{status}）")

    now = time.time()
    previous = state.get("containers", {})
    current = {}
    rows = []
    for name, info in found.items():
        if info["State"]["Status"] != "running":
            continue
        try:
            usage = read_usage(info["Id"])
        except (OSError, KeyError, ValueError) as e:
            report.add(f"cgroup:{name}", f"讀不到容器 {name} 的用量（{e!r}）", runs=2)
            continue
        current[name] = {"id": info["Id"], "at": now, "restarts": info["RestartCount"], **usage}
        row = summarize(name, info["HostConfig"]["Memory"], current[name], previous.get(name))
        rows.append(row)
        print("容器 {name:<10} 記憶體 {mem_mb}/{mem_limit_mb}MB  swap {swap_mb}MB  CPU {cpu_pct:.1f}%  "
              "讀 {io_read_mb:.1f}MB  寫 {io_write_mb:.1f}MB  重啟 {restart_count}".format(**row))

        if row["mem_limit_mb"] and row["mem_mb"] / row["mem_limit_mb"] * 100 >= CONTAINER_MEM_MAX_PCT:
            report.add(f"mem:{name}", f"容器 {name} 記憶體 {row['mem_mb']}/{row['mem_limit_mb']}MB，接近上限", runs=2)
        if row["io_read_mb"] + row["io_write_mb"] >= CONTAINER_IO_MAX_MB:
            report.add(f"io:{name}", f"容器 {name} 磁碟讀寫 {(row['io_read_mb'] + row['io_write_mb']) / 1024:.0f}GB，"
                                     "可能撞到記憶體上限卡在回收")
        if row["new_restarts"] > 0:
            report.add(f"restart:{name}", f"容器 {name} 自己重啟了 {row['new_restarts']} 次")
    state["containers"] = current
    if rows and not report.dry_run:
        copy_rows("container_metrics", CONTAINER_COLUMNS, rows)


def summarize(name, limit, now, before):
    """累計值換成「距上次巡檢」的量。容器重建（id 變了）或計數器歸零時沒有基準，補 0"""
    if (before is None or before["id"] != now["id"] or now["at"] <= before["at"]
            or any(now[k] < before[k] for k in ("cpu_usec", "io_read", "io_write", "restarts"))):
        before = now
    seconds = now["at"] - before["at"]
    return {
        "name": name,
        "mem_mb": round(now["mem"] / MB),
        "mem_limit_mb": round(limit / MB),
        "swap_mb": round(now["swap"] / MB),
        "cpu_pct": (now["cpu_usec"] - before["cpu_usec"]) / 1e4 / seconds if seconds else 0.0,
        "io_read_mb": (now["io_read"] - before["io_read"]) / MB,
        "io_write_mb": (now["io_write"] - before["io_write"]) / MB,
        "restart_count": now["restarts"],
        "new_restarts": now["restarts"] - before["restarts"],
    }


# ── 日誌 ────────────────────────────────────────────────────────────────────

def collect_web_server_logs(report, state):
    """web-server 的 stderr 搬進 logs 表，`kawa-logs` 與後台才查得到。

    從這裡搬、不讓 web-server 自己回報：它最常見的錯誤就是連不到 backend。
    一律記 WARN：裡面混著「先用舊資料」這類小事，記 ERROR 會蓋過真正的問題"""
    last = state.get("web_server_log_at")
    done = subprocess.run(["docker", "logs", "--timestamps", "--since", last or "10m", "web-server"],
                          stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                          encoding="utf-8", errors="replace", timeout=COMMAND_TIMEOUT)
    if done.returncode != 0:
        raise RuntimeError(f"docker logs 失敗：{done.stderr.strip()[:200]}")
    rows = []
    for line in done.stderr.split("\n"):
        at, _, message = line.partition(" ")
        # --since 含端點，上次的最後一行會再出現；時間戳是固定寬度，可以直接比字串
        if not message.strip() or (last and at <= last):
            continue
        # reqwest 的錯誤會帶完整網址，query 可能有訪客輸入
        message = re.sub(r"(https?://[^\s?)]+)\?[^\s)]*", r"\1?…", message)
        rows.append({"level": "WARN", "target": "web_server", "message": message[:2000], "created_at": at})
    if not rows:
        return
    newest = rows[-1]["created_at"]
    if len(rows) > LOG_LINES_MAX:
        skipped = len(rows) - LOG_LINES_MAX
        rows = rows[:LOG_LINES_MAX]
        rows.append({**rows[-1], "message": f"（另有 {skipped} 行沒有搬，見 docker logs web-server）", "created_at": newest})
    print(f"web-server 錯誤輸出：{len(rows)} 行")
    if not report.dry_run:
        copy_rows("logs", ("level", "target", "message", "created_at"), rows)
    state["web_server_log_at"] = newest  # 寫入成功才前進，失敗的下次重搬


# ── 主流程 ──────────────────────────────────────────────────────────────────

CHECKS = (check_urls, check_cert, check_host, check_backup, check_containers, collect_web_server_logs)


def record(problems, reported):
    """只記變化：同一個異常持續整天也只有開始與恢復兩筆，不會每 5 分鐘洗一次"""
    rows = [("ERROR", f"異常：{m}") for k, m in problems.items() if k not in reported]
    rows += [("WARN", f"已恢復：{m}") for k, m in reported.items() if k not in problems]
    if rows:
        copy_rows("logs", ("level", "target", "message"),
                  [{"level": level, "target": "patrol", "message": m} for level, m in rows])


def load_state(path):
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return {}
    except ValueError:
        print("狀態檔壞了，重新開始", file=sys.stderr)
        return {}


def main():
    dry_run = "--dry-run" in sys.argv[1:]
    sys.stdout.reconfigure(line_buffering=True)  # 逾時被 systemd 砍掉時，已經查到的才留得在 journal
    # systemd 的 StateDirectory= 會給 STATE_DIRECTORY
    path = Path(os.environ.get("STATE_DIRECTORY", "/var/lib/kawa-patrol")) / "state.json"
    state = load_state(path)
    report = Report(state.get("streaks", {}), dry_run)
    for check in CHECKS:
        report.check = check.__name__
        try:
            check(report, state)
        except Exception as e:  # 一項檢查壞掉不能讓其他項跟著不跑
            report.add("error", f"{check.__name__} 無法執行：{e}", runs=2)  # 部署時 PG 會短暫連不上
            report.keep(state.get("reported", {}))
    state["streaks"] = report.streaks

    for problem in report.problems.values():
        print(f"異常：{problem}")
    if not report.problems:
        print("patrol OK")
    if dry_run:
        return 0

    try:
        record(report.problems, state.get("reported", {}))
        state["reported"] = report.problems
    except Exception as e:  # PG 掛了：不更新 reported，等它回來時還沒解決的才補記
        print(f"寫不進 logs 表：{e}", file=sys.stderr)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state))
    tmp.replace(path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
