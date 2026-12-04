# Reproduction and source provenance

Use a scratch directory. From this directory verify the publication and then unpack the individual large files into the archived filenames expected by the measurement scripts.

```bash
shasum -a 256 -c SHA256SUMS
cp -R experiments /path/to/scratch/evidence
python3 - /path/to/scratch/evidence <<'PY'
import gzip, shutil, sys
from pathlib import Path
for packed in Path(sys.argv[1]).rglob("*.gz"):
    with gzip.open(packed, "rb") as source, packed.with_suffix("").open("wb") as target:
        shutil.copyfileobj(source, target)
PY
```

[File inventory](FILE-INVENTORY.tsv) records the source byte hashes, publication byte hashes, and any redactions. Original manifests record original paths and bytes. Use this archive's manifest to verify published files.

The exact commits remain in the original local repository and a verified local Git bundle. The bundle preserves original commit author metadata and is retained locally. For public reproduction, the ordered text patches reproduce each exact source tree from the original baseline. The publication branch itself contains only evidence and documentation.

From a scratch Git worktree at the baseline, apply the patches one by one with `git apply --index` and compare `git write-tree` to the corresponding tree ID in [ancestry.tsv](source/ancestry.tsv). Stop at the source revision needed by an experiment. The resulting tree matches byte-for-byte, while committing it yourself will produce a different commit ID. Runners that guard the original commit ID require access to the local original objects or a source-tree verification in their scratch copy. [Verified trees](source/verified-trees.txt) · [Exact bundle digest](source/local-bundle.sha256)

The runners are historical copies. Replace the sanitized worktree and temp paths with scratch paths before execution. Use the recorded Docker image IDs or recreate equivalent pinned local images, install locked dependencies for the tested source, and keep PostgreSQL isolated. Image binaries, runtime directories, compiled builds, private paths, and host dependencies are outside the publication. The environment and actual limit files are included with each run. Some runners have recorded local image or directory prerequisites. The archive's verification regenerated the statistical summaries without rerunning the benchmarks.

Start with the individual experiment directory from the [index](README.md). Run its retained summarizer against the unpacked inputs. For Docker setup, workload and output definitions, see the [final scaling reproduction](experiments/final-vertical-comparison/REPRODUCE.md) and [original Docker runner](experiments/vertical-docker/run.sh). The native exploratory run is documented separately in its [reproduction guide](experiments/local-scalability/REPRODUCE.md).
