"""Build the packaged ReadLeaf English–Chinese dictionary. Python 3.10+, stdlib only."""
import csv
import gzip
import hashlib
import json
import re
import shutil
import unicodedata
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / 'tmp/dict'
OUT = ROOT / 'extension/dict'
REV = '39cfb9672c0906b63569e0453c2e6abfb9ab182a'
SOURCE = f'https://raw.githubusercontent.com/skywind3000/ECDICT/{REV}/'
SHA256 = {
    'ecdict.csv': 'd1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc',
    'LICENSE': 'f8552dd246f61a4e064569eae6194a01c6b3d63b03bf27c6ca863593c549ed0f',
}
SIZE = 2500
VALID = re.compile(r"[a-z0-9][a-z0-9'-]*(?: [a-z0-9][a-z0-9'-]*){0,3}")
CHINESE = re.compile(r'[\u3400-\u9fff]')
# For some inflected forms the only Chinese text says "past tense of ...".
FORM_ONLY = re.compile(r"[a-zA-Z .,\(\)<>（）\[\]'-]*[a-zA-Z]\s*的?(?:动词|名词|形容词|副词|第三人称|单数|过去式?|复数|分词|完成|和|及|形式|现在|变形|变化|原形|比较级|最高级|ing|式|的|与|时|态|人称|[，,、；; （）()]){1,}[。.]*$")
PHONETIC_MAP = str.maketrans({"ә": "ə", "'": "ˈ", ":": "ː", ".": "ˌ", ",": "ˌ", "є": "ɛ"})


def source(name):
    path = CACHE / name
    if not path.exists():
        CACHE.mkdir(exist_ok=True, parents=True)
        with urllib.request.urlopen(SOURCE + name, timeout=100) as stream:
            data = stream.read()
        if hashlib.sha256(data).hexdigest() != SHA256[name]:
            raise ValueError(f'Bad download: {name}')
        path.write_bytes(data)
    elif hashlib.sha256(path.read_bytes()).hexdigest() != SHA256[name]:
        raise ValueError(f'Remove corrupt cached source: {path}')
    return path


def normalize(word):
    return ' '.join(unicodedata.normalize('NFKC', word).lower().replace('’', "'").split())


def dictionary():
    entries, forms = {}, {}
    with source('ecdict.csv').open(encoding='utf-8', newline='') as stream:
        for row in csv.DictReader(stream):
            word = normalize(row['word'])
            if not VALID.fullmatch(word) or len(word) > 96 or not re.search('[a-z]', word):
                continue
            lines = [' '.join(s.split()) for s in row['translation'].replace(r'\n','\n').splitlines()]
            translation = '\n'.join(dict.fromkeys(s for s in lines if s))
            if not CHINESE.search(translation):
                continue
            ipa = row['phonetic'].strip(' /[]').split('/')[0].strip().translate(PHONETIC_MAP)
            entries[word] = [ipa, translation]
            for pair in row['exchange'].split('/') if row['exchange'] else ():
                key, _, value = pair.partition(':')
                value = normalize(value)
                if value == word or not VALID.fullmatch(value):
                    continue
                if key == '0' and FORM_ONLY.fullmatch(translation):
                    forms[word] = value
                elif key in ('s', 'p', 'd', 'i', '3', 'r', 't'):
                    forms.setdefault(value, word)

    for form, base in forms.items():
        if base in entries and (form not in entries or FORM_ONLY.fullmatch(entries[form][1])):
            entries[form] = base
    # Additional terms/modern senses. Aliases in this file are manually reviewed.
    glossary = (ROOT / 'tools/dict_terms.txt').read_text(encoding='utf-8').splitlines()
    seen_terms = set()
    for row in glossary:
        if not row or row.startswith('#'):
            continue
        term, ipa, meaning, variants = row.split('|')
        if term in seen_terms or not VALID.fullmatch(term) or not CHINESE.search(meaning):
            raise ValueError(row)
        seen_terms.add(term)
        old = entries.get(term)
        ipa = ipa or (old[0] if isinstance(old, list) else '')
        entries[term] = [ipa, meaning.replace(r'\n', '\n')]
        for form in variants.split(',') if variants else ():
            if form in seen_terms or not VALID.fullmatch(form):
                raise ValueError(form)
            seen_terms.add(form)
            entries[form] = term

    # Flatten up front: every reference is at most one hop. No runtime recursion.
    for form, base in list(entries.items()):
        if not isinstance(base, str):
            continue
        seen = {form}
        while isinstance(entries.get(base), str) and base not in seen:
            seen.add(base)
            base = entries[base]
        if isinstance(entries.get(base), list):
            entries[form] = base
        else:
            del entries[form]
    return entries


