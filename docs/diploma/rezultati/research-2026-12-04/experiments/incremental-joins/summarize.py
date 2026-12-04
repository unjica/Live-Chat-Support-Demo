import csv,json,math
from collections import Counter
from pathlib import Path
from statistics import median
root=Path(__file__).resolve().parent
def percentile(values,p):
    return sorted(values)[math.ceil(len(values)*p)-1] if values else None
def sum_sql(statements):
    def conversations(q):
        return q.startswith("SELECT ") and 'FROM "public"."Conversation"' in q
    def list_query(q):
        return conversations(q) and '"operatorLastReadSequence"' in q and '"tokenHash"' not in q and ' LIMIT ' not in q
    return dict(sql_calls=sum(s["calls"] for s in statements),
        conversation_rows=sum(s["rows"] for s in statements if conversations(s["query"])),
        full_list_rows=sum(s["rows"] for s in statements if list_query(s["query"])))
runs=[]
for line in (root/"status.tsv").read_text().splitlines():
    seed,ops,rep,variant,status=line.split("\t")
    prefix=root/f"{seed}-{ops}-{rep}-{variant}"
    path=prefix.with_suffix(".json")
    r=json.loads(path.read_text()) if path.exists() else {}
    row=dict(seed=int(seed),operators=int(ops),repetition=int(rep),variant=variant,status=int(status),evidence=prefix.name,failure=r.get("failure"))
    row["failed_checks"]=sum(not (c["listCorrect"] and c["presenceCorrect"]) for c in r.get("checks",[]))
    row["connection_failures"]=len(r.get("failures",[]))
    server=[]; samples=[]
    for line in prefix.with_suffix(".server.log").read_text().splitlines():
        try:
            v=json.loads(line)
            if v.get("probe"):server.append(v)
        except (ValueError,AttributeError):pass
    if prefix.with_suffix(".cgroup.tsv").exists():
        for line in prefix.with_suffix(".cgroup.tsv").read_text().splitlines():
            try:
                v=[int(x) for x in line.split("\t")]
                if len(v)==8:samples.append(v)
            except ValueError:pass
    for name,p in r.get("phases",{}).items():
        a,b=p["startEpochMs"],p["endEpochMs"]
        detail=sum_sql(p["statements"])
        measured=[m["joinMs"] for m in r["clients"] if m["phase"]==name and "joinMs" in m and not m.get("error")]
        total=[m["totalMs"] for m in r["clients"] if m["phase"]==name and "totalMs" in m and not m.get("error")]
        detail.update({f"{kind}_{q}_ms":percentile(values,fraction) for kind,values in [("ack",measured),("connect_to_ack",total)]
                       for q,fraction in (("p50",.5),("p95",.95),("p99",.99))})
        traffic=r["wire"].get(name,{})
        detail["serialized_bytes"]=sum(v["bytes"] for v in traffic.values())
        detail["delivered_event_count"]=sum(v["packets"] for k,v in traffic.items() if k.endswith("_event"))
        broadcasts=Counter(s["event"] for s in server if s["probe"]=="broadcast" and a<=s["epochMs"]<=b)
        detail["broadcast_calls"]=sum(broadcasts.values())
        detail["full_list_broadcast_calls"]=broadcasts["conversations"]
        loop=[s for s in server if s["probe"]=="loop" and a<=s["epochMs"]<=b and s["samples"]]
        detail["event_loop_max_ms"]=max((s["maxMs"] for s in loop),default=None)
        before=[s for s in samples if s[0]<=a]
        after=[s for s in samples if s[0]>=b]
        if before and after:
            left,right=before[-1],after[0]
            detail["cpu_ms"]=(right[1]-left[1])/1000
            detail["rss_mib"]=max(s[4] for s in samples if left[0]<=s[0]<=right[0])/1024
        row.update({name+"_"+k:v for k,v in detail.items()})
    runs.append(row)
med=[]
for seed,ops,variant in dict.fromkeys((r["seed"],r["operators"],r["variant"]) for r in runs):
    group=[r for r in runs if (r["seed"],r["operators"],r["variant"])==(seed,ops,variant) and "reconnect_sql_calls" in r]
    if not group:continue
    nums={key:median(values) for key in group[0] if key not in ("seed","operators","repetition","variant","status")
          and (values:=[r[key] for r in group if isinstance(r.get(key),(int,float))])}
    med.append(dict(seed=seed,operators=ops,variant=variant,runs=len(group),**nums))
for name,rows in [("individual-runs",runs),("run-medians",med)]:
    with (root/f"{name}.csv").open("w",newline="") as f:
        writer=csv.DictWriter(f,list(dict.fromkeys(k for r in rows for k in r)))
        writer.writeheader();writer.writerows(rows)
(root/"RESULTS.json").write_text(json.dumps({"runs":runs,"medians":med},indent=2)+"\n")
for r in med:
    out=[r[k] for k in ("seed","operators","variant","runs")]
    for phase in ("operators","join","reconnect"):
        out.append("/".join(f"{r.get(phase+'_'+k,0):,.2f}" for k in ("sql_calls","full_list_rows","serialized_bytes","broadcast_calls","ack_p95_ms","cpu_ms","rss_mib","event_loop_max_ms")))
    out.append(r["failed_checks"])
    print(*out,sep="\t")
