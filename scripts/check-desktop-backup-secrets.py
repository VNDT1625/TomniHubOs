"""Conservative staged-file preflight; prints only candidate filenames and classes."""
import subprocess
import re
def git(*a):
    return subprocess.check_output(['git',*a])
names=git('diff','--cached','--name-only','--diff-filter=ACMR','-z').decode('utf-8').split('\0')
patterns={'private-key':rb'-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----','github':rb'\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b','google':rb'\b(?:AIza[0-9A-Za-z_-]{35}|GOCSPX-[0-9A-Za-z_-]{20,}|1//[0-9A-Za-z_-]{30,})\b','slack':rb'\bxox[baprs]-[A-Za-z0-9-]{18,}\b','openai':rb'\bsk-(?:proj-)?[A-Za-z0-9_-]{30,}\b','aws':rb'\bAKIA[A-Z0-9]{16}\b','jwt':rb'\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{25,}\b','hubspot':rb'\bpat-(?:na1|eu1|ap1)-[A-Fa-f0-9-]{36}\b'}
hits=[];large=[];count=0
for name in filter(None,names):
    count+=1
    if re.search(r'(^|/)(?:\.env(?:\.|$)|__pycache__/)|\.(?:dpapi|pem|pfx|p12|key|sqlite|db|pyc)$',name,re.I):
        hits.append((name,'sensitive-path'));continue
    b=git('show',':'+name)
    if len(b)>20*1024*1024:large.append((name,len(b)))
    for kind,rx in patterns.items():
        if re.search(rx,b):hits.append((name,kind))
print('scanned staged changed files:',count,'large:',large,'candidate paths/types only:',hits)
raise SystemExit(1 if hits or large else 0)
