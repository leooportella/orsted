import ast
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
BASE = sys.argv[1] if len(sys.argv) > 1 else "a45a1e6"


class Text(ast.NodeTransformer):
    def __init__(self):
        self.seen = []

    def visit_Constant(self, n):
        if isinstance(n.value, str):
            self.seen.append(n.value)
            return ast.Constant("")
        return n


def shape(src):
    t = Text()
    return ast.dump(t.visit(ast.parse(src))), t.seen


files = subprocess.run(["git", "ls-tree", "-r", "--name-only", BASE, "packages/tracker/engine"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
bad = changed = 0
for f in files:
    old = subprocess.run(["git", "show", f"{BASE}:{f}"], cwd=ROOT, capture_output=True, check=True).stdout
    new = (ROOT / f).read_bytes()
    if old == new:
        continue
    a, x = shape(old.decode())
    b, y = shape(new.decode())
    diff = [(p, q) for p, q in zip(x, y) if p != q]
    ok = f.endswith(".py") and a == b and len(x) == len(y)
    bad += not ok
    changed += len(diff)
    print("OK  " if ok else "DIFF", f, len(diff), "messages")
    if "-v" in sys.argv:
        for p, q in diff:
            print("     ", repr(p), "->", repr(q))
print(f"{len(files)} files, {changed} messages translated, {bad} files with code changes")
sys.exit(bool(bad))
