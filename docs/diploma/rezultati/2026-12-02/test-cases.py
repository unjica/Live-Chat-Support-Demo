import csv
import re
import subprocess
from collections import Counter
from pathlib import Path

out = Path(__file__).resolve().parent
repo = out.parents[3]
sources = ("backend/test/chat.spec.ts", "backend/test/security.spec.ts", "e2e/chat.spec.ts")
revisions = [
    ("October 26 local","2026-10-26","111403902bd7d1c344358fc5fcd4968c0ad6e3ab",
     ("docs/diploma/rezultati/jest-2026-10-26.txt","docs/diploma/05-rezultati-testov.md")),
    ("November 28 feature","2026-11-28","f7e5c08f53b9f318c717c2e1dad12256f7e645cf",
     ("docs/diploma/rezultati/jest-2026-11-28-history-pagination.txt","docs/diploma/rezultati/playwright-2026-11-28-history-pagination.txt")),
    ("November 28 final review","2026-11-28","bf0ddb074ada9e93006b5be57e154691b3f45122",
     ("docs/diploma/rezultati/jest-2026-11-28-final-review.txt","docs/diploma/rezultati/playwright-2026-11-28-final-review.txt")),
    ("December 2 native","2026-12-02","f953eb334493c1f70465966ec5c0e9e250b7f227",
     ("jest.log","playwright.log")),
]
matcher = re.compile(r'^\s*(?:test|it)\(\s*["\x27]([^"\x27]+)["\x27]', re.M)
rows = []
for stage,date,sha,logs in revisions:
    for source in sources:
        text = subprocess.check_output(["git","show",f"{sha}:{source}"], cwd=repo, text=True)
        for hit in matcher.finditer(text):
            line = text.count("\n",0,hit.start())+1
            rows.append(dict(stage=stage,date=date,sha=sha,source=source,line=line,case=hit[1],
                             outcome="passed per all-passing suite result",evidence=logs[source.startswith("e2e/")]))
rows.append(dict(stage="December 2 supplementary",date="2026-12-02",sha=revisions[-1][2],source="audit-recovery-6002.spec.ts",
                 line=22,case="recovers 6002 missed messages with exact ordered content",outcome="passed",evidence="recovery-6002.log"))
with (out/"individual-test-matrix.csv").open("w",newline="") as stream:
    writer=csv.DictWriter(stream,rows[0].keys()); writer.writeheader(); writer.writerows(rows)
print(Counter((r["stage"],r["source"].startswith("e2e/")) for r in rows))
