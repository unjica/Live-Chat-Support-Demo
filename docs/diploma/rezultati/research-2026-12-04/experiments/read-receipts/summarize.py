import csv,json,math
from pathlib import Path
from statistics import median
root=Path(__file__).resolve().parent
def percentile(a,p):
    return sorted(a)[math.ceil(len(a)*p)-1] if a else None
runs=[]
for line in (root/"status.tsv").read_text().splitlines():
    count,tabs,delay,rep,variant,status=line.split("\t")
    stem=root/f"{count}-{tabs}-{delay}-{rep}-{variant}"
    r=json.loads(stem.with_suffix(".json").read_text()) if stem.with_suffix(".json").exists() else {}
    row=dict(count=int(count),tabs=int(tabs),delay_ms=int(delay),rep=int(rep),variant=variant,status=int(status),evidence=stem.name,
        failure=r.get("failure"),correct=r.get("correct",False))
    if r.get("correct"):
        sql=r["statements"]
        updates=[s for s in sql if s["query"].startswith('UPDATE "public"."Conversation"')]
        clients=r["clients"]
        row.update(mark_read=sum(len(t["receipts"]) for t in clients),
            sql_calls=sum(s["calls"] for s in sql),update_statements=sum(s["calls"] for s in updates),
            updated_rows=sum(s["rows"] for s in updates),delivered_read_events=sum(len(t["readEvents"]) for t in clients),
            operator_payload_bytes=sum(t["bytes"] for t in clients),
            delivery_p95_ms=percentile(r["deliverySamples"],.95),delivery_p99_ms=percentile(r["deliverySamples"],.99),
            last_emit_to_final_read_ms=r["finalReadFromLastEmitMs"],start_to_final_read_ms=r["finalReadFromStartMs"])
        a,b=r["startEpochMs"],r["endEpochMs"]
        samples=[]
        for ln in stem.with_suffix(".cgroup.tsv").read_text().splitlines():
            try:
                vals=list(map(int,ln.split("\t")))
                if len(vals)==8:samples.append(vals)
            except ValueError:pass
        before=[v for v in samples if v[0]<=a]
        after=[v for v in samples if v[0]>=b]
        active=[v for v in samples if a<=v[0]<=b]
        if active:
            row["backend_rss_mib"]=max(v[4] for v in active)/1024
        if before and (active or after):
            left=before[-1]
            right=after[0] if after else active[-1]
            row["backend_cpu_ms"]=(right[1]-left[1])/1000
            row["backend_cpu_window_ms"]=right[0]-left[0]
        loops=[];broadcasts=0
        for line in stem.with_suffix(".server.log").read_text().splitlines():
            try:
                probe=json.loads(line)
                if not a<=probe.get("epochMs",-1)<=b:continue
                if probe.get("probe")=="loop":loops.append(probe["maxMs"])
                if probe.get("probe")=="broadcast" and probe.get("event")=="conversation_read":broadcasts+=1
            except (ValueError,AttributeError):pass
        row.update(read_broadcasts=broadcasts,max_event_loop_delay_ms=max(loops,default=None))
    runs.append(row)
med=[]
for key in dict.fromkeys((r["count"],r["tabs"],r["delay_ms"],r["variant"]) for r in runs):
    group=[r for r in runs if (r["count"],r["tabs"],r["delay_ms"],r["variant"])==key and r["correct"]]
    if group:
        med.append(dict(zip(("count","tabs","delay_ms","variant"),key),runs=len(group),**{
          k:median(vals) for k in group[0] if k not in ("count","tabs","delay_ms","rep","variant","status","correct")
          and (vals:=[r[k] for r in group if isinstance(r.get(k),(float,int))])}))
for n,data in (("individual-runs",runs),("run-medians",med)):
    if data:
        with (root/(n+".csv")).open("w",newline="") as f:
            writer=csv.DictWriter(f,list(dict.fromkeys(k for r in data for k in r)))
            writer.writeheader();writer.writerows(data)
(root/"RESULTS.json").write_text(json.dumps({"runs":runs,"medians":med},indent=2)+"\n")
for r in med:
    print(*[r.get(k) for k in ("tabs","delay_ms","variant","runs","mark_read","sql_calls","update_statements","updated_rows","read_broadcasts",
        "operator_payload_bytes","delivery_p95_ms","delivery_p99_ms","last_emit_to_final_read_ms","backend_cpu_ms","backend_rss_mib","max_event_loop_delay_ms")],sep="\t")
