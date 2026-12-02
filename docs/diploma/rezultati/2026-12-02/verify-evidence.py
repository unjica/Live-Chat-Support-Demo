import csv
import json
from collections import Counter
from pathlib import Path

root = Path(__file__).resolve().parent
def read(p):
    return (root/p).read_text()
def status(p):
    return [line.split("\t") for line in read(p).splitlines()]
def data(p):
    return json.loads(read(p))

native = dict(status("native-status.tsv"))
for name in ("install","migrate-jest","lint","typecheck","build","jest","migrate-browser","browsers","chromium-version","playwright","bundle-scan"):
    assert native[name]=="0",name
assert "32 passed" in read("jest.log")
assert "5 passed" in read("playwright.log")
assert "1 passed" in read("recovery-6002.log")
assert read("compose-smoke.log").startswith("PASS")
assert read("compose18-smoke.log").startswith("PASS")
assert read("compose18-postgres.txt").startswith("PostgreSQL 18.6")
assert data("vercel-deployment-api.json")["meta"]["gitCommitSha"]=="18914b759576be06e8c426bc4a504fb92911c64a"
assert data("railway-name-readonly.json")[1]["id"]=="62d0e573-9bb2-4190-b630-330f28fe918d"

replay = status("replay-status.tsv")
counts = Counter((phase,ref,code) for phase,ref,rep,code in replay)
assert counts == {("historical","1114039","0"):6,("historical","f7e5c08","0"):6,
                  ("original","final","0"):6,("strengthened","final","0"):6},counts
for phase, ref, rep, _ in replay:
    result = data(f"{phase}-{ref}-{rep}.json")
    assert read(f"{phase}-{ref}-{rep}.postgres").startswith("18.6")
    assert result["node"]=="v22.21.1"
    if phase=="strengthened":
        assert tuple(len(result[k]) for k in ("ids","sends","replies","operatorMessages","histories"))==(100,500,100,600,100)
    else:
        c=result["concurrency"]
        assert c["visitors"]==100 and c["send_acks_ok"]==500 and c["replies_ok"]==100
        assert c["operator_received"]==600 and c["visitors_with_foreign_messages"]==0 and c["visitors_receiving_all_own"]==100
        assert c["history_ordered_by_sequence"]

controlled = status("controlled-status.tsv")
counts = Counter((phase,code) for phase,_,_,_,code in controlled)
assert counts == {("gate","0"):15,("measure","0"):90,("profile","0"):15,("traversal","0"):90},counts
for phase, size, variant, rep, _ in controlled:
    stem=f"controlled-{phase}-{size}-{variant}-{rep}"
    assert read(stem+".postgres").startswith("18.6")
    records=[json.loads(line) for line in read(stem+".jsonl").splitlines()]
    if phase=="measure":
        assert Counter((r["kind"],r["warmup"]) for r in records)=={("open",True):2,("open",False):6,("live",True):2,("live",False):30},stem
    elif phase=="traversal":
        complete=[r for r in records if r["kind"]=="full-traversal"]
        assert len(complete)==1 and complete[0]["verifiedRows"]==int(size),stem
        assert (len(complete[0]["pages"])==1 if variant in ("A","B") else len(complete[0]["pages"])==(int(size)+49)//50),stem
        if size=="10000" and variant=="C":
            assert len([r for r in records if r["kind"]=="throttle"])==1,stem

ordinary = [int(x[4]) for x in controlled if x[0]=="measure"]
assert len(ordinary)==90 and sum(ordinary)==0
comparisons = list(csv.DictReader((root/"controlled-comparisons.csv").open()))
for size in ("5","50","500","5000","10000"):
    for flow in ("open","live"):
        for pair in ("AB","BC","AC"):
            pair_rows=[r for r in comparisons if (r["size"],r["workflow"],r["comparison"],r["metric"])==(size,flow,pair,"workflow_ms")]
            assert len(pair_rows)==5 and all(r["paired_repetitions"]=="6" for r in pair_rows),(size,flow,pair)
print("PASS: native, Compose, provenance, all replay slots, all controlled slots and paired summaries")
