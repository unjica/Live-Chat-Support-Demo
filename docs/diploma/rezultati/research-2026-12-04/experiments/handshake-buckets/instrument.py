from pathlib import Path
import sys
for variant in ("baseline","optimized"):
    base=Path(sys.argv[1])/variant
    p=base/"main.js"
    s=p.read_text()
    def change(a,b):
        global s
        assert s.count(a)==1,a
        s=s.replace(a,b)
    change("allowRequest: (req, done) => {", """allowRequest: (function bench(req, done) {
                const seed = Number(req.headers['x-bench-seed']);
                if (seed) {
                    for (let i=0;i<seed;i++) bench.call(this, {
                        socket: {remoteAddress:'127.0.0.1'},
                        headers:{'x-real-ip':`10.6.${i>>8}.${i&255}`,'x-bench-clock':i<Math.floor(seed/2)?1000:2000}
                    },(err,ok)=>{if(!ok) throw Error('Fixture admission failed');});
                    return done(null,false);
                }
                const id = req.headers['x-bench-id'];""")
    change("const now = Date.now();","""const now = Number(req.headers['x-bench-clock']);
                const start = id ? process.hrtime.bigint() : 0n;""")
    if variant=="baseline":
        change("""for (const [ip, bucket] of this.attempts) {
                    if (bucket.reset <= now)
                        this.attempts.delete(ip);
                }""","""let inspected=0,removed=0;
                for (const [ip, bucket] of this.attempts) {
                    if(id) inspected++;
                    if (bucket.reset <= now) {
                        this.attempts.delete(ip);
                        if(id) removed++;
                    }
                }""")
    else:
        change("this.attempts.cleanup(now);","const {inspected,removed}=this.attempts.cleanup(now,!!id);")
        h=base/"handshake-buckets.js"
        js=h.read_text()
        assert "cleanup(now) {" in js
        js=js.replace("cleanup(now) {","cleanup(now,measure) {\n        let inspected=0,removed=0;")
        js=js.replace("while (this.expiry.length &&","while (this.expiry.length && (!measure || ++inspected) &&")
        js=js.replace("this.buckets.delete(this.expiry[0].ip);","this.buckets.delete(this.expiry[0].ip);\n            if(measure) removed++;")
        ending="            this.expiry[index] = tail;\n        }\n    }"
        assert ending in js
        h.write_text(js.replace(ending,ending[:-5]+"    return {inspected,removed};\n    }"))
    change("// Forwarding headers", """const cleanupNs = id ? Number(process.hrtime.bigint()-start) : 0;
                if(id) {
                    const complete=done;
                    done=(err,ok)=>{
                        process.stdout.write(JSON.stringify({probe:"cleanup",id,cleanupNs,inspected,removed,ok,epochMs:Date.now()})+"\\n");
                        return complete(err,ok);
                    };
                }
                // Forwarding headers""")
    change('done(null, ++bucket.count <= 60 && (!req.headers.origin || origins.includes(req.headers.origin)));\n            },',
           'done(null, ++bucket.count <= 60 && (!req.headers.origin || origins.includes(req.headers.origin)));\n            }).bind(this),')
    p.write_text(s)