def write_baseline(csv_path, destination, count):
    """Package the Git data version and local changes for an on-demand refresh."""
    digest = hashlib.sha1(f'blob {csv_path.stat().st_size}\0'.encode())
    with csv_path.open('rb') as source_file:
        for chunk in iter(lambda: source_file.read(1024 * 1024), b''):
            digest.update(chunk)
    glossary = (ROOT / 'tools/dict_terms.txt').read_text(encoding='utf-8').splitlines()
    terms = [row.replace(r'\n', '\n').split('|') for row in glossary if row and not row.startswith('#')]
    constants = {
        "BUNDLED": {"version": digest.hexdigest(), "count": count},
        "BLOCK_SIZE": SIZE,
        "IPA": {chr(key): value for key, value in PHONETIC_MAP.items()},
        "TERMS": terms,
    }
    with destination.open('w', encoding='utf-8') as output:
        print('// Generated by tools/dict_build.py from the bundled ECDICT and local glossary.', file=output)
        for name, value in constants.items():
            print(f'export const {name} = {json.dumps(value, ensure_ascii=False)};', file=output)
        print(f'export const VALID = /^{VALID.pattern}$/;', file=output)
        print(f'export const FORM_ONLY = /^{FORM_ONLY.pattern}/;', file=output)


def build():
    entries = dictionary()
    words = sorted(entries)
    OUT.mkdir(exist_ok=True, parents=True)
    shutil.copyfile(source('LICENSE'), OUT / 'LICENSE.txt')
    for old in OUT.glob('block-*.gz'):
        old.unlink()
    end_keys = []
    for start in range(0, len(words), SIZE):
        group = words[start:start + SIZE]
        chunk = {k: entries[k] for k in group}
        raw = json.dumps(chunk, ensure_ascii=False, separators=(',', ':')).encode()
        with (OUT / f'block-{len(end_keys)}.gz').open('wb') as file:
            with gzip.GzipFile(filename='', mode='wb', fileobj=file, mtime=0) as out:
                out.write(raw)
        end_keys.append(group[-1])
    (OUT / 'index.js').write_text(
        '// Generated by tools/dict_build.py. Last key in each sorted block.\n'
        f'export default {json.dumps(end_keys)};\n', encoding='utf-8')
    headwords = sum(isinstance(entry, list) for entry in entries.values())
    note = (
        f'ECDICT | https://github.com/skywind3000/ECDICT/tree/{REV}\n'
        '英汉词典数据取自该版本的 ecdict.csv，原项目许可见 LICENSE.txt。\n'
        '叶读保留可查的英文单词和短语（至多四词），整理中文释义、音标与词形，'
        '补充部分学术和技术术语。按字母顺序分片，离线查询。\n'
        f'含 {headwords:,} 条释义（含短语）和 {len(words)-headwords:,} 条词形映射。'
        f'共 {len(words):,} 个可查键。\n'
    )
    (OUT / 'SOURCE.txt').write_text(note, encoding='utf-8')
    write_baseline(source('ecdict.csv'), OUT / 'baseline.js', len(words))
    print(note)


if __name__ == '__main__':
    build()
