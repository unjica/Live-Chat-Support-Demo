import csv
import json
import re
from pathlib import Path

out = Path(__file__).resolve().parent
repo = out.parents[3]
unknown = "unknown"
cols = ("category", "case", "date", "sha", "os", "architecture", "cpu_model",
        "logical_cpus", "ram_bytes", "node", "postgres_server", "prisma",
        "playwright", "chromium", "configuration", "result", "evidence")
rows = []
def add(category, case, date=unknown, sha=unknown, result=unknown, evidence=unknown, **data):
    rows.append(dict.fromkeys(cols,unknown) | dict(category=category,case=case,date=date,sha=sha,result=result,evidence=evidence) | data)

oct_sha = "111403902bd7d1c344358fc5fcd4968c0ad6e3ab"
nov_sha = "f7e5c08f53b9f318c717c2e1dad12256f7e645cf"
review_sha = "bf0ddb074ada9e93006b5be57e154691b3f45122"
final_sha = "f953eb334493c1f70465966ec5c0e9e250b7f227"
results = repo / "docs/diploma/rezultati"
for pattern, sha, date, meta in (
    ("bench-2026-10-26-*.json",oct_sha,"2026-10-26",dict(node="22.23.4",postgres_server="18.6")),
    ("bench-2026-11-28-*.json",nov_sha,"2026-11-28",dict(node="22.21.1",postgres_server="18.6",cpu_model="Apple M5 Pro",logical_cpus=15)),
):
    for path in sorted(results.glob(pattern)):
        doc = json.loads(path.read_text())
        add("historical benchmark",path.stem,date,sha,json.dumps(doc,separators=(",",":")),
            str(path.relative_to(repo)),configuration="100 sequential exchanges; 100 visitors × 5 sends; 100 replies; original harness; October host recorded as eight cores",
            **meta)

add("historical local","October 26 Jest","2026-10-26",oct_sha,"28/28","docs/diploma/rezultati/jest-2026-10-26.txt",
    os="Linux",architecture="x64",node="22.23.4",postgres_server="18.6",prisma="6.19.3",configuration="Dedicated chat_test; npm test")
for case,result in (("Playwright","2/2 reported"),("install and migrations","passed per diploma"),("lint and typecheck","passed per diploma"),("production build","passed per diploma")):
    add("historical local",case,"2026-10-26",oct_sha,result,"docs/diploma/05-rezultati-testov.md",
        os="Linux",architecture="x64",node="22.23.4",postgres_server="18.6",playwright="1.64.1" if case=="Playwright" else unknown)
for suite, result in (("jest","30/30"),("playwright","3/3")):
    add("historical local",suite,"2026-10-27",result=result,evidence=f"docs/diploma/gradivo/testing/{suite}-2026-10-27.txt",
        configuration="diploma_e2e, 127.0.0.1:55432",prisma="6.19.3" if suite=="jest" else unknown)
    add("historical local",suite+" confirmation","2026-10-27",result=result+" reported",
        evidence="docs/diploma/05-rezultati-testov.md",configuration="chat_verify, source reported same as main")
for stem,sha,pg,jest,pw in (("history-pagination",nov_sha,"14.17","32/32","4/4"),("final-review",review_sha,unknown,"32/32","5/5")):
    for suite,result in (("jest",jest),("playwright",pw)):
        add("historical local",suite+" "+stem,"2026-11-28",sha,result,
            f"docs/diploma/rezultati/{suite}-2026-11-28-{stem}.txt",postgres_server=pg if suite=="jest" else unknown,prisma="6.19.3" if suite=="jest" else unknown)
add("historical local","Review defect reproduction","2026-11-28","47c389438e346a4b94174096e72cd9066dc2c30b",
    "Unbounded receipt marker and rate-window stall reproduced; concurrent send during catch-up passed",
    "docs/diploma/rezultati/reproduction-2026-11-28-final-review.txt")
