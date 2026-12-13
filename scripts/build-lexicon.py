"""Build compact, local lookup files from ECDICT and ipa-dict."""
import csv,io,tarfile,json,re,gzip,shutil
from pathlib import Path
from collections import defaultdict
base=Path("public/lexicon")
base.mkdir(exist_ok=True)
shutil.copyfile("tmp/ecdict-license.txt",base/"ECDICT-LICENSE.txt")
shutil.copyfile("third-party/ipa-dict-LICENSE.txt",base/"ipa-dict-LICENSE.txt")
ipa={}
for line in Path("tmp/ipa-dict/data/en_US.txt").read_text(encoding="utf8").splitlines():
    k,v=line.split("\t",1)
    ipa[k.lower()]=v.split(", ")[0].replace("ɹ","r").replace("ɫ","l")
groups=defaultdict(dict)
with tarfile.open("tmp/ecdict.tgz") as t:
    for row in csv.DictReader(io.TextIOWrapper(t.extractfile("package/assets/ecdict.csv"),encoding="utf8")):
        term=row["word"].lower()
        if not re.fullmatch("[a-z][a-z' -]+",term):continue
        zh=row["translation"].split("\\n[")[0].replace("\\n","；")
        if not zh or not re.search("[一-鿿]",zh):continue
        phon=ipa.get(term)
        if not phon and not (row["tag"] or row["oxford"] or row["collins"] or " " in term):continue
        if not phon and " " in term and all(w in ipa for w in term.split()):
            phon="/"+' '.join(ipa[w].strip("/") for w in term.split())+"/"
        if not phon:continue
        en=row["definition"].split("\\n")[0]
        if len(en)>170:en=""
        if term not in groups[term[0]] or term==row["word"]:
            groups[term[0]][term]=[phon,zh[:110],en]
groups["l"]["lecture hall"]=["/ˈlɛktʃər hɔl/","n. 阶梯教室，讲堂","A large room where lectures are given."]
for k,data in groups.items():
    raw=json.dumps(data,ensure_ascii=False,separators=(',',':')).encode("utf8")
    (base/(k+".bin")).write_bytes(gzip.compress(raw,compresslevel=6,mtime=0))
print(sum(map(len,groups.values())),sum(p.stat().st_size for p in base.glob("*.bin")))