for label,day,sha,path in (
    ("Hosted backend TLS, health, WSS, exchange, isolation, restart, CORS, authentication and limiter","2026-10-23/24","5a18402 / 9a1f67e","docs/diploma/05-rezultati-testov.md"),
    ("Hosted v2 smoke and browser bundle","2026-10-27","9cfd4f28","docs/diploma/gradivo/testing/pregled-testov.md"),
    ("Practical screenshot capture","2026-10-27",unknown,"docs/diploma/gradivo/testing/izvedba-lokalno.md"),
    ("Production HTTPS, health, exchange, receipt bounds, 106 missed, and pagination","2026-11-28","18914b759576be06e8c426bc4a504fb92911c64a","docs/diploma/rezultati/production-verification-2026-11-28.txt"),
):
    add("historical manual evidence",label,day,sha,"passed as recorded",path)

def match(pattern,text):
    hit = re.search(pattern,text,re.I)
    return hit[1] if hit else unknown

for path in sorted(out.glob("ci-[0-9]*.json")):
    if not path.stat().st_size:
        continue
    info = json.loads(path.read_text())
    log = path.with_suffix(".log")
    text = log.read_text() if log.exists() else ""
    for job in info.get("jobs", []):
        name = job["name"]
        lines = "\n".join(line for line in text.splitlines() if name+"\t" in line)
        architecture = match(r"on (x86_64|aarch64)-", lines)
        if architecture == unknown and "linux64" in lines:
            architecture = "x64 (browser artifact)"
        add("historical CI",name+" "+path.stem,info.get("createdAt",unknown),info.get("headSha",unknown),
            job.get("conclusion",unknown),path.name+"; "+log.name,
            os=match(r"Image: (ubuntu-[\d.]+)",lines),architecture=architecture,node=match(r"node: v([\d.]+)",lines),
            postgres_server=match(r"starting PostgreSQL ([\d.]+)",lines),
            prisma=match(r"Generated Prisma Client \(v([\d.]+)\)",lines),
            playwright= "1.64.1 (lock)" if "Chrome for Testing" in lines else unknown,
            chromium=match(r"Chrome for Testing ([\d.]+)",lines),
            configuration="; ".join(s["name"] for s in job.get("steps",[]) if s.get("conclusion")=="success"))

native = dict(os="macOS 27.2.1 (26B131)",architecture="arm64",cpu_model="Apple M5 Pro",logical_cpus=15,
    ram_bytes=25769803776,node="22.21.1",postgres_server="18.6",prisma="6.19.3")
for name, code in (line.split("\t") for line in (out/"native-status.tsv").read_text().splitlines()):
    browser = dict(playwright="1.64.1",chromium="156.0.8078.4") if name in ("browsers","chromium-version","playwright") else {}
    add("new native",name,"2026-12-02",final_sha,"exit "+code,name+".log",configuration="native.sh",**native,**browser)
for script, category, label, sha in (
    ("recovery-6002.log","new native","6,002 missed plus one initial",final_sha),
    ("compose-smoke.log","new Docker smoke","Compose HTTP, WebSocket authentication, two visitors and four messages",final_sha),
    ("compose18-smoke.log","new Docker smoke","PostgreSQL 18.6 override smoke, isolated project and volume",final_sha),
    ("production-readonly.log","new production read-only","TLS and health",unknown),
):
    if (out/script).exists():
        data = native if category=="new native" else {}
        if category=="new Docker smoke":
            prefix = script.split("-")[0]
            if (out/(prefix+"-postgres.txt")).exists():
                data = dict(os="Docker Desktop Linux VM", architecture="aarch64",node=(out/(prefix+"-node.txt")).read_text().strip(),
                            postgres_server=match(r"PostgreSQL ([\d.]+)",(out/(prefix+"-postgres.txt")).read_text()))
        add(category,label,"2026-12-02",sha,(out/script).read_text().splitlines()[-1],script,**data)
for status, category in (("replay-status.tsv","replay"),("controlled-status.tsv","controlled")):
    source = out/status
    if not source.exists():
        continue
    for line in source.read_text().splitlines():
        p = line.split("\t")
        label = "-".join(p[:-1])
        sha = {"1114039":oct_sha,"f7e5c08":nov_sha}.get(p[1],final_sha)
        path = label+".json" if category=="replay" else "controlled-"+label+".jsonl"
        add(category,label,"2026-12-02",sha,"exit "+p[-1],path,configuration=status,**native)

with (out/"inventory.csv").open("w",newline="") as file:
    writer = csv.DictWriter(file, cols)
    writer.writeheader()
    writer.writerows(rows)
(out/"inventory.json").write_text(json.dumps(rows,indent=2)+"\n")
